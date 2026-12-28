import type { Context, Handler } from "hono";
import z from "zod";
import db, {
    eq,
    knowledgeEngineTable,
    knowledgeSourceTable,
    modelProviderTable,
    type KnowledgeSource,
} from "@proval/db";
import type { ExternalRagAuthType, KnowledgeSourceResponse } from "@proval/types";
import {
    abortActiveKnowledgeReindex,
    getKnowledgeEngineResponse,
    getOrCreateKnowledgeEngine,
    normalizeEmbeddingBaseUrl,
    startKnowledgeReindex,
    testKnowledgeEmbedding,
} from "../../knowledge/embedding.service.js";
import {
    parseExtraHeaderJson,
    testExternalRagConfig,
    validateExternalRagUrl,
    type ExternalRagEndpointConfig,
} from "../../knowledge/external-rag.service.js";
import {
    getKnowledgeNote,
    listKnowledgeNoteBySourceId,
    searchKnowledge,
} from "../../knowledge/knowledge.service.js";
import { syncKnowledgeSource } from "../../knowledge/source-sync.service.js";
import { decrypt, encrypt } from "../../util/encrypt.js";

const HEADER_NAME_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const RESERVED_AUTH_HEADER_NAME_SET = new Set([
    "connection",
    "content-length",
    "content-type",
    "host",
    "transfer-encoding",
    "user-agent",
]);

const stringArraySchema = z.array(z.string().trim().min(1)).max(100);

const knowledgeEngineUpdateSchema = z.object({
    mode: z.enum(["fts", "hybrid"]).optional(),
    connectionType: z.enum(["model_provider", "custom"]).optional(),
    modelProviderId: z.number().int().positive().nullable().optional(),
    customBaseUrl: z.string().trim().max(500).nullable().optional(),
    customApiKey: z.string().trim().max(1000).nullable().optional(),
    embeddingModel: z.string().trim().max(200).nullable().optional(),
    timeoutSecond: z.number().int().min(5).max(300).optional(),
    batchSize: z.number().int().min(1).max(128).optional(),
});

const knowledgeEngineTestSchema = z.object({
    connectionType: z.enum(["model_provider", "custom"]).optional(),
    modelProviderId: z.number().int().positive().nullable().optional(),
    customBaseUrl: z.string().trim().max(500).nullable().optional(),
    customApiKey: z.string().trim().max(1000).nullable().optional(),
    embeddingModel: z.string().trim().max(200).nullable().optional(),
    timeoutSecond: z.number().int().min(5).max(300).optional(),
});

const knowledgeReindexSchema = z.object({
    force: z.boolean().optional(),
});

const knowledgeSourceBaseSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    sourceType: z.enum(["git_repository", "local_directory", "external_rag"]),
    enabled: z.boolean().optional(),
    isGlobalDefault: z.boolean().optional(),
    enabledForPrReview: z.boolean().optional(),
    enabledForIssueOpen: z.boolean().optional(),
    enabledForReply: z.boolean().optional(),
    provider: z.enum(["gitlab", "github", "forgejo"]).nullable().optional(),
    gitProviderAccessId: z.number().int().positive().nullable().optional(),
    githubInstallationId: z.number().int().positive().nullable().optional(),
    externalRepositoryId: z.number().int().positive().nullable().optional(),
    repositoryPath: z.string().trim().max(300).nullable().optional(),
    branch: z.string().trim().min(1).max(200).optional(),
    localPath: z.string().trim().max(500).nullable().optional(),
    externalRagUrl: z.string().trim().max(1000).nullable().optional(),
    externalRagAuthType: z.enum(["none", "bearer", "header"]).nullable().optional(),
    externalRagAuthHeaderName: z.string().trim().max(200).nullable().optional(),
    externalRagAuthSecret: z.string().trim().max(2000).nullable().optional(),
    externalRagTimeoutSecond: z.number().int().min(1).max(120).nullable().optional(),
    externalRagExtraHeaderJson: z.string().trim().max(4000).nullable().optional(),
    includePathList: stringArraySchema.optional(),
    excludePathList: stringArraySchema.optional(),
    extensionList: stringArraySchema.optional(),
    maxNoteCharacterCount: z.number().int().min(500).max(100_000).optional(),
    maxSearchResultCount: z.number().int().min(1).max(30).optional(),
    syncIntervalMinute: z.number().int().min(0).max(10_080).optional(),
});

