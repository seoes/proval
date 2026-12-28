import type Database from "bun:sqlite";
import { createHash } from "node:crypto";
import OpenAI from "openai";
import db, { eq, knowledgeEngineTable, modelProviderTable, type KnowledgeEngine } from "@proval/db";
import type {
    KnowledgeEngineResponse,
    KnowledgeEngineTestInput,
    KnowledgeEngineTestResponse,
    KnowledgeReindexResponse,
} from "@proval/types";
import { decrypt } from "../util/encrypt.js";
import { log, logError } from "../util/log.js";

export type ResolvedEmbeddingEndpoint = {
    baseUrl: string;
    apiKey: string;
    model: string;
    timeoutSecond: number;
    batchSize: number;
    configHash: string;
};

export type EmbeddingBatchClient = (
    inputList: string[],
    config: ResolvedEmbeddingEndpoint,
    signal?: AbortSignal,
) => Promise<number[][]>;

export type EmbeddingDeps = {
    dbInstance?: typeof db;
    sqliteClient?: Database;
    embedBatchClient?: EmbeddingBatchClient;
    retryDelayBaseMs?: number;
};

type CachedQueryEmbedding = {
    vector: Float32Array;
    configHash: string;
    dimension: number;
    expiresAt: number;
};

type ChunkEmbedRow = {
    id: number;
    heading_path: string;
    content: string;
    title: string;
    path: string;
};

type CoordinatorState = {
    controller: AbortController;
    promise: Promise<void>;
    sqliteClient: Database;
    abortedByCaller: boolean;
};

type PendingEnqueueState = {
    force: boolean;
    runAll: boolean;
    sourceIdSet: Set<number>;
    deps: EmbeddingDeps;
};

const QUERY_CACHE_MAX_SIZE = 64;
const QUERY_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_RETRY_COUNT = 2;
const DEFAULT_RETRY_DELAY_BASE_MS = 250;
const TEST_PROBE_TEXT = "Signet embedding connectivity test";
const ENABLED_INTERNAL_SOURCE_CLAUSE = "s.enabled = 1 AND s.source_type IN ('git_repository', 'local_directory')";
const NETWORK_ERROR_PATTERN = /ECONNRESET|ETIMEDOUT|ECONNREFUSED|EAI_AGAIN|fetch failed|network|socket hang up/i;

const queryEmbeddingCache = new Map<string, CachedQueryEmbedding>();
let activeReindex: CoordinatorState | null = null;
let pendingEnqueue: PendingEnqueueState | null = null;

function clampInt(value: number | null | undefined, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    const rounded = Math.trunc(value);
    if (rounded < min) return min;
    if (rounded > max) return max;
    return rounded;
}

function redactSecret(message: string, secret?: string | null): string {
    let redacted = message;
    if (secret && secret !== "no-key") {
        redacted = redacted.split(secret).join("<redacted>");
    }
    redacted = redacted.replace(/Bearer\s+[^\s'"]+/gi, "Bearer <redacted>");
    redacted = redacted.replace(/sk-[A-Za-z0-9_-]{8,}/g, "<redacted>");
    return redacted;
}

function getSafeErrorMessage(error: unknown, secret?: string | null): string {
    const raw = error instanceof Error ? error.message : String(error);
    return redactSecret(raw, secret);
}

function isClosedDatabaseError(error: unknown): boolean {
    if (!(error instanceof Error)) return false;
    return /closed database/i.test(error.message) || (error.name === "RangeError" && /closed/i.test(error.message));
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true;
    if (error instanceof DOMException && error.name === "AbortError") return true;
    if (error instanceof Error && error.name === "AbortError") return true;
    return false;
}

function isRetryableError(error: unknown): boolean {
    if (error instanceof OpenAI.APIError) {
        if (error.status === 429) return true;
        if (typeof error.status === "number" && error.status >= 500 && error.status <= 599) return true;
        if (error.status === undefined) return true;
        return false;
    }
    if (typeof error === "object" && error !== null && "status" in error) {
        const status = (error as { status?: unknown }).status;
        if (status === 429) return true;
        if (typeof status === "number" && status >= 500 && status <= 599) return true;
    }
    if (error instanceof Error) {
        return NETWORK_ERROR_PATTERN.test(error.message);
    }
    return false;
}

function waitAbortable(delayMs: number, signal?: AbortSignal): Promise<void> {
    if (delayMs <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException("Aborted", "AbortError"));
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve();
        }, delayMs);
        const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException("Aborted", "AbortError"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
    });
}

