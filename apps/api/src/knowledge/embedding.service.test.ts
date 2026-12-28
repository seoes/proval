import Database from "bun:sqlite";
import { afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "@proval/db/schema";
import { drizzle, ensureKnowledgeChunkFtsTable } from "@proval/db";
import { encrypt } from "../util/encrypt.js";
import {
    abortActiveKnowledgeReindex,
    clearQueryEmbeddingCache,
    computeEmbeddingConfigHash,
    deserializeEmbeddingVector,
    dotProductEmbedding,
    embedQueryText,
    enqueueSourceEmbedding,
    getKnowledgeEngineResponse,
    normalizeEmbeddingBaseUrl,
    normalizeEmbeddingVector,
    serializeEmbeddingVector,
    startKnowledgeReindex,
    testKnowledgeEmbedding,
    type ResolvedEmbeddingEndpoint,
} from "./embedding.service.js";
import { syncKnowledgeSource } from "./source-sync.service.js";

const openSqliteList: Database[] = [];

function createTestDb() {
    const sqlite = new Database(":memory:");
    openSqliteList.push(sqlite);
    sqlite.run("PRAGMA foreign_keys = ON");
    sqlite.run(`
        CREATE TABLE model_provider (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider TEXT NOT NULL,
            label TEXT NOT NULL,
            base_url TEXT NOT NULL,
            api_key TEXT,
            auth_method TEXT NOT NULL DEFAULT 'api_key',
            oauth_credential TEXT,
            oauth_status TEXT,
            timeout_second INTEGER NOT NULL DEFAULT 600,
            request_concurrency INTEGER,
            activity_concurrency INTEGER,
            review_unit_cap INTEGER,
            early_limit_five_hour_percent INTEGER,
            early_limit_weekly_percent INTEGER,
            early_limit_monthly_percent INTEGER,
            rate_limit_reset_at INTEGER,
            rate_limit_description TEXT,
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

    const dbInstance = drizzle({ client: sqlite, schema, casing: "snake_case" });
    return { sqlite, dbInstance };
}

async function seedChunkList(
    sqlite: Database,
    dbInstance: typeof import("@proval/db").default,
    sourceName: string,
    chunkCount: number,
    options: { enabled?: boolean; sourceType?: "local_directory" | "git_repository" | "external_rag" } = {},
) {
    const [source] = await dbInstance
        .insert(schema.knowledgeSourceTable)
        .values({
            name: sourceName,
            sourceType: options.sourceType ?? "local_directory",
            enabled: options.enabled ?? true,
            localPath: options.sourceType === "external_rag" ? null : "/tmp/docs",
            externalRagUrl: options.sourceType === "external_rag" ? "https://rag.internal.test/search" : null,
        })
        .returning();

    const [note] = await dbInstance
        .insert(schema.knowledgeNoteTable)
        .values({
            sourceId: source.id,
            path: `docs/${sourceName.toLowerCase().replace(/\s+/g, "-")}.md`,
            title: `${sourceName} Guide`,
            content: "Sample content",
            contentHash: `hash-${source.id}`,
        })
        .returning();

    const chunkIdList: number[] = [];
    for (let i = 0; i < chunkCount; i += 1) {
        const row = sqlite
            .query(
                `INSERT INTO knowledge_chunk (note_id, source_id, chunk_index, heading_path, content, content_hash)
                 VALUES (?, ?, ?, ?, ?, ?)
                 RETURNING id`,
            )
            .get(note.id, source.id, i, `Section ${i}`, `Body text for chunk ${i}`, `chunk-hash-${source.id}-${i}`) as {
            id: number;
        };
        chunkIdList.push(row.id);
    }

    return { source, note, chunkIdList };
}

async function waitForReindexState(
    dbInstance: typeof import("@proval/db").default,
    sqlite: Database,
    expectedStatusList: string[],
    timeoutMs = 2000,
) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const state = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        if (expectedStatusList.includes(state.reindexStatus)) {
            return state;
        }
        await Bun.sleep(10);
    }
    return getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
}

const tempDirList: string[] = [];

beforeAll(() => {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});

afterEach(async () => {
    abortActiveKnowledgeReindex();
    await Bun.sleep(20);
    clearQueryEmbeddingCache();
    while (openSqliteList.length > 0) {
        const sqlite = openSqliteList.pop();
        try {
            sqlite?.close();
        } catch {
            // Already closed in test
        }
    }
    while (tempDirList.length > 0) {
        const dir = tempDirList.pop();
        if (dir) await rm(dir, { recursive: true, force: true });
    }
});

describe("embedding service", () => {
    it("normalizes vectors to unit length, roundtrips Float32Array BLOBs, and rejects zero norm or NaN vectors and dimension mismatches", () => {
        const unit = normalizeEmbeddingVector([3, 4]);
        expect(unit.length).toBe(2);
        expect(unit[0]).toBeCloseTo(0.6, 5);
        expect(unit[1]).toBeCloseTo(0.8, 5);
        expect(dotProductEmbedding(unit, unit)).toBeCloseTo(1.0, 5);

        const blob = serializeEmbeddingVector(unit);
        expect(Buffer.isBuffer(blob)).toBe(true);
        expect(blob.byteLength).toBe(8);

        const restored = deserializeEmbeddingVector(blob);
        expect(restored.length).toBe(2);
        expect(restored[0]).toBeCloseTo(0.6, 5);
        expect(restored[1]).toBeCloseTo(0.8, 5);

        // Verify unaligned Uint8Array view roundtrip
        const padded = new Uint8Array(blob.byteLength + 1);
        padded.set(blob, 1);
        const unaligned = deserializeEmbeddingVector(padded.subarray(1));
        expect(unaligned[0]).toBeCloseTo(0.6, 5);
        expect(unaligned[1]).toBeCloseTo(0.8, 5);

        expect(() => normalizeEmbeddingVector([])).toThrow();
        expect(() => normalizeEmbeddingVector([0, 0, 0])).toThrow();
        expect(() => normalizeEmbeddingVector([1, Number.NaN])).toThrow();
        expect(() => normalizeEmbeddingVector([1, Number.POSITIVE_INFINITY])).toThrow();
        expect(() => deserializeEmbeddingVector(new Uint8Array([1, 2, 3]))).toThrow();

        const otherDim = normalizeEmbeddingVector([1, 0, 0]);
        expect(dotProductEmbedding(unit, otherDim)).toBeNull();
    });

    it("computeEmbeddingConfigHash changes when either baseUrl or model changes", () => {
        const baseA = normalizeEmbeddingBaseUrl("HTTP://Ollama-A.Local:11434/v1///");
        expect(baseA).toBe("http://ollama-a.local:11434/v1");

        const hashA = computeEmbeddingConfigHash("http://ollama-a.local:11434/v1/", "bge-m3");
        const hashANormalized = computeEmbeddingConfigHash("http://ollama-a.local:11434/v1", "bge-m3");
        const hashNewHost = computeEmbeddingConfigHash("http://ollama-b.local:11434/v1", "bge-m3");
        const hashNewModel = computeEmbeddingConfigHash("http://ollama-a.local:11434/v1", "nomic-embed-text");

        expect(hashA).toBe(hashANormalized);
        expect(hashNewHost).not.toBe(hashA);
        expect(hashNewModel).not.toBe(hashA);
        expect(hashNewHost).not.toBe(hashNewModel);
    });

    it("testKnowledgeEmbedding stays read only on SQLite and refuses to forward saved customApiKey when customBaseUrl changes", async () => {
        const { sqlite, dbInstance } = createTestDb();

        // Missing knowledge_engine row must remain absent after test call
        const missingRowTest = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://embed-a.local/v1",
                customApiKey: "ephemeral-secret",
                embeddingModel: "bge-m3",
            },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async () => [[3, 4]],
            },
        );
        expect(missingRowTest.ok).toBe(true);
        expect(missingRowTest.dimension).toBe(2);
        const rowCountAfterFirst = sqlite.query("SELECT count(*) AS c FROM knowledge_engine").get() as { c: number };
        expect(rowCountAfterFirst.c).toBe(0);

        const savedSecret = "sk-super-secret-embedding-key-999";
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed-a.local/v1",
            customApiKey: encrypt(savedSecret),
            embeddingModel: "bge-m3",
            embeddingDimension: 1024,
        });

        const capturedKeyList: string[] = [];
        const sameUrlResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://embed-a.local/v1/",
                embeddingModel: "bge-m3",
            },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (_inputList, config: ResolvedEmbeddingEndpoint) => {
                    capturedKeyList.push(config.apiKey);
                    return [[1, 0, 0, 0]];
                },
            },
        );
        expect(sameUrlResult.ok).toBe(true);
        expect(sameUrlResult.dimension).toBe(4);
        expect(capturedKeyList).toEqual([savedSecret]);

        // Changed base URL without new key must not forward saved key
        const changedUrlResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://embed-b.local/v1",
                embeddingModel: "bge-m3",
            },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (_inputList, config: ResolvedEmbeddingEndpoint) => {
                    capturedKeyList.push(config.apiKey);
                    return [[1, 0, 0, 0]];
                },
            },
        );
        expect(changedUrlResult.ok).toBe(true);
        expect(capturedKeyList).toEqual([savedSecret, "no-key"]);

        // Error message must redact api key
        const errorResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://embed-a.local/v1",
                embeddingModel: "bge-m3",
            },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async () => {
                    throw new Error(`Unauthorized for key ${savedSecret}`);
                },
            },
        );
        expect(errorResult.ok).toBe(false);
        expect(errorResult.error).not.toContain(savedSecret);

        // Saved embeddingDimension remains untouched
        const [engineAfter] = await dbInstance.select().from(schema.knowledgeEngineTable);
        expect(engineAfter.embeddingDimension).toBe(1024);

        sqlite.close();
    });

    it("startKnowledgeReindex commits embeddings batch by batch, updates engine metadata, clears needsReindex, and resumes partial failures without reembedding finished chunks", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 2,
        });

        await seedChunkList(sqlite, dbInstance, "Docs", 5);

        const initialCallInputList: string[][] = [];
        let batchCallCount = 0;
        const firstRun = await startKnowledgeReindex(
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 1,
                embedBatchClient: async (inputList) => {
                    batchCallCount += 1;
                    initialCallInputList.push(inputList);
                    if (batchCallCount === 2) {
                        throw new Error("Simulated batch 2 failure");
                    }
                    return inputList.map((_text, idx) => [idx + 1, 2]);
                },
            },
        );
        expect(firstRun.started).toBe(true);
        expect(firstRun.status).toBe("running");

        const failedState = await waitForReindexState(dbInstance, sqlite, ["failed"]);
        expect(failedState.reindexStatus).toBe("failed");
        expect(failedState.reindexError).toContain("Simulated batch 2 failure");
        expect(failedState.embeddedChunkCount).toBe(2);
        expect(failedState.totalChunkCount).toBe(5);
        expect(failedState.needsReindex).toBe(true);

        // Verify embedding text format contains Title, Path, Section, and content
        expect(initialCallInputList[0][0]).toContain("Title: Docs Guide");
        expect(initialCallInputList[0][0]).toContain("Path: docs/docs.md");
        expect(initialCallInputList[0][0]).toContain("Section: Section 0");
        expect(initialCallInputList[0][0]).toContain("Body text for chunk 0");

        // Resume should embed only the remaining 3 chunks
        const resumedInputList: string[] = [];
        const resumeRun = await startKnowledgeReindex(
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 1,
                embedBatchClient: async (inputList) => {
                    resumedInputList.push(...inputList);
                    return inputList.map((_text, idx) => [3, idx + 1]);
                },
            },
        );
        expect(resumeRun.started).toBe(true);

        const completedState = await waitForReindexState(dbInstance, sqlite, ["completed"]);
        expect(completedState.reindexStatus).toBe("completed");
        expect(completedState.embeddedChunkCount).toBe(5);
        expect(completedState.totalChunkCount).toBe(5);
        expect(completedState.needsReindex).toBe(false);
        expect(completedState.indexedModel).toBe("bge-m3");
        expect(completedState.indexedDimension).toBe(2);
        expect(completedState.indexedConfigHash).toBe(computeEmbeddingConfigHash("http://embed.local/v1", "bge-m3"));
        expect(completedState.lastReindexedAt).not.toBeNull();
        expect(resumedInputList).toHaveLength(3);
        expect(resumedInputList[0]).toContain("Section: Section 2");

        // force: true reembeds all 5 chunks
        const forcedInputList: string[] = [];
        const forcedRun = await startKnowledgeReindex(
            { force: true },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 1,
                embedBatchClient: async (inputList) => {
                    forcedInputList.push(...inputList);
                    return inputList.map(() => [1, 1]);
                },
            },
        );
        expect(forcedRun.started).toBe(true);
        const afterForce = await waitForReindexState(dbInstance, sqlite, ["completed"]);
        expect(afterForce.needsReindex).toBe(false);
        expect(forcedInputList).toHaveLength(5);

        sqlite.close();
    });

    it("abortActiveKnowledgeReindex cancels an in flight reindex cleanly leaving status idle and needsReindex true", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 1,
        });
        await seedChunkList(sqlite, dbInstance, "SlowDocs", 3);

        let resolveStarted!: () => void;
        const firstCallStarted = new Promise<void>((resolve) => {
            resolveStarted = resolve;
        });

        await startKnowledgeReindex(
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (inputList, _config, signal) => {
                    resolveStarted();
                    await new Promise<void>((_resolve, reject) => {
                        if (signal?.aborted) {
                            reject(new DOMException("Aborted", "AbortError"));
                            return;
                        }
                        signal?.addEventListener("abort", () => {
                            reject(new DOMException("Aborted", "AbortError"));
                        });
                    });
                    return inputList.map(() => [1, 0]);
                },
            },
        );

        await firstCallStarted;
        abortActiveKnowledgeReindex();
        await Bun.sleep(30);

        const state = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        expect(state.reindexStatus).toBe("idle");
        expect(state.needsReindex).toBe(true);
        expect(state.reindexError).toBeNull();

        sqlite.close();
    });

    it("embedQueryText caches query embeddings in LRU cache by configHash and query", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed-a.local/v1",
            embeddingModel: "bge-m3",
        });

        let callCount = 0;
        const mockClient = async (inputList: string[]) => {
            callCount += 1;
            return inputList.map(() => [3, 4]);
        };

        const first = await embedQueryText("integration token", {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: mockClient,
        });
        const second = await embedQueryText("integration token", {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: mockClient,
        });

        expect(first).not.toBeNull();
        expect(second).not.toBeNull();
        expect(callCount).toBe(1);
        expect(first?.dimension).toBe(2);
        expect(first?.configHash).toBe(computeEmbeddingConfigHash("http://embed-a.local/v1", "bge-m3"));

        // Changing host invalidates cache lookup
        await dbInstance
            .update(schema.knowledgeEngineTable)
            .set({ customBaseUrl: "http://embed-b.local/v1" });
        const third = await embedQueryText("integration token", {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: mockClient,
        });
        expect(third?.configHash).toBe(computeEmbeddingConfigHash("http://embed-b.local/v1", "bge-m3"));
        expect(callCount).toBe(2);

        // Switching to fts mode skips embedding calls
        await dbInstance.update(schema.knowledgeEngineTable).set({ mode: "fts" });
        const ftsResult = await embedQueryText("integration token", {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: mockClient,
        });
        expect(ftsResult).toBeNull();
        expect(callCount).toBe(2);

        sqlite.close();
    });

    it("getKnowledgeEngineResponse counts only enabled internal sources and surfaces warningMessage when linked modelProviderId is null", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "model_provider",
            modelProviderId: null,
            embeddingModel: "text-embedding-3-small",
            indexedDimension: 2,
            indexedConfigHash: "some-hash",
        });

        await seedChunkList(sqlite, dbInstance, "Enabled Internal", 3, {
            enabled: true,
            sourceType: "local_directory",
        });
        await seedChunkList(sqlite, dbInstance, "Disabled Internal", 4, {
            enabled: false,
            sourceType: "local_directory",
        });
        await seedChunkList(sqlite, dbInstance, "External RAG", 5, {
            enabled: true,
            sourceType: "external_rag",
        });

        const response = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        expect(response.hasCustomApiKey).toBe(false);
        expect(response.totalChunkCount).toBe(3);
        expect(response.embeddedChunkCount).toBe(0);
        expect(response.needsReindex).toBe(true);
        expect(response.warningMessage).toBeTruthy();

        sqlite.close();
    });

    it("queues follow up pass when enqueueSourceEmbedding fires during active reindex and notifies from syncKnowledgeSource", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 10,
        });

        const sourceOne = await seedChunkList(sqlite, dbInstance, "SourceOne", 1);
        const sourceTwo = await seedChunkList(sqlite, dbInstance, "SourceTwo", 1);

        let releaseFirst!: () => void;
        const firstGate = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        let callNumber = 0;

        await startKnowledgeReindex(
            { sourceId: sourceOne.source.id },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (inputList) => {
                    callNumber += 1;
                    if (callNumber === 1) {
                        await firstGate;
                    }
                    return inputList.map(() => [1, 0]);
                },
            },
        );

        enqueueSourceEmbedding(sourceTwo.source.id, {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: async (inputList) => inputList.map(() => [0, 1]),
        });
        releaseFirst();

        const deadline = Date.now() + 2000;
        let finalState = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        while (Date.now() < deadline && (finalState.embeddedChunkCount < 2 || finalState.reindexStatus === "running")) {
            await Bun.sleep(15);
            finalState = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        }
        expect(finalState.embeddedChunkCount).toBe(2);
        expect(finalState.needsReindex).toBe(false);

        // Verify source-sync callback hook
        const root = await mkdtemp(join(tmpdir(), "signet-sync-embed-"));
        tempDirList.push(root);
        await writeFile(join(root, "doc.md"), "# New Doc\n\nNeeds background embedding.\n");
        const [syncedSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "SyncHook", sourceType: "local_directory", localPath: root })
            .returning();

        const enqueuedIdList: number[] = [];
        await syncKnowledgeSource(
            syncedSource.id,
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                localRootAllowlist: null,
                onHybridSyncComplete: (id) => {
                    enqueuedIdList.push(id);
                },
            },
        );
        expect(enqueuedIdList).toEqual([syncedSource.id]);

        const skippedIdList: number[] = [];
        await writeFile(join(root, "doc2.md"), "# Another Doc\n\nSkip embedding.\n");
        await syncKnowledgeSource(
            syncedSource.id,
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                localRootAllowlist: null,
                skipBackgroundEmbedding: true,
                onHybridSyncComplete: (id) => {
                    skippedIdList.push(id);
                },
            },
        );
        expect(skippedIdList).toEqual([]);

        sqlite.close();
    });

    it("does not drop either source when concurrent enqueueSourceEmbedding calls race before activeReindex is set", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 10,
        });

        const sourceOne = await seedChunkList(sqlite, dbInstance, "RaceSourceOne", 1);
        const sourceTwo = await seedChunkList(sqlite, dbInstance, "RaceSourceTwo", 1);

        const embedBatchClient = async (inputList: string[]) => {
            await Bun.sleep(20);
            return inputList.map(() => [1, 2]);
        };

        // Fire both concurrently while activeReindex is null so both enter the async path
        enqueueSourceEmbedding(sourceOne.source.id, { dbInstance, sqliteClient: sqlite, embedBatchClient });
        enqueueSourceEmbedding(sourceTwo.source.id, { dbInstance, sqliteClient: sqlite, embedBatchClient });

        const deadline = Date.now() + 2000;
        let finalState = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        while (Date.now() < deadline && (finalState.embeddedChunkCount < 2 || finalState.reindexStatus === "running")) {
            await Bun.sleep(15);
            finalState = await getKnowledgeEngineResponse({ dbInstance, sqliteClient: sqlite });
        }

        expect(finalState.reindexStatus).toBe("completed");
        expect(finalState.embeddedChunkCount).toBe(2);
        expect(finalState.totalChunkCount).toBe(2);
        expect(finalState.needsReindex).toBe(false);

        sqlite.close();
    });

    it("allows full forced reindex to change embedding dimension under the same configHash", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 2,
        });
        await seedChunkList(sqlite, dbInstance, "DimShift", 3);

        await startKnowledgeReindex(
            {},
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (inputList) => inputList.map(() => [1, 0]),
            },
        );
        const firstState = await waitForReindexState(dbInstance, sqlite, ["completed"]);
        expect(firstState.indexedDimension).toBe(2);
        expect(firstState.embeddedChunkCount).toBe(3);

        // Full forced reindex now receives 4 dimensional vectors with the exact same URL and model
        await startKnowledgeReindex(
            { force: true },
            {
                dbInstance,
                sqliteClient: sqlite,
                embedBatchClient: async (inputList) => inputList.map(() => [1, 0, 0, 0]),
            },
        );
        const shiftedState = await waitForReindexState(dbInstance, sqlite, ["completed", "failed"]);
        expect(shiftedState.reindexStatus).toBe("completed");
        expect(shiftedState.reindexError).toBeNull();
        expect(shiftedState.embeddingDimension).toBe(4);
        expect(shiftedState.indexedDimension).toBe(4);
        expect(shiftedState.embeddedChunkCount).toBe(3);
        expect(shiftedState.needsReindex).toBe(false);

        sqlite.close();
    });

    it("preserves query parameters and userinfo in normalizeEmbeddingBaseUrl and refuses saved key reuse when query or userinfo differs", async () => {
        expect(normalizeEmbeddingBaseUrl("HTTP://Host.Local:8080/v1/?api-version=2024-02-01")).toBe(
            "http://host.local:8080/v1?api-version=2024-02-01",
        );
        expect(normalizeEmbeddingBaseUrl("http://user:pass@host.local/v1/")).toBe("http://user:pass@host.local/v1");
        expect(computeEmbeddingConfigHash("http://host.local/v1?tenant=a", "bge-m3")).not.toBe(
            computeEmbeddingConfigHash("http://host.local/v1?tenant=b", "bge-m3"),
        );

        const { sqlite, dbInstance } = createTestDb();
        const savedSecret = "sk-tenant-a-secret-key";
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://host.local/v1?tenant=a",
            customApiKey: encrypt(savedSecret),
            embeddingModel: "bge-m3",
        });

        const capturedCallList: { baseUrl: string; apiKey: string }[] = [];
        const mockClient = async (_inputList: string[], config: ResolvedEmbeddingEndpoint) => {
            capturedCallList.push({ baseUrl: config.baseUrl, apiKey: config.apiKey });
            return [[1, 0]];
        };

        const matchingResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://host.local/v1/?tenant=a",
                embeddingModel: "bge-m3",
            },
            { dbInstance, sqliteClient: sqlite, embedBatchClient: mockClient },
        );
        expect(matchingResult.ok).toBe(true);

        const differentQueryResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://host.local/v1?tenant=b",
                embeddingModel: "bge-m3",
            },
            { dbInstance, sqliteClient: sqlite, embedBatchClient: mockClient },
        );
        expect(differentQueryResult.ok).toBe(true);

        const differentUserResult = await testKnowledgeEmbedding(
            {
                connectionType: "custom",
                customBaseUrl: "http://other@host.local/v1?tenant=a",
                embeddingModel: "bge-m3",
            },
            { dbInstance, sqliteClient: sqlite, embedBatchClient: mockClient },
        );
        expect(differentUserResult.ok).toBe(true);

        expect(capturedCallList).toEqual([
            { baseUrl: "http://host.local/v1?tenant=a", apiKey: savedSecret },
            { baseUrl: "http://host.local/v1?tenant=b", apiKey: "no-key" },
            { baseUrl: "http://other@host.local/v1?tenant=a", apiKey: "no-key" },
        ]);

        sqlite.close();
    });

    it("ignores closed database errors during shutdown in runReindexLoop and handles chained reindex rejection", async () => {
        const { sqlite, dbInstance } = createTestDb();
        await dbInstance.insert(schema.knowledgeEngineTable).values({
            id: 1,
            mode: "hybrid",
            connectionType: "custom",
            customBaseUrl: "http://embed.local/v1",
            embeddingModel: "bge-m3",
            batchSize: 1,
        });

        const sourceOne = await seedChunkList(sqlite, dbInstance, "CloseSourceOne", 1);
        const sourceTwo = await seedChunkList(sqlite, dbInstance, "CloseSourceTwo", 1);

        let releaseFirst!: () => void;
        const firstGate = new Promise<void>((resolve) => {
            releaseFirst = resolve;
        });
        let started!: () => void;
        const startedPromise = new Promise<void>((resolve) => {
            started = resolve;
        });

        await startKnowledgeReindex(
            { sourceId: sourceOne.source.id },
            {
                dbInstance,
                sqliteClient: sqlite,
                retryDelayBaseMs: 1,
                embedBatchClient: async () => {
                    started();
                    await firstGate;
                    throw new Error("Simulated failure after close");
                },
            },
        );

        await startedPromise;
        enqueueSourceEmbedding(sourceTwo.source.id, {
            dbInstance,
            sqliteClient: sqlite,
            embedBatchClient: async (inputList) => inputList.map(() => [1, 0]),
        });
        sqlite.close();
        releaseFirst();
        await Bun.sleep(40);
    });
});
