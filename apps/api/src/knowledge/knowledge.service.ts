import { createHash } from "node:crypto";
import type Database from "bun:sqlite";
import db, {
    and,
    eq,
    knowledgeNoteTable,
    knowledgeSourceTable,
    repositoryKnowledgeSourceTable,
    repositoryTable,
    type KnowledgeSource,
} from "@proval/db";
import type {
    KnowledgeNoteDetailResponse,
    KnowledgeNoteSummaryResponse,
    KnowledgeSearchResultResponse,
    KnowledgeWorkflow,
} from "@proval/types";
import { getOrCreateKnowledgeEngine, type EmbeddingBatchClient } from "./embedding.service.js";
import {
    buildFtsQuery,
    filterSourceByName,
    mergeRankedHitList,
    parseLinkList,
    retrieveKnowledge,
    type RetrieveKnowledgeOption,
    type RetrieverDeps,
} from "./retriever.js";

export { buildFtsQuery };

export type ResolvedKnowledgeContext = {
    sourceList: KnowledgeSource[];
    maxSearchResultCount: number | null;
    maxNoteCharacterCount: number | null;
    repositoryPath: string | null;
    workflow: KnowledgeWorkflow;
};

type QueryDeps = {
    dbInstance?: typeof db;
    sqliteClient?: Database;
};

export type PrefetchOption = {
    maxHitCount?: number;
    maxCharCount?: number;
    repositoryPath?: string | null;
    workflow?: KnowledgeWorkflow;
    dbInstance?: typeof db;
    sqliteClient?: Database;
    embedBatchClient?: EmbeddingBatchClient;
    retryDelayBaseMs?: number;
    fetchImpl?: typeof fetch;
};

const PREFETCH_MAX_CHUNK_COUNT = 5;
const PREFETCH_MAX_CHAR_COUNT = 7000;
const PREFETCH_EXACT_SLOT_TARGET = 3;
const PREFETCH_MIN_CONTENT_CHAR = 120;
const SEMANTIC_QUERY_MAX_CHAR = 600;
const PREFETCH_HEADER = [
    "# Pre-fetched company knowledge context",
    "Signet pre-searched the company knowledge base using identifiers and context from this pull request.",
].join("\n");
const PREFETCH_FOOTER =
    "Verify every branch of the diff against these pre-fetched chunks. Call `get_knowledge_note` or `search_knowledge` when full note context or linked notes in `linkList` are needed.";

function isWorkflowEnabledForSource(source: KnowledgeSource, workflow: KnowledgeWorkflow): boolean {
    if (!source.enabled) return false;
    if (workflow === "pr_review") return source.enabledForPrReview;
    if (workflow === "issue_open") return source.enabledForIssueOpen;
    return source.enabledForReply;
}

export async function resolveRepositoryKnowledgeSourceList(
    repositoryId: number,
    workflow: KnowledgeWorkflow,
    deps: QueryDeps = {},
): Promise<ResolvedKnowledgeContext> {
    const dbInstance = deps.dbInstance ?? db;
    const [repository] = await dbInstance
        .select({
            path: repositoryTable.path,
            knowledgeEnabled: repositoryTable.knowledgeEnabled,
            knowledgeSelectionMode: repositoryTable.knowledgeSelectionMode,
            knowledgeMaxSearchResultCount: repositoryTable.knowledgeMaxSearchResultCount,
            knowledgeMaxNoteCharacterCount: repositoryTable.knowledgeMaxNoteCharacterCount,
        })
        .from(repositoryTable)
        .where(eq(repositoryTable.id, repositoryId))
        .limit(1);

    if (!repository || !repository.knowledgeEnabled) {
        return {
            sourceList: [],
            maxSearchResultCount: null,
            maxNoteCharacterCount: null,
            repositoryPath: repository?.path ?? null,
            workflow,
        };
    }

    let sourceList: KnowledgeSource[] = [];
    if (repository.knowledgeSelectionMode === "selected") {
        const rowList = await dbInstance
            .select({ source: knowledgeSourceTable })
            .from(repositoryKnowledgeSourceTable)
            .innerJoin(knowledgeSourceTable, eq(repositoryKnowledgeSourceTable.sourceId, knowledgeSourceTable.id))
            .where(eq(repositoryKnowledgeSourceTable.repositoryId, repositoryId));
        sourceList = rowList.map((row) => row.source);
    } else {
        sourceList = await dbInstance
            .select()
            .from(knowledgeSourceTable)
            .where(and(eq(knowledgeSourceTable.enabled, true), eq(knowledgeSourceTable.isGlobalDefault, true)));
    }

    const filteredList = sourceList.filter((source) => isWorkflowEnabledForSource(source, workflow));
    return {
        sourceList: filteredList,
        maxSearchResultCount: repository.knowledgeMaxSearchResultCount ?? null,
        maxNoteCharacterCount: repository.knowledgeMaxNoteCharacterCount ?? null,
        repositoryPath: repository.path,
        workflow,
    };
}