function formatChunkEmbeddingText(chunk: {
    title: string;
    path: string;
    headingPath: string;
    content: string;
}): string {
    const lineList = [`Title: ${chunk.title}`, `Path: ${chunk.path}`];
    const trimmedHeading = chunk.headingPath.trim();
    if (trimmedHeading) {
        lineList.push(`Section: ${trimmedHeading}`);
    }
    lineList.push("", chunk.content);
    return lineList.join("\n");
}

function readQueryCache(key: string): CachedQueryEmbedding | null {
    const entry = queryEmbeddingCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
        queryEmbeddingCache.delete(key);
        return null;
    }
    queryEmbeddingCache.delete(key);
    queryEmbeddingCache.set(key, entry);
    return entry;
}

function writeQueryCache(key: string, entry: CachedQueryEmbedding): void {
    if (queryEmbeddingCache.has(key)) {
        queryEmbeddingCache.delete(key);
    }
    const now = Date.now();
    for (const [cachedKey, cachedValue] of queryEmbeddingCache) {
        if (now > cachedValue.expiresAt) {
            queryEmbeddingCache.delete(cachedKey);
        }
    }
    while (queryEmbeddingCache.size >= QUERY_CACHE_MAX_SIZE) {
        const oldestKey = queryEmbeddingCache.keys().next().value;
        if (oldestKey === undefined) break;
        queryEmbeddingCache.delete(oldestKey);
    }
    queryEmbeddingCache.set(key, entry);
}

function countEnabledInternalChunk(sqliteClient: Database): number {
    const row = sqliteClient
        .query(
            `SELECT count(*) AS c
             FROM knowledge_chunk c
             INNER JOIN knowledge_source s ON s.id = c.source_id
             WHERE ${ENABLED_INTERNAL_SOURCE_CLAUSE}`,
        )
        .get() as { c: number } | null;
    return row?.c ?? 0;
}

function countMatchingEmbeddedChunk(
    sqliteClient: Database,
    configHash: string | null,
    dimension: number | null,
): number {
    if (!configHash || dimension === null) return 0;
    const row = sqliteClient
        .query(
            `SELECT count(*) AS c
             FROM knowledge_chunk c
             INNER JOIN knowledge_source s ON s.id = c.source_id
             WHERE ${ENABLED_INTERNAL_SOURCE_CLAUSE}
               AND c.embedding IS NOT NULL
               AND c.embedding_config_hash = ?
               AND c.embedding_dimension = ?`,
        )
        .get(configHash, dimension) as { c: number } | null;
    return row?.c ?? 0;
}

function findMatchingDimension(sqliteClient: Database, configHash: string): number | null {
    const row = sqliteClient
        .query(
            `SELECT MAX(c.embedding_dimension) AS d
             FROM knowledge_chunk c
             INNER JOIN knowledge_source s ON s.id = c.source_id
             WHERE ${ENABLED_INTERNAL_SOURCE_CLAUSE}
               AND c.embedding IS NOT NULL
               AND c.embedding_config_hash = ?
               AND c.embedding_dimension IS NOT NULL`,
        )
        .get(configHash) as { d: number | null } | null;
    return row?.d ?? null;
}

async function defaultEmbedBatchClient(
    inputList: string[],
    config: ResolvedEmbeddingEndpoint,
    signal?: AbortSignal,
): Promise<number[][]> {
    const client = new OpenAI({
        apiKey: config.apiKey,
        baseURL: config.baseUrl,
        timeout: config.timeoutSecond * 1000,
        maxRetries: 0,
    });

    const response = await client.embeddings.create(
        {
            model: config.model,
            input: inputList,
            encoding_format: "float",
        },
        signal ? { signal } : undefined,
    );

    const sortedItemList = [...response.data].sort((a, b) => a.index - b.index);
    if (sortedItemList.length !== inputList.length) {
        throw new Error(
            `Embedding response length mismatch (expected ${inputList.length}, received ${sortedItemList.length})`,
        );
    }
    return sortedItemList.map((item) => item.embedding);
}

async function invokeEmbeddingBatchWithRetry(
    inputList: string[],
    config: ResolvedEmbeddingEndpoint,
    signal: AbortSignal | undefined,
    deps: EmbeddingDeps,
): Promise<number[][]> {
    const client = deps.embedBatchClient ?? defaultEmbedBatchClient;
    const baseDelayMs = deps.retryDelayBaseMs ?? DEFAULT_RETRY_DELAY_BASE_MS;

    for (let attempt = 0; attempt <= MAX_RETRY_COUNT; attempt += 1) {
        if (signal?.aborted) {
            throw new DOMException("Aborted", "AbortError");
        }
        try {
            return await client(inputList, config, signal);
        } catch (error) {
            if (isAbortError(error, signal) || attempt >= MAX_RETRY_COUNT || !isRetryableError(error)) {
                throw error;
            }
            const delayMs = baseDelayMs * 2 ** attempt;
            await waitAbortable(delayMs, signal);
        }
    }
    throw new Error("Embedding batch retry loop exited unexpectedly");
}

