import type Database from "bun:sqlite";
import { mkdir, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import { join, posix, resolve, sep } from "node:path";
import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import db, {
    ensureKnowledgeChunkFtsTable,
    eq,
    githubAppTable,
    githubInstallationTable,
    knowledgeSourceTable,
    type KnowledgeSource,
} from "@proval/db";
import type { KnowledgeSyncResultResponse } from "@proval/types";
import { getWorkspaceRoot } from "../git-provider/workspace.js";
import { decrypt } from "../util/encrypt.js";
import { log, logError } from "../util/log.js";
import { chunkMarkdownNote } from "./chunker.js";
import { enqueueSourceEmbedding } from "./embedding.service.js";
import {
    computeContentHash,
    extractNoteTitle,
    extractRawWikiLinkList,
    isExcludedDirectoryPath,
    matchesKnowledgePath,
    resolveWikiLinkPath,
} from "./markdown.js";

export type DiscoveredKnowledgeFile = {
    path: string;
    content: string;
};

type SyncDependencies = {
    dbInstance?: typeof db;
    sqliteClient?: Database;
    localRootAllowlist?: string | null;
    skipBackgroundEmbedding?: boolean;
    onHybridSyncComplete?: (sourceId: number) => void;
};

type ExistingNoteRow = {
    id: number;
    path: string;
    title: string;
    content_hash: string;
    link_list: string;
};

type PriorChunkRow = {
    content_hash: string;
    embedding: Uint8Array | null;
    embedding_model: string | null;
    embedding_dimension: number | null;
    embedding_config_hash: string | null;
};

const inFlightSyncMap = new Map<string, Promise<KnowledgeSyncResultResponse>>();

function isPathInsideRoot(candidateRealPath: string, rootRealPath: string): boolean {
    if (candidateRealPath === rootRealPath) return true;
    const prefix = rootRealPath.endsWith(sep) ? rootRealPath : `${rootRealPath}${sep}`;
    return candidateRealPath.startsWith(prefix);
}

async function runGitCommand(args: string[], options: { cwd?: string } = {}): Promise<{ stdout: string; stderr: string }> {
    const proc = Bun.spawn(args, {
        cwd: options.cwd,
        stdout: "pipe",
        stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) {
        const redactedArgs = args
            .map((arg) => (arg.startsWith("http.extraHeader=") ? "http.extraHeader=<redacted>" : arg))
            .join(" ");
        const redactedStderr = stderr.replace(/Authorization:\s*[^\s'"]+/gi, "Authorization: <redacted>");
        throw new Error(`Git command failed (${redactedArgs}): ${redactedStderr || stdout}`);
    }
    return { stdout, stderr };
}

export async function collectLocalDirectoryFileList(
    localPath: string,
    includePathList: string[],
    excludePathList: string[],
    extensionList: string[],
    localRootAllowlist: string | null = process.env.KNOWLEDGE_LOCAL_ROOT ?? null,
): Promise<DiscoveredKnowledgeFile[]> {
    const trimmedPath = localPath.trim();
    if (!trimmedPath) {
        throw new Error("Local directory path is required");
    }

    const rootRealPath = await realpath(resolve(trimmedPath));
    const rootStat = await stat(rootRealPath);
    if (!rootStat.isDirectory()) {
        throw new Error(`Local knowledge path is not a directory: ${trimmedPath}`);
    }

    if (localRootAllowlist && localRootAllowlist.trim()) {
        const allowedRootRealPath = await realpath(resolve(localRootAllowlist.trim()));
        if (!isPathInsideRoot(rootRealPath, allowedRootRealPath)) {
            throw new Error(`Local knowledge path is outside KNOWLEDGE_LOCAL_ROOT: ${trimmedPath}`);
        }
    }

    const fileList: DiscoveredKnowledgeFile[] = [];
    const visitedDirSet = new Set<string>([rootRealPath]);

    async function walk(currentDir: string, relativePrefix: string): Promise<void> {
        const entryList = await readdir(currentDir, { withFileTypes: true });
        for (const entry of entryList) {
            const entryPath = join(currentDir, entry.name);
            const relativePath = relativePrefix ? posix.join(relativePrefix, entry.name) : entry.name;

            if (entry.isSymbolicLink()) {
                let targetRealPath: string;
                try {
                    targetRealPath = await realpath(entryPath);
                } catch {
                    continue;
                }
                if (!isPathInsideRoot(targetRealPath, rootRealPath)) {
                    continue;
                }
                let targetStat;
                try {
                    targetStat = await stat(targetRealPath);
                } catch {
                    continue;
                }
                if (targetStat.isDirectory()) {
                    if (isExcludedDirectoryPath(relativePath, excludePathList)) continue;
                    if (visitedDirSet.has(targetRealPath)) continue;
                    visitedDirSet.add(targetRealPath);
                    await walk(targetRealPath, relativePath);
                } else if (targetStat.isFile()) {
                    if (!matchesKnowledgePath(relativePath, includePathList, excludePathList, extensionList)) continue;
                    const content = await readFile(targetRealPath, "utf8");
                    fileList.push({ path: relativePath, content });
                }
                continue;
            }

            if (entry.isDirectory()) {
                if (isExcludedDirectoryPath(relativePath, excludePathList)) continue;
                let dirRealPath: string;
                try {
                    dirRealPath = await realpath(entryPath);
                } catch {
                    continue;
                }
                if (!isPathInsideRoot(dirRealPath, rootRealPath) || visitedDirSet.has(dirRealPath)) continue;
                visitedDirSet.add(dirRealPath);
                await walk(dirRealPath, relativePath);
                continue;
            }

            if (entry.isFile()) {
                if (!matchesKnowledgePath(relativePath, includePathList, excludePathList, extensionList)) continue;
                const content = await readFile(entryPath, "utf8");
                fileList.push({ path: relativePath, content });
            }
        }
    }

    await walk(rootRealPath, "");
    fileList.sort((a, b) => a.path.localeCompare(b.path));
    return fileList;
}

async function resolveGitCloneCredential(
    source: KnowledgeSource,
    dbInstance: typeof db,
): Promise<{ url: string; authHeader: string }> {
    const provider = source.provider;
    const repositoryPath = source.repositoryPath?.trim().replace(/^\/+/, "").replace(/\.git$/i, "");
    if (!provider || !repositoryPath) {
        throw new Error("Git knowledge source requires provider and repositoryPath");
    }

    if (provider === "gitlab" || provider === "forgejo") {
        if (source.gitProviderAccessId == null) {
            throw new Error(`Knowledge source "${source.name}" is missing gitProviderAccessId`);
        }
        const { GitLabAccessService } = await import("../api/access/access.service.js");
        const accessService = new GitLabAccessService();
        const access = await accessService.findById(source.gitProviderAccessId);
        const token = await accessService.getAccessToken(source.gitProviderAccessId);
        const host = access.baseUrl.replace(/\/$/, "");
        const url = `${host}/${repositoryPath}.git`;
        const authHeader =
            provider === "gitlab"
                ? `Authorization: Basic ${Buffer.from(`oauth2:${token}`, "utf8").toString("base64")}`
                : `Authorization: token ${token}`;
        return { url, authHeader };
    }

    if (provider === "github") {
        if (source.githubInstallationId == null) {
            throw new Error(`Knowledge source "${source.name}" is missing githubInstallationId`);
        }
        const rowList = await dbInstance
            .select({
                app: githubAppTable,
                installation: githubInstallationTable,
            })
            .from(githubInstallationTable)
            .innerJoin(githubAppTable, eq(githubInstallationTable.appId, githubAppTable.id))
            .where(eq(githubInstallationTable.id, source.githubInstallationId))
            .limit(1);
        if (rowList.length === 0) {
            throw new Error("GitHub installation not found for knowledge source");
        }
        const { app, installation } = rowList[0];
        const githubApp = new App({
            appId: app.appId,
            privateKey: decrypt(app.privateKey),
            Octokit,
        });
        const octokit = await githubApp.getInstallationOctokit(installation.installationId);
        const auth = await octokit.auth({ type: "installation" });
        const token =
            typeof auth === "object" && auth !== null && "token" in auth && typeof auth.token === "string"
                ? auth.token
                : null;
        if (!token) {
            throw new Error("GitHub installation token is missing");
        }
        const basic = Buffer.from(`x-access-token:${token}`, "utf8").toString("base64");
        return {
            url: `https://github.com/${repositoryPath}.git`,
            authHeader: `Authorization: Basic ${basic}`,
        };
    }

    throw new Error(`Unsupported knowledge source provider: ${provider}`);
}

async function collectGitRepositoryFileList(
    source: KnowledgeSource,
    force: boolean,
    dbInstance: typeof db,
): Promise<{ unchanged: boolean; headSha: string | null; fileList: DiscoveredKnowledgeFile[] }> {
    const branch = source.branch.trim() || "main";
    const { url, authHeader } = await resolveGitCloneCredential(source, dbInstance);
    const ref = `refs/heads/${branch}`;

    let headSha: string | null = null;
    try {
        const remote = await runGitCommand(["git", "-c", `http.extraHeader=${authHeader}`, "ls-remote", url, ref]);
        const sha = remote.stdout.trim().split(/\s+/)[0] ?? "";
        if (/^[0-9a-f]{40}$/i.test(sha)) {
            headSha = sha;
        }
    } catch (error) {
        logError(`Failed to ls-remote knowledge source "${source.name}"`, error);
        throw error;
    }

    if (!force && headSha && source.lastSyncSha && headSha === source.lastSyncSha) {
        return { unchanged: true, headSha, fileList: [] };
    }

    const tempDir = join(getWorkspaceRoot(), `knowledge-${crypto.randomUUID()}`);
    await mkdir(tempDir, { recursive: true });
    try {
        await runGitCommand(["git", "init"], { cwd: tempDir });
        await runGitCommand(["git", "remote", "add", "origin", url], { cwd: tempDir });
        await runGitCommand(
            ["git", "-c", `http.extraHeader=${authHeader}`, "fetch", "--depth", "1", "origin", ref],
            { cwd: tempDir },
        );
        await runGitCommand(["git", "checkout", "--force", "FETCH_HEAD"], { cwd: tempDir });
        if (!headSha) {
            const rev = await runGitCommand(["git", "rev-parse", "HEAD"], { cwd: tempDir });
            const sha = rev.stdout.trim();
            if (/^[0-9a-f]{40}$/i.test(sha)) headSha = sha;
        }
        const fileList = await collectLocalDirectoryFileList(
            tempDir,
            source.includePathList,
            source.excludePathList,
            source.extensionList,
            null,
        );
        return { unchanged: false, headSha, fileList };
    } finally {
        await rm(tempDir, { recursive: true, force: true });
    }
}

async function runSyncKnowledgeSource(
    sourceId: number,
    options: { force?: boolean },
    deps: SyncDependencies,
): Promise<KnowledgeSyncResultResponse> {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    ensureKnowledgeChunkFtsTable(sqliteClient);

    const [source] = await dbInstance
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!source) {
        throw new Error(`Knowledge source not found: ${sourceId}`);
    }
    if (source.sourceType === "external_rag") {
        throw new Error(`External RAG knowledge source cannot be synced: ${sourceId}`);
    }

    await dbInstance
        .update(knowledgeSourceTable)
        .set({ lastSyncStatus: "syncing", lastSyncError: null })
        .where(eq(knowledgeSourceTable.id, sourceId));

    try {
        let headSha: string | null = null;
        let fileList: DiscoveredKnowledgeFile[] = [];

        if (source.sourceType === "local_directory") {
            fileList = await collectLocalDirectoryFileList(
                source.localPath ?? "",
                source.includePathList,
                source.excludePathList,
                source.extensionList,
                deps.localRootAllowlist === undefined ? (process.env.KNOWLEDGE_LOCAL_ROOT ?? null) : deps.localRootAllowlist,
            );
        } else {
            const collected = await collectGitRepositoryFileList(source, Boolean(options.force), dbInstance);
            headSha = collected.headSha;
            if (collected.unchanged) {
                await dbInstance
                    .update(knowledgeSourceTable)
                    .set({
                        lastSyncStatus: "completed",
                        lastSyncedAt: new Date(),
                        lastSyncSha: headSha,
                        lastSyncError: null,
                    })
                    .where(eq(knowledgeSourceTable.id, sourceId));
                return {
                    sourceId,
                    status: "completed",
                    unchanged: true,
                    headSha,
                    addedCount: 0,
                    updatedCount: 0,
                    removedCount: 0,
                    noteCount: source.noteCount,
                    error: null,
                };
            }
            fileList = collected.fileList;
        }

        const availablePathSet = new Set(fileList.map((file) => file.path));
        const preparedNoteList = fileList.map((file) => {
            const title = extractNoteTitle(file.path, file.content);
            const contentHash = computeContentHash(file.content);
            const rawLinkList = extractRawWikiLinkList(file.content);
            const resolvedLinkSet = new Set<string>();
            for (const rawLink of rawLinkList) {
                const resolved = resolveWikiLinkPath(file.path, rawLink, availablePathSet);
                if (resolved && resolved !== file.path) {
                    resolvedLinkSet.add(resolved);
                }
            }
            return {
                path: file.path,
                title,
                content: file.content,
                contentHash,
                linkListJson: JSON.stringify([...resolvedLinkSet]),
            };
        });

        let addedCount = 0;
        let updatedCount = 0;
        let removedCount = 0;
        const nowUnix = Math.floor(Date.now() / 1000);

        const applyIndex = sqliteClient.transaction(() => {
            const engineRow = sqliteClient
                .query("SELECT indexed_config_hash FROM knowledge_engine WHERE id = 1 LIMIT 1")
                .get() as { indexed_config_hash: string | null } | null;
            const activeConfigHash = engineRow?.indexed_config_hash ?? null;

            const existingRowList = sqliteClient
                .query(
                    "SELECT id, path, title, content_hash, link_list FROM knowledge_note WHERE source_id = ?",
                )
                .all(sourceId) as ExistingNoteRow[];
            const existingByPath = new Map(existingRowList.map((row) => [row.path, row]));

            const insertNoteStmt = sqliteClient.query(
                "INSERT INTO knowledge_note (source_id, path, title, content, content_hash, link_list, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
            );
            const updateNoteStmt = sqliteClient.query(
                "UPDATE knowledge_note SET title = ?, content = ?, content_hash = ?, link_list = ?, updated_at = ? WHERE id = ?",
            );
            const deleteNoteStmt = sqliteClient.query("DELETE FROM knowledge_note WHERE id = ?");
            const selectPriorChunkStmt = sqliteClient.query(
                "SELECT content_hash, embedding, embedding_model, embedding_dimension, embedding_config_hash FROM knowledge_chunk WHERE note_id = ?",
            );
            const deleteChunkByNoteIdStmt = sqliteClient.query("DELETE FROM knowledge_chunk WHERE note_id = ?");
            const deleteChunkFtsByNoteIdStmt = sqliteClient.query("DELETE FROM knowledge_chunk_fts WHERE note_id = ?");
            const insertChunkStmt = sqliteClient.query(
                `INSERT INTO knowledge_chunk (
                    note_id,
                    source_id,
                    chunk_index,
                    heading_path,
                    content,
                    content_hash,
                    embedding,
                    embedding_model,
                    embedding_dimension,
                    embedding_config_hash,
                    created_at,
                    updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                RETURNING id`,
            );
            const insertChunkFtsStmt = sqliteClient.query(
                "INSERT INTO knowledge_chunk_fts (chunk_id, note_id, source_id, title, heading_path, path, content) VALUES (?, ?, ?, ?, ?, ?, ?)",
            );

            const replaceNoteChunkList = (
                noteId: number,
                note: { path: string; title: string; content: string },
            ): void => {
                const reusableByHash = new Map<string, PriorChunkRow>();
                if (activeConfigHash !== null) {
                    const priorRowList = selectPriorChunkStmt.all(noteId) as PriorChunkRow[];
                    for (const prior of priorRowList) {
                        if (prior.embedding === null) continue;
                        if (prior.embedding_config_hash !== activeConfigHash) continue;
                        if (!reusableByHash.has(prior.content_hash)) {
                            reusableByHash.set(prior.content_hash, prior);
                        }
                    }
                }

                deleteChunkFtsByNoteIdStmt.run(noteId);
                deleteChunkByNoteIdStmt.run(noteId);

                const chunkDraftList = chunkMarkdownNote(note.path, note.title, note.content);
                for (const chunk of chunkDraftList) {
                    const prior = reusableByHash.get(chunk.contentHash);
                    const insertedChunk = insertChunkStmt.get(
                        noteId,
                        sourceId,
                        chunk.chunkIndex,
                        chunk.headingPath,
                        chunk.content,
                        chunk.contentHash,
                        prior?.embedding ?? null,
                        prior?.embedding_model ?? null,
                        prior?.embedding_dimension ?? null,
                        prior?.embedding_config_hash ?? null,
                        nowUnix,
                        nowUnix,
                    ) as { id: number };
                    insertChunkFtsStmt.run(
                        insertedChunk.id,
                        noteId,
                        sourceId,
                        note.title,
                        chunk.headingPath,
                        note.path,
                        chunk.content,
                    );
                }
            };

            for (const note of preparedNoteList) {
                const existing = existingByPath.get(note.path);
                if (!existing) {
                    const inserted = insertNoteStmt.get(
                        sourceId,
                        note.path,
                        note.title,
                        note.content,
                        note.contentHash,
                        note.linkListJson,
                        nowUnix,
                        nowUnix,
                    ) as { id: number };
                    replaceNoteChunkList(inserted.id, note);
                    addedCount += 1;
                    continue;
                }

                existingByPath.delete(note.path);
                const changed =
                    existing.content_hash !== note.contentHash ||
                    existing.link_list !== note.linkListJson ||
                    existing.title !== note.title;
                if (changed) {
                    updateNoteStmt.run(note.title, note.content, note.contentHash, note.linkListJson, nowUnix, existing.id);
                    replaceNoteChunkList(existing.id, note);
                    updatedCount += 1;
                }
            }

            for (const removed of existingByPath.values()) {
                deleteChunkFtsByNoteIdStmt.run(removed.id);
                deleteNoteStmt.run(removed.id);
                removedCount += 1;
            }
        });

        applyIndex();

        const noteCount = preparedNoteList.length;
        await dbInstance
            .update(knowledgeSourceTable)
            .set({
                lastSyncStatus: "completed",
                lastSyncedAt: new Date(),
                lastSyncSha: headSha,
                lastSyncError: null,
                noteCount,
            })
            .where(eq(knowledgeSourceTable.id, sourceId));

        log(
            `Synced knowledge source "${source.name}" (notes=${noteCount}, +${addedCount} ~${updatedCount} -${removedCount})`,
            "Knowledge",
        );

        if (!deps.skipBackgroundEmbedding) {
            const engineRow = sqliteClient
                .query("SELECT mode, indexed_config_hash FROM knowledge_engine WHERE id = 1 LIMIT 1")
                .get() as { mode: string; indexed_config_hash: string | null } | null;
            if (engineRow?.mode === "hybrid") {
                const missingRow = sqliteClient
                    .query(
                        `SELECT 1 AS found
                         FROM knowledge_chunk c
                         INNER JOIN knowledge_source s ON s.id = c.source_id
                         WHERE c.source_id = ?
                           AND s.enabled = 1
                           AND (
                               c.embedding IS NULL
                               OR c.embedding_config_hash IS NULL
                               OR ? IS NULL
                               OR c.embedding_config_hash != ?
                           )
                         LIMIT 1`,
                    )
                    .get(sourceId, engineRow.indexed_config_hash, engineRow.indexed_config_hash) as {
                    found: number;
                } | null;
                if (missingRow) {
                    if (deps.onHybridSyncComplete) {
                        deps.onHybridSyncComplete(sourceId);
                    } else {
                        enqueueSourceEmbedding(sourceId, { dbInstance, sqliteClient });
                    }
                }
            }
        }

        return {
            sourceId,
            status: "completed",
            unchanged: addedCount === 0 && updatedCount === 0 && removedCount === 0,
            headSha,
            addedCount,
            updatedCount,
            removedCount,
            noteCount,
            error: null,
        };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        logError(`Knowledge source sync failed (${source.name})`, error);
        await dbInstance
            .update(knowledgeSourceTable)
            .set({
                lastSyncStatus: "failed",
                lastSyncError: message,
            })
            .where(eq(knowledgeSourceTable.id, sourceId));
        return {
            sourceId,
            status: "failed",
            unchanged: false,
            headSha: null,
            addedCount: 0,
            updatedCount: 0,
            removedCount: 0,
            noteCount: source.noteCount,
            error: message,
        };
    }
}

export function syncKnowledgeSource(
    sourceId: number,
    options: { force?: boolean } = {},
    deps: SyncDependencies = {},
): Promise<KnowledgeSyncResultResponse> {
    const dbInstance = deps.dbInstance ?? db;
    const key = deps.sqliteClient ? `${sourceId}:${String(Boolean(options.force))}:custom` : `${sourceId}`;
    const existingPromise = inFlightSyncMap.get(key);
    if (existingPromise) {
        return existingPromise;
    }

    const promise = runSyncKnowledgeSource(sourceId, options, { ...deps, dbInstance }).finally(() => {
        inFlightSyncMap.delete(key);
    });
    inFlightSyncMap.set(key, promise);
    return promise;
}

export async function syncMatchingGitKnowledgeSourceList(
    repositoryPath: string,
    provider: string,
    branch: string,
    deps: SyncDependencies = {},
): Promise<void> {
    const dbInstance = deps.dbInstance ?? db;
    const targetPath = repositoryPath.trim().toLowerCase().replace(/^\/+/, "").replace(/\.git$/i, "");
    const targetBranch = branch.trim();
    if (!targetPath || !targetBranch) return;

    const sourceList = await dbInstance
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.enabled, true));

    for (const source of sourceList) {
        if (source.sourceType !== "git_repository") continue;
        if (source.provider !== provider) continue;
        const sourcePath = (source.repositoryPath ?? "").trim().toLowerCase().replace(/^\/+/, "").replace(/\.git$/i, "");
        if (sourcePath !== targetPath) continue;
        if ((source.branch.trim() || "main") !== targetBranch) continue;
        void syncKnowledgeSource(source.id, { force: false }, deps);
    }
}
