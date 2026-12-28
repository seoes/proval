import Database from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as schema from "@proval/db/schema";
import { drizzle, ensureKnowledgeChunkFtsTable } from "@proval/db";
import {
    buildCompactSemanticQuery,
    buildPrefetchedKnowledgeContext,
    extractKnowledgeQueryList,
    getKnowledgeNote,
    listKnowledgeNote,
    prefetchPullRequestKnowledge,
    searchKnowledge,
} from "./knowledge.service.js";
import {
    clearQueryEmbeddingCache,
    computeEmbeddingConfigHash,
    normalizeEmbeddingVector,
    serializeEmbeddingVector,
} from "./embedding.service.js";
import { syncKnowledgeSource } from "./source-sync.service.js";

function createTestDb() {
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
    return { sqlite, dbInstance };
}

const tempDirList: string[] = [];

afterEach(async () => {
    clearQueryEmbeddingCache();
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

        const hits = await searchKnowledge([source], "POST /relatorio/enviar", {}, { dbInstance, sqliteClient: sqlite });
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
            await expect(searchKnowledge([source], query, {}, { dbInstance, sqliteClient: sqlite })).resolves.toBeDefined();
        }
        expect(await searchKnowledge([source], "licencaId*", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
        expect(await searchKnowledge([source], "anexo_caminho", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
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
        expect(await searchKnowledge([source], "Secret", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(0);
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
        expect(await searchKnowledge([source], "survive", {}, { dbInstance, sqliteClient: sqlite })).toHaveLength(1);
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
        const ftsCount = sqlite.query("SELECT count(*) AS c FROM knowledge_chunk_fts WHERE source_id = ?").get(source.id) as { c: number };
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

        const hitList = await prefetchPullRequestKnowledge([source], prInput, {
            maxHitCount: 6,
            dbInstance,
            sqliteClient: sqlite,
        });
        const hitPathList = hitList.map((h) => h.path);
        expect(hitPathList).toContain("obsidian/project/auth.md");
        expect(hitPathList).toContain("obsidian/project/envio-de-email.md");
        expect(hitPathList).not.toContain("obsidian/project/unrelated.md");

        const formatted = buildPrefetchedKnowledgeContext(hitList);
        expect(formatted).toContain("# Pre-fetched company knowledge context");
        expect(formatted).toContain("SERVICES_INTEGRATION_TOKEN");
        expect(formatted).toContain("get_knowledge_note");
        expect(formatted.length).toBeLessThanOrEqual(7000);
        sqlite.close();
    });

    it("reuses existing chunk embeddings on unchanged sections when another section in the same note is edited", async () => {
        const root = await makeFixtureDir();
        const sectionOne = [
            "# Section One",
            "",
            "This first section documents the immutable authentication contract shared across internal services.",
            "Every request must carry a validated bearer token in the Authorization header over HTTPS connections.",
            "Missing credentials trigger an HTTP 401 response once enforcement mode is activated in production.",
        ].join("\n");
        const sectionTwoOriginal = [
            "## Section Two",
            "",
            "This second section explains the legacy email upload payload using attachment_path_old for files.",
            "Clients upload multipart payloads with a ten megabyte limit before asynchronous dispatch starts.",
            "Workers validate the MIME type and store audit records inside the reporting queue database.",
        ].join("\n");
        const sectionTwoUpdated = [
            "## Section Two",
            "",
            "This second section explains the revised email upload payload using attachment_path_new for files.",
            "Clients upload multipart payloads with a twenty five megabyte limit before asynchronous dispatch starts.",
            "Workers validate the MIME type and store audit records inside the reporting queue database.",
        ].join("\n");

        await writeFile(join(root, "contract.md"), `${sectionOne}\n\n${sectionTwoOriginal}\n`);

        const { sqlite, dbInstance } = createTestDb();
        sqlite
            .query("INSERT INTO knowledge_engine (id, indexed_config_hash) VALUES (1, ?)")
            .run("embed-cfg-v1");

        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Contracts", sourceType: "local_directory", localPath: root })
            .returning();

        const first = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(first.addedCount).toBe(1);

        const initialChunkList = sqlite
            .query("SELECT id, chunk_index, content_hash FROM knowledge_chunk WHERE source_id = ? ORDER BY chunk_index ASC")
            .all(source.id) as { id: number; chunk_index: number; content_hash: string }[];
        expect(initialChunkList).toHaveLength(2);

        const dummyBlob = new Uint8Array([1, 2, 3, 4]);
        const otherBlob = new Uint8Array([9, 8, 7, 6]);
        sqlite
            .query(
                "UPDATE knowledge_chunk SET embedding = ?, embedding_model = ?, embedding_dimension = ?, embedding_config_hash = ? WHERE id = ?",
            )
            .run(dummyBlob, "test-model", 1, "embed-cfg-v1", initialChunkList[0].id);
        sqlite
            .query(
                "UPDATE knowledge_chunk SET embedding = ?, embedding_model = ?, embedding_dimension = ?, embedding_config_hash = ? WHERE id = ?",
            )
            .run(otherBlob, "test-model", 1, "embed-cfg-v1", initialChunkList[1].id);

        await writeFile(join(root, "contract.md"), `${sectionOne}\n\n${sectionTwoUpdated}\n`);

        const second = await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        expect(second.updatedCount).toBe(1);

        const updatedChunkList = sqlite
            .query(
                "SELECT chunk_index, embedding, embedding_model, embedding_dimension, embedding_config_hash FROM knowledge_chunk WHERE source_id = ? ORDER BY chunk_index ASC",
            )
            .all(source.id) as {
            chunk_index: number;
            embedding: Uint8Array | null;
            embedding_model: string | null;
            embedding_dimension: number | null;
            embedding_config_hash: string | null;
        }[];
        expect(updatedChunkList).toHaveLength(2);
        expect(Array.from(updatedChunkList[0].embedding ?? [])).toEqual([1, 2, 3, 4]);
        expect(updatedChunkList[0].embedding_model).toBe("test-model");
        expect(updatedChunkList[0].embedding_dimension).toBe(1);
        expect(updatedChunkList[0].embedding_config_hash).toBe("embed-cfg-v1");

        expect(updatedChunkList[1].embedding).toBeNull();
        expect(updatedChunkList[1].embedding_model).toBeNull();
        expect(updatedChunkList[1].embedding_dimension).toBeNull();
        expect(updatedChunkList[1].embedding_config_hash).toBeNull();

        const newHitList = await searchKnowledge([source], "attachment_path_new", {}, { dbInstance, sqliteClient: sqlite });
        expect(newHitList).toHaveLength(1);
        expect(newHitList[0].matchType).toBe("fts");
        expect(newHitList[0].url).toBeNull();
        expect(newHitList[0].chunkId).not.toBeNull();

        const oldHitList = await searchKnowledge([source], "attachment_path_old", {}, { dbInstance, sqliteClient: sqlite });
        expect(oldHitList).toHaveLength(0);

        sqlite.close();
    });

    it("does not carry over chunk embeddings when knowledge_engine row is missing and rejects external_rag sync", async () => {
        const root = await makeFixtureDir();
        const sectionOne = [
            "# Section One",
            "",
            "This first section documents the immutable authentication contract shared across internal services.",
            "Every request must carry a validated bearer token in the Authorization header over HTTPS connections.",
            "Missing credentials trigger an HTTP 401 response once enforcement mode is activated in production.",
        ].join("\n");
        const sectionTwoOriginal = [
            "## Section Two",
            "",
            "This second section explains the legacy email upload payload using alpha_field_one for files.",
            "Clients upload multipart payloads with a ten megabyte limit before asynchronous dispatch starts.",
            "Workers validate the MIME type and store audit records inside the reporting queue database.",
        ].join("\n");
        const sectionTwoUpdated = [
            "## Section Two",
            "",
            "This second section explains the revised email upload payload using beta_field_two for files.",
            "Clients upload multipart payloads with a twenty megabyte limit before asynchronous dispatch starts.",
            "Workers validate the MIME type and store audit records inside the reporting queue database.",
        ].join("\n");

        await writeFile(join(root, "contract.md"), `${sectionOne}\n\n${sectionTwoOriginal}\n`);

        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "NoEngine", sourceType: "local_directory", localPath: root })
            .returning();

        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });
        const chunkList = sqlite
            .query("SELECT id FROM knowledge_chunk WHERE source_id = ? ORDER BY chunk_index ASC")
            .all(source.id) as { id: number }[];
        expect(chunkList).toHaveLength(2);
        sqlite
            .query(
                "UPDATE knowledge_chunk SET embedding = ?, embedding_model = ?, embedding_dimension = ?, embedding_config_hash = ? WHERE id = ?",
            )
            .run(new Uint8Array([5, 6, 7, 8]), "test-model", 1, "embed-cfg-v1", chunkList[0].id);

        await writeFile(join(root, "contract.md"), `${sectionOne}\n\n${sectionTwoUpdated}\n`);
        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const afterChunkList = sqlite
            .query("SELECT embedding FROM knowledge_chunk WHERE source_id = ? ORDER BY chunk_index ASC")
            .all(source.id) as { embedding: Uint8Array | null }[];
        expect(afterChunkList).toHaveLength(2);
        expect(afterChunkList[0].embedding).toBeNull();
        expect(afterChunkList[1].embedding).toBeNull();

        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "External RAG",
                sourceType: "external_rag",
                externalRagUrl: "https://example.invalid/search",
            })
            .returning();
        await expect(
            syncKnowledgeSource(externalSource.id, {}, { dbInstance, sqliteClient: sqlite }),
        ).rejects.toThrow();

        sqlite.close();
    });

    it("prefetchPullRequestKnowledge routes regex queries to FTS5 only, fires at most 1 semantic/external query capped at 600 chars, and enforces 5 chunk / 7000 char balanced budget", async () => {
        const root = await makeFixtureDir();
        // ~1,900 chars per internal chunk so 3 exact chunks would starve semantic slots without fair reservation
        const pad = "Detailed contract specification clause. ".repeat(48);
        await writeFile(join(root, "env-one.md"), `# Env One\n\nUses SERVICE_TOKEN_ONE here.\n\n${pad}\n`);
        await writeFile(join(root, "env-two.md"), `# Env Two\n\nUses SERVICE_TOKEN_TWO here.\n\n${pad}\n`);
        await writeFile(join(root, "env-three.md"), `# Env Three\n\nUses SERVICE_TOKEN_THREE here.\n\n${pad}\n`);
        await writeFile(join(root, "env-four.md"), `# Env Four\n\nUses SERVICE_TOKEN_FOUR here.\n\n${pad}\n`);
        await writeFile(join(root, "semantic-only.md"), `# Semantic Guide\n\nConceptual rotation rollout documentation.\n\n${pad}\n`);

        const { sqlite, dbInstance } = createTestDb();
        const baseUrl = "https://embed.example.test/v1";
        const model = "embed-test";
        const configHash = computeEmbeddingConfigHash(baseUrl, model);
        sqlite
            .query(
                `INSERT INTO knowledge_engine (
                    id, mode, connection_type, custom_base_url, embedding_model,
                    embedding_dimension, indexed_model, indexed_dimension, indexed_config_hash
                ) VALUES (1, 'hybrid', 'custom', ?, ?, 4, ?, 4, ?)`,
            )
            .run(baseUrl, model, model, configHash);

        const [internalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Internal", sourceType: "local_directory", localPath: root })
            .returning();
        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "External Docs",
                sourceType: "external_rag",
                externalRagUrl: "https://rag.example.test/query",
                externalRagAuthType: "none",
            })
            .returning();

        await syncKnowledgeSource(internalSource.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const semanticChunkRow = sqlite
            .query(
                `SELECT c.id FROM knowledge_chunk c
                 INNER JOIN knowledge_note n ON n.id = c.note_id
                 WHERE n.path = 'semantic-only.md' LIMIT 1`,
            )
            .get() as { id: number };
        sqlite
            .query(
                `UPDATE knowledge_chunk
                 SET embedding = ?, embedding_model = ?, embedding_dimension = ?, embedding_config_hash = ?
                 WHERE id = ?`,
            )
            .run(
                serializeEmbeddingVector(normalizeEmbeddingVector([1, 0, 0, 0])),
                model,
                4,
                configHash,
                semanticChunkRow.id,
            );

        let embedCallCount = 0;
        let lastEmbedInput = "";
        let externalCallCount = 0;
        let lastExternalQuery = "";
        const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
            externalCallCount += 1;
            const payload = JSON.parse(String(init?.body ?? "{}")) as { query: string };
            lastExternalQuery = payload.query;
            return new Response(
                JSON.stringify({
                    results: [
                        {
                            title: "External Contract",
                            path: "wiki/external-contract.md",
                            headingPath: "Rollout",
                            content: "External semantic chunk. ".repeat(140),
                            score: 0.9,
                            url: "https://wiki.example.test/external-contract",
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            );
        }) as unknown as typeof fetch;

        const prInput = {
            title: "Rotate service tokens and update email endpoint",
            description: "Long description context. ".repeat(80),
            pathList: ["src/auth/token.ts", "src/mail/sender.ts"],
            diffTextList: [
                "+SERVICE_TOKEN_ONE",
                "+SERVICE_TOKEN_TWO",
                "+SERVICE_TOKEN_THREE",
                "+SERVICE_TOKEN_FOUR",
                "+const url = '/api/v2/mail/dispatch';",
                "+token de integração",
            ],
        };

        const exactQueryList = extractKnowledgeQueryList(prInput);
        expect(exactQueryList).not.toContain("token de integração");
        expect(exactQueryList).not.toContain("token de integracao");

        const compactQuery = buildCompactSemanticQuery(prInput, exactQueryList);
        expect(compactQuery.length).toBeGreaterThan(0);
        expect(compactQuery.length).toBeLessThanOrEqual(600);
        expect(compactQuery).toContain("SERVICE_TOKEN_ONE");
        expect(compactQuery).toContain("/api/v2/mail/dispatch");

        const hitList = await prefetchPullRequestKnowledge([internalSource, externalSource], prInput, {
            maxHitCount: 6,
            repositoryPath: "acme/service",
            workflow: "pr_review",
            dbInstance,
            sqliteClient: sqlite,
            retryDelayBaseMs: 0,
            fetchImpl: mockFetch,
            embedBatchClient: async (inputList) => {
                embedCallCount += 1;
                lastEmbedInput = inputList[0] ?? "";
                return [[1, 0, 0, 0]];
            },
        });

        expect(embedCallCount).toBe(1);
        expect(lastEmbedInput.length).toBeLessThanOrEqual(600);
        expect(externalCallCount).toBe(1);
        expect(lastExternalQuery.length).toBeLessThanOrEqual(600);
        expect(lastExternalQuery).toContain("SERVICE_TOKEN_ONE");
        expect(lastExternalQuery).toContain("/api/v2/mail/dispatch");

        expect(hitList).toHaveLength(5);
        const exactCount = hitList.filter((hit) => hit.matchType === "fts").length;
        const semanticOrExternalCount = hitList.filter(
            (hit) => hit.matchType === "vector" || hit.matchType === "external",
        ).length;
        expect(exactCount).toBe(3);
        expect(semanticOrExternalCount).toBe(2);

        const formatted = buildPrefetchedKnowledgeContext(hitList);
        expect(formatted).toContain("# Pre-fetched company knowledge context");
        expect(formatted).toContain("Rollout");
        expect(formatted.length).toBeLessThanOrEqual(7000);

        sqlite.close();
    });

    it("prefetchPullRequestKnowledge preserves distinct external RAG chunks that share the same path and empty headingPath", async () => {
        const { sqlite, dbInstance } = createTestDb();
        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "External Docs",
                sourceType: "external_rag",
                externalRagUrl: "https://rag.example.test/query",
                externalRagAuthType: "none",
            })
            .returning();

        const sharedPrefix = "Shared contract introduction covering authentication behavior for ";
        const mockFetch = (async () =>
            new Response(
                JSON.stringify({
                    results: [
                        {
                            title: "API Spec",
                            path: "wiki/api-spec.md",
                            headingPath: "",
                            content: `${sharedPrefix}first endpoint branch with status 401 handling.`,
                            score: 0.95,
                        },
                        {
                            title: "API Spec",
                            path: "wiki/api-spec.md",
                            headingPath: "",
                            content: `${sharedPrefix}second endpoint branch with rate limit retry logic.`,
                            score: 0.9,
                        },
                    ],
                }),
                { status: 200, headers: { "Content-Type": "application/json" } },
            )) as unknown as typeof fetch;

        const hitList = await prefetchPullRequestKnowledge(
            [externalSource],
            {
                title: "Update API auth and rate limits",
                pathList: ["src/api.ts"],
            },
            {
                dbInstance,
                sqliteClient: sqlite,
                fetchImpl: mockFetch,
            },
        );

        expect(hitList).toHaveLength(2);
        expect(hitList[0].content).toContain("first endpoint branch");
        expect(hitList[1].content).toContain("second endpoint branch");
        sqlite.close();
    });

    it("getKnowledgeNote filters by optional heading parameter and returns matching chunk sections cleanly", async () => {
        const root = await makeFixtureDir();
        const longAuth = "Auth contract rule describing bearer validation and expiry checks. ".repeat(6);
        const longRotation = "Rotation schedule explains dual key grace periods for deployments. ".repeat(6);
        const longBilling = "Billing webhook invoice aggregation logic for enterprise tenants. ".repeat(6);
        await writeFile(
            join(root, "guide.md"),
            [
                "# Guide",
                "",
                "See [[other|Other Note]] for details.",
                "",
                "## Auth",
                "",
                longAuth,
                "",
                "### Token Rotation",
                "",
                longRotation,
                "",
                "## Billing",
                "",
                longBilling,
            ].join("\n"),
        );
        await writeFile(join(root, "other.md"), "# Other Note\n\nLinked target.\n");

        const { sqlite, dbInstance } = createTestDb();
        const [source] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Guide", sourceType: "local_directory", localPath: root })
            .returning();
        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "Remote",
                sourceType: "external_rag",
                externalRagUrl: "https://remote.example.test/search",
            })
            .returning();

        await syncKnowledgeSource(source.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const filtered = getKnowledgeNote(
            [source, externalSource],
            { path: "guide.md", heading: "auth" },
            { dbInstance, sqliteClient: sqlite },
        );
        expect(filtered).not.toBeNull();
        expect(filtered?.content).toContain("Auth contract rule");
        expect(filtered?.content).toContain("Rotation schedule");
        expect(filtered?.content).not.toContain("Billing webhook");
        expect(filtered?.linkList).toContain("other.md");

        const missingHeading = getKnowledgeNote(
            [source],
            { path: "guide.md", heading: "nonexistent-heading" },
            { dbInstance, sqliteClient: sqlite },
        );
        expect(missingHeading).not.toBeNull();
        expect(missingHeading?.content).toBe("");

        expect(
            getKnowledgeNote([externalSource], { path: "guide.md" }, { dbInstance, sqliteClient: sqlite }),
        ).toBeNull();

        sqlite.close();
    });

    it("listKnowledgeNote ignores external_rag sources", async () => {
        const root = await makeFixtureDir();
        await writeFile(join(root, "internal.md"), "# Internal\n\nIndexed note.\n");

        const { sqlite, dbInstance } = createTestDb();
        const [internalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({ name: "Local Docs", sourceType: "local_directory", localPath: root })
            .returning();
        const [externalSource] = await dbInstance
            .insert(schema.knowledgeSourceTable)
            .values({
                name: "External RAG",
                sourceType: "external_rag",
                externalRagUrl: "https://remote.example.test/search",
            })
            .returning();

        await syncKnowledgeSource(internalSource.id, {}, { dbInstance, sqliteClient: sqlite, localRootAllowlist: null });

        const listed = listKnowledgeNote([internalSource, externalSource], {}, { dbInstance, sqliteClient: sqlite });
        expect(listed).toHaveLength(1);
        expect(listed[0].path).toBe("internal.md");
        expect(listKnowledgeNote([externalSource], {}, { dbInstance, sqliteClient: sqlite })).toEqual([]);

        sqlite.close();
    });
});