const externalRagTestSchema = z.object({
    sourceId: z.number().int().positive().optional(),
    name: z.string().trim().max(120).optional(),
    externalRagUrl: z.string().trim().max(1000).optional(),
    externalRagAuthType: z.enum(["none", "bearer", "header"]).optional(),
    externalRagAuthHeaderName: z.string().trim().max(200).nullable().optional(),
    externalRagAuthSecret: z.string().trim().max(2000).nullable().optional(),
    externalRagTimeoutSecond: z.number().int().min(1).max(120).nullable().optional(),
    externalRagExtraHeaderJson: z.string().trim().max(4000).nullable().optional(),
    maxNoteCharacterCount: z.number().int().min(500).max(100_000).optional(),
    query: z.string().trim().max(1000).optional(),
});

const externalRagSourceTestBodySchema = z.object({
    query: z.string().trim().max(1000).optional(),
});

async function readJsonBody(
    c: Context,
    allowEmpty: boolean,
): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
    const rawText = await c.req.text();
    if (!rawText.trim()) {
        if (allowEmpty) return { ok: true, value: {} };
        return { ok: false, error: "Request body is required" };
    }
    try {
        return { ok: true, value: JSON.parse(rawText) };
    } catch {
        return { ok: false, error: "Invalid JSON body" };
    }
}

function toKnowledgeSourceResponse(source: KnowledgeSource): KnowledgeSourceResponse {
    const { externalRagAuthSecret, ...rest } = source;
    return {
        ...rest,
        hasExternalRagAuthSecret: Boolean(externalRagAuthSecret?.trim()),
    };
}

function tryNormalizeEmbeddingUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    try {
        return normalizeEmbeddingBaseUrl(rawUrl);
    } catch {
        return null;
    }
}

function tryNormalizeExternalRagUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    try {
        return validateExternalRagUrl(rawUrl);
    } catch {
        return null;
    }
}

function validateAuthHeaderName(rawName: string | null | undefined): { name: string | null; error: string | null } {
    const trimmed = rawName?.trim() ?? "";
    if (!trimmed) {
        return { name: null, error: "externalRagAuthHeaderName is required for header auth" };
    }
    if (!HEADER_NAME_PATTERN.test(trimmed)) {
        return { name: null, error: "externalRagAuthHeaderName is invalid" };
    }
    if (RESERVED_AUTH_HEADER_NAME_SET.has(trimmed.toLowerCase())) {
        return { name: null, error: "externalRagAuthHeaderName is reserved" };
    }
    return { name: trimmed, error: null };
}

async function validateEmbeddingModelProvider(modelProviderId: number): Promise<string | null> {
    const [provider] = await db
        .select({
            id: modelProviderTable.id,
            provider: modelProviderTable.provider,
            authMethod: modelProviderTable.authMethod,
        })
        .from(modelProviderTable)
        .where(eq(modelProviderTable.id, modelProviderId))
        .limit(1);

    if (!provider) {
        return "Selected model provider was not found";
    }
    if (provider.provider === "anthropic") {
        return "Anthropic model providers are not supported for embeddings";
    }
    if (provider.authMethod !== "api_key") {
        return "Only API key model providers are supported for embeddings";
    }
    return null;
}

function validateSourceTarget(data: {
    sourceType: KnowledgeSource["sourceType"];
    provider?: "gitlab" | "github" | "forgejo" | null;
    gitProviderAccessId?: number | null;
    githubInstallationId?: number | null;
    repositoryPath?: string | null;
    localPath?: string | null;
    externalRagUrl?: string | null;
}): string | null {
    if (data.sourceType === "external_rag") {
        if (!data.externalRagUrl?.trim()) {
            return "externalRagUrl is required for external_rag sources";
        }
        try {
            validateExternalRagUrl(data.externalRagUrl);
        } catch (error) {
            return error instanceof Error ? error.message : "External RAG URL is invalid";
        }
        return null;
    }
    if (data.sourceType === "local_directory") {
        if (!data.localPath?.trim()) {
            return "localPath is required for local_directory sources";
        }
        return null;
    }

    if (!data.provider) {
        return "provider is required for git_repository sources";
    }
    if (!data.repositoryPath?.trim()) {
        return "repositoryPath is required for git_repository sources";
    }
    if (data.provider === "github" && !data.githubInstallationId) {
        return "githubInstallationId is required for GitHub knowledge sources";
    }
    if ((data.provider === "gitlab" || data.provider === "forgejo") && !data.gitProviderAccessId) {
        return "gitProviderAccessId is required for GitLab and Forgejo knowledge sources";
    }
    return null;
}

