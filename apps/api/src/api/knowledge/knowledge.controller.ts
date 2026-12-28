import type { Handler } from "hono";
import z from "zod";
import db, { eq, knowledgeSourceTable, type KnowledgeSource } from "@proval/db";
import type { KnowledgeSourceResponse } from "@proval/types";
import {
    getKnowledgeNote,
    listKnowledgeNoteBySourceId,
    searchKnowledge,
} from "../../knowledge/knowledge.service.js";
import { syncKnowledgeSource } from "../../knowledge/source-sync.service.js";

const stringArraySchema = z.array(z.string().trim().min(1)).max(100);

const knowledgeSourceBaseSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).nullable().optional(),
    sourceType: z.enum(["git_repository", "local_directory"]),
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
    includePathList: stringArraySchema.optional(),
    excludePathList: stringArraySchema.optional(),
    extensionList: stringArraySchema.optional(),
    maxNoteCharacterCount: z.number().int().min(500).max(100_000).optional(),
    maxSearchResultCount: z.number().int().min(1).max(30).optional(),
    syncIntervalMinute: z.number().int().min(0).max(10_080).optional(),
});

function toKnowledgeSourceResponse(source: KnowledgeSource): KnowledgeSourceResponse {
    const { externalRagAuthSecret, ...rest } = source;
    return {
        ...rest,
        hasExternalRagAuthSecret: Boolean(externalRagAuthSecret),
    };
}

function validateSourceTarget(data: {
    sourceType: KnowledgeSource["sourceType"];
    provider?: "gitlab" | "github" | "forgejo" | null;
    gitProviderAccessId?: number | null;
    githubInstallationId?: number | null;
    repositoryPath?: string | null;
    localPath?: string | null;
}): string | null {
    if (data.sourceType === "external_rag") {
        return "external_rag source management is not yet enabled";
    }
    if (data.sourceType === "local_directory") {
        if (!data.localPath || !data.localPath.trim()) {
            return "localPath is required for local_directory sources";
        }
        return null;
    }

    if (!data.provider) {
        return "provider is required for git_repository sources";
    }
    if (!data.repositoryPath || !data.repositoryPath.trim()) {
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

function parsePositiveId(raw: string | undefined): number | null {
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
    return parsed;
}

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}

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
    const rawBody = await c.req.json();
    const parsed = knowledgeSourceBaseSchema.safeParse(rawBody);
    if (!parsed.success) {
        return c.json({ error: z.prettifyError(parsed.error) }, 400);
    }
    const data = parsed.data;
    const targetError = validateSourceTarget(data);
    if (targetError) return c.json({ error: targetError }, 400);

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
                includePathList: data.includePathList && data.includePathList.length > 0 ? data.includePathList : ["."],
                excludePathList:
                    data.excludePathList ?? [".git", ".obsidian", "node_modules", "img"],
                extensionList: data.extensionList && data.extensionList.length > 0 ? data.extensionList : [".md"],
                maxNoteCharacterCount: data.maxNoteCharacterCount ?? 12000,
                maxSearchResultCount: data.maxSearchResultCount ?? 8,
                syncIntervalMinute: data.syncIntervalMinute ?? 30,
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

    const rawBody = await c.req.json();
    const parsed = knowledgeSourceBaseSchema.partial().safeParse(rawBody);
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
    if (merged.sourceType === "local_directory") {
        updateValue.provider = null;
        updateValue.gitProviderAccessId = null;
        updateValue.githubInstallationId = null;
        updateValue.externalRepositoryId = null;
        updateValue.repositoryPath = null;
    } else {
        updateValue.localPath = null;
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

export const triggerKnowledgeSourceSync: Handler = async (c) => {
    const sourceId = parsePositiveId(c.req.param("id"));
    if (!sourceId) return c.json({ error: "Invalid knowledge source ID" }, 400);

    const [existing] = await db
        .select({ id: knowledgeSourceTable.id })
        .from(knowledgeSourceTable)
        .where(eq(knowledgeSourceTable.id, sourceId))
        .limit(1);
    if (!existing) return c.json({ error: "Knowledge source not found" }, 404);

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
