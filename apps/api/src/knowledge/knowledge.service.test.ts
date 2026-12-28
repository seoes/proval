import Database from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "@proval/db/schema";
import { drizzle, ensureKnowledgeFtsTable } from "@proval/db";
import {
    buildPrefetchedKnowledgeContext,
    extractKnowledgeQueryList,
    getKnowledgeNote,
    listKnowledgeNote,
    prefetchPullRequestKnowledge,
    searchKnowledge,
} from "./knowledge.service.js";
import { syncKnowledgeSource } from "./source-sync.service.js";

function createTestDb() {
    const sqlite = new Database(":memory:");
    sqlite.run("PRAGMA foreign_keys = ON");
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
    ensureKnowledgeFtsTable(sqlite);

    const dbInstance = drizzle({ client: sqlite, schema, casing: "snake_case" }) as unknown as typeof import("@proval/db").default;
    return { sqlite, dbInstance };
}

const tempDirList: string[] = [];

afterEach(async () => {
    while (tempDirList.length > 0) {
        const dir = tempDirList.pop();
        if (dir) await rm(dir, { recursive: true, force: true });
    }
});

async function makeFixtureDir() {
    const dir = await mkdtemp(join(tmpdir(), "proval-knowledge-"));
    tempDirList.push(dir);
    return dir;
}

