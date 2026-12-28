import Database from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as schema from "@proval/db/schema";
import { drizzle, ensureKnowledgeChunkFtsTable } from "@proval/db";
import {
    clearQueryEmbeddingCache,
    computeEmbeddingConfigHash,
    normalizeEmbeddingVector,
    serializeEmbeddingVector,
} from "./embedding.service.js";
import { retrieveKnowledge } from "./retriever.js";

function createTestDb() {
    const sqlite = new Database(":memory:");
    sqlite.run("PRAGMA foreign_keys = ON");
    sqlite.run(`
        CREATE TABLE model_provider (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL DEFAULT 'OpenAI Test',
            provider TEXT NOT NULL DEFAULT 'openai',
            auth_method TEXT NOT NULL DEFAULT 'api_key',
            base_url TEXT NOT NULL DEFAULT 'https://embed.example.test/v1',
            api_key TEXT,
            enabled INTEGER NOT NULL DEFAULT 1,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
    `);
    sqlite.run(`
        CREATE TABLE knowledge_engine (
            id INTEGER PRIMARY KEY NOT NULL,
            mode TEXT NOT NULL DEFAULT 'fts',
            connection_type TEXT NOT NULL DEFAULT 'model_provider',
            model_provider_id INTEGER REFERENCES model_provider(id) ON DELETE SET NULL,
            custom_base_url TEXT,
            custom_api_key TEXT,
            embedding_model TEXT,
            embedding_dimension INTEGER,
            indexed_model TEXT,
            indexed_dimension INTEGER,
            indexed_config_hash TEXT,
            timeout_second INTEGER NOT NULL DEFAULT 30,
            batch_size INTEGER NOT NULL DEFAULT 32,
            reindex_status TEXT NOT NULL DEFAULT 'idle',
            reindex_error TEXT,
            last_reindexed_at INTEGER,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
    `);
    sqlite.run(`
        CREATE TABLE knowledge_source (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            description TEXT,
            source_type TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            is_global_default INTEGER NOT NULL DEFAULT 1,
            enabled_for_pr_review INTEGER NOT NULL DEFAULT 1,
            enabled_for_issue_open INTEGER NOT NULL DEFAULT 0,
            enabled_for_reply INTEGER NOT NULL DEFAULT 0,
            provider TEXT,
            git_provider_access_id INTEGER,
            github_installation_id INTEGER,
            external_repository_id INTEGER,
            repository_path TEXT,
            branch TEXT NOT NULL DEFAULT 'main',
            local_path TEXT,
            external_rag_url TEXT,
            external_rag_auth_type TEXT,
            external_rag_auth_header_name TEXT,
            external_rag_auth_secret TEXT,
            external_rag_timeout_second INTEGER DEFAULT 15,
            external_rag_extra_header_json TEXT,
            include_path_list TEXT NOT NULL DEFAULT '["."]',
            exclude_path_list TEXT NOT NULL DEFAULT '[".git",".obsidian","node_modules","img"]',
            extension_list TEXT NOT NULL DEFAULT '[".md"]',
            max_note_character_count INTEGER NOT NULL DEFAULT 12000,
            max_search_result_count INTEGER NOT NULL DEFAULT 8,
            sync_interval_minute INTEGER NOT NULL DEFAULT 30,
            last_synced_at INTEGER,
            last_sync_sha TEXT,
            last_sync_status TEXT NOT NULL DEFAULT 'idle',
            last_sync_error TEXT,
            note_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
    `);
    sqlite.run(`
        CREATE TABLE knowledge_note (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source_id INTEGER NOT NULL REFERENCES knowledge_source(id) ON DELETE CASCADE,
            path TEXT NOT NULL,
            title TEXT NOT NULL,
            content TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            link_list TEXT NOT NULL DEFAULT '[]',
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
    `);
    sqlite.run("CREATE UNIQUE INDEX knowledge_note_source_path_uidx ON knowledge_note(source_id, path)");
    sqlite.run(`
        CREATE TABLE knowledge_chunk (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            note_id INTEGER NOT NULL REFERENCES knowledge_note(id) ON DELETE CASCADE,
            source_id INTEGER NOT NULL REFERENCES knowledge_source(id) ON DELETE CASCADE,
            chunk_index INTEGER NOT NULL,
            heading_path TEXT NOT NULL DEFAULT '',
            content TEXT NOT NULL,
            content_hash TEXT NOT NULL,
            embedding BLOB,
            embedding_model TEXT,
            embedding_dimension INTEGER,
            embedding_config_hash TEXT,
            created_at INTEGER NOT NULL DEFAULT (unixepoch()),
            updated_at INTEGER NOT NULL DEFAULT (unixepoch())
        );
    `);
    sqlite.run("CREATE UNIQUE INDEX knowledge_chunk_note_index_uidx ON knowledge_chunk(note_id, chunk_index)");
    sqlite.run("CREATE INDEX knowledge_chunk_source_id_idx ON knowledge_chunk(source_id)");
    ensureKnowledgeChunkFtsTable(sqlite);

    const dbInstance = drizzle({ client: sqlite, schema, casing: "snake_case" }) as unknown as typeof import("@proval/db").default;
    return { sqlite, dbInstance };
}