export async function searchKnowledge(
    sourceList: KnowledgeSource[],
    query: string,
    options: RetrieveKnowledgeOption = {},
    deps: RetrieverDeps = {},
): Promise<KnowledgeSearchResultResponse[]> {
    return retrieveKnowledge(sourceList, query, options, deps);
}

function normalizeLookupPath(rawPath: string): string {
    return rawPath.replace(/\\/g, "/").trim().replace(/^\.\//, "").replace(/^\/+/, "");
}

type NoteRow = {
    id: number;
    source_id: number;
    path: string;
    title: string;
    content: string;
    link_list: string;
};

type NoteChunkRow = {
    heading_path: string;
    content: string;
};

export function getKnowledgeNote(
    sourceList: KnowledgeSource[],
    ref: { sourceName?: string; path: string; heading?: string; maxCharacterCount?: number },
    deps: QueryDeps = {},
): KnowledgeNoteDetailResponse | null {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;

    const activeSourceList = filterSourceByName(sourceList, ref.sourceName).filter(
        (source) => source.sourceType !== "external_rag",
    );
    if (activeSourceList.length === 0) return null;

    const normalized = normalizeLookupPath(ref.path);
    if (!normalized) return null;

    const candidatePathList = normalized.toLowerCase().endsWith(".md") ? [normalized] : [normalized, `${normalized}.md`];
    const sourceIdList = activeSourceList.map((source) => source.id);
    const sourceById = new Map(activeSourceList.map((source) => [source.id, source]));
    const sourcePlaceholders = sourceIdList.map(() => "?").join(", ");
    const pathPlaceholders = candidatePathList.map(() => "?").join(", ");

    let noteRow = sqliteClient
        .query(
            `SELECT id, source_id, path, title, content, link_list
             FROM knowledge_note
             WHERE source_id IN (${sourcePlaceholders})
               AND lower(path) IN (${pathPlaceholders})
             LIMIT 1`,
        )
        .get(...sourceIdList, ...candidatePathList.map((p) => p.toLowerCase())) as NoteRow | null;

    if (!noteRow) {
        const lowerSuffix = `%/${candidatePathList[candidatePathList.length - 1].toLowerCase()}`;
        const suffixRowList = sqliteClient
            .query(
                `SELECT id, source_id, path, title, content, link_list
                 FROM knowledge_note
                 WHERE source_id IN (${sourcePlaceholders})
                   AND lower(path) LIKE ?
                 LIMIT 2`,
            )
            .all(...sourceIdList, lowerSuffix) as NoteRow[];
        if (suffixRowList.length === 1) {
            noteRow = suffixRowList[0];
        }
    }

    if (!noteRow) return null;

    let rawContent = noteRow.content;
    const headingFilter = ref.heading?.trim().toLowerCase() ?? "";
    if (headingFilter) {
        const chunkRowList = sqliteClient
            .query(
                `SELECT heading_path, content
                 FROM knowledge_chunk
                 WHERE note_id = ?
                 ORDER BY chunk_index ASC`,
            )
            .all(noteRow.id) as NoteChunkRow[];
        rawContent = chunkRowList
            .filter((chunk) => chunk.heading_path.toLowerCase().includes(headingFilter))
            .map((chunk) => chunk.content)
            .join("\n\n");
    }

    const source = sourceById.get(noteRow.source_id);
    const maxCharCount = Math.max(500, ref.maxCharacterCount ?? source?.maxNoteCharacterCount ?? 12000);
    const truncated = rawContent.length > maxCharCount;
    const content = truncated
        ? `${rawContent.slice(0, maxCharCount)}\n\n... (truncated at ${maxCharCount} characters)`
        : rawContent;

    const linkList = parseLinkList(noteRow.link_list);

    const siblingRowList = sqliteClient
        .query("SELECT path, link_list FROM knowledge_note WHERE source_id = ? AND id != ?")
        .all(noteRow.source_id, noteRow.id) as { path: string; link_list: string }[];
    const backlinkList: string[] = [];
    for (const sibling of siblingRowList) {
        const siblingLinkList = parseLinkList(sibling.link_list);
        if (siblingLinkList.includes(noteRow.path)) {
            backlinkList.push(sibling.path);
        }
    }
    backlinkList.sort((a, b) => a.localeCompare(b));

    return {
        noteId: noteRow.id,
        sourceId: noteRow.source_id,
        sourceName: source?.name ?? "",
        path: noteRow.path,
        title: noteRow.title,
        content,
        truncated,
        linkList,
        backlinkList,
    };
}

export function listKnowledgeNote(
    sourceList: KnowledgeSource[],
    options: { sourceName?: string; prefix?: string } = {},
    deps: QueryDeps = {},
): KnowledgeNoteSummaryResponse[] {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;

    const activeSourceList = filterSourceByName(sourceList, options.sourceName).filter(
        (source) => source.sourceType !== "external_rag",
    );
    if (activeSourceList.length === 0) return [];

    const sourceById = new Map(activeSourceList.map((source) => [source.id, source]));
    const sourceIdList = activeSourceList.map((source) => source.id);
    const placeholders = sourceIdList.map(() => "?").join(", ");

    const prefix = options.prefix ? normalizeLookupPath(options.prefix).toLowerCase() : "";
    const rowList = (
        prefix
            ? sqliteClient
                  .query(
                      `SELECT id, source_id, path, title
                       FROM knowledge_note
                       WHERE source_id IN (${placeholders}) AND lower(path) LIKE ?
                       ORDER BY source_id ASC, path ASC
                       LIMIT 200`,
                  )
                  .all(...sourceIdList, `${prefix}%`)
            : sqliteClient
                  .query(
                      `SELECT id, source_id, path, title
                       FROM knowledge_note
                       WHERE source_id IN (${placeholders})
                       ORDER BY source_id ASC, path ASC
                       LIMIT 200`,
                  )
                  .all(...sourceIdList)
    ) as { id: number; source_id: number; path: string; title: string }[];

    return rowList.map((row) => ({
        id: row.id,
        sourceId: row.source_id,
        sourceName: sourceById.get(row.source_id)?.name ?? "",
        path: row.path,
        title: row.title,
    }));
}

export async function listKnowledgeNoteBySourceId(sourceId: number, prefix?: string): Promise<KnowledgeNoteSummaryResponse[]> {
    const conditionList = [eq(knowledgeNoteTable.sourceId, sourceId)];
    const [source] = await db
        .select({ id: knowledgeSourceTable.id, name: knowledgeSourceTable.name })
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!source) return [];

    const rowList = await db
        .select({
            id: knowledgeNoteTable.id,
            sourceId: knowledgeNoteTable.sourceId,
            path: knowledgeNoteTable.path,
            title: knowledgeNoteTable.title,
        })
        .from(knowledgeNoteTable)
        .where(and(...conditionList));

    const cleanPrefix = prefix ? normalizeLookupPath(prefix).toLowerCase() : "";
    return rowList
        .filter((row) => !cleanPrefix || row.path.toLowerCase().startsWith(cleanPrefix))
        .sort((a, b) => a.path.localeCompare(b.path))
        .map((row) => ({
            ...row,
            sourceName: source.name,
        }));
}

