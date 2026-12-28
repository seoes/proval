import Database from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as schema from "@proval/db/schema";
import { drizzle } from "@proval/db";
import { initializeKnowledgeStartup } from "./knowledge-startup.js";

function createLegacyTestDb() {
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
    sqlite.run(`
        CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_note_fts USING fts5(
            note_id UNINDEXED,
            source_id UNINDEXED,
            title,
            path,
            content,
            tokenize="unicode61 tokenchars '_-'"
        )
    `);

    const dbInstance = drizzle({ client: sqlite, schema, casing: "snake_case" }) as unknown as typeof import("@proval/db").default;
    return { sqlite, dbInstance };
}

describe("knowledge startup initialization", () => {
    it("backfills existing knowledge_note rows into knowledge_chunk and knowledge_chunk_fts and drops legacy knowledge_note_fts", () => {
        const { sqlite, dbInstance } = createLegacyTestDb();

        const sourceResult = sqlite
            .query("INSERT INTO knowledge_source (name, source_type, local_path) VALUES (?, ?, ?) RETURNING id")
            .get("Legacy Wiki", "local_directory", "/tmp/wiki") as { id: number };

        const noteOneContent = [
            "# Authentication",
            "",
            "All service endpoints require bearer token validation using SERVICES_INTEGRATION_TOKEN.",
            "Tokens must never be logged or exposed in HTTP error responses across any internal service boundary.",
            "Always rotate expired credentials using the documented operational checklist before enforcement begins.",
        ].join("\n");

        const noteTwoContent = "# Deployment\n\nDeploy via Docker Compose with SQLite persistent volume.\n";

        const noteOne = sqlite
            .query(
                "INSERT INTO knowledge_note (source_id, path, title, content, content_hash) VALUES (?, ?, ?, ?, ?) RETURNING id",
            )
            .get(sourceResult.id, "auth.md", "Authentication", noteOneContent, "hash-1") as { id: number };
        const noteTwo = sqlite
            .query(
                "INSERT INTO knowledge_note (source_id, path, title, content, content_hash) VALUES (?, ?, ?, ?, ?) RETURNING id",
            )
            .get(sourceResult.id, "deploy.md", "Deployment", noteTwoContent, "hash-2") as { id: number };

        sqlite
            .query("INSERT INTO knowledge_note_fts (note_id, source_id, title, path, content) VALUES (?, ?, ?, ?, ?)")
            .run(noteOne.id, sourceResult.id, "Authentication", "auth.md", noteOneContent);
        sqlite
            .query("INSERT INTO knowledge_note_fts (note_id, source_id, title, path, content) VALUES (?, ?, ?, ?, ?)")
            .run(noteTwo.id, sourceResult.id, "Deployment", "deploy.md", noteTwoContent);

        const chunkCountBefore = sqlite.query("SELECT count(*) AS c FROM knowledge_chunk").get() as { c: number };
        expect(chunkCountBefore.c).toBe(0);

        const first = initializeKnowledgeStartup({ dbInstance, sqliteClient: sqlite });
        expect(first.backfilledNoteCount).toBe(2);
        expect(first.resetReindexCount).toBe(0);

        const chunkRowList = sqlite
            .query("SELECT id, note_id, source_id, heading_path, content FROM knowledge_chunk ORDER BY note_id, chunk_index")
            .all() as { id: number; note_id: number; source_id: number; heading_path: string; content: string }[];
        expect(chunkRowList.length).toBeGreaterThanOrEqual(2);

        const ftsMatchList = sqlite
            .query("SELECT chunk_id, note_id FROM knowledge_chunk_fts WHERE knowledge_chunk_fts MATCH ?")
            .all('"SERVICES_INTEGRATION_TOKEN"') as { chunk_id: number; note_id: number }[];
        expect(ftsMatchList).toHaveLength(1);
        expect(ftsMatchList[0].note_id).toBe(noteOne.id);

        const legacyTable = sqlite
            .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_note_fts'")
            .get();
        expect(legacyTable).toBeNull();

        const second = initializeKnowledgeStartup({ dbInstance, sqliteClient: sqlite });
        expect(second.backfilledNoteCount).toBe(0);
        expect(second.resetReindexCount).toBe(0);

        const chunkCountAfter = sqlite.query("SELECT count(*) AS c FROM knowledge_chunk").get() as { c: number };
        expect(chunkCountAfter.c).toBe(chunkRowList.length);

        sqlite.close();
    });

    it("resets stale knowledge_engine reindexStatus running to failed with server restart message", () => {
        const { sqlite, dbInstance } = createLegacyTestDb();

        sqlite
            .query("INSERT INTO knowledge_engine (id, reindex_status, reindex_error) VALUES (1, 'running', NULL)")
            .run();

        const result = initializeKnowledgeStartup({ dbInstance, sqliteClient: sqlite });
        expect(result.backfilledNoteCount).toBe(0);
        expect(result.resetReindexCount).toBe(1);

        const row = sqlite
            .query("SELECT reindex_status, reindex_error FROM knowledge_engine WHERE id = 1")
            .get() as { reindex_status: string; reindex_error: string | null };
        expect(row.reindex_status).toBe("failed");
        expect(row.reindex_error?.toLowerCase()).toContain("server restart");

        sqlite.close();
    });
});