function insertIndexedChunk(
    sqlite: Database,
    input: {
        noteId: number;
        sourceId: number;
        title: string;
        path: string;
        chunkIndex: number;
        headingPath: string;
        content: string;
        embedding?: Buffer | Uint8Array | null;
        embeddingModel?: string | null;
        embeddingDimension?: number | null;
        embeddingConfigHash?: string | null;
    },
): number {
    const result = sqlite
        .query(
            `INSERT INTO knowledge_chunk (
                note_id, source_id, chunk_index, heading_path, content, content_hash,
                embedding, embedding_model, embedding_dimension, embedding_config_hash
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
            input.noteId,
            input.sourceId,
            input.chunkIndex,
            input.headingPath,
            input.content,
            `hash-${input.noteId}-${input.chunkIndex}`,
            input.embedding ?? null,
            input.embeddingModel ?? null,
            input.embeddingDimension ?? null,
            input.embeddingConfigHash ?? null,
        );
    const chunkId = Number(result.lastInsertRowid);
    sqlite
        .query(
            `INSERT INTO knowledge_chunk_fts (chunk_id, note_id, source_id, title, heading_path, path, content)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(chunkId, input.noteId, input.sourceId, input.title, input.headingPath, input.path, input.content);
    return chunkId;
}

function vecBlob(values: number[]): Buffer {
    return serializeEmbeddingVector(normalizeEmbeddingVector(values));
}

afterEach(() => {
    clearQueryEmbeddingCache();
});

describe("KnowledgeRetriever", () => {
    it("fuses FTS5 and vector candidates with RRF (k=60), tags matchType accurately, filters below similarity floor 0.25, and caps chunks per note to 2", async () => {
        const { sqlite, dbInstance } = createTestDb();
        const baseUrl = "https://embed.example.test/v1";
        const model = "embed-small";
        const configHash = computeEmbeddingConfigHash(baseUrl, model);

        sqlite
            .query(
                `INSERT INTO knowledge_engine (
                    id, mode, connection_type, custom_base_url, embedding_model,
                    embedding_dimension, indexed_model, indexed_dimension, indexed_config_hash
                ) VALUES (1, 'hybrid', 'custom', ?, ?, 4, ?, 4, ?)`,
            )
            .run(baseUrl, model, model, configHash);

        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Internal Docs", sourceType: "local_directory", localPath: "/docs" })
            .returning();

        const [noteA] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "auth/contract.md",
                title: "Auth Contract",
                content: "contract body",
                contentHash: "a",
                linkList: ["auth/rotation.md"],
            })
            .returning();
        const [noteB] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "auth/rotation.md",
                title: "Key Rotation",
                content: "rotation body",
                contentHash: "b",
                linkList: [],
            })
            .returning();
        const [noteC] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "misc/lexical.md",
                title: "Lexical Only",
                content: "lexical body",
                contentHash: "c",
                linkList: [],
            })
            .returning();
        const [noteD] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "misc/noise.md",
                title: "Low Similarity",
                content: "noise body",
                contentHash: "d",
                linkList: [],
            })
            .returning();

        const a0 = insertIndexedChunk(sqlite, {
            noteId: noteA.id,
            sourceId: source.id,
            title: "Auth Contract",
            path: "auth/contract.md",
            chunkIndex: 0,
            headingPath: "Auth > Primary",
            content: "alphaToken alphaToken alphaToken alphaToken required on every request",
            embedding: vecBlob([0.98, 0.1, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });
        const a1 = insertIndexedChunk(sqlite, {
            noteId: noteA.id,
            sourceId: source.id,
            title: "Auth Contract",
            path: "auth/contract.md",
            chunkIndex: 1,
            headingPath: "Auth > Secondary",
            content: "alphaToken alphaToken alphaToken fallback header handling",
            embedding: vecBlob([0.88, 0.4, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });
        const a2 = insertIndexedChunk(sqlite, {
            noteId: noteA.id,
            sourceId: source.id,
            title: "Auth Contract",
            path: "auth/contract.md",
            chunkIndex: 2,
            headingPath: "Auth > Third",
            content: "alphaToken alphaToken archive details",
            embedding: vecBlob([0.70, 0.71, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });
        const b0 = insertIndexedChunk(sqlite, {
            noteId: noteB.id,
            sourceId: source.id,
            title: "Key Rotation",
            path: "auth/rotation.md",
            chunkIndex: 0,
            headingPath: "Rotation > Schedule",
            content: "Rotate bearer credentials every ninety days with zero downtime",
            embedding: vecBlob([0.80, 0.60, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });
        const c0 = insertIndexedChunk(sqlite, {
            noteId: noteC.id,
            sourceId: source.id,
            title: "Lexical Only",
            path: "misc/lexical.md",
            chunkIndex: 0,
            headingPath: "Misc",
            content: "alphaToken legacy footnote",
            embedding: vecBlob([0.10, 0.99, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });
        const d0 = insertIndexedChunk(sqlite, {
            noteId: noteD.id,
            sourceId: source.id,
            title: "Low Similarity",
            path: "misc/noise.md",
            chunkIndex: 0,
            headingPath: "Noise",
            content: "Completely unrelated cafeteria lunch schedule",
            embedding: vecBlob([0.20, 0.98, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });

        const resultList = await retrieveKnowledge(
            [source],
            "alphaToken",
            { limit: 4 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => [[1, 0, 0, 0]],
            },
        );

        expect(resultList.map((hit) => hit.chunkId)).toEqual([a0, a1, b0, c0]);
        expect(resultList.find((hit) => hit.chunkId === a0)?.matchType).toBe("hybrid");
        expect(resultList.find((hit) => hit.chunkId === a0)?.score).toBeCloseTo(1 / 61 + 1 / 61, 8);
        expect(resultList.find((hit) => hit.chunkId === a0)?.linkList).toEqual(["auth/rotation.md"]);
        expect(resultList.find((hit) => hit.chunkId === a1)?.matchType).toBe("hybrid");
        expect(resultList.find((hit) => hit.chunkId === b0)?.matchType).toBe("vector");
        expect(resultList.find((hit) => hit.chunkId === b0)?.score).toBeCloseTo(1 / 63, 8);
        expect(resultList.find((hit) => hit.chunkId === c0)?.matchType).toBe("fts");
        expect(resultList.find((hit) => hit.chunkId === d0)).toBeUndefined();
        expect(resultList.find((hit) => hit.chunkId === a2)).toBeUndefined();

        // Backfills from the same note when no other distinct notes remain
        const backfilledList = await retrieveKnowledge(
            [source],
            "alphaToken",
            { limit: 5 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => [[1, 0, 0, 0]],
            },
        );
        expect(backfilledList.map((hit) => hit.chunkId)).toEqual([a0, a1, b0, c0, a2]);
        sqlite.close();
    });

    it("never compares vectors whose embedding_config_hash or embedding_dimension mismatches active engine config during partial reindex, and skips corrupted BLOB lengths safely", async () => {
        const { sqlite, dbInstance } = createTestDb();
        const baseUrl = "https://embed.example.test/v1";
        const model = "embed-v2";
        const activeHash = computeEmbeddingConfigHash(baseUrl, model);

        sqlite
            .query(
                `INSERT INTO knowledge_engine (
                    id, mode, connection_type, custom_base_url, embedding_model,
                    embedding_dimension, indexed_model, indexed_dimension, indexed_config_hash
                ) VALUES (1, 'hybrid', 'custom', ?, ?, 4, ?, 4, ?)`,
            )
            .run(baseUrl, model, model, activeHash);

        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Docs", sourceType: "local_directory", localPath: "/docs" })
            .returning();
        const [note] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "vec.md",
                title: "Vector Safety",
                content: "body",
                contentHash: "v",
                linkList: [],
            })
            .returning();

        const validChunk = insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Vector Safety",
            path: "vec.md",
            chunkIndex: 0,
            headingPath: "Valid",
            content: "Compatible active vector",
            embedding: vecBlob([1, 0, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: activeHash,
        });
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Vector Safety",
            path: "vec.md",
            chunkIndex: 1,
            headingPath: "Wrong Hash",
            content: "Old config vector must never be compared",
            embedding: vecBlob([1, 0, 0, 0]),
            embeddingModel: "embed-v1",
            embeddingDimension: 4,
            embeddingConfigHash: "stale-hash-from-v1",
        });
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Vector Safety",
            path: "vec.md",
            chunkIndex: 2,
            headingPath: "Wrong Dim",
            content: "Wrong dimension vector must never be compared",
            embedding: vecBlob([1, 0, 0, 0, 0, 0, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 8,
            embeddingConfigHash: activeHash,
        });
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Vector Safety",
            path: "vec.md",
            chunkIndex: 3,
            headingPath: "Corrupted Odd Bytes",
            content: "Corrupted blob length must be skipped",
            embedding: Buffer.from([1, 2, 3, 4, 5]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: activeHash,
        });
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Vector Safety",
            path: "vec.md",
            chunkIndex: 4,
            headingPath: "Corrupted Float Count",
            content: "Three float blob claiming dim four must be skipped",
            embedding: vecBlob([1, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: activeHash,
        });

        const vectorOnlyHitList = await retrieveKnowledge(
            [source],
            "semantic query without fts overlap",
            { internalChannel: "vector_only", limit: 10 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => [[1, 0, 0, 0]],
            },
        );
        expect(vectorOnlyHitList.map((hit) => hit.chunkId)).toEqual([validChunk]);

        // Simulate partial reindex where active engine config changed before reindex finished
        clearQueryEmbeddingCache();
        sqlite
            .query("UPDATE knowledge_engine SET embedding_model = 'embed-v3' WHERE id = 1")
            .run();

        let embedCalled = false;
        const partialHitList = await retrieveKnowledge(
            [source],
            "Compatible",
            { limit: 5 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => {
                    embedCalled = true;
                    return [[1, 0, 0, 0]];
                },
            },
        );
        expect(embedCalled).toBe(false);
        expect(partialHitList).toHaveLength(1);
        expect(partialHitList[0].chunkId).toBe(validChunk);
        expect(partialHitList[0].matchType).toBe("fts");

        sqlite.close();
    });

    it("degrades gracefully to FTS5 chunk results when query embedding throws or times out", async () => {
        const { sqlite, dbInstance } = createTestDb();
        const baseUrl = "https://embed.example.test/v1";
        const model = "embed-small";
        const configHash = computeEmbeddingConfigHash(baseUrl, model);

        sqlite
            .query(
                `INSERT INTO knowledge_engine (
                    id, mode, connection_type, custom_base_url, embedding_model,
                    embedding_dimension, indexed_model, indexed_dimension, indexed_config_hash
                ) VALUES (1, 'hybrid', 'custom', ?, ?, 4, ?, 4, ?)`,
            )
            .run(baseUrl, model, model, configHash);

        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Docs", sourceType: "local_directory", localPath: "/docs" })
            .returning();
        const [note] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: source.id,
                path: "fallback.md",
                title: "Fallback Test",
                content: "body",
                contentHash: "f",
                linkList: [],
            })
            .returning();
        const chunkId = insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: source.id,
            title: "Fallback Test",
            path: "fallback.md",
            chunkIndex: 0,
            headingPath: "Fallback",
            content: "Unique resilienceMarker survives embedding outage",
            embedding: vecBlob([1, 0, 0, 0]),
            embeddingModel: model,
            embeddingDimension: 4,
            embeddingConfigHash: configHash,
        });

        const hybridResultList = await retrieveKnowledge(
            [source],
            "resilienceMarker",
            { limit: 5 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => {
                    throw new DOMException("The operation timed out.", "TimeoutError");
                },
            },
        );
        expect(hybridResultList).toHaveLength(1);
        expect(hybridResultList[0].chunkId).toBe(chunkId);
        expect(hybridResultList[0].matchType).toBe("fts");

        const vectorOnlyResultList = await retrieveKnowledge(
            [source],
            "resilienceMarker",
            { internalChannel: "vector_only", limit: 5 },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 0,
                embedBatchClient: async () => {
                    throw new Error("Upstream connection refused");
                },
            },
        );
        expect(vectorOnlyResultList).toEqual([]);

        sqlite.close();
    });

    it("queries internal and external_rag sources in parallel, merges via rank fusion, and keeps internal hits when an external source fails", async () => {
        const { sqlite, dbInstance } = createTestDb();
        const [internalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Internal Wiki", sourceType: "local_directory", localPath: "/docs" })
            .returning();
        const [healthyExternal] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "Company RAG",
                sourceType: "external_rag",
                externalRagUrl: "https://rag-ok.example.test/search",
                externalRagAuthType: "none",
            })
            .returning();
        const [failingExternal] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "Broken RAG",
                sourceType: "external_rag",
                externalRagUrl: "https://rag-fail.example.test/search",
                externalRagAuthType: "none",
            })
            .returning();

        const [note] = await dbInstance
            .insert(schema.knowledgeNoteTable)
            .values({
                sourceId: internalSource.id,
                path: "services/auth.md",
                title: "Auth Guide",
                content: "body",
                contentHash: "x",
                linkList: [],
            })
            .returning();
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: internalSource.id,
            title: "Auth Guide",
            path: "services/auth.md",
            chunkIndex: 0,
            headingPath: "Tokens",
            content: "serviceToken header validation contract",
        });
        insertIndexedChunk(sqlite, {
            noteId: note.id,
            sourceId: internalSource.id,
            title: "Auth Guide",
            path: "services/auth.md",
            chunkIndex: 1,
            headingPath: "Expiry",
            content: "serviceToken expiry policy details",
        });

        const calledUrlList: string[] = [];
        const mockFetch = (async (input: string | URL | Request) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
            calledUrlList.push(url);
            if (url.includes("rag-fail")) {
                return new Response("boom", { status: 500 });
            }
            return new Response(
                JSON.stringify({
                    results: [
                        {
                            title: "External Token Spec",
                            path: "wiki/token-spec.md",
                            headingPath: "Headers",
                            content: "External RAG token validation chunk",
                            score: 0.94,
                            url: "https://wiki.example.test/token-spec",
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }) as unknown as typeof fetch;

        const mergedList = await retrieveKnowledge(
            [internalSource, healthyExternal, failingExternal],
            "serviceToken",
            { limit: 5, repositoryPath: "acme/api", workflow: "pr_review" },
            { dbInstance, sqliteClient: sqlite, fetchImpl: mockFetch },
        );

        expect(calledUrlList).toHaveLength(2);
        expect(mergedList).toHaveLength(3);
        expect(mergedList[0].sourceType).toBe("local_directory");
        expect(mergedList[0].matchType).toBe("fts");
        expect(mergedList[1].sourceType).toBe("external_rag");
        expect(mergedList[1].matchType).toBe("external");
        expect(mergedList[1].url).toBe("https://wiki.example.test/token-spec");
        expect(mergedList[2].sourceType).toBe("local_directory");

        // includeExternal false skips external HTTP requests
        calledUrlList.length = 0;
        const internalOnlyList = await retrieveKnowledge(
            [internalSource, healthyExternal],
            "serviceToken",
            { limit: 5, includeExternal: false },
            { dbInstance, sqliteClient: sqlite, fetchImpl: mockFetch },
        );
        expect(calledUrlList).toHaveLength(0);
        expect(internalOnlyList).toHaveLength(2);

        sqlite.close();
    });
});