function resolveExternalRagCredentialBinding(input: {
    existing: KnowledgeSource | null;
    urlMatchesExisting: boolean;
    authType: ExternalRagAuthType;
    authHeaderName: string | null;
    rawAuthSecret: string | null | undefined;
    rawExtraHeaderJson: string | null | undefined;
}):
    | {
          ok: true;
          secretSource: "none" | "new" | "inherit";
          newSecretPlain: string | null;
          rawExtraHeaderCandidate: string | null;
      }
    | { ok: false; error: string } {
    const existing = input.existing;
    const urlChanged = Boolean(existing && !input.urlMatchesExisting);

    let secretSource: "none" | "new" | "inherit" = "none";
    let newSecretPlain: string | null = null;

    if (input.authType !== "none") {
        if (typeof input.rawAuthSecret === "string" && input.rawAuthSecret.length > 0) {
            if (CONTROL_CHAR_PATTERN.test(input.rawAuthSecret)) {
                return { ok: false, error: "externalRagAuthSecret contains invalid control characters" };
            }
            secretSource = "new";
            newSecretPlain = input.rawAuthSecret;
        } else if (input.rawAuthSecret === null) {
            return { ok: false, error: "externalRagAuthSecret is required for bearer and header auth" };
        } else if (urlChanged) {
            return {
                ok: false,
                error: "externalRagAuthSecret must be provided again when externalRagUrl changes",
            };
        } else if (existing?.externalRagAuthSecret) {
            const authBindingMatches =
                existing.externalRagAuthType === input.authType &&
                (input.authType !== "header" ||
                    (existing.externalRagAuthHeaderName?.trim().toLowerCase() ?? "") ===
                        (input.authHeaderName?.toLowerCase() ?? ""));
            if (!authBindingMatches) {
                return {
                    ok: false,
                    error: "externalRagAuthSecret must be provided again when auth type or header name changes",
                };
            }
            secretSource = "inherit";
        } else {
            return { ok: false, error: "externalRagAuthSecret is required for bearer and header auth" };
        }
    }

    let rawExtraHeaderCandidate: string | null;
    if (input.rawExtraHeaderJson === undefined) {
        if (urlChanged && existing?.externalRagExtraHeaderJson?.trim()) {
            return {
                ok: false,
                error: "externalRagExtraHeaderJson must be provided again when externalRagUrl changes",
            };
        }
        rawExtraHeaderCandidate = existing && !urlChanged ? (existing.externalRagExtraHeaderJson ?? null) : null;
    } else {
        rawExtraHeaderCandidate = input.rawExtraHeaderJson;
    }

    return { ok: true, secretSource, newSecretPlain, rawExtraHeaderCandidate };
}

function resolveExternalRagWriteConfig(input: {
    rawUrl: string | null | undefined;
    rawAuthType: ExternalRagAuthType | null | undefined;
    rawAuthHeaderName: string | null | undefined;
    rawAuthSecret: string | null | undefined;
    rawExtraHeaderJson: string | null | undefined;
    rawTimeoutSecond: number | null | undefined;
    existing: KnowledgeSource | null;
}):
    | {
          ok: true;
          url: string;
          authType: ExternalRagAuthType;
          authHeaderName: string | null;
          authSecretEncrypted: string | null;
          extraHeaderJson: string | null;
          timeoutSecond: number;
      }
    | { ok: false; error: string } {
    let url: string;
    try {
        url = validateExternalRagUrl(input.rawUrl ?? "");
    } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "External RAG URL is invalid" };
    }

    const authType: ExternalRagAuthType = input.rawAuthType ?? "none";

    let authHeaderName: string | null = null;
    if (authType === "header") {
        const headerCheck = validateAuthHeaderName(input.rawAuthHeaderName);
        if (headerCheck.error) {
            return { ok: false, error: headerCheck.error };
        }
        authHeaderName = headerCheck.name;
    }

    const existingUrlNormalized = input.existing ? tryNormalizeExternalRagUrl(input.existing.externalRagUrl) : null;
    const urlMatchesExisting = Boolean(input.existing && existingUrlNormalized && existingUrlNormalized === url);

    const binding = resolveExternalRagCredentialBinding({
        existing: input.existing,
        urlMatchesExisting,
        authType,
        authHeaderName,
        rawAuthSecret: input.rawAuthSecret,
        rawExtraHeaderJson: input.rawExtraHeaderJson,
    });
    if (!binding.ok) {
        return binding;
    }

    let extraHeaderJson: string | null = null;
    if (binding.rawExtraHeaderCandidate?.trim()) {
        try {
            const parsedHeaderMap = parseExtraHeaderJson(binding.rawExtraHeaderCandidate);
            extraHeaderJson = Object.keys(parsedHeaderMap).length > 0 ? JSON.stringify(parsedHeaderMap) : null;
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : "External RAG extra headers are invalid" };
        }
    }

    let authSecretEncrypted: string | null = null;
    if (binding.secretSource === "new" && binding.newSecretPlain !== null) {
        authSecretEncrypted = encrypt(binding.newSecretPlain);
    } else if (binding.secretSource === "inherit") {
        authSecretEncrypted = input.existing?.externalRagAuthSecret ?? null;
    }

    return {
        ok: true,
        url,
        authType,
        authHeaderName,
        authSecretEncrypted,
        extraHeaderJson,
        timeoutSecond: input.rawTimeoutSecond ?? 15,
    };
}