export function buildKnowledgePrompt(sourceList: KnowledgeSource[]): string {
    if (sourceList.length === 0) return "";
    const lineList = sourceList.map((source) => {
        const description = source.description?.trim() ? ` - ${source.description.trim()}` : "";
        const sourceLabel =
            source.sourceType === "external_rag" ? "(external RAG)" : `(${source.noteCount} notes)`;
        return `- ${JSON.stringify(source.name)} ${sourceLabel}${description}`;
    });

    return [
        "# Company knowledge base (REQUIRED CHECK IN PHASE A)",
        "External documentation and cross project notes are indexed for this repository.",
        "Available knowledge sources:",
        ...lineList,
        "",
        "Checking relevant notes in Phase A is part of standard verification before judging this PR:",
        "- If a `# Pre-fetched company knowledge context` section is included in context, review those chunk sections directly first and call `get_knowledge_note` (with optional `heading` filter) or `search_knowledge` only when full note context or linked notes in `linkList` are needed.",
        "- Call `search_knowledge` (or `list_knowledge_note` for internal Markdown sources) whenever the diff touches external service endpoints, integration tokens, environment variables, authentication headers/filters, shared payload schemas, or cross repository workflows.",
        "- Actively cross-check EVERY code branch in the diff (happy path, fallbacks, error codes, env vars, header names/casing, token format, HTTPS requirements, and observation-to-blocking transition warnings) against the knowledge chunks and flag concrete breakage under both current and enforced states.",
        "- Verify changed code and local helpers inside this repository before reporting findings, and never pass knowledge note paths into `append_review_unit.related` or `references`.",
    ].join("\n");
}

