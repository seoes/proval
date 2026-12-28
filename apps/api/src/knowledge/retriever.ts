import { createHash } from "node:crypto";
import type Database from "bun:sqlite";
import db, { ensureKnowledgeChunkFtsTable, type KnowledgeSource } from "@proval/db";
import type { KnowledgeSearchResultResponse, KnowledgeWorkflow } from "@proval/types";
import { logError } from "../util/log.js";
import {
    deserializeEmbeddingVector,
    dotProductEmbedding,
    embedQueryText,
    getOrCreateKnowledgeEngine,
    resolveActiveEmbeddingEndpoint,
    type EmbeddingDeps,
} from "./embedding.service.js";
import { queryExternalRagSource } from "./external-rag.service.js";

export type InternalChannelMode = "fts_only" | "vector_only" | "hybrid";

export type RetrieveKnowledgeOption = {
    sourceName?: string;
    limit?: number;
    allowOrFallback?: boolean;
    internalChannel?: InternalChannelMode;
    includeExternal?: boolean;
    repositoryPath?: string;
    workflow?: KnowledgeWorkflow;
    fetchImpl?: typeof fetch;
};

export type RetrieverDeps = EmbeddingDeps & {
    fetchImpl?: typeof fetch;
};

export interface KnowledgeRetriever {
    retrieve(
        sourceList: KnowledgeSource[],
        query: string,
        option?: RetrieveKnowledgeOption,
    ): Promise<KnowledgeSearchResultResponse[]>;
}

const FTS_RESERVED_TOKEN_SET = new Set(["AND", "OR", "NOT", "NEAR"]);
const RRF_K = 60;
const VECTOR_SIMILARITY_FLOOR = 0.25;
const MAX_CHUNK_PER_NOTE = 2;
const MIN_CANDIDATE_LIMIT = 24;
const DEFAULT_SEARCH_LIMIT = 8;
const MAX_SEARCH_LIMIT = 30;
const SNIPPET_MAX_CHAR_COUNT = 320;

