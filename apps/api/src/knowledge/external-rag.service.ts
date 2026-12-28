import type { KnowledgeSource } from "@proval/db/schema";
import type {
    ExternalRagAuthType,
    ExternalRagTestResponse,
    KnowledgeSearchResultResponse,
    KnowledgeWorkflow,
} from "@proval/types";
import { z } from "zod";
import { decrypt } from "../util/encrypt.js";
import { logError } from "../util/log.js";

export type ExternalRagEndpointConfig = {
    sourceId: number;
    sourceName: string;
    url: string;
    authType: ExternalRagAuthType;
    authHeaderName: string | null;
    authSecretPlain: string | null;
    timeoutSecond: number;
    extraHeaderMap: Record<string, string>;
    maxNoteCharacterCount: number;
};

type ExternalRagRequestPayload = {
    query: string;
    limit: number;
    sourceName: string;
    context: {
        repositoryPath?: string;
        workflow?: KnowledgeWorkflow | "connectivity_test";
    };
};

const MAX_RESPONSE_BYTE_COUNT = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_SECOND = 15;
const MIN_TIMEOUT_SECOND = 1;
const MAX_TIMEOUT_SECOND = 120;
const DEFAULT_QUERY_LIMIT = 8;
const MAX_QUERY_LIMIT = 30;
const DEFAULT_MAX_NOTE_CHARACTER_COUNT = 12000;
const MAX_NOTE_CHARACTER_COUNT_LIMIT = 200000;
const SNIPPET_MAX_CHARACTER_COUNT = 320;
const TEST_SAMPLE_MAX_COUNT = 3;
const DEFAULT_TEST_QUERY = "Signet connectivity test";
const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const RESERVED_EXTRA_HEADER_NAME_SET = new Set([
    "authorization",
    "connection",
    "content-length",
    "content-type",
    "host",
    "transfer-encoding",
    "user-agent",
]);
const RESERVED_AUTH_HEADER_NAME_SET = new Set([
    "connection",
    "content-length",
    "content-type",
    "host",
    "transfer-encoding",
    "user-agent",
]);

const extraHeaderRecordSchema = z.record(z.string(), z.string());

const externalRagItemSchema = z.object({
    title: z.string().nullable().optional(),
    path: z.string().nullable().optional(),
    headingPath: z.string().nullable().optional(),
    content: z.string().refine((value) => value.trim().length > 0, {
        message: "content must be a non empty string",
    }),
    score: z.number().finite().nullable().optional(),
    url: z.string().nullable().optional(),
});

const externalRagResponseSchema = z
    .object({
        results: z.array(externalRagItemSchema).optional(),
        resultList: z.array(externalRagItemSchema).optional(),
    })
    .refine((data) => Array.isArray(data.results) || Array.isArray(data.resultList), {
        message: "response must contain results or resultList array",
    });

type ExternalRagResponseItem = z.infer<typeof externalRagItemSchema>;

function clampInt(value: number | null | undefined, min: number, max: number, fallback: number): number {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    const rounded = Math.trunc(value);
    if (rounded < min) return min;
    if (rounded > max) return max;
    return rounded;
}

export function validateExternalRagUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (!trimmed) {
        throw new Error("External RAG URL is required");
    }

    let parsed: URL;
    try {
        parsed = new URL(trimmed);
    } catch {
        throw new Error("External RAG URL is invalid");
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("External RAG URL must use http or https protocol");
    }
    if (!parsed.hostname) {
        throw new Error("External RAG URL hostname is required");
    }

    return parsed.toString();
}

