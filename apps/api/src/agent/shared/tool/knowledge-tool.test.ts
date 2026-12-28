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
        await writeFile(join(dir, "email.md"), "# Email\n\nUses POST /relatorio/enviar with integration token.\n");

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

        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const searchTool = searchKnowledgeTool([source], 5, { dbInstance, sqliteClient: sqlite });
        const getTool = getKnowledgeNoteTool([source], 1000, { dbInstance, sqliteClient: sqlite });
        const listTool = listKnowledgeNoteTool([source], { dbInstance, sqliteClient: sqlite });

        expect(searchTool.parameters).toBeDefined();
        expect(getTool.parameters).toBeDefined();
        expect(listTool.parameters).toBeDefined();

        const searchHitList = await searchTool.execute({ query: "POST /relatorio/enviar" });
        expect(Array.isArray(searchHitList)).toBe(true);
        expect((searchHitList as { path: string }[])[0].path).toBe("email.md");

        const emptyResult = await searchTool.execute({ query: "nonexistenttokenxyz" });
        expect(typeof emptyResult).toBe("string");

        const listed = await listTool.execute({});
        expect(Array.isArray(listed)).toBe(true);
        expect((listed as unknown[]).length).toBe(2);

        const note = (await getTool.execute({ path: "email.md" })) as {
            path: string;
            backlinkList: string[];
        };
        expect(note.path).toBe("email.md");
        expect(note.backlinkList).toEqual(["00-index.md"]);

        const missing = (await getTool.execute({ path: "missing.md" })) as { error?: string };
        expect(missing.error).toContain("Knowledge note not found");

        sqlite.close();
    });
});