function parseSavedEngineRow(raw: DatabaseRow | null): KnowledgeEngine | null {
    if (!raw) return null;
    return {
        id: raw.id,
        mode: raw.mode,
        connectionType: raw.connection_type,
        modelProviderId: raw.model_provider_id,
        customBaseUrl: raw.custom_base_url,
        customApiKey: raw.custom_api_key,
        embeddingModel: raw.embedding_model,
        embeddingDimension: raw.embedding_dimension,
        indexedModel: raw.indexed_model,
        indexedDimension: raw.indexed_dimension,
        indexedConfigHash: raw.indexed_config_hash,
        timeoutSecond: raw.timeout_second,
        batchSize: raw.batch_size,
        reindexStatus: raw.reindex_status,
        reindexError: raw.reindex_error,
        lastReindexedAt: raw.last_reindexed_at === null ? null : new Date(raw.last_reindexed_at * 1000),
        createdAt: new Date(raw.created_at * 1000),
        updatedAt: new Date(raw.updated_at * 1000),
    };
}

type DatabaseRow = {
    id: number;
    mode: KnowledgeEngine["mode"];
    connection_type: KnowledgeEngine["connectionType"];
    model_provider_id: number | null;
    custom_base_url: string | null;
    custom_api_key: string | null;
    embedding_model: string | null;
    embedding_dimension: number | null;
    indexed_model: string | null;
    indexed_dimension: number | null;
    indexed_config_hash: string | null;
    timeout_second: number;
    batch_size: number;
    reindex_status: KnowledgeEngine["reindexStatus"];
    reindex_error: string | null;
    last_reindexed_at: number | null;
    created_at: number;
    updated_at: number;
};

export function normalizeEmbeddingBaseUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (!trimmed) return "";
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Embedding base URL must use http or https protocol");
    }
    const auth =
        parsed.username || parsed.password
            ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@`
            : "";
    const cleanPath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${auth}${parsed.host}${cleanPath}${parsed.search}${parsed.hash}`;
}

export function computeEmbeddingConfigHash(baseUrl: string, model: string): string {
    const normalizedUrl = normalizeEmbeddingBaseUrl(baseUrl);
    return createHash("sha256").update(`${normalizedUrl}\0${model.trim()}`).digest("hex");
}

export function normalizeEmbeddingVector(rawVector: number[]): Float32Array {
    if (!Array.isArray(rawVector) || rawVector.length === 0) {
        throw new Error("Embedding vector must be a non empty array");
    }

    let sumSquare = 0;
    for (let i = 0; i < rawVector.length; i += 1) {
        const value = rawVector[i];
        if (typeof value !== "number" || !Number.isFinite(value)) {
            throw new Error("Embedding vector contains a non finite value");
        }
        sumSquare += value * value;
    }

    const norm = Math.sqrt(sumSquare);
    if (!Number.isFinite(norm) || norm === 0) {
        throw new Error("Embedding vector norm must be non zero");
    }

    const normalized = new Float32Array(rawVector.length);
    for (let i = 0; i < rawVector.length; i += 1) {
        const scaled = rawVector[i] / norm;
        if (!Number.isFinite(scaled)) {
            throw new Error("Normalized embedding vector contains a non finite value");
        }
        normalized[i] = scaled;
    }
    return normalized;
}

export function serializeEmbeddingVector(vector: Float32Array): Buffer {
    const buffer = Buffer.allocUnsafe(vector.length * 4);
    const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    for (let i = 0; i < vector.length; i += 1) {
        view.setFloat32(i * 4, vector[i], true);
    }
    return buffer;
}

export function deserializeEmbeddingVector(raw: Uint8Array | Buffer): Float32Array {
    if (raw.byteLength === 0 || raw.byteLength % 4 !== 0) {
        throw new Error("Serialized embedding blob has invalid byte length");
    }
    const count = raw.byteLength / 4;
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const vector = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        vector[i] = view.getFloat32(i * 4, true);
    }
    return vector;
}

export function dotProductEmbedding(a: Float32Array, b: Float32Array): number | null {
    if (a.length === 0 || a.length !== b.length) return null;
    let sum = 0;
    for (let i = 0; i < a.length; i += 1) {
        const left = a[i];
        const right = b[i];
        if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
        sum += left * right;
    }
    if (!Number.isFinite(sum)) return null;
    return sum;
}