export function parseExtraHeaderJson(raw: string | null | undefined): Record<string, string> {
    if (raw === null || raw === undefined) return {};
    const trimmed = raw.trim();
    if (!trimmed) return {};

    let parsed: unknown;
    try {
        parsed = JSON.parse(trimmed);
    } catch {
        throw new Error("External RAG extra headers must be valid JSON");
    }

    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("External RAG extra headers must be a JSON object");
    }

    const recordResult = extraHeaderRecordSchema.safeParse(parsed);
    if (!recordResult.success) {
        throw new Error("External RAG extra header values must be strings");
    }

    const headerMap: Record<string, string> = {};
    for (const [rawKey, rawValue] of Object.entries(recordResult.data)) {
        const key = rawKey.trim();
        if (!key || !HEADER_NAME_PATTERN.test(key)) {
            throw new Error("External RAG extra header name is invalid");
        }
        if (CONTROL_CHAR_PATTERN.test(rawValue)) {
            throw new Error("External RAG extra header value contains invalid control characters");
        }
        if (RESERVED_EXTRA_HEADER_NAME_SET.has(key.toLowerCase())) {
            throw new Error("External RAG extra header name is reserved");
        }
        headerMap[key] = rawValue;
    }

    return headerMap;
}

export function redactSecretFromMessage(message: string, secret: string | null | undefined): string {
    let redacted = message;
    if (secret && secret.length > 0) {
        redacted = redacted.split(secret).join("[REDACTED]");
        const trimmedSecret = secret.trim();
        if (trimmedSecret && trimmedSecret !== secret) {
            redacted = redacted.split(trimmedSecret).join("[REDACTED]");
        }
        const encodedSecret = encodeURIComponent(secret);
        if (encodedSecret && encodedSecret !== secret) {
            redacted = redacted.split(encodedSecret).join("[REDACTED]");
        }
    }
    redacted = redacted.replace(/Bearer\s+[^\s'"]+/gi, "Bearer [REDACTED]");
    redacted = redacted.replace(/Basic\s+[A-Za-z0-9+/=]{8,}/gi, "Basic [REDACTED]");
    return redacted;
}

function getSafeErrorMessage(error: unknown, secret: string | null | undefined): string {
    const raw = error instanceof Error ? error.message : String(error);
    return redactSecretFromMessage(raw, secret);
}

function buildRequestHeader(config: ExternalRagEndpointConfig): Record<string, string> {
    const authHeaderNameLower =
        config.authType === "bearer"
            ? "authorization"
            : config.authType === "header"
              ? (config.authHeaderName?.trim().toLowerCase() ?? "")
              : "";

    const headerMap: Record<string, string> = {};
    for (const [rawKey, rawValue] of Object.entries(config.extraHeaderMap)) {
        const key = rawKey.trim();
        if (!key || !HEADER_NAME_PATTERN.test(key)) {
            throw new Error("External RAG extra header name is invalid");
        }
        if (CONTROL_CHAR_PATTERN.test(rawValue)) {
            throw new Error("External RAG extra header value contains invalid control characters");
        }
        const keyLower = key.toLowerCase();
        if (RESERVED_EXTRA_HEADER_NAME_SET.has(keyLower) || (authHeaderNameLower && keyLower === authHeaderNameLower)) {
            continue;
        }
        headerMap[key] = rawValue;
    }

    headerMap["Content-Type"] = "application/json";
    headerMap["User-Agent"] = "Signet";

    if (config.authType === "bearer") {
        const secret = config.authSecretPlain?.trim() ?? "";
        if (!secret) {
            throw new Error("External RAG bearer secret is required");
        }
        if (CONTROL_CHAR_PATTERN.test(secret)) {
            throw new Error("External RAG auth secret contains invalid control characters");
        }
        headerMap["Authorization"] = `Bearer ${secret}`;
    } else if (config.authType === "header") {
        const headerName = config.authHeaderName?.trim() ?? "";
        if (!headerName || !HEADER_NAME_PATTERN.test(headerName)) {
            throw new Error("External RAG auth header name is invalid");
        }
        if (RESERVED_AUTH_HEADER_NAME_SET.has(headerName.toLowerCase())) {
            throw new Error("External RAG auth header name is reserved");
        }
        const secret = config.authSecretPlain?.trim() ?? "";
        if (!secret) {
            throw new Error("External RAG auth secret is required");
        }
        if (CONTROL_CHAR_PATTERN.test(secret)) {
            throw new Error("External RAG auth secret contains invalid control characters");
        }
        headerMap[headerName] = secret;
    }

    return headerMap;
}

async function cancelBodySafely(response: Response): Promise<void> {
    try {
        await response.body?.cancel();
    } catch {
        return;
    }
}

async function readResponseTextWithLimit(response: Response): Promise<string> {
    const contentLengthHeader = response.headers.get("content-length");
    if (contentLengthHeader) {
        const declaredLength = Number.parseInt(contentLengthHeader, 10);
        if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTE_COUNT) {
            await cancelBodySafely(response);
            throw new Error("External RAG response body exceeds 2 MiB limit");
        }
    }

    if (!response.body) {
        return "";
    }

    const reader = response.body.getReader();
    const chunkList: Uint8Array[] = [];
    let totalByteCount = 0;

    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            totalByteCount += value.byteLength;
            if (totalByteCount > MAX_RESPONSE_BYTE_COUNT) {
                try {
                    await reader.cancel();
                } catch {
                    // ignore stream cancel error after size rejection
                }
                throw new Error("External RAG response body exceeds 2 MiB limit");
            }
            chunkList.push(value);
        }
    } finally {
        reader.releaseLock();
    }

    const merged = new Uint8Array(totalByteCount);
    let offset = 0;
    for (const chunk of chunkList) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

