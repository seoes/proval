import type Database from "bun:sqlite";
import db, {
    and,
    ensureKnowledgeChunkFtsTable,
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

export type ResolvedKnowledgeContext = {
    sourceList: KnowledgeSource[];
    maxSearchResultCount: number | null;
    maxNoteCharacterCount: number | null;
};

type QueryDeps = {
    dbInstance?: typeof db;
    sqliteClient?: Database;
};

const FTS_RESERVED_TOKEN_SET = new Set(["AND", "OR", "NOT", "NEAR"]);

export function buildFtsQuery(rawQuery: string, mode: "and" | "or"): string | null {
    const tokenMatchList = rawQuery.match(/[\p{L}\p{N}_\-]+/gu) ?? [];
    const seen = new Set<string>();
    const tokenList: string[] = [];

    for (const rawToken of tokenMatchList) {
        const cleaned = rawToken.replace(/^-+|-+$/g, "");
        if (!cleaned) continue;
        if (tokenMatchList.length > 1 && FTS_RESERVED_TOKEN_SET.has(cleaned.toUpperCase())) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tokenList.push(`"${cleaned.replace(/"/g, "")}"`);
    }

    if (tokenList.length === 0) return null;
    const joiner = mode === "and" ? " AND " : " OR ";
    return tokenList.join(joiner);
}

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
    };
}

function filterSourceByName(sourceList: KnowledgeSource[], sourceName?: string): KnowledgeSource[] {
    if (!sourceName || !sourceName.trim()) return sourceList;
    const target = sourceName.trim().toLowerCase();
    return sourceList.filter((source) => source.name.toLowerCase() === target);
}

type SearchRow = {
    chunk_id: number;
    note_id: number;
    source_id: number;
    path: string;
    title: string;
    heading_path: string;
    content: string;
    link_list: string;
    snippet: string;
    score: number;
};

export function searchKnowledge(
    sourceList: KnowledgeSource[],
    query: string,
    options: { sourceName?: string; limit?: number; allowOrFallback?: boolean } = {},
    deps: QueryDeps = {},
): KnowledgeSearchResultResponse[] {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    ensureKnowledgeChunkFtsTable(sqliteClient);

    const activeSourceList = filterSourceByName(sourceList, options.sourceName);
    if (activeSourceList.length === 0) return [];

    const sourceById = new Map(activeSourceList.map((source) => [source.id, source]));
    const sourceIdList = activeSourceList.map((source) => source.id);
    const defaultLimit = Math.max(...activeSourceList.map((source) => source.maxSearchResultCount), 8);
    const limit = Math.max(1, Math.min(options.limit ?? defaultLimit, 30));

    const placeholders = sourceIdList.map(() => "?").join(", ");
    const sqlQuery = `
        SELECT
            c.id AS chunk_id,
            n.id AS note_id,
            n.source_id AS source_id,
            n.path AS path,
            n.title AS title,
            c.heading_path AS heading_path,
            c.content AS content,
            n.link_list AS link_list,
            snippet(knowledge_chunk_fts, 6, '[', ']', '...', 24) AS snippet,
            bm25(knowledge_chunk_fts, 0.0, 0.0, 0.0, 5.0, 4.0, 3.0, 1.0) AS score
        FROM knowledge_chunk_fts
        INNER JOIN knowledge_chunk c ON c.id = knowledge_chunk_fts.chunk_id
        INNER JOIN knowledge_note n ON n.id = c.note_id
        WHERE knowledge_chunk_fts MATCH ?
          AND n.source_id IN (${placeholders})
        ORDER BY score ASC
        LIMIT ?
    `;

    const andQuery = buildFtsQuery(query, "and");
    if (!andQuery) return [];

    let rowList = sqliteClient.query(sqlQuery).all(andQuery, ...sourceIdList, limit) as SearchRow[];
    if (rowList.length === 0 && (options.allowOrFallback ?? true)) {
        const orQuery = buildFtsQuery(query, "or");
        if (orQuery && orQuery !== andQuery) {
            rowList = sqliteClient.query(sqlQuery).all(orQuery, ...sourceIdList, limit) as SearchRow[];
        }
    }

    return rowList.map((row) => {
        const source = sourceById.get(row.source_id);
        return {
            chunkId: row.chunk_id,
            noteId: row.note_id,
            sourceId: row.source_id,
            sourceName: source?.name ?? "",
            sourceType: source?.sourceType ?? "local_directory",
            path: row.path,
            title: row.title,
            headingPath: row.heading_path,
            content: row.content,
            snippet: row.snippet,
            score: row.score,
            matchType: "fts",
            linkList: parseLinkList(row.link_list),
            url: null,
        };
    });
}

function normalizeLookupPath(rawPath: string): string {
    return rawPath.replace(/\\/g, "/").trim().replace(/^\.\//, "").replace(/^\/+/, "");
}

function parseLinkList(raw: unknown): string[] {
    if (Array.isArray(raw)) {
        return raw.filter((item): item is string => typeof item === "string");
    }
    if (typeof raw === "string") {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                return parsed.filter((item): item is string => typeof item === "string");
            }
        } catch {
            return [];
        }
    }
    return [];
}

type NoteRow = {
    id: number;
    source_id: number;
    path: string;
    title: string;
    content: string;
    link_list: string;
};