export async function getOrCreateKnowledgeEngine(deps: EmbeddingDeps = {}): Promise<KnowledgeEngine> {
    const dbInstance = deps.dbInstance ?? db;
    const existingList = await dbInstance
        .select()
        .from(knowledgeEngineTable)
        .where(eq(knowledgeEngineTable.id, 1))
        .limit(1);
    if (existingList.length > 0) {
        return existingList[0];
    }

    await dbInstance.insert(knowledgeEngineTable).values({ id: 1 }).onConflictDoNothing();
    const [created] = await dbInstance
        .select()
        .from(knowledgeEngineTable)
        .where(eq(knowledgeEngineTable.id, 1))
        .limit(1);
    if (!created) {
        throw new Error("Failed to initialize knowledge engine row");
    }
    return created;
}

export async function resolveActiveEmbeddingEndpoint(
    engine: KnowledgeEngine,
    deps: EmbeddingDeps = {},
): Promise<{ endpoint: ResolvedEmbeddingEndpoint | null; warningMessage: string | null }> {
    const model = engine.embeddingModel?.trim() ?? "";
    if (!model) {
        return { endpoint: null, warningMessage: "Embedding model is not configured" };
    }

    const timeoutSecond = clampInt(engine.timeoutSecond, 5, 300, 30);
    const batchSize = clampInt(engine.batchSize, 1, 128, 32);

    if (engine.connectionType === "model_provider") {
        if (engine.modelProviderId == null) {
            return { endpoint: null, warningMessage: "Linked model provider is missing or was deleted" };
        }
        const dbInstance = deps.dbInstance ?? db;
        const [provider] = await dbInstance
            .select()
            .from(modelProviderTable)
            .where(eq(modelProviderTable.id, engine.modelProviderId))
            .limit(1);
        if (!provider) {
            return { endpoint: null, warningMessage: "Linked model provider was deleted" };
        }
        if (provider.provider === "anthropic" || provider.authMethod !== "api_key") {
            return {
                endpoint: null,
                warningMessage: "Selected model provider does not support OpenAI compatible API key embeddings",
            };
        }

        let baseUrl: string;
        try {
            baseUrl = normalizeEmbeddingBaseUrl(provider.baseUrl);
        } catch (error) {
            return { endpoint: null, warningMessage: getSafeErrorMessage(error) };
        }
        if (!baseUrl) {
            return { endpoint: null, warningMessage: "Selected model provider base URL is empty" };
        }

        let apiKey = "no-key";
        if (provider.apiKey?.trim()) {
            try {
                apiKey = decrypt(provider.apiKey);
            } catch {
                return { endpoint: null, warningMessage: "Failed to decrypt model provider API key" };
            }
        }

        return {
            endpoint: {
                baseUrl,
                apiKey,
                model,
                timeoutSecond,
                batchSize,
                configHash: computeEmbeddingConfigHash(baseUrl, model),
            },
            warningMessage: null,
        };
    }

    if (!engine.customBaseUrl?.trim()) {
        return { endpoint: null, warningMessage: "Custom embedding base URL is not configured" };
    }

    let baseUrl: string;
    try {
        baseUrl = normalizeEmbeddingBaseUrl(engine.customBaseUrl);
    } catch (error) {
        return { endpoint: null, warningMessage: getSafeErrorMessage(error) };
    }

    let apiKey = "no-key";
    if (engine.customApiKey?.trim()) {
        try {
            apiKey = decrypt(engine.customApiKey);
        } catch {
            return { endpoint: null, warningMessage: "Failed to decrypt custom embedding API key" };
        }
    }

    return {
        endpoint: {
            baseUrl,
            apiKey,
            model,
            timeoutSecond,
            batchSize,
            configHash: computeEmbeddingConfigHash(baseUrl, model),
        },
        warningMessage: null,
    };
}

export async function getKnowledgeEngineResponse(deps: EmbeddingDeps = {}): Promise<KnowledgeEngineResponse> {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    const engine = await getOrCreateKnowledgeEngine(deps);
    const resolved = await resolveActiveEmbeddingEndpoint(engine, deps);
    const activeConfigHash = resolved.endpoint?.configHash ?? null;

    const totalChunkCount = countEnabledInternalChunk(sqliteClient);
    const targetDimension =
        activeConfigHash !== null && engine.indexedConfigHash === activeConfigHash
            ? engine.indexedDimension
            : engine.embeddingDimension;
    const embeddedChunkCount = countMatchingEmbeddedChunk(sqliteClient, activeConfigHash, targetDimension);

    const needsReindex =
        engine.mode === "hybrid" &&
        (totalChunkCount > embeddedChunkCount || engine.indexedConfigHash !== activeConfigHash);
    const warningMessage = engine.mode === "hybrid" ? resolved.warningMessage : null;

    const { customApiKey, ...safeEngine } = engine;
    return {
        ...safeEngine,
        hasCustomApiKey: Boolean(customApiKey?.trim()),
        totalChunkCount,
        embeddedChunkCount,
        needsReindex,
        warningMessage,
    };
}