function normalizeOptionalHttpUrl(rawUrl: string): string | null {
    if (!rawUrl) return null;
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return null;
        }
        return parsed.toString();
    } catch {
        return null;
    }
}

function formatSnippet(content: string): string {
    const collapsed = content.replace(/\s+/g, " ").trim();
    if (collapsed.length <= SNIPPET_MAX_CHARACTER_COUNT) {
        return collapsed;
    }
    return `${collapsed.slice(0, SNIPPET_MAX_CHARACTER_COUNT - 3)}...`;
}

function mapItemToSearchResult(
    item: ExternalRagResponseItem,
    config: ExternalRagEndpointConfig,
    maxNoteCharacterCount: number,
): KnowledgeSearchResultResponse {
    const trimmedContent = item.content.trim();
    const content =
        trimmedContent.length > maxNoteCharacterCount ? trimmedContent.slice(0, maxNoteCharacterCount) : trimmedContent;
    const rawUrl = item.url?.trim() ?? "";
    const rawTitle = item.title?.trim() ?? "";
    const path = item.path?.trim() || rawUrl || rawTitle || "external";
    const title = rawTitle || path;
    const headingPath = item.headingPath?.trim() ?? "";
    const score = typeof item.score === "number" && Number.isFinite(item.score) ? item.score : 0;

    return {
        chunkId: null,
        noteId: null,
        sourceId: config.sourceId,
        sourceName: config.sourceName,
        sourceType: "external_rag",
        path,
        title,
        headingPath,
        content,
        snippet: formatSnippet(content),
        score,
        matchType: "external",
        linkList: [],
        url: normalizeOptionalHttpUrl(rawUrl),
    };
}