export type PullRequestKnowledgeInput = {
    title?: string | null;
    description?: string | null;
    pathList?: string[];
    diffTextList?: string[];
    fileExcerptList?: string[];
};

const SYSTEM_PATH_PREFIX_LIST = ["/usr/", "/etc/", "/var/", "/tmp/", "/bin/", "/dev/", "/proc/", "/opt/", "/lib/"];
const FILE_EXTENSION_SKIP_PATTERN = /\.(php|ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|html|vue|svelte|yml|yaml|sql|xml|txt|env|lock|png|jpg|jpeg|gif|svg|webp|pdf)$/i;
const SIGNAL_PHRASE_LIST = [
    "integrationauth",
    "authorization bearer",
];

function normalizeRouteCandidate(rawPath: string): string {
    return rawPath.replace(/\/+$/, "");
}

export function extractKnowledgeQueryList(input: PullRequestKnowledgeInput): string[] {
    const combinedHighSignal = [input.title ?? "", input.description ?? "", ...(input.diffTextList ?? [])].join("\n");
    const combinedAll = [combinedHighSignal, ...(input.fileExcerptList ?? [])].join("\n");
    const changedPathSet = new Set(
        (input.pathList ?? []).map((p) => p.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase()),
    );

    const seen = new Set<string>();
    const queryList: string[] = [];
    const addQuery = (raw: string) => {
        const cleaned = raw.trim();
        if (cleaned.length < 4) return;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        queryList.push(cleaned);
    };

    // 1. Env vars and UPPER_SNAKE_CASE constants (diff/title/description first, then excerpts)
    const upperSnakePattern = /\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)+\b/g;
    for (const sourceText of [combinedHighSignal, ...(input.fileExcerptList ?? [])]) {
        for (const match of sourceText.matchAll(upperSnakePattern)) {
            const token = match[0];
            if (/^(CURLE|CURLOPT|PHP|HTTP|SQL|JSON|PREG|UTF|DATE|TIME)_/.test(token)) continue;
            addQuery(token);
        }
    }

    // 2. Endpoint / URL paths (both full URLs and quoted route paths)
    const routePattern = /(?:https?:\/\/[^\s"'`<>)]+)?(\/[a-zA-Z0-9][a-zA-Z0-9_-]*(?:\/[a-zA-Z0-9_-]+)+)/g;
    for (const sourceText of [combinedHighSignal, ...(input.fileExcerptList ?? [])]) {
        for (const match of sourceText.matchAll(routePattern)) {
            const route = normalizeRouteCandidate(match[1] ?? "");
            if (!route || route.length < 5) continue;
            const lower = route.toLowerCase();
            if (SYSTEM_PATH_PREFIX_LIST.some((prefix) => lower.startsWith(prefix))) continue;
            if (FILE_EXTENSION_SKIP_PATTERN.test(lower)) continue;
            const withoutLeadingSlash = lower.replace(/^\/+/, "");
            if (changedPathSet.has(withoutLeadingSlash)) continue;
            // Skip paths that look like nested repo paths matching changed files
            let looksLikeRepoFile = false;
            for (const changedPath of changedPathSet) {
                if (changedPath.includes(withoutLeadingSlash)) {
                    looksLikeRepoFile = true;
                    break;
                }
            }
            if (looksLikeRepoFile) continue;
            addQuery(route);
        }
    }

    // 3. Explicit integration/auth phrases present in PR text or code
    const lowerAll = combinedAll.toLowerCase();
    for (const phrase of SIGNAL_PHRASE_LIST) {
        if (lowerAll.includes(phrase)) {
            addQuery(phrase);
        }
    }

    // 4. Clean PR title fallback (if concise enough for strict AND match)
    const trimmedTitle = input.title?.trim() ?? "";
    if (trimmedTitle.length >= 4 && trimmedTitle.split(/\s+/).length <= 8) {
        addQuery(trimmedTitle);
    }

    return queryList.slice(0, 12);
}

function getPrefetchHitKey(hit: KnowledgeSearchResultResponse): string {
    if (hit.chunkId != null) {
        return `${hit.sourceId}:${hit.path}:c:${hit.chunkId}`;
    }
    const contentHash = createHash("sha256").update(hit.content.trim()).digest("hex").slice(0, 16);
    return `${hit.sourceId}:${hit.path}:p:${hit.headingPath}:h:${contentHash}`;
}

export function buildCompactSemanticQuery(input: PullRequestKnowledgeInput, exactQueryList: string[]): string {
    const partList: string[] = [];
    const titlePart = (input.title ?? "").replace(/\s+/g, " ").trim().slice(0, 140);
    if (titlePart) partList.push(titlePart);

    const identifierPart = exactQueryList.slice(0, 6).join(" ").trim().slice(0, 180);
    if (identifierPart) partList.push(identifierPart);

    const pathPart = (input.pathList ?? [])
        .map((path) => path.trim())
        .filter((path) => path.length > 0)
        .slice(0, 8)
        .join(" ")
        .slice(0, 140);
    if (pathPart) partList.push(pathPart);

    const currentText = partList.join(" ");
    const remainingBudget = SEMANTIC_QUERY_MAX_CHAR - currentText.length - (currentText.length > 0 ? 1 : 0);
    if (remainingBudget > 0) {
        const descriptionPart = (input.description ?? "").replace(/\s+/g, " ").trim().slice(0, remainingBudget);
        if (descriptionPart) partList.push(descriptionPart);
    }

    return partList.join(" ").trim().slice(0, SEMANTIC_QUERY_MAX_CHAR);
}

function buildPrefetchBlockMeta(hit: KnowledgeSearchResultResponse, index: number): string {
    const headingSuffix = hit.headingPath.trim() ? ` (${hit.headingPath.trim()})` : "";
    const lineList = [
        `### [${index}] ${hit.sourceName} \`${hit.path}\`${headingSuffix}`,
        `**Title:** ${hit.title}`,
        `**Match:** ${hit.matchType}`,
    ];
    if (hit.linkList.length > 0) {
        lineList.push(`**Links:** ${hit.linkList.join(", ")}`);
    }
    if (hit.url) {
        lineList.push(`**URL:** ${hit.url}`);
    }
    return lineList.join("\n");
}

function fitHitToPrefetchBudget(
    hit: KnowledgeSearchResultResponse,
    index: number,
    remainingCharBudget: number,
): { hit: KnowledgeSearchResultResponse; block: string } | null {
    const meta = buildPrefetchBlockMeta(hit, index);
    const availableForContent = remainingCharBudget - meta.length - 4;
    if (availableForContent <= 0) return null;

    const rawContent = hit.content.trim();
    if (rawContent.length <= availableForContent) {
        return {
            hit,
            block: `${meta}\n\n${rawContent}`,
        };
    }

    if (availableForContent < PREFETCH_MIN_CONTENT_CHAR) {
        return null;
    }

    const truncationSuffix = "\n... (truncated)";
    const sliceLimit = Math.max(1, availableForContent - truncationSuffix.length);
    const trimmedContent = `${rawContent.slice(0, sliceLimit).trimEnd()}${truncationSuffix}`;
    return {
        hit: { ...hit, content: trimmedContent },
        block: `${meta}\n\n${trimmedContent}`,
    };
}

export async function prefetchPullRequestKnowledge(
    sourceList: KnowledgeSource[],
    input: PullRequestKnowledgeInput,
    options: PrefetchOption = {},
): Promise<KnowledgeSearchResultResponse[]> {
    if (sourceList.length === 0) return [];

    const maxHitCount = Math.max(1, Math.min(options.maxHitCount ?? PREFETCH_MAX_CHUNK_COUNT, PREFETCH_MAX_CHUNK_COUNT));
    const maxCharCount = Math.max(
        PREFETCH_HEADER.length + PREFETCH_FOOTER.length + 128,
        Math.min(options.maxCharCount ?? PREFETCH_MAX_CHAR_COUNT, PREFETCH_MAX_CHAR_COUNT),
    );
    const internalSourceList = sourceList.filter((source) => source.sourceType !== "external_rag");
    const externalSourceList = sourceList.filter((source) => source.sourceType === "external_rag");
    const exactQueryList = extractKnowledgeQueryList(input);

    const retrieverDeps: RetrieverDeps = {
        dbInstance: options.dbInstance,
        sqliteClient: options.sqliteClient,
        embedBatchClient: options.embedBatchClient,
        retryDelayBaseMs: options.retryDelayBaseMs,
        fetchImpl: options.fetchImpl,
    };

    const exactPool: KnowledgeSearchResultResponse[] = [];
    if (internalSourceList.length > 0 && exactQueryList.length > 0) {
        const hitByKey = new Map<string, KnowledgeSearchResultResponse & { priorityRank: number }>();

        for (let index = 0; index < exactQueryList.length; index += 1) {
            const query = exactQueryList[index];
            const resultList = await retrieveKnowledge(
                internalSourceList,
                query,
                {
                    limit: 3,
                    allowOrFallback: false,
                    internalChannel: "fts_only",
                    includeExternal: false,
                },
                retrieverDeps,
            );
            for (const result of resultList) {
                const key = getPrefetchHitKey(result);
                const existing = hitByKey.get(key);
                if (!existing) {
                    hitByKey.set(key, { ...result, priorityRank: index });
                } else if (
                    index < existing.priorityRank ||
                    (index === existing.priorityRank && result.score < existing.score)
                ) {
                    hitByKey.set(key, { ...result, priorityRank: index });
                }
            }
        }

        // Give top hit per query representation before filling remaining exact slots by BM25 score
        const sortedExactList = [...hitByKey.values()].sort(
            (a, b) => a.priorityRank - b.priorityRank || a.score - b.score,
        );
        const pickedKeySet = new Set<string>();
        const seenRankSet = new Set<number>();

        for (const hit of sortedExactList) {
            if (seenRankSet.has(hit.priorityRank)) continue;
            seenRankSet.add(hit.priorityRank);
            pickedKeySet.add(getPrefetchHitKey(hit));
            const { priorityRank: _, ...rest } = hit;
            exactPool.push(rest);
        }

        for (const hit of sortedExactList) {
            const key = getPrefetchHitKey(hit);
            if (pickedKeySet.has(key)) continue;
            const { priorityRank: _, ...rest } = hit;
            exactPool.push(rest);
        }
    }

    let isHybridEngine = false;
    if (internalSourceList.length > 0) {
        const engine = await getOrCreateKnowledgeEngine(retrieverDeps);
        isHybridEngine = engine.mode === "hybrid";
    }

    const semanticPool: KnowledgeSearchResultResponse[] = [];
    const shouldRunInternalVector = internalSourceList.length > 0 && isHybridEngine;
    const shouldRunExternal = externalSourceList.length > 0;
    if (shouldRunInternalVector || shouldRunExternal) {
        const semanticQuery = buildCompactSemanticQuery(input, exactQueryList);
        if (semanticQuery.length > 0) {
            const taskList: Promise<KnowledgeSearchResultResponse[]>[] = [];
            if (shouldRunInternalVector) {
                taskList.push(
                    retrieveKnowledge(
                        internalSourceList,
                        semanticQuery,
                        {
                            limit: maxHitCount,
                            internalChannel: "vector_only",
                            includeExternal: false,
                        },
                        retrieverDeps,
                    ),
                );
            }
            for (const externalSource of externalSourceList) {
                taskList.push(
                    retrieveKnowledge(
                        [externalSource],
                        semanticQuery,
                        {
                            limit: maxHitCount,
                            includeExternal: true,
                            repositoryPath: options.repositoryPath ?? undefined,
                            workflow: options.workflow ?? "pr_review",
                            fetchImpl: options.fetchImpl,
                        },
                        retrieverDeps,
                    ),
                );
            }

            const settledList = await Promise.allSettled(taskList);
            const groupList = settledList
                .filter((settled): settled is PromiseFulfilledResult<KnowledgeSearchResultResponse[]> => settled.status === "fulfilled")
                .map((settled) => settled.value);
            semanticPool.push(...mergeRankedHitList(groupList, maxHitCount));
        }
    }

    const exactSlotTarget = Math.min(PREFETCH_EXACT_SLOT_TARGET, maxHitCount);
    const semanticSlotTarget = Math.max(0, maxHitCount - exactSlotTarget);
    const plannedList: KnowledgeSearchResultResponse[] = [];
    const plannedKeySet = new Set<string>();

    const tryPlanHit = (hit: KnowledgeSearchResultResponse): boolean => {
        if (plannedList.length >= maxHitCount) return false;
        const key = getPrefetchHitKey(hit);
        if (plannedKeySet.has(key)) return false;
        plannedKeySet.add(key);
        plannedList.push(hit);
        return true;
    };

    let exactPlannedCount = 0;
    for (const hit of exactPool) {
        if (exactPlannedCount >= exactSlotTarget) break;
        if (tryPlanHit(hit)) exactPlannedCount += 1;
    }

    let semanticPlannedCount = 0;
    for (const hit of semanticPool) {
        if (semanticPlannedCount >= semanticSlotTarget) break;
        if (tryPlanHit(hit)) semanticPlannedCount += 1;
    }

    for (const hit of exactPool) {
        if (plannedList.length >= maxHitCount) break;
        tryPlanHit(hit);
    }

    for (const hit of semanticPool) {
        if (plannedList.length >= maxHitCount) break;
        tryPlanHit(hit);
    }

    if (plannedList.length === 0) return [];

    // Allocate character budget with max min fairness so large exact chunks cannot starve semantic slots
    const overhead = PREFETCH_HEADER.length + 2 + PREFETCH_FOOTER.length;
    let remainingBudget = Math.max(0, maxCharCount - overhead);
    const neededList = plannedList.map((hit, idx) => {
        const meta = buildPrefetchBlockMeta(hit, idx + 1);
        return meta.length + 4 + hit.content.trim().length + 2;
    });
    const allocatedList = new Array<number | null>(plannedList.length).fill(null);
    let remainingCount = plannedList.length;

    while (remainingCount > 0) {
        const fairShare = Math.floor(remainingBudget / remainingCount);
        let settledAny = false;
        for (let i = 0; i < plannedList.length; i += 1) {
            if (allocatedList[i] !== null) continue;
            if (neededList[i] <= fairShare) {
                allocatedList[i] = neededList[i];
                remainingBudget -= neededList[i];
                remainingCount -= 1;
                settledAny = true;
            }
        }
        if (!settledAny) {
            const baseShare = Math.floor(remainingBudget / remainingCount);
            let leftover = remainingBudget - baseShare * remainingCount;
            for (let i = 0; i < plannedList.length; i += 1) {
                if (allocatedList[i] !== null) continue;
                const bonus = leftover > 0 ? 1 : 0;
                if (bonus > 0) leftover -= 1;
                allocatedList[i] = baseShare + bonus;
            }
            remainingCount = 0;
        }
    }

    const chosenList: KnowledgeSearchResultResponse[] = [];
    for (let i = 0; i < plannedList.length; i += 1) {
        const slotBudget = Math.max(0, (allocatedList[i] ?? 0) - 2);
        const fitted = fitHitToPrefetchBudget(plannedList[i], chosenList.length + 1, slotBudget);
        if (!fitted) continue;
        chosenList.push(fitted.hit);
    }

    return chosenList;
}

export function buildPrefetchedKnowledgeContext(hitList: KnowledgeSearchResultResponse[]): string {
    if (hitList.length === 0) return "";

    const blockList: string[] = [];
    let usedTotalLength = PREFETCH_HEADER.length + 2 + PREFETCH_FOOTER.length;

    for (const hit of hitList) {
        if (blockList.length >= PREFETCH_MAX_CHUNK_COUNT) break;
        const remainingCharBudget = PREFETCH_MAX_CHAR_COUNT - usedTotalLength;
        const fitted = fitHitToPrefetchBudget(hit, blockList.length + 1, remainingCharBudget);
        if (!fitted) break;
        blockList.push(fitted.block);
        usedTotalLength += fitted.block.length + 2;
    }

    if (blockList.length === 0) return "";
    return [PREFETCH_HEADER, ...blockList, PREFETCH_FOOTER].join("\n\n");
}