export async function testKnowledgeEmbedding(
    input: KnowledgeEngineTestInput,
    deps: EmbeddingDeps = {},
): Promise<KnowledgeEngineTestResponse> {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    const startedAt = Date.now();

    const savedRow = sqliteClient
        .query("SELECT * FROM knowledge_engine WHERE id = 1 LIMIT 1")
        .get() as DatabaseRow | null;
    const savedEngine = parseSavedEngineRow(savedRow);

    const connectionType = input.connectionType ?? savedEngine?.connectionType ?? "model_provider";
    const model = (input.embeddingModel !== undefined ? input.embeddingModel : savedEngine?.embeddingModel)?.trim() ?? "";
    const timeoutSecond = clampInt(input.timeoutSecond ?? savedEngine?.timeoutSecond, 5, 300, 30);
    const batchSize = clampInt(savedEngine?.batchSize, 1, 128, 32);

    if (!model) {
        return {
            ok: false,
            dimension: null,
            latencyMs: Date.now() - startedAt,
            error: "Embedding model is required",
        };
    }

    let baseUrl = "";
    let apiKey = "no-key";

    if (connectionType === "model_provider") {
        const modelProviderId =
            input.modelProviderId !== undefined ? input.modelProviderId : (savedEngine?.modelProviderId ?? null);
        if (modelProviderId == null) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: "Model provider is required",
            };
        }
        const [provider] = await dbInstance
            .select()
            .from(modelProviderTable)
            .where(eq(modelProviderTable.id, modelProviderId))
            .limit(1);
        if (!provider) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: "Selected model provider was not found",
            };
        }
        if (provider.provider === "anthropic" || provider.authMethod !== "api_key") {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: "Selected model provider does not support OpenAI compatible API key embeddings",
            };
        }
        try {
            baseUrl = normalizeEmbeddingBaseUrl(provider.baseUrl);
        } catch (error) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: getSafeErrorMessage(error),
            };
        }
        if (!baseUrl) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: "Selected model provider base URL is empty",
            };
        }
        if (provider.apiKey?.trim()) {
            try {
                apiKey = decrypt(provider.apiKey);
            } catch {
                return {
                    ok: false,
                    dimension: null,
                    latencyMs: Date.now() - startedAt,
                    error: "Failed to decrypt model provider API key",
                };
            }
        }
    } else {
        const rawUrl = input.customBaseUrl !== undefined ? input.customBaseUrl : (savedEngine?.customBaseUrl ?? null);
        if (!rawUrl?.trim()) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: "Custom embedding base URL is required",
            };
        }
        try {
            baseUrl = normalizeEmbeddingBaseUrl(rawUrl);
        } catch (error) {
            return {
                ok: false,
                dimension: null,
                latencyMs: Date.now() - startedAt,
                error: getSafeErrorMessage(error),
            };
        }

        if (typeof input.customApiKey === "string") {
            const trimmedKey = input.customApiKey.trim();
            apiKey = trimmedKey.length > 0 ? trimmedKey : "no-key";
        } else if (input.customApiKey === undefined && savedEngine?.customBaseUrl && savedEngine.customApiKey) {
            let savedNormalizedUrl = "";
            try {
                savedNormalizedUrl = normalizeEmbeddingBaseUrl(savedEngine.customBaseUrl);
            } catch {
                savedNormalizedUrl = "";
            }
            if (savedNormalizedUrl && savedNormalizedUrl === baseUrl) {
                try {
                    apiKey = decrypt(savedEngine.customApiKey);
                } catch {
                    return {
                        ok: false,
                        dimension: null,
                        latencyMs: Date.now() - startedAt,
                        error: "Failed to decrypt saved custom API key",
                    };
                }
            }
        }
    }

    const endpoint: ResolvedEmbeddingEndpoint = {
        baseUrl,
        apiKey,
        model,
        timeoutSecond,
        batchSize,
        configHash: computeEmbeddingConfigHash(baseUrl, model),
    };

    try {
        const client = deps.embedBatchClient ?? defaultEmbedBatchClient;
        const vectorList = await client([TEST_PROBE_TEXT], endpoint);
        if (vectorList.length !== 1) {
            throw new Error(`Expected 1 embedding vector, received ${vectorList.length}`);
        }
        const normalized = normalizeEmbeddingVector(vectorList[0]);
        return {
            ok: true,
            dimension: normalized.length,
            latencyMs: Date.now() - startedAt,
            error: null,
        };
    } catch (error) {
        return {
            ok: false,
            dimension: null,
            latencyMs: Date.now() - startedAt,
            error: getSafeErrorMessage(error, apiKey),
        };
    }
}