async function executeExternalRagRequest(
    config: ExternalRagEndpointConfig,
    payload: ExternalRagRequestPayload,
    fetchImpl: typeof fetch,
): Promise<KnowledgeSearchResultResponse[]> {
    const validatedUrl = validateExternalRagUrl(config.url);
    const headerMap = buildRequestHeader(config);
    const timeoutSecond = clampInt(
        config.timeoutSecond,
        MIN_TIMEOUT_SECOND,
        MAX_TIMEOUT_SECOND,
        DEFAULT_TIMEOUT_SECOND,
    );
    const maxNoteCharacterCount = clampInt(
        config.maxNoteCharacterCount,
        1,
        MAX_NOTE_CHARACTER_COUNT_LIMIT,
        DEFAULT_MAX_NOTE_CHARACTER_COUNT,
    );

    const response = await fetchImpl(validatedUrl, {
        method: "POST",
        headers: headerMap,
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutSecond * 1000),
    });

    if (response.redirected || (response.status >= 300 && response.status < 400)) {
        await cancelBodySafely(response);
        throw new Error("External RAG HTTP redirects are not allowed");
    }

    if (!response.ok) {
        await cancelBodySafely(response);
        throw new Error(`External RAG request failed with HTTP ${response.status}`);
    }

    const rawBody = await readResponseTextWithLimit(response);

    let parsedJson: unknown;
    try {
        parsedJson = JSON.parse(rawBody);
    } catch {
        throw new Error("External RAG response body is not valid JSON");
    }

    const validatedResponse = externalRagResponseSchema.safeParse(parsedJson);
    if (!validatedResponse.success) {
        const firstIssue = validatedResponse.error.issues[0];
        const issuePath = firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join(".")} ` : "";
        const issueDetail = firstIssue?.message ?? "invalid response shape";
        throw new Error(`External RAG response schema invalid (${issuePath}${issueDetail})`);
    }

    const itemList = validatedResponse.data.results ?? validatedResponse.data.resultList ?? [];
    return itemList.map((item) => mapItemToSearchResult(item, config, maxNoteCharacterCount));
}

export async function queryExternalRagSource(
    source: KnowledgeSource,
    query: string,
    options: {
        limit?: number;
        repositoryPath?: string;
        workflow?: KnowledgeWorkflow;
        fetchImpl?: typeof fetch;
    } = {},
): Promise<KnowledgeSearchResultResponse[]> {
    if (source.sourceType !== "external_rag") return [];
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return [];
    if (!source.externalRagUrl?.trim()) return [];

    let authSecretPlain: string | null = null;
    try {
        const authType: ExternalRagAuthType = source.externalRagAuthType ?? "none";
        if (authType !== "none" && source.externalRagAuthSecret?.trim()) {
            try {
                authSecretPlain = decrypt(source.externalRagAuthSecret);
            } catch {
                throw new Error("Failed to decrypt external RAG auth secret");
            }
        }

        const extraHeaderMap = parseExtraHeaderJson(source.externalRagExtraHeaderJson);
        const limit = clampInt(options.limit ?? source.maxSearchResultCount, 1, MAX_QUERY_LIMIT, DEFAULT_QUERY_LIMIT);

        const context: ExternalRagRequestPayload["context"] = {};
        if (options.repositoryPath?.trim()) {
            context.repositoryPath = options.repositoryPath.trim();
        }
        if (options.workflow) {
            context.workflow = options.workflow;
        }

        const config: ExternalRagEndpointConfig = {
            sourceId: source.id,
            sourceName: source.name,
            url: source.externalRagUrl,
            authType,
            authHeaderName: source.externalRagAuthHeaderName,
            authSecretPlain,
            timeoutSecond: source.externalRagTimeoutSecond ?? DEFAULT_TIMEOUT_SECOND,
            extraHeaderMap,
            maxNoteCharacterCount: source.maxNoteCharacterCount,
        };

        const resultList = await executeExternalRagRequest(
            config,
            {
                query: trimmedQuery,
                limit,
                sourceName: source.name,
                context,
            },
            options.fetchImpl ?? fetch,
        );
        return resultList.slice(0, limit);
    } catch (error) {
        const safeMessage = getSafeErrorMessage(error, authSecretPlain);
        logError(`External RAG query failed for ${source.name} (${safeMessage})`, undefined, "Knowledge");
        return [];
    }
}

export async function testExternalRagConfig(
    config: ExternalRagEndpointConfig,
    options: { query?: string; fetchImpl?: typeof fetch } = {},
): Promise<ExternalRagTestResponse> {
    const startedAt = Date.now();
    try {
        const query = options.query?.trim() || DEFAULT_TEST_QUERY;
        const resultList = await executeExternalRagRequest(
            config,
            {
                query,
                limit: 1,
                sourceName: config.sourceName,
                context: {
                    workflow: "connectivity_test",
                },
            },
            options.fetchImpl ?? fetch,
        );

        return {
            ok: true,
            latencyMs: Date.now() - startedAt,
            resultCount: resultList.length,
            sampleList: resultList.slice(0, TEST_SAMPLE_MAX_COUNT),
            error: null,
        };
    } catch (error) {
        return {
            ok: false,
            latencyMs: Date.now() - startedAt,
            resultCount: 0,
            sampleList: [],
            error: getSafeErrorMessage(error, config.authSecretPlain),
        };
    }
}