export function getKnowledgeNote(
    sourceList: KnowledgeSource[],
    ref: { sourceName?: string; path: string; maxCharacterCount?: number },
    deps: QueryDeps = {},
): KnowledgeNoteDetailResponse | null {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;

    const activeSourceList = filterSourceByName(sourceList, ref.sourceName);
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

    const source = sourceById.get(noteRow.source_id);
    const maxCharCount = Math.max(500, ref.maxCharacterCount ?? source?.maxNoteCharacterCount ?? 12000);
    const truncated = noteRow.content.length > maxCharCount;
    const content = truncated
        ? `${noteRow.content.slice(0, maxCharCount)}\n\n... (truncated at ${maxCharCount} characters)`
        : noteRow.content;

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

    const activeSourceList = filterSourceByName(sourceList, options.sourceName);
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
        return `- ${JSON.stringify(source.name)} (${source.noteCount} notes)${description}`;
    });

    return [
        "# Company knowledge base (REQUIRED CHECK IN PHASE A)",
        "External documentation and cross project notes are indexed for this repository.",
        "Available knowledge sources:",
        ...lineList,
        "",
        "Checking relevant notes in Phase A is part of standard verification before judging this PR:",
        "- If a `# Pre-fetched company knowledge hits` section is included in context, call `get_knowledge_note` on the relevant notes (and follow their `linkList` / `backlinkList`) before finalizing your plan or handoff.",
        "- Call `search_knowledge` (or `list_knowledge_note`) whenever the diff touches external service endpoints, integration tokens, environment variables, authentication headers/filters, shared payload schemas, or cross repository workflows.",
        "- Actively cross-check EVERY code branch in the diff (happy path, fallbacks, error codes, env vars, header names/casing, token format, HTTPS requirements, and observation-to-blocking transition warnings) against the knowledge notes and flag concrete breakage under both current and enforced states.",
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
    "token de integração",
    "token de integracao",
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

export function prefetchPullRequestKnowledge(
    sourceList: KnowledgeSource[],
    input: PullRequestKnowledgeInput,
    options: { maxHitCount?: number; dbInstance?: typeof db; sqliteClient?: Database } = {},
): KnowledgeSearchResultResponse[] {
    if (sourceList.length === 0) return [];
    const maxHitCount = Math.max(1, Math.min(options.maxHitCount ?? 6, 12));
    const queryList = extractKnowledgeQueryList(input);
    if (queryList.length === 0) return [];

    const hitByNoteId = new Map<string, KnowledgeSearchResultResponse & { priorityRank: number }>();

    queryList.forEach((query, index) => {
        const resultList = searchKnowledge(
            sourceList,
            query,
            { limit: 3, allowOrFallback: false },
            { dbInstance: options.dbInstance, sqliteClient: options.sqliteClient },
        );
        for (const result of resultList) {
            const key = `${result.sourceId}:${result.noteId ?? result.path}`;
            const existing = hitByNoteId.get(key);
            if (!existing) {
                hitByNoteId.set(key, { ...result, priorityRank: index });
            } else if (index < existing.priorityRank || (index === existing.priorityRank && result.score < existing.score)) {
                hitByNoteId.set(key, { ...result, priorityRank: index });
            }
        }
    });

    // Ensure top hit per query gets representation before filling remaining slots by BM25 score
    const sortedAll = [...hitByNoteId.values()].sort(
        (a, b) => a.priorityRank - b.priorityRank || a.score - b.score,
    );
    const chosenList: KnowledgeSearchResultResponse[] = [];
    const chosenIdSet = new Set<string>();
    const seenRankSet = new Set<number>();

    for (const hit of sortedAll) {
        if (seenRankSet.has(hit.priorityRank)) continue;
        seenRankSet.add(hit.priorityRank);
        chosenIdSet.add(`${hit.sourceId}:${hit.noteId ?? hit.path}`);
        const { priorityRank: _, ...rest } = hit;
        chosenList.push(rest);
        if (chosenList.length >= maxHitCount) return chosenList;
    }

    for (const hit of sortedAll) {
        const key = `${hit.sourceId}:${hit.noteId ?? hit.path}`;
        if (chosenIdSet.has(key)) continue;
        const { priorityRank: _, ...rest } = hit;
        chosenList.push(rest);
        if (chosenList.length >= maxHitCount) break;
    }

    return chosenList;
}

export function buildPrefetchedKnowledgeContext(hitList: KnowledgeSearchResultResponse[]): string {
    if (hitList.length === 0) return "";
    const lineList = hitList.map((hit) => {
        const snippet = hit.snippet.replace(/\s+/g, " ").trim().slice(0, 280);
        return `- [${hit.sourceName}] \`${hit.path}\` — **${hit.title}**: ${snippet}`;
    });

    return [
        "# Pre-fetched company knowledge hits",
        "Signet pre-searched the company knowledge base using identifiers and endpoints from this pull request:",
        ...lineList,
        "",
        "Review these pre-fetched notes in Phase A: call `get_knowledge_note` on any note relevant to this pull request (and follow its `linkList`/`backlinkList` for related contracts, endpoints, or token rules), then verify every branch of the diff (including fallbacks, error codes, env defaults, HTTPS/header rules, and rollout/transition warnings such as observation mode turning into blocking 401) before submitting your plan or handoff.",
    ].join("\n");
}