export async function embedQueryText(
    query: string,
    deps: EmbeddingDeps = {},
): Promise<{ vector: Float32Array; configHash: string; dimension: number } | null> {
    const trimmed = query.trim();
    if (!trimmed) return null;

    const engine = await getOrCreateKnowledgeEngine(deps);
    if (engine.mode !== "hybrid") return null;

    const { endpoint } = await resolveActiveEmbeddingEndpoint(engine, deps);
    if (!endpoint) return null;

    const cacheKey = `${endpoint.configHash}\0${trimmed}`;
    const cached = readQueryCache(cacheKey);
    if (cached) {
        return {
            vector: cached.vector,
            configHash: cached.configHash,
            dimension: cached.dimension,
        };
    }

    try {
        const vectorList = await invokeEmbeddingBatchWithRetry([trimmed], endpoint, undefined, deps);
        if (vectorList.length !== 1) {
            throw new Error(`Expected 1 query embedding vector, received ${vectorList.length}`);
        }
        const vector = normalizeEmbeddingVector(vectorList[0]);
        writeQueryCache(cacheKey, {
            vector,
            configHash: endpoint.configHash,
            dimension: vector.length,
            expiresAt: Date.now() + QUERY_CACHE_TTL_MS,
        });
        return {
            vector,
            configHash: endpoint.configHash,
            dimension: vector.length,
        };
    } catch (error) {
        logError(`Query embedding failed (${getSafeErrorMessage(error, endpoint.apiKey)})`, undefined, "Knowledge");
        return null;
    }
}

function queryCandidateChunkList(
    sqliteClient: Database,
    endpoint: ResolvedEmbeddingEndpoint,
    engine: KnowledgeEngine,
    options: { force: boolean; sourceId?: number },
): ChunkEmbedRow[] {
    const conditionList = [ENABLED_INTERNAL_SOURCE_CLAUSE];
    const paramList: (string | number)[] = [];

    if (options.sourceId !== undefined) {
        conditionList.push("c.source_id = ?");
        paramList.push(options.sourceId);
    }

    if (!options.force) {
        const expectedDimension =
            engine.indexedConfigHash === endpoint.configHash ? engine.indexedDimension : null;
        if (expectedDimension !== null) {
            conditionList.push(
                "(c.embedding IS NULL OR c.embedding_config_hash IS NULL OR c.embedding_config_hash != ? OR c.embedding_dimension IS NULL OR c.embedding_dimension != ?)",
            );
            paramList.push(endpoint.configHash, expectedDimension);
        } else {
            conditionList.push(
                "(c.embedding IS NULL OR c.embedding_config_hash IS NULL OR c.embedding_config_hash != ? OR c.embedding_dimension IS NULL)",
            );
            paramList.push(endpoint.configHash);
        }
    }

    const sql = `
        SELECT
            c.id AS id,
            c.heading_path AS heading_path,
            c.content AS content,
            n.title AS title,
            n.path AS path
        FROM knowledge_chunk c
        INNER JOIN knowledge_note n ON n.id = c.note_id
        INNER JOIN knowledge_source s ON s.id = c.source_id
        WHERE ${conditionList.join(" AND ")}
        ORDER BY c.id ASC
    `;
    return sqliteClient.query(sql).all(...paramList) as ChunkEmbedRow[];
}