function parsePositiveId(raw: string | undefined): number | null {
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    return parsed;
}

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}

export const findKnowledgeEngine: Handler = async (c) => {
    const engine = await getKnowledgeEngineResponse();
    return c.json(engine, 200);
};

export const updateKnowledgeEngine: Handler = async (c) => {
    const bodyResult = await readJsonBody(c, false);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = knowledgeEngineUpdateSchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }

    const patch = parsed.data;
    const existing = await getOrCreateKnowledgeEngine();

    const nextMode = patch.mode ?? existing.mode;
    const nextConnectionType = patch.connectionType ?? existing.connectionType;
    const nextModelProviderId =
        patch.modelProviderId !== undefined ? patch.modelProviderId : existing.modelProviderId;
    const nextEmbeddingModel =
        patch.embeddingModel !== undefined
            ? patch.embeddingModel && patch.embeddingModel.length > 0
                ? patch.embeddingModel
                : null
            : existing.embeddingModel;

    const prevNormalizedCustomBaseUrl = tryNormalizeEmbeddingUrl(existing.customBaseUrl);
    let nextCustomBaseUrl = existing.customBaseUrl;
    let customBaseUrlChanged = false;

    if (patch.customBaseUrl !== undefined) {
        if (!patch.customBaseUrl || patch.customBaseUrl.length === 0) {
            nextCustomBaseUrl = null;
        } else {
            try {
                nextCustomBaseUrl = normalizeEmbeddingBaseUrl(patch.customBaseUrl);
            } catch (error) {
                return c.json(
                    { error: error instanceof Error ? error.message : "Embedding base URL is invalid" },
                    400,
                );
            }
        }
        customBaseUrlChanged = nextCustomBaseUrl !== prevNormalizedCustomBaseUrl;
    }

    const shouldValidateProvider =
        (patch.modelProviderId !== undefined && patch.modelProviderId !== null) ||
        (nextConnectionType === "model_provider" && nextMode === "hybrid" && nextModelProviderId !== null);
    if (shouldValidateProvider && nextModelProviderId !== null) {
        const providerError = await validateEmbeddingModelProvider(nextModelProviderId);
        if (providerError) {
            return c.json({ error: providerError }, 400);
        }
    }

    let nextCustomApiKey = existing.customApiKey;
    let customApiKeyChanged = false;
    if (patch.customApiKey !== undefined) {
        if (!patch.customApiKey || patch.customApiKey.length === 0) {
            customApiKeyChanged = existing.customApiKey !== null;
            nextCustomApiKey = null;
        } else {
            customApiKeyChanged = true;
            nextCustomApiKey = encrypt(patch.customApiKey);
        }
    } else if (customBaseUrlChanged) {
        // Clear stored key instead of forwarding it to a different host URL.
        customApiKeyChanged = existing.customApiKey !== null;
        nextCustomApiKey = null;
    }

    const embeddingConfigChanged =
        nextConnectionType !== existing.connectionType ||
        nextModelProviderId !== existing.modelProviderId ||
        customBaseUrlChanged ||
        customApiKeyChanged ||
        (nextEmbeddingModel ?? null) !== (existing.embeddingModel ?? null) ||
        (existing.mode === "hybrid" && nextMode === "fts");

    if (embeddingConfigChanged) {
        abortActiveKnowledgeReindex();
    }

    const updateValue: Partial<typeof knowledgeEngineTable.$inferInsert> = {
        mode: nextMode,
        connectionType: nextConnectionType,
        modelProviderId: nextModelProviderId,
        customBaseUrl: nextCustomBaseUrl,
        customApiKey: nextCustomApiKey,
        embeddingModel: nextEmbeddingModel,
        timeoutSecond: patch.timeoutSecond ?? existing.timeoutSecond,
        batchSize: patch.batchSize ?? existing.batchSize,
    };
    if (embeddingConfigChanged) {
        updateValue.reindexStatus = "idle";
        updateValue.reindexError = null;
    }

    await db.update(knowledgeEngineTable).set(updateValue).where(eq(knowledgeEngineTable.id, 1));
    const response = await getKnowledgeEngineResponse();
    return c.json(response, 200);
};

export const testKnowledgeEngine: Handler = async (c) => {
    const bodyResult = await readJsonBody(c, true);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = knowledgeEngineTestSchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }

    const result = await testKnowledgeEmbedding(parsed.data);
    return c.json(result, 200);
};