describe("knowledge sync and fts5 query service", () => {
    it("indexes markdown incrementally, resolves wikilinks and backlinks, and removes deleted notes", async () => {
        const root = await makeFixtureDir();
        await mkdir(join(root, "obsidian", "project"), { recursive: true });
        await mkdir(join(root, "obsidian", "domains", "licenses", "reference"), { recursive: true });
        await mkdir(join(root, "obsidian", ".obsidian"), { recursive: true });

        await writeFile(
            join(root, "obsidian", "00-index.md"),
            "# Inicio\n\n- [[project/envio-de-email|Email]]\n- [[domains/licenses/reference/tokens|Tokens]]\n",
        );
        await writeFile(
            join(root, "obsidian", "project", "envio-de-email.md"),
            [
                "# Envio de e-mail com anexo recebido pela API",
                "",
                "Endpoint `POST /relatorio/enviar` aceita varios itens em `anexo`.",
                "Campo `anexo_caminho` registra o JSON.",
            ].join("\n"),
        );
        await writeFile(
            join(root, "obsidian", "domains", "licenses", "reference", "tokens.md"),
            "# Tokens\n\nSem montador, `licencaId` e obrigatorio.\n",
        );
        await writeFile(join(root, "obsidian", ".obsidian", "ignored.md"), "# Should be ignored\n");

        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "Services Wiki",
                sourceType: "local_directory",
                localPath: root,
                includePathList: ["obsidian/"],
                excludePathList: [".git", ".obsidian", "node_modules", "img"],
                extensionList: [".md"],
            })
            .returning();

        const first = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(first.status).toBe("completed");
        expect(first.addedCount).toBe(3);
        expect(first.noteCount).toBe(3);

        // Second sync with no changes skips re-indexing
        const second = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(second.unchanged).toBe(true);
        expect(second.addedCount).toBe(0);
        expect(second.updatedCount).toBe(0);

        // Update one note and delete another
        await writeFile(
            join(root, "obsidian", "project", "envio-de-email.md"),
            "# Envio de e-mail atualizado\n\nPOST /relatorio/enviar com limite 25 MiB e anexo_caminho.\n",
        );
        await rm(join(root, "obsidian", "domains", "licenses", "reference", "tokens.md"));

        const third = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(third.addedCount).toBe(0);
        // Both envio-de-email.md (content edit) and 00-index.md (resolved linkList updated after tokens.md deletion) change
        expect(third.updatedCount).toBe(2);
        expect(third.removedCount).toBe(1);
        expect(third.noteCount).toBe(2);

        const hits = searchKnowledge([source], "POST /relatorio/enviar", {}, { dbInstance, sqliteClient: sqlite });
        expect(hits).toHaveLength(1);
        expect(hits[0].path).toBe("obsidian/project/envio-de-email.md");

        const detail = getKnowledgeNote(
            [source],
            { path: "obsidian/project/envio-de-email.md", maxCharacterCount: 500 },
            { dbInstance, sqliteClient: sqlite },
        );
        expect(detail).not.toBeNull();
        expect(detail?.backlinkList).toEqual(["obsidian/00-index.md"]);

        const indexNote = getKnowledgeNote(
            [source],
            { path: "obsidian/00-index.md" },
            { dbInstance, sqliteClient: sqlite },
        );
        expect(indexNote?.linkList).toContain("obsidian/project/envio-de-email.md");

        const list = listKnowledgeNote([source], { prefix: "obsidian/project" }, { dbInstance, sqliteClient: sqlite });
        expect(list).toHaveLength(1);

        sqlite.close();
    });

    it("handles FTS5 special characters safely without throwing", async () => {
        const root = await makeFixtureDir();
        await writeFile(join(root, "api.md"), "# API\n\nPOST /relatorio/enviar licencaId anexo_caminho\n");
        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "API", sourceType: "local_directory", localPath: root })
            .returning();
        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const trickyQueryList = [
            'POST /relatorio/enviar "unclosed',
            "foo:bar (OR NOT *)",
            "licencaId*",
            '"""',
            "anexo_caminho",
            "   ",
        ];
        for (const query of trickyQueryList) {
            expect(() => searchKnowledge([source], query, {}, { dbInstance, sqliteClient: sqlite })).not.toThrow();
        }
        expect(searchKnowledge([source], "licencaId*", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
        expect(searchKnowledge([source], "anexo_caminho", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
        sqlite.close();
    });

    it("skips symlinks pointing outside the local source root", async () => {
        const root = await makeFixtureDir();
        const outside = await makeFixtureDir();
        await writeFile(join(root, "inside.md"), "# Inside\n\nSafe content.\n");
        await writeFile(join(outside, "secret.md"), "# Secret\n\nShould never be indexed.\n");
        await symlink(join(outside, "secret.md"), join(root, "escape.md"));

        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Safe", sourceType: "local_directory", localPath: root })
            .returning();
        const result = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(result.noteCount).toBe(1);
        expect(searchKnowledge([source], "Secret", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(0);
        sqlite.close();
    });

    it("preserves previously indexed notes when a sync fails", async () => {
        const root = await makeFixtureDir();
        await writeFile(join(root, "keep.md"), "# Keep\n\nMust survive failed sync.\n");
        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Resilient", sourceType: "local_directory", localPath: root })
            .returning();

        const ok = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(ok.noteCount).toBe(1);

        await rm(root, { recursive: true, force: true });
        const failed = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(failed.status).toBe("failed");
        expect(failed.error).toBeTruthy();

        const [after] = await dbInstance
            .select()
            .from(schema.knowledgeSourceTable)
            .where(schema.eq(schema.knowledgeSourceTable.id, source.id));
        expect(after.lastSyncStatus).toBe("failed");
        expect(after.lastSyncError).toBeTruthy();
        expect(searchKnowledge([source], "survive", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
        sqlite.close();
    });

    it("deduplicates concurrent sync calls for the same sourceId", async () => {
        const root = await makeFixtureDir();
        await writeFile(join(root, "concurrent.md"), "# Concurrent\n\nSingle FTS row.\n");
        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Concurrent", sourceType: "local_directory", localPath: root })
            .returning();

        const [a, b] = await Promise.all([
            syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null }),
            syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null }),
        ]);
        expect(a.status).toBe("completed");
        expect(b.status).toBe("completed");
        const ftsCount = sqlite.query("SELECT count(*) AS c FROM knowledge_note_fts WHERE source_id = ?").get(source.id) as { c: number };
        expect(ftsCount.c).toBe(1);
        sqlite.close();
    });

    it("extracts high-signal queries and pre-fetches token and endpoint notes for PR reviews", async () => {
        const root = await makeFixtureDir();
        await mkdir(join(root, "obsidian", "project"), { recursive: true });
        await writeFile(
            join(root, "obsidian", "project", "envio-de-email.md"),
            "# Envio de e-mail\n\nEndpoint POST /relatorio/enviar recebe anexos.\n",
        );
        await writeFile(
            join(root, "obsidian", "project", "auth.md"),
            "# Autenticacao\n\nUsa SERVICES_INTEGRATION_TOKEN via Authorization Bearer.\n",
        );
        await writeFile(join(root, "obsidian", "project", "unrelated.md"), "# Outra coisa\n\nNada relacionado.\n");

        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Company", sourceType: "local_directory", localPath: root })
            .returning();
        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const prInput = {
            title: "Add integration token to email sender",
            description: "Sends bearer token to Services",
            pathList: ["flexonline/flex/online/cademail.php", ".env.example"],
            diffTextList: ["+$integrationToken = trim((string) qa_env('SERVICES_INTEGRATION_TOKEN', ''));"],
            fileExcerptList: ["$url = 'https://services.qualyagro.com.br/relatorio/enviar';"],
        };
        const queryList = extractKnowledgeQueryList(prInput);
        expect(queryList).toContain("SERVICES_INTEGRATION_TOKEN");
        expect(queryList).toContain("/relatorio/enviar");

        const hitList = prefetchPullRequestKnowledge([source], prInput, {
            maxHitCount: 6,
            dbInstance,
            sqliteClient: sqlite,
        });
        const hitPathList = hitList.map((h) => h.path);
        expect(hitPathList).toContain("obsidian/project/auth.md");
        expect(hitPathList).toContain("obsidian/project/envio-de-email.md");
        expect(hitPathList).not.toContain("obsidian/project/unrelated.md");

        const formatted = buildPrefetchedKnowledgeContext(hitList);
        expect(formatted).toContain("# Pre-fetched company knowledge hits");
        expect(formatted).toContain("get_knowledge_note");
        sqlite.close();
    });
});