async function runReindexLoop(
    state: CoordinatorState,
    engine: KnowledgeEngine,
    endpoint: ResolvedEmbeddingEndpoint,
    options: { force: boolean; sourceId?: number },
    deps: EmbeddingDeps,
): Promise<void> {
    const { sqliteClient } = state;
    const { signal } = state.controller;

    try {
        const candidateList = queryCandidateChunkList(sqliteClient, endpoint, engine, options);
        let detectedDimension: number | null =
            options.force && options.sourceId === undefined
                ? null
                : engine.indexedConfigHash === endpoint.configHash
                  ? engine.indexedDimension
                  : null;
        let updatedEmbeddingDimension = false;

        const updateChunkStmt = sqliteClient.query(
            `UPDATE knowledge_chunk
             SET embedding = ?,
                 embedding_model = ?,
                 embedding_dimension = ?,
                 embedding_config_hash = ?,
                 updated_at = ?
             WHERE id = ?`,
        );

        for (let offset = 0; offset < candidateList.length; offset += endpoint.batchSize) {
            if (state.abortedByCaller || signal.aborted) return;

            const batchList = candidateList.slice(offset, offset + endpoint.batchSize);
            const inputList = batchList.map((row) =>
                formatChunkEmbeddingText({
                    title: row.title,
                    path: row.path,
                    headingPath: row.heading_path,
                    content: row.content,
                }),
            );

            const rawVectorList = await invokeEmbeddingBatchWithRetry(inputList, endpoint, signal, deps);
            if (state.abortedByCaller || signal.aborted) return;

            if (rawVectorList.length !== batchList.length) {
                throw new Error(
                    `Embedding batch length mismatch (expected ${batchList.length}, received ${rawVectorList.length})`,
                );
            }

            const normalizedList: Float32Array[] = [];
            for (const rawVector of rawVectorList) {
                const normalized = normalizeEmbeddingVector(rawVector);
                if (detectedDimension === null) {
                    detectedDimension = normalized.length;
                } else if (normalized.length !== detectedDimension) {
                    throw new Error(
                        `Embedding dimension mismatch (expected ${detectedDimension}, received ${normalized.length})`,
                    );
                }
                normalizedList.push(normalized);
            }

            const batchDimension = detectedDimension;
            if (batchDimension === null) continue;

            const commitBatch = sqliteClient.transaction(() => {
                const nowUnix = Math.floor(Date.now() / 1000);
                for (let i = 0; i < batchList.length; i += 1) {
                    const normalized = normalizedList[i];
                    updateChunkStmt.run(
                        serializeEmbeddingVector(normalized),
                        endpoint.model,
                        normalized.length,
                        endpoint.configHash,
                        nowUnix,
                        batchList[i].id,
                    );
                }
                if (!updatedEmbeddingDimension) {
                    sqliteClient
                        .query("UPDATE knowledge_engine SET embedding_dimension = ?, updated_at = ? WHERE id = 1")
                        .run(batchDimension, nowUnix);
                    updatedEmbeddingDimension = true;
                }
            });
            commitBatch();
        }

        if (state.abortedByCaller || signal.aborted) return;

        const finalDimension =
            detectedDimension ??
            findMatchingDimension(sqliteClient, endpoint.configHash) ??
            (engine.indexedConfigHash === endpoint.configHash ? engine.indexedDimension : null);
        const totalChunkCount = countEnabledInternalChunk(sqliteClient);
        const embeddedChunkCount = countMatchingEmbeddedChunk(sqliteClient, endpoint.configHash, finalDimension);
        const nowUnix = Math.floor(Date.now() / 1000);

        if (embeddedChunkCount >= totalChunkCount) {
            sqliteClient
                .query(
                    `UPDATE knowledge_engine
                     SET embedding_dimension = ?,
                         indexed_model = ?,
                         indexed_dimension = ?,
                         indexed_config_hash = ?,
                         reindex_status = 'completed',
                         reindex_error = NULL,
                         last_reindexed_at = ?,
                         updated_at = ?
                     WHERE id = 1`,
                )
                .run(finalDimension, endpoint.model, finalDimension, endpoint.configHash, nowUnix, nowUnix);
        } else {
            sqliteClient
                .query(
                    `UPDATE knowledge_engine
                     SET reindex_status = 'completed',
                         reindex_error = NULL,
                         last_reindexed_at = ?,
                         updated_at = ?
                     WHERE id = 1`,
                )
                .run(nowUnix, nowUnix);
        }

        log(
            `Knowledge embedding pass completed (embedded=${embeddedChunkCount}/${totalChunkCount})`,
            "Knowledge",
        );
    } catch (error) {
        if (state.abortedByCaller || signal.aborted || isAbortError(error, signal) || isClosedDatabaseError(error)) {
            return;
        }
        const safeMessage = getSafeErrorMessage(error, endpoint.apiKey);
        logError(`Knowledge reindex failed (${safeMessage})`, undefined, "Knowledge");
        try {
            const nowUnix = Math.floor(Date.now() / 1000);
            sqliteClient
                .query(
                    `UPDATE knowledge_engine
                     SET reindex_status = 'failed',
                         reindex_error = ?,
                         updated_at = ?
                     WHERE id = 1`,
                )
                .run(safeMessage, nowUnix);
        } catch {
            // Ignore closed database errors during shutdown
        }
    } finally {
        if (activeReindex === state) {
            activeReindex = null;
        }
        if (!state.abortedByCaller && pendingEnqueue !== null) {
            const next = pendingEnqueue;
            pendingEnqueue = null;
            if (next.runAll || next.sourceIdSet.size !== 1) {
                void startKnowledgeReindex({ force: next.force }, next.deps).catch((err) =>
                    logError("Failed to start chained knowledge reindex", err, "Knowledge"),
                );
            } else {
                const [nextSourceId] = next.sourceIdSet;
                void startKnowledgeReindex({ force: next.force, sourceId: nextSourceId }, next.deps).catch((err) =>
                    logError("Failed to start chained knowledge reindex", err, "Knowledge"),
                );
            }
        }
    }
}