export const triggerKnowledgeReindex: Handler = async (c) => {
    const bodyResult = await readJsonBody(c, true);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = knowledgeReindexSchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }

    const result = await startKnowledgeReindex({ force: parsed.data.force });
    return c.json(result, result.status === "failed" ? 400 : 202);
};

export const findAllKnowledgeSource: Handler = async (c) => {
    const sourceList = await db.select().from(knowledgeSourceTable);
    return c.json(sourceList.map(toKnowledgeSourceResponse), 200);
};

export const findKnowledgeSourceById: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [source] = await db
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!source) return c.json({ error: "Knowledge source not found" }, 404);
    return c.json(toKnowledgeSourceResponse(source), 200);
};

export const createKnowledgeSource: Handler = async (c) => {
    const bodyResult = await readJsonBody(c, false);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = knowledgeSourceBaseSchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }
    const data = parsed.data;
    const targetError = validateSourceTarget(data);
    if (targetError) return c.json({ error: targetError }, 400);

    let externalRagValues: {
        externalRagUrl: string | null;
        externalRagAuthType: ExternalRagAuthType | null;
        externalRagAuthHeaderName: string | null;
        externalRagAuthSecret: string | null;
        externalRagTimeoutSecond: number | null;
        externalRagExtraHeaderJson: string | null;
    } = {
        externalRagUrl: null,
        externalRagAuthType: null,
        externalRagAuthHeaderName: null,
        externalRagAuthSecret: null,
        externalRagTimeoutSecond: null,
        externalRagExtraHeaderJson: null,
    };

    if (data.sourceType === "external_rag") {
        const resolved = resolveExternalRagWriteConfig({
            rawUrl: data.externalRagUrl,
            rawAuthType: data.externalRagAuthType ?? "none",
            rawAuthHeaderName: data.externalRagAuthHeaderName,
            rawAuthSecret: data.externalRagAuthSecret,
            rawExtraHeaderJson: data.externalRagExtraHeaderJson,
            rawTimeoutSecond: data.externalRagTimeoutSecond,
            existing: null,
        });
        if (!resolved.ok) {
            return c.json({ error: resolved.error }, 400);
        }
        externalRagValues = {
            externalRagUrl: resolved.url,
            externalRagAuthType: resolved.authType,
            externalRagAuthHeaderName: resolved.authHeaderName,
            externalRagAuthSecret: resolved.authSecretEncrypted,
            externalRagTimeoutSecond: resolved.timeoutSecond,
            externalRagExtraHeaderJson: resolved.extraHeaderJson,
        };
    }

    try {
        const [created] = await db
            .insert(knowledgeSourceTable)
            .values({
                name: data.name,
                description: data.description ?? null,
                sourceType: data.sourceType,
                enabled: data.enabled ?? true,
                isGlobalDefault: data.isGlobalDefault ?? true,
                enabledForPrReview: data.enabledForPrReview ?? true,
                enabledForIssueOpen: data.enabledForIssueOpen ?? false,
                enabledForReply: data.enabledForReply ?? false,
                provider: data.sourceType === "git_repository" ? (data.provider ?? null) : null,
                gitProviderAccessId:
                    data.sourceType === "git_repository" && data.provider !== "github"
                        ? (data.gitProviderAccessId ?? null)
                        : null,
                githubInstallationId:
                    data.sourceType === "git_repository" && data.provider === "github"
                        ? (data.githubInstallationId ?? null)
                        : null,
                externalRepositoryId:
                    data.sourceType === "git_repository" ? (data.externalRepositoryId ?? null) : null,
                repositoryPath: data.sourceType === "git_repository" ? (data.repositoryPath ?? null) : null,
                branch: data.branch ?? "main",
                localPath: data.sourceType === "local_directory" ? (data.localPath ?? null) : null,
                ...externalRagValues,
                includePathList: data.includePathList && data.includePathList.length > 0 ? data.includePathList : ["."],
                excludePathList:
                    data.excludePathList ?? [".git", ".obsidian", "node_modules", "img"],
                extensionList: data.extensionList && data.extensionList.length > 0 ? data.extensionList : [".md"],
                maxNoteCharacterCount: data.maxNoteCharacterCount ?? 12000,
                maxSearchResultCount: data.maxSearchResultCount ?? 8,
                syncIntervalMinute:
                    data.syncIntervalMinute ?? (data.sourceType === "external_rag" ? 0 : 30),
            })
            .returning();
        return c.json(toKnowledgeSourceResponse(created), 201);
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            return c.json({ error: "A knowledge source with this name already exists" }, 409);
        }
        throw error;
    }
};

