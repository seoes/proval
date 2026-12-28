import Database from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "@proval/db/schema";
import { drizzle, ensureKnowledgeChunkFtsTable } from "@proval/db";
import { syncKnowledgeSource } from "../../../knowledge/source-sync.service.js";
import { getKnowledgeNoteTool } from "./get-knowledge-note.js";
import { listKnowledgeNoteTool } from "./list-knowledge-note.js";
import { searchKnowledgeTool } from "./search-knowledge.js";

const tempDirList: string[] = [];

afterEach(async () => {
    while (tempDirList.length > 0) {
        const dir = tempDirList.pop();
        if (dir) await rm(dir, { recursive: true, force: true });
    }
});

describe("knowledge agent tools", () => {
    it("searches, lists, and fetches notes with wikilinks and handles missing notes cleanly", async () => {
        const dir = await mkdtemp(join(tmpdir(), "proval-knowledge-tool-"));
        tempDirList.push(dir);
        await writeFile(join(dir, "00-index.md"), "# Index\n\nSee [[email|Email flow]].\n");
        await writeFile(
            join(dir, "email.md"),
            [
                "# Email",
                "",
                "## Integration",
                "",
                `Uses POST /relatorio/enviar with integration token. See [[00-index]]. ${"A".repeat(2600)}`,
                "",
                "## Fallback",
                "",
                `Fallback section details for heading filter test. ${"F".repeat(260)}`,
                "",
            ].join("\n"),
        );

        const sqlite = new Database(":memory:");
        sqlite.run("PRAGMA foreign_keys = ON");
        sqlite.run("CREATE TABLE model_provider (id INTEGER PRIMARY KEY AUTOINCREMENT)");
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
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Company Wiki", sourceType: "local_directory", localPath: dir })
            .returning();
        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "External RAG",
                sourceType: "external_rag",
                externalRagUrl: "https://rag.example.com/query",
                externalRagAuthType: "none",
                externalRagTimeoutSecond: 5,
            })
            .returning();

        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        let capturedExternalPayload: Record<string, unknown> | null = null;
        const mockFetch: typeof fetch = (async (_input, init) => {
            capturedExternalPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    results: [
                        {
                            title: "External Auth Spec",
                            path: "auth/spec.md",
                            headingPath: "Auth > Token",
                            content: `Integration token rollout spec. ${"B".repeat(2600)}`,
                            score: 0.92,
                            url: "https://docs.example.com/auth-spec",
                        },
                    ],
                }),
                { status: 200, headers: { "content-type": "application/json" } },
            );
        }) as typeof fetch;

        const searchTool = searchKnowledgeTool(
            [source, externalSource],
            5,
            { repositoryPath: "acme/service", workflow: "pr_review" },
            { dbInstance, sqliteClient: sqlite, fetchImpl: mockFetch },
        );
        const getTool = getKnowledgeNoteTool([source, externalSource], 1000, { dbInstance, sqliteClient: sqlite });
        const listTool = listKnowledgeNoteTool([source, externalSource], { dbInstance, sqliteClient: sqlite });
        const externalOnlyGetTool = getKnowledgeNoteTool([externalSource], 1000, {
            dbInstance,
            sqliteClient: sqlite,
        });
        const externalOnlyListTool = listKnowledgeNoteTool([externalSource], {
            dbInstance,
            sqliteClient: sqlite,
        });
        const externalOnlySearchTool = searchKnowledgeTool(
            [externalSource],
            5,
            { repositoryPath: "acme/service", workflow: "pr_review" },
            {
                dbInstance,
                sqliteClient: sqlite,
                fetchImpl: (async () => new Response(JSON.stringify({ results: [] }), { status: 200 })) as unknown as typeof fetch,
            },
        );

        expect(searchTool.parameters).toBeDefined();
        expect(getTool.parameters).toBeDefined();
        expect(listTool.parameters).toBeDefined();

        const searchHitList = (await searchTool.execute({ query: "POST /relatorio/enviar" })) as {
            sourceName: string;
            sourceType: string;
            path: string;
            title: string;
            headingPath: string;
            content: string;
            linkList: string[];
            url: string | null;
        }[];
        expect(Array.isArray(searchHitList)).toBe(true);
        const internalHit = searchHitList.find((item) => item.sourceType === "local_directory");
        const externalHit = searchHitList.find((item) => item.sourceType === "external_rag");
        expect(internalHit).toBeDefined();
        expect(internalHit?.path).toBe("email.md");
        expect(internalHit?.headingPath).toContain("Integration");
        expect(internalHit?.content.length).toBeLessThanOrEqual(2400);
        expect(internalHit?.linkList).toEqual(["00-index.md"]);
        expect(internalHit?.url).toBeNull();
        expect(externalHit).toBeDefined();
        expect(externalHit?.path).toBe("auth/spec.md");
        expect(externalHit?.headingPath).toBe("Auth > Token");
        expect(externalHit?.content.length).toBe(2400);
        expect(externalHit?.content.endsWith("\n... (truncated)")).toBe(true);
        expect(externalHit?.linkList).toEqual([]);
        expect(externalHit?.url).toBe("https://docs.example.com/auth-spec");
        expect(capturedExternalPayload).toMatchObject({
            context: {
                repositoryPath: "acme/service",
                workflow: "pr_review",
            },
        });

        const emptyInternalResult = await searchTool.execute({
            query: "nonexistenttokenxyz",
            source_name: "Company Wiki",
        });
        expect(typeof emptyInternalResult).toBe("string");
        expect(emptyInternalResult as string).toContain("list_knowledge_note");

        const emptyExternalResult = await externalOnlySearchTool.execute({ query: "nonexistenttokenxyz" });
        expect(typeof emptyExternalResult).toBe("string");
        expect(emptyExternalResult as string).not.toContain("list_knowledge_note");

        const listed = await listTool.execute({});
        expect(Array.isArray(listed)).toBe(true);
        expect((listed as unknown[]).length).toBe(2);

        const externalOnlyListMessage = await externalOnlyListTool.execute({});
        expect(typeof externalOnlyListMessage).toBe("string");
        expect(externalOnlyListMessage as string).toContain("external_rag");
        expect(externalOnlyListMessage as string).toContain("search_knowledge");

        const filteredExternalListMessage = await listTool.execute({ source_name: "External RAG" });
        expect(typeof filteredExternalListMessage).toBe("string");
        expect(filteredExternalListMessage as string).toContain("external_rag");

        const note = (await getTool.execute({ path: "email.md" })) as {
            path: string;
            backlinkList: string[];
        };
        expect(note.path).toBe("email.md");
        expect(note.backlinkList).toEqual(["00-index.md"]);

        const headingFilteredNote = (await getTool.execute({ path: "email.md", heading: "Fallback" })) as {
            content: string;
        };
        expect(headingFilteredNote.content).toContain("Fallback section details");
        expect(headingFilteredNote.content).not.toContain("POST /relatorio/enviar");

        const externalOnlyGetResult = (await externalOnlyGetTool.execute({ path: "auth/spec.md" })) as {
            error?: string;
        };
        expect(externalOnlyGetResult.error).toContain("external_rag");
        expect(externalOnlyGetResult.error).toContain("search_knowledge");

        const filteredExternalGetResult = (await getTool.execute({
            path: "auth/spec.md",
            source_name: "External RAG",
        })) as { error?: string };
        expect(filteredExternalGetResult.error).toContain("external_rag");

        const missing = (await getTool.execute({ path: "missing.md" })) as { error?: string };
        expect(missing.error).toContain("Knowledge note not found");

        sqlite.close();
    });

    it("caps internal chunk content to source maxNoteCharacterCount when below 2400", async () => {
        const dir = await mkdtemp(join(tmpdir(), "proval-knowledge-tool-cap-"));
        tempDirList.push(dir);
        await writeFile(join(dir, "long.md"), `# Long Note\n\n## Details\n\nKeyword marker ${"X".repeat(1200)}\n`);

        const sqlite = new Database(":memory:");
        sqlite.run("PRAGMA foreign_keys = ON");
        sqlite.run("CREATE TABLE model_provider (id INTEGER PRIMARY KEY AUTOINCREMENT)");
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
        const [cappedSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "Compact Wiki",
                sourceType: "local_directory",
                localPath: dir,
                maxNoteCharacterCount: 600,
            })
            .returning();

        await syncKnowledgeSource(cappedSource.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const searchTool = searchKnowledgeTool([cappedSource], 5, undefined, { dbInstance, sqliteClient: sqlite });
        const hitList = (await searchTool.execute({ query: "Keyword marker" })) as {
            path: string;
            content: string;
        }[];
        expect(Array.isArray(hitList)).toBe(true);
        expect(hitList[0]?.path).toBe("long.md");
        expect(hitList[0]?.content.length).toBe(600);
        expect(hitList[0]?.content.endsWith("\n... (truncated)")).toBe(true);

        sqlite.close();
    });
});