export async function startKnowledgeReindex(
    options: { force?: boolean; sourceId?: number } = {},
    deps: EmbeddingDeps = {},
): Promise<KnowledgeReindexResponse> {
    const dbInstance = deps.dbInstance ?? db;
    const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
    const engine = await getOrCreateKnowledgeEngine(deps);
    const totalChunkCount = countEnabledInternalChunk(sqliteClient);

    const resolved = await resolveActiveEmbeddingEndpoint(engine, deps);
    if (!resolved.endpoint) {
        return {
            status: "failed",
            started: false,
            totalChunkCount,
            message: resolved.warningMessage ?? "Embedding endpoint is not configured",
        };
    }

    if (activeReindex !== null) {
        return {
            status: "running",
            started: false,
            totalChunkCount,
            message: "Knowledge reindex is already running",
        };
    }

    const nowUnix = Math.floor(Date.now() / 1000);
    sqliteClient
        .query(
            `UPDATE knowledge_engine
             SET reindex_status = 'running',
                 reindex_error = NULL,
                 updated_at = ?
             WHERE id = 1`,
        )
        .run(nowUnix);

    const controller = new AbortController();
    const state: CoordinatorState = {
        controller,
        promise: Promise.resolve(),
        sqliteClient,
        abortedByCaller: false,
    };
    activeReindex = state;
    state.promise = runReindexLoop(
        state,
        engine,
        resolved.endpoint,
        { force: Boolean(options.force), sourceId: options.sourceId },
        deps,
    );

    return {
        status: "running",
        started: true,
        totalChunkCount,
        message: null,
    };
}

export function abortActiveKnowledgeReindex(): void {
    pendingEnqueue = null;
    const state = activeReindex;
    if (!state) return;

    state.abortedByCaller = true;
    activeReindex = null;
    state.controller.abort();

    try {
        const nowUnix = Math.floor(Date.now() / 1000);
        state.sqliteClient
            .query(
                `UPDATE knowledge_engine
                 SET reindex_status = 'idle',
                     reindex_error = NULL,
                     updated_at = ?
                 WHERE id = 1`,
            )
            .run(nowUnix);
    } catch {
        // Ignore database close errors during shutdown cleanup
    }
}

function queuePendingSource(sourceId: number, deps: EmbeddingDeps): void {
    if (!pendingEnqueue) {
        pendingEnqueue = {
            force: false,
            runAll: false,
            sourceIdSet: new Set([sourceId]),
            deps,
        };
    } else {
        pendingEnqueue.sourceIdSet.add(sourceId);
        pendingEnqueue.deps = deps;
    }
}

export function enqueueSourceEmbedding(sourceId: number, deps: EmbeddingDeps = {}): void {
    if (activeReindex !== null) {
        queuePendingSource(sourceId, deps);
        return;
    }

    void (async () => {
        try {
            const dbInstance = deps.dbInstance ?? db;
            const sqliteClient = deps.sqliteClient ?? dbInstance.$client;
            const engine = await getOrCreateKnowledgeEngine(deps);
            if (engine.mode !== "hybrid") return;

            const resolved = await resolveActiveEmbeddingEndpoint(engine, deps);
            if (!resolved.endpoint) return;

            const candidateList = queryCandidateChunkList(sqliteClient, resolved.endpoint, engine, {
                force: false,
                sourceId,
            });
            if (candidateList.length === 0) return;

            let result = await startKnowledgeReindex({ sourceId }, deps);
            while (!result.started && result.status === "running") {
                queuePendingSource(sourceId, deps);
                if (activeReindex !== null) {
                    return;
                }
                const next = pendingEnqueue;
                pendingEnqueue = null;
                if (!next) {
                    return;
                }
                const nextSourceId =
                    next.runAll || next.sourceIdSet.size !== 1 ? undefined : [...next.sourceIdSet][0];
                result = await startKnowledgeReindex({ force: next.force, sourceId: nextSourceId }, next.deps);
            }
        } catch (error) {
            logError(`Failed to enqueue source embedding (${sourceId})`, error, "Knowledge");
        }
    })();
}

export function clearQueryEmbeddingCache(): void {
    queryEmbeddingCache.clear();
}