export const updateKnowledgeSource: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [existing] = await db
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!existing) return c.json({ error: "Knowledge source not found" }, 404);

    const bodyResult = await readJsonBody(c, false);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = knowledgeSourceBaseSchema.partial().safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }
    const patch = parsed.data;
    const merged = {
        sourceType: patch.sourceType ?? existing.sourceType,
        provider: patch.provider !== undefined ? patch.provider : existing.provider,
        gitProviderAccessId:
            patch.gitProviderAccessId !== undefined ? patch.gitProviderAccessId : existing.gitProviderAccessId,
        githubInstallationId:
            patch.githubInstallationId !== undefined ? patch.githubInstallationId : existing.githubInstallationId,
        repositoryPath: patch.repositoryPath !== undefined ? patch.repositoryPath : existing.repositoryPath,
        localPath: patch.localPath !== undefined ? patch.localPath : existing.localPath,
        externalRagUrl: patch.externalRagUrl !== undefined ? patch.externalRagUrl : existing.externalRagUrl,
    };
    const targetError = validateSourceTarget(merged);
    if (targetError) return c.json({ error: targetError }, 400);

    const updateValue: Partial<typeof knowledgeSourceTable.$inferInsert> = {
        ...patch,
        includePathList:
            patch.includePathList !== undefined
                ? patch.includePathList.length > 0
                    ? patch.includePathList
                    : ["."]
                : undefined,
        extensionList:
            patch.extensionList !== undefined
                ? patch.extensionList.length > 0
                    ? patch.extensionList
                    : [".md"]
                : undefined,
    };

    if (merged.sourceType === "external_rag") {
        const resolved = resolveExternalRagWriteConfig({
            rawUrl: merged.externalRagUrl,
            rawAuthType:
                patch.externalRagAuthType !== undefined
                    ? (patch.externalRagAuthType ?? "none")
                    : (existing.externalRagAuthType ?? "none"),
            rawAuthHeaderName:
                patch.externalRagAuthHeaderName !== undefined
                    ? patch.externalRagAuthHeaderName
                    : existing.externalRagAuthHeaderName,
            rawAuthSecret: patch.externalRagAuthSecret,
            rawExtraHeaderJson: patch.externalRagExtraHeaderJson,
            rawTimeoutSecond:
                patch.externalRagTimeoutSecond !== undefined
                    ? patch.externalRagTimeoutSecond
                    : existing.externalRagTimeoutSecond,
            existing,
        });
        if (!resolved.ok) {
            return c.json({ error: resolved.error }, 400);
        }

        updateValue.provider = null;
        updateValue.gitProviderAccessId = null;
        updateValue.githubInstallationId = null;
        updateValue.externalRepositoryId = null;
        updateValue.repositoryPath = null;
        updateValue.localPath = null;
        updateValue.externalRagUrl = resolved.url;
        updateValue.externalRagAuthType = resolved.authType;
        updateValue.externalRagAuthHeaderName = resolved.authHeaderName;
        updateValue.externalRagAuthSecret = resolved.authSecretEncrypted;
        updateValue.externalRagTimeoutSecond = resolved.timeoutSecond;
        updateValue.externalRagExtraHeaderJson = resolved.extraHeaderJson;
    } else if (merged.sourceType === "local_directory") {
        updateValue.provider = null;
        updateValue.gitProviderAccessId = null;
        updateValue.githubInstallationId = null;
        updateValue.externalRepositoryId = null;
        updateValue.repositoryPath = null;
        updateValue.externalRagUrl = null;
        updateValue.externalRagAuthType = null;
        updateValue.externalRagAuthHeaderName = null;
        updateValue.externalRagAuthSecret = null;
        updateValue.externalRagTimeoutSecond = null;
        updateValue.externalRagExtraHeaderJson = null;
    } else {
        updateValue.localPath = null;
        updateValue.externalRagUrl = null;
        updateValue.externalRagAuthType = null;
        updateValue.externalRagAuthHeaderName = null;
        updateValue.externalRagAuthSecret = null;
        updateValue.externalRagTimeoutSecond = null;
        updateValue.externalRagExtraHeaderJson = null;
        if (merged.provider === "github") {
            updateValue.gitProviderAccessId = null;
        } else {
            updateValue.githubInstallationId = null;
        }
    }

    const cleanPatch = Object.fromEntries(Object.entries(updateValue).filter(([, value]) => value !== undefined));

    try {
        const [updated] = await db
            .update(knowledgeSourceTable)
            .set(cleanPatch)
            .where(eq(knowledgeSourceTable.id, sourceId))
            .returning();
        return c.json(toKnowledgeSourceResponse(updated), 200);
    } catch (error) {
        if (isUniqueConstraintError(error)) {
            return c.json({ error: "A knowledge source with this name already exists" }, 409);
        }
        throw error;
    }
};