type FtsSearchRow = {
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

type VectorCandidateRow = {
    chunk_id: number;
    note_id: number;
    source_id: number;
    path: string;
    title: string;
    heading_path: string;
    content: string;
    link_list: string;
    embedding: Uint8Array | Buffer;
};

type RrfEntry = {
    hit: KnowledgeSearchResultResponse;
    score: number;
    bestRank: number;
    order: number;
    hasFts: boolean;
    hasVector: boolean;
};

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

export function parseLinkList(raw: unknown): string[] {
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

export function filterSourceByName(sourceList: KnowledgeSource[], sourceName?: string): KnowledgeSource[] {
    if (!sourceName || !sourceName.trim()) return sourceList;
    const target = sourceName.trim().toLowerCase();
    return sourceList.filter((source) => source.name.toLowerCase() === target);
}

function buildChunkSnippet(content: string): string {
    const collapsed = content.replace(/\s+/g, " ").trim();
    if (collapsed.length <= SNIPPET_MAX_CHAR_COUNT) return collapsed;
    return `${collapsed.slice(0, SNIPPET_MAX_CHAR_COUNT - 3)}...`;
}

function applyPerNoteCap(
    sortedList: KnowledgeSearchResultResponse[],
    limit: number,
    maxPerNote = MAX_CHUNK_PER_NOTE,
): KnowledgeSearchResultResponse[] {
    const primaryList: KnowledgeSearchResultResponse[] = [];
    const overflowList: KnowledgeSearchResultResponse[] = [];
    const noteCountMap = new Map<string, number>();

    for (const hit of sortedList) {
        const noteKey =
            hit.noteId != null ? `${hit.sourceId}:note:${hit.noteId}` : `${hit.sourceId}:path:${hit.path}`;
        const count = noteCountMap.get(noteKey) ?? 0;
        if (count < maxPerNote) {
            noteCountMap.set(noteKey, count + 1);
            primaryList.push(hit);
            if (primaryList.length >= limit) {
                return primaryList;
            }
        } else {
            overflowList.push(hit);
        }
    }

    for (const hit of overflowList) {
        primaryList.push(hit);
        if (primaryList.length >= limit) break;
    }
    return primaryList;
}

function queryInternalFts(
    sqliteClient: Database,
    sourceList: KnowledgeSource[],
    query: string,
    candidateLimit: number,
    allowOrFallback: boolean,
): KnowledgeSearchResultResponse[] {
    ensureKnowledgeChunkFtsTable(sqliteClient);

    const sourceById = new Map(sourceList.map((source) => [source.id, source]));
    const sourceIdList = sourceList.map((source) => source.id);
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

    let rowList = sqliteClient.query(sqlQuery).all(andQuery, ...sourceIdList, candidateLimit) as FtsSearchRow[];
    if (rowList.length === 0 && allowOrFallback) {
        const orQuery = buildFtsQuery(query, "or");
        if (orQuery && orQuery !== andQuery) {
            rowList = sqliteClient.query(sqlQuery).all(orQuery, ...sourceIdList, candidateLimit) as FtsSearchRow[];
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

async function queryInternalVector(
    sqliteClient: Database,
    sourceList: KnowledgeSource[],
    query: string,
    candidateLimit: number,
    deps: RetrieverDeps,
): Promise<{ hitList: KnowledgeSearchResultResponse[]; attempted: boolean }> {
    const engine = await getOrCreateKnowledgeEngine(deps);
    if (engine.mode !== "hybrid") {
        return { hitList: [], attempted: false };
    }

    const { endpoint } = await resolveActiveEmbeddingEndpoint(engine, deps);
    if (!endpoint) {
        return { hitList: [], attempted: false };
    }

    // Never compare vectors across mismatched config hashes or incomplete reindex state
    const expectedDimension = engine.indexedDimension;
    if (expectedDimension === null || engine.indexedConfigHash !== endpoint.configHash) {
        return { hitList: [], attempted: false };
    }

    const sourceIdList = sourceList.map((source) => source.id);
    const placeholders = sourceIdList.map(() => "?").join(", ");
    const hasCompatibleRow = sqliteClient
        .query(
            `SELECT 1 AS ok
             FROM knowledge_chunk
             WHERE source_id IN (${placeholders})
               AND embedding IS NOT NULL
               AND embedding_config_hash = ?
               AND embedding_dimension = ?
             LIMIT 1`,
        )
        .get(...sourceIdList, endpoint.configHash, expectedDimension);
    if (!hasCompatibleRow) {
        return { hitList: [], attempted: false };
    }

    const queryEmbedding = await embedQueryText(query, deps);
    if (
        !queryEmbedding ||
        queryEmbedding.configHash !== endpoint.configHash ||
        queryEmbedding.dimension !== expectedDimension
    ) {
        return { hitList: [], attempted: false };
    }

    const rowList = sqliteClient
        .query(
            `SELECT
                c.id AS chunk_id,
                n.id AS note_id,
                n.source_id AS source_id,
                n.path AS path,
                n.title AS title,
                c.heading_path AS heading_path,
                c.content AS content,
                n.link_list AS link_list,
                c.embedding AS embedding
             FROM knowledge_chunk c
             INNER JOIN knowledge_note n ON n.id = c.note_id
             WHERE c.source_id IN (${placeholders})
               AND c.embedding IS NOT NULL
               AND c.embedding_config_hash = ?
               AND c.embedding_dimension = ?`,
        )
        .all(...sourceIdList, endpoint.configHash, expectedDimension) as VectorCandidateRow[];

    const sourceById = new Map(sourceList.map((source) => [source.id, source]));
    const scoredList: { row: VectorCandidateRow; score: number }[] = [];

    for (const row of rowList) {
        let chunkVector: Float32Array;
        try {
            chunkVector = deserializeEmbeddingVector(row.embedding);
        } catch {
            continue;
        }
        if (chunkVector.length !== expectedDimension) {
            continue;
        }
        const similarity = dotProductEmbedding(queryEmbedding.vector, chunkVector);
        if (similarity === null || similarity < VECTOR_SIMILARITY_FLOOR) {
            continue;
        }
        scoredList.push({ row, score: similarity });
    }

    scoredList.sort((a, b) => b.score - a.score || a.row.chunk_id - b.row.chunk_id);

    const hitList = scoredList.slice(0, candidateLimit).map(({ row, score }) => {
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
            snippet: buildChunkSnippet(row.content),
            score,
            matchType: "vector" as const,
            linkList: parseLinkList(row.link_list),
            url: null,
        };
    });

    return { hitList, attempted: true };
}

function fuseInternalRrf(
    ftsList: KnowledgeSearchResultResponse[],
    vectorList: KnowledgeSearchResultResponse[],
    limit: number,
): KnowledgeSearchResultResponse[] {
    const entryMap = new Map<number, RrfEntry>();
    let orderCounter = 0;

    ftsList.forEach((hit, index) => {
        if (hit.chunkId == null) return;
        const rank = index + 1;
        const contribution = 1 / (RRF_K + rank);
        const existing = entryMap.get(hit.chunkId);
        if (existing) {
            existing.score += contribution;
            existing.bestRank = Math.min(existing.bestRank, rank);
            existing.hasFts = true;
            existing.hit = { ...existing.hit, snippet: hit.snippet };
            return;
        }
        entryMap.set(hit.chunkId, {
            hit,
            score: contribution,
            bestRank: rank,
            order: orderCounter++,
            hasFts: true,
            hasVector: false,
        });
    });

    vectorList.forEach((hit, index) => {
        if (hit.chunkId == null) return;
        const rank = index + 1;
        const contribution = 1 / (RRF_K + rank);
        const existing = entryMap.get(hit.chunkId);
        if (existing) {
            existing.score += contribution;
            existing.bestRank = Math.min(existing.bestRank, rank);
            existing.hasVector = true;
            return;
        }
        entryMap.set(hit.chunkId, {
            hit,
            score: contribution,
            bestRank: rank,
            order: orderCounter++,
            hasFts: false,
            hasVector: true,
        });
    });

    const fusedList = [...entryMap.values()]
        .sort((a, b) => b.score - a.score || a.bestRank - b.bestRank || a.order - b.order)
        .map((entry) => ({
            ...entry.hit,
            score: entry.score,
            matchType: (entry.hasFts && entry.hasVector ? "hybrid" : entry.hasFts ? "fts" : "vector") as
                | "hybrid"
                | "fts"
                | "vector",
        }));

    return applyPerNoteCap(fusedList, limit);
}

function getMergeKey(hit: KnowledgeSearchResultResponse): string {
    if (hit.chunkId != null) {
        return `c:${hit.sourceId}:${hit.chunkId}`;
    }
    const contentHash = createHash("sha256").update(hit.content.trim()).digest("hex").slice(0, 16);
    return `e:${hit.sourceId}:${hit.path}:${hit.headingPath}:${contentHash}`;
}

export function mergeRankedHitList(
    rankedGroupList: KnowledgeSearchResultResponse[][],
    limit: number,
): KnowledgeSearchResultResponse[] {
    const nonEmptyGroupList = rankedGroupList.filter((group) => group.length > 0);
    if (nonEmptyGroupList.length === 0) return [];
    if (nonEmptyGroupList.length === 1) {
        return nonEmptyGroupList[0].slice(0, limit);
    }

    const entryMap = new Map<
        string,
        { hit: KnowledgeSearchResultResponse; score: number; bestRank: number; order: number }
    >();
    let orderCounter = 0;

    for (const group of nonEmptyGroupList) {
        group.forEach((hit, index) => {
            const rank = index + 1;
            const contribution = 1 / (RRF_K + rank);
            const key = getMergeKey(hit);
            const existing = entryMap.get(key);
            if (existing) {
                existing.score += contribution;
                existing.bestRank = Math.min(existing.bestRank, rank);
                return;
            }
            entryMap.set(key, {
                hit,
                score: contribution,
                bestRank: rank,
                order: orderCounter++,
            });
        });
    }

    return [...entryMap.values()]
        .sort((a, b) => b.score - a.score || a.bestRank - b.bestRank || a.order - b.order)
        .slice(0, limit)
        .map((entry) => ({
            ...entry.hit,
            score: entry.score,
        }));
}

async function retrieveInternal(
    internalSourceList: KnowledgeSource[],
    query: string,
    limit: number,
    candidateLimit: number,
    option: RetrieveKnowledgeOption,
    deps: RetrieverDeps,
): Promise<KnowledgeSearchResultResponse[]> {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    const internalChannel = option.internalChannel ?? "hybrid";

    if (internalChannel === "fts_only") {
        const ftsList = queryInternalFts(
            sqliteClient,
            internalSourceList,
            query,
            candidateLimit,
            option.allowOrFallback ?? true,
        );
        return applyPerNoteCap(ftsList, limit);
    }

    if (internalChannel === "vector_only") {
        const vectorResult = await queryInternalVector(
            sqliteClient,
            internalSourceList,
            query,
            candidateLimit,
            deps,
        );
        return applyPerNoteCap(vectorResult.hitList, limit);
    }

    const ftsList = queryInternalFts(
        sqliteClient,
        internalSourceList,
        query,
        candidateLimit,
        option.allowOrFallback ?? true,
    );
    const vectorResult = await queryInternalVector(
        sqliteClient,
        internalSourceList,
        query,
        candidateLimit,
        deps,
    );
    if (!vectorResult.attempted) {
        return applyPerNoteCap(ftsList, limit);
    }
    return fuseInternalRrf(ftsList, vectorResult.hitList, limit);
}

export async function retrieveKnowledge(
    sourceList: KnowledgeSource[],
    query: string,
    option: RetrieveKnowledgeOption = {},
    deps: RetrieverDeps = {},
): Promise<KnowledgeSearchResultResponse[]> {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return [];

    const activeSourceList = filterSourceByName(sourceList, option.sourceName);
    if (activeSourceList.length === 0) return [];

    const internalSourceList = activeSourceList.filter((source) => source.sourceType !== "external_rag");
    const externalSourceList =
        option.includeExternal ?? true
            ? activeSourceList.filter((source) => source.sourceType === "external_rag")
            : [];

    if (internalSourceList.length === 0 && externalSourceList.length === 0) {
        return [];
    }

    const defaultLimit = Math.max(...activeSourceList.map((source) => source.maxSearchResultCount), DEFAULT_SEARCH_LIMIT);
    const limit = Math.max(1, Math.min(option.limit ?? defaultLimit, MAX_SEARCH_LIMIT));
    const candidateLimit = Math.max(limit * 4, MIN_CANDIDATE_LIMIT);
    const fetchImpl = option.fetchImpl ?? deps.fetchImpl;

    const taskList: Promise<KnowledgeSearchResultResponse[]>[] = [];
    if (internalSourceList.length > 0) {
        taskList.push(retrieveInternal(internalSourceList, trimmedQuery, limit, candidateLimit, option, deps));
    }
    for (const externalSource of externalSourceList) {
        taskList.push(
            queryExternalRagSource(externalSource, trimmedQuery, {
                limit,
                repositoryPath: option.repositoryPath,
                workflow: option.workflow,
                fetchImpl,
            }),
        );
    }

    const settledList = await Promise.allSettled(taskList);
    const groupList: KnowledgeSearchResultResponse[][] = [];
    for (const settled of settledList) {
        if (settled.status === "fulfilled") {
            groupList.push(settled.value);
        } else {
            logError("Knowledge retrieval source failed", settled.reason, "Knowledge");
        }
    }

    return mergeRankedHitList(groupList, limit);
}

export const defaultKnowledgeRetriever: KnowledgeRetriever = {
    retrieve: (sourceList, query, option) => retrieveKnowledge(sourceList, query, option),
};