export const removeKnowledgeSource: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [existing] = await db
        .select({ id: knowledgeSourceTable.id })
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!existing) return c.json({ error: "Knowledge source not found" }, 404);

    db.$client.query("DELETE FROM knowledge_chunk_fts WHERE source_id = ?").run(sourceId);
    await db.delete(knowledgeSourceTable).where(eq(knowledgeSourceTable.id, sourceId));
    return c.json({ message: "Knowledge source deleted" }, 200);
};

export const testExternalRagCandidate: Handler = async (c) => {
    const bodyResult = await readJsonBody(c, false);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);

    const parsed = externalRagTestSchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }
    const data = parsed.data;

    let savedSource: KnowledgeSource | null = null;
    if (data.sourceId !== undefined) {
        const [found] = await db
            .select()
            .from(knowledgeSourceTable)
            .where(eq(knowledgeSourceTable.id, data.sourceId))
            .limit(1);
        if (!found) {
            return c.json({ error: "Knowledge source not found" }, 404);
        }
        if (found.sourceType !== "external_rag") {
            return c.json({ error: "Knowledge source is not an external RAG source" }, 400);
        }
        savedSource = found;
    }

    const rawUrl = data.externalRagUrl !== undefined ? data.externalRagUrl : (savedSource?.externalRagUrl ?? "");
    let normalizedCandidateUrl: string;
    try {
        normalizedCandidateUrl = validateExternalRagUrl(rawUrl);
    } catch (error) {
        return c.json({ error: error instanceof Error ? error.message : "External RAG URL is invalid" }, 400);
    }

    const savedNormalizedUrl = savedSource ? tryNormalizeExternalRagUrl(savedSource.externalRagUrl) : null;
    const urlMatchesSaved = Boolean(savedSource && savedNormalizedUrl && savedNormalizedUrl === normalizedCandidateUrl);

    const authType: ExternalRagAuthType = data.externalRagAuthType ?? savedSource?.externalRagAuthType ?? "none";

    let authHeaderName: string | null = null;
    if (authType === "header") {
        const candidateHeaderName =
            data.externalRagAuthHeaderName !== undefined
                ? data.externalRagAuthHeaderName
                : savedSource?.externalRagAuthHeaderName;
        const headerCheck = validateAuthHeaderName(candidateHeaderName);
        if (headerCheck.error) {
            return c.json({ error: headerCheck.error }, 400);
        }
        authHeaderName = headerCheck.name;
    }

    const binding = resolveExternalRagCredentialBinding({
        existing: savedSource,
        urlMatchesExisting: urlMatchesSaved,
        authType,
        authHeaderName,
        rawAuthSecret: data.externalRagAuthSecret,
        rawExtraHeaderJson: data.externalRagExtraHeaderJson,
    });
    if (!binding.ok) {
        return c.json({ error: binding.error }, 400);
    }

    let authSecretPlain: string | null = null;
    if (binding.secretSource === "new") {
        authSecretPlain = binding.newSecretPlain;
    } else if (binding.secretSource === "inherit" && savedSource?.externalRagAuthSecret) {
        try {
            authSecretPlain = decrypt(savedSource.externalRagAuthSecret);
        } catch {
            return c.json({ error: "Failed to decrypt stored external RAG auth secret" }, 400);
        }
        if (CONTROL_CHAR_PATTERN.test(authSecretPlain)) {
            return c.json({ error: "externalRagAuthSecret contains invalid control characters" }, 400);
        }
    }

    let extraHeaderMap: Record<string, string>;
    try {
        extraHeaderMap = parseExtraHeaderJson(binding.rawExtraHeaderCandidate);
    } catch (error) {
        return c.json(
            { error: error instanceof Error ? error.message : "External RAG extra headers are invalid" },
            400,
        );
    }

    const config: ExternalRagEndpointConfig = {
        sourceId: savedSource?.id ?? 0,
        sourceName: data.name || savedSource?.name || "External RAG",
        url: normalizedCandidateUrl,
        authType,
        authHeaderName,
        authSecretPlain,
        timeoutSecond: data.externalRagTimeoutSecond ?? savedSource?.externalRagTimeoutSecond ?? 15,
        extraHeaderMap,
        maxNoteCharacterCount: data.maxNoteCharacterCount ?? savedSource?.maxNoteCharacterCount ?? 12000,
    };

    const result = await testExternalRagConfig(config, { query: data.query });
    return c.json(result, 200);
};

export const testKnowledgeSourceById: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [source] = await db
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!source) return c.json({ error: "Knowledge source not found" }, 404);
    if (source.sourceType !== "external_rag") {
        return c.json({ error: "Only external RAG sources support connectivity tests" }, 400);
    }

    const bodyResult = await readJsonBody(c, true);
    if (!bodyResult.ok) return c.json({ error: bodyResult.error }, 400);
    const parsed = externalRagSourceTestBodySchema.safeParse(bodyResult.value);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }

    const persistOutcome = async (ok: boolean, errorMessage: string | null) => {
        await db
            .update(knowledgeSourceTable)
            .set({
                lastSyncStatus: ok ? "completed" : "failed",
                lastSyncedAt: new Date(),
                lastSyncError: ok ? null : (errorMessage ?? "External RAG connectivity test failed"),
            })
            .where(eq(knowledgeSourceTable.id, sourceId));
    };

    let url: string;
    try {
        url = validateExternalRagUrl(source.externalRagUrl ?? "");
    } catch (error) {
        const message = error instanceof Error ? error.message : "External RAG URL is invalid";
        await persistOutcome(false, message);
        return c.json({ ok: false, latencyMs: 0, resultCount: 0, sampleList: [], error: message }, 200);
    }

    const authType: ExternalRagAuthType = source.externalRagAuthType ?? "none";
    let authSecretPlain: string | null = null;
    if (authType !== "none" && source.externalRagAuthSecret?.trim()) {
        try {
            authSecretPlain = decrypt(source.externalRagAuthSecret);
        } catch {
            const message = "Failed to decrypt stored external RAG auth secret";
            await persistOutcome(false, message);
            return c.json({ ok: false, latencyMs: 0, resultCount: 0, sampleList: [], error: message }, 200);
        }
    }

    let extraHeaderMap: Record<string, string>;
    try {
        extraHeaderMap = parseExtraHeaderJson(source.externalRagExtraHeaderJson);
    } catch (error) {
        const message = error instanceof Error ? error.message : "External RAG extra headers are invalid";
        await persistOutcome(false, message);
        return c.json({ ok: false, latencyMs: 0, resultCount: 0, sampleList: [], error: message }, 200);
    }

    const config: ExternalRagEndpointConfig = {
        sourceId: source.id,
        sourceName: source.name,
        url,
        authType,
        authHeaderName: source.externalRagAuthHeaderName,
        authSecretPlain,
        timeoutSecond: source.externalRagTimeoutSecond ?? 15,
        extraHeaderMap,
        maxNoteCharacterCount: source.maxNoteCharacterCount,
    };

    const result = await testExternalRagConfig(config, { query: parsed.data.query });
    await persistOutcome(result.ok, result.error);
    return c.json(result, 200);
};

export const triggerKnowledgeSourceSync: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [existing] = await db
        .select({ id: knowledgeSourceTable.id, sourceType: knowledgeSourceTable.sourceType })
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!existing) return c.json({ error: "Knowledge source not found" }, 404);
    if (existing.sourceType === "external_rag") {
        return c.json({ error: "External RAG sources do not sync locally, use the test endpoint" }, 400);
    }

    const result = await syncKnowledgeSource(sourceId, { force: true });
    return c.json(result, result.status === "completed" ? 200 : 502);
};

export const findKnowledgeNote: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [source] = await db
        .select()
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!source) return c.json({ error: "Knowledge source not found" }, 404);

    const path = c.req.query("path")?.trim();
    if (path) {
        const detail = getKnowledgeNote([source], { sourceName: source.name, path });
        if (!detail) return c.json({ error: "Knowledge note not found" }, 404);
        return c.json(detail, 200);
    }

    const prefix = c.req.query("prefix")?.trim() || undefined;
    const noteList = await listKnowledgeNoteBySourceId(sourceId, prefix);
    return c.json(noteList, 200);
};

export const searchKnowledgeController: Handler = async (c) => {
    const query = c.req.query("q")?.trim() ?? "";
    if (!query) return c.json([], 200);

    const rawSourceId = c.req.query("sourceId")?.trim();
    const rawLimit = Number(c.req.query("limit") ?? "");
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 30) : undefined;

    let sourceList;
    if (rawSourceId) {
        const sourceId = parsePositiveId(rawSourceId);
        if (!sourceId) return c.json({ error: "Invalid sourceId" }, 400);
        sourceList = await db
            .select()
            .from(knowledgeSourceTable)
            .where(eq(knowledgeSourceTable.id, sourceId));
    } else {
        sourceList = await db
            .select()
            .from(knowledgeSourceTable)
            .where(eq(knowledgeSourceTable.enabled, true));
    }

    const resultList = await searchKnowledge(sourceList, query, { limit });
    return c.json(resultList, 200);
};
