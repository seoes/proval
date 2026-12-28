import db, {
    activityTable,
    githubAppTable,
    githubInstallationTable,
    repositoryKnowledgeSourceTable,
    repositoryTable,
    and,
    count,
    desc,
    eq,
    getTableColumns,
    inArray,
    max,
    type Repository,
} from "@proval/db";
import { App } from "@octokit/app";
import { Octokit } from "@octokit/rest";
import {
    normalizeWebhookSecret,
    normalizeWebhookSigningToken,
    WebhookCredentialError,
} from "../../util/webhook-secret.js";
import { GitLabAccessService } from "../access/access.service.js";
import { ForgejoProvider } from "../../git-provider/forgejo.js";
import { GitHubProvider } from "../../git-provider/github.js";
import { GitLabProvider } from "../../git-provider/gitlab.js";
import type { GitProvider } from "../../git-provider/types.js";
import { logError } from "../../util/log.js";
import { decrypt, encrypt } from "../../util/encrypt.js";
import { isValidMaxRetries, USER_PROMPT_MAX_LENGTH } from "@proval/types";
import type {
    ReasoningEffort,
    RepositoryBulkUpdateInput,
    RepositoryBulkUpdateResponse,
    RepositoryCreateInput,
    RepositoryResponse,
    RepositoryUpdateInput,
} from "@proval/types";

const accessService = new GitLabAccessService();

export class RepositoryService {
    public async findAll(): Promise<RepositoryResponse[]> {
        const repositoryList = await db
            .select({
                ...getTableColumns(repositoryTable),
                lastUsedAt: max(activityTable.createdAt).as("last_used_at"),
            })
            .from(repositoryTable)
            .leftJoin(activityTable, eq(repositoryTable.id, activityTable.repositoryId))
            .groupBy(repositoryTable.id)
            .orderBy(desc(max(activityTable.createdAt)));
        const knowledgeSourceIdMap = await this.loadKnowledgeSourceIdMap(repositoryList.map((item) => item.id));
        return repositoryList.map((repository) =>
            this.toResponse(repository, repository.lastUsedAt, knowledgeSourceIdMap.get(repository.id) ?? []),
        );
    }

    public async findById(repositoryId: number): Promise<RepositoryResponse> {
        const [repository] = await db
            .select({
                ...getTableColumns(repositoryTable),
                lastUsedAt: max(activityTable.createdAt).as("last_used_at"),
            })
            .from(repositoryTable)
            .leftJoin(activityTable, eq(repositoryTable.id, activityTable.repositoryId))
            .groupBy(repositoryTable.id)
            .where(eq(repositoryTable.id, repositoryId));
        if (!repository) {
            throw new Error("Repository not found");
        }
        const knowledgeSourceIdList = await this.loadKnowledgeSourceIdList(repositoryId);
        return this.toResponse(repository, repository.lastUsedAt, knowledgeSourceIdList);
    }

    public async getGitLabProjectAccessToken(
        repositoryId: number,
    ): Promise<{ accessToken: string; accessTokenId: number }> {
        const [{ accessToken, accessTokenId }] = await db
            .select({ accessToken: repositoryTable.accessToken, accessTokenId: repositoryTable.accessTokenId })
            .from(repositoryTable)
            .where(eq(repositoryTable.id, repositoryId));

        if (!accessToken || !accessTokenId) {
            throw new Error("Repository not found");
        }

        return { accessToken: decrypt(accessToken), accessTokenId };
    }

    private encryptWebhookSecret(webhookSecret: string): string {
        return encrypt(webhookSecret.trim());
    }

    public async create(data: RepositoryCreateInput): Promise<RepositoryResponse> {
        const { knowledgeSourceIdList, ...repositoryData } = data;
        if (Object.hasOwn(repositoryData, "userPrompt")) {
            repositoryData.userPrompt = this.normalizeUserPrompt(repositoryData.userPrompt);
        }

        if (Object.hasOwn(repositoryData, "reasoningEffort")) {
            repositoryData.reasoningEffort = this.normalizeReasoningEffort(repositoryData.reasoningEffort);
        }
        const secret = normalizeWebhookSecret(repositoryData.webhookSecret);
        const signingToken = normalizeWebhookSigningToken(repositoryData.webhookSigningToken);
        if (repositoryData.provider !== "gitlab" && signingToken) {
            throw new WebhookCredentialError("Signing token is only configurable for GitLab repositories");
        }
        if (repositoryData.provider === "gitlab" && !secret && !signingToken) {
            throw new WebhookCredentialError("Webhook secret or signing token is required");
        }
        if (repositoryData.provider === "forgejo" && !secret) {
            throw new WebhookCredentialError("Webhook secret is required");
        }
        const values = {
            ...repositoryData,
            prReviewOnReviewer: this.normalizePrReviewOnReviewer(
                repositoryData.provider,
                repositoryData.prReviewOnReviewer,
            ),
            webhookSecret: repositoryData.provider !== "github" && secret ? this.encryptWebhookSecret(secret) : null,
            webhookSigningToken: signingToken ? encrypt(signingToken) : null,
        };
        if (repositoryData.provider === "gitlab") {
            if (!repositoryData.gitProviderAccessId || !repositoryData.gitProviderRepositoryId) {
                throw new Error("GitLab access ID and repository ID are required");
            }
            values.accessToken = null;
            values.accessTokenId = null;

            const access = await accessService.findById(repositoryData.gitProviderAccessId);
            const personalAccessToken = await accessService.getAccessToken(repositoryData.gitProviderAccessId);

            const [row] = await db.insert(repositoryTable).values(values).returning();
            let projectAccessToken: { token: string; tokenId: number } | undefined;

            try {
                projectAccessToken = await GitLabProvider.createProjectAccessToken(
                    access.baseUrl,
                    personalAccessToken,
                    repositoryData.gitProviderRepositoryId,
                );
                const [updated] = await db
                    .update(repositoryTable)
                    .set({
                        accessToken: encrypt(projectAccessToken.token),
                        accessTokenId: projectAccessToken.tokenId,
                    })
                    .where(eq(repositoryTable.id, row.id))
                    .returning();
                const savedKnowledgeSourceIdList = await this.saveKnowledgeSourceIdList(row.id, knowledgeSourceIdList);
                return this.toResponse(updated, null, savedKnowledgeSourceIdList);
            } catch (error) {
                if (projectAccessToken) {
                    try {
                        await GitLabProvider.removeProjectAccessToken(
                            access.baseUrl,
                            personalAccessToken,
                            repositoryData.gitProviderRepositoryId,
                            projectAccessToken.tokenId,
                        );
                    } catch (revokeError) {
                        logError("Failed to remove GitLab project access token after create failure", revokeError);
                    }
                }
                await db.delete(repositoryTable).where(eq(repositoryTable.id, row.id));
                throw error;
            }
        }

        values.accessToken = null;
        values.accessTokenId = null;
        const result = await db.insert(repositoryTable).values(values).returning();
        const savedKnowledgeSourceIdList = await this.saveKnowledgeSourceIdList(result[0].id, knowledgeSourceIdList);
        return this.toResponse(result[0], null, savedKnowledgeSourceIdList);
    }

    public async update(repositoryId: number, data: RepositoryUpdateInput): Promise<RepositoryResponse> {
        if (Object.hasOwn(data, "webhookSecret") || Object.hasOwn(data, "webhookSigningToken")) {
            throw new WebhookCredentialError("Use the dedicated webhook credential update endpoint");
        }
        const { knowledgeSourceIdList, ...repositoryPatch } = data;
        const cleanData = this.removeUndefined(repositoryPatch);
        if (Object.hasOwn(cleanData, "userPrompt")) {
            cleanData.userPrompt = this.normalizeUserPrompt(cleanData.userPrompt);
        }
        if (Object.hasOwn(cleanData, "reasoningEffort")) {
            cleanData.reasoningEffort = this.normalizeReasoningEffort(cleanData.reasoningEffort);
        }
        if (Object.hasOwn(cleanData, "prReviewOnReviewer") || cleanData.provider === "github") {
            let targetProvider = cleanData.provider;
            if (!targetProvider) {
                const [existing] = await db
                    .select({ provider: repositoryTable.provider })
                    .from(repositoryTable)
                    .where(eq(repositoryTable.id, repositoryId));
                if (!existing) {
                    throw new Error("Repository not found");
                }
                targetProvider = existing.provider;
            }
            cleanData.prReviewOnReviewer = this.normalizePrReviewOnReviewer(
                targetProvider,
                cleanData.prReviewOnReviewer,
            );
        }
        let gitLabRevokeAfterUpdate: {
            baseUrl: string;
            personalAccessToken: string;
            projectId: number;
            tokenId: number;
        } | null = null;
        let gitLabNewProjectAccessToken: {
            baseUrl: string;
            personalAccessToken: string;
            projectId: number;
            tokenId: number;
        } | null = null;

        if (data.provider === "gitlab" && cleanData.gitProviderRepositoryId && cleanData.gitProviderAccessId) {
            const access = await accessService.findById(cleanData.gitProviderAccessId);
            const personalAccessToken = await accessService.getAccessToken(cleanData.gitProviderAccessId);

            const [existing] = await db
                .select({
                    gitProviderRepositoryId: repositoryTable.gitProviderRepositoryId,
                    accessTokenId: repositoryTable.accessTokenId,
                })
                .from(repositoryTable)
                .where(eq(repositoryTable.id, repositoryId));

            if (existing?.accessTokenId && existing.gitProviderRepositoryId) {
                gitLabRevokeAfterUpdate = {
                    baseUrl: access.baseUrl,
                    personalAccessToken,
                    projectId: existing.gitProviderRepositoryId,
                    tokenId: existing.accessTokenId,
                };
            }

            const { token, tokenId } = await GitLabProvider.createProjectAccessToken(
                access.baseUrl,
                personalAccessToken,
                cleanData.gitProviderRepositoryId,
            );
            cleanData.accessToken = encrypt(token);
            cleanData.accessTokenId = tokenId;
            gitLabNewProjectAccessToken = {
                baseUrl: access.baseUrl,
                personalAccessToken,
                projectId: cleanData.gitProviderRepositoryId,
                tokenId,
            };
        }

        let result: Repository[];
        try {
            result = await db
                .update(repositoryTable)
                .set(cleanData)
                .where(eq(repositoryTable.id, repositoryId))
                .returning();
        } catch (error) {
            if (gitLabNewProjectAccessToken) {
                try {
                    await GitLabProvider.removeProjectAccessToken(
                        gitLabNewProjectAccessToken.baseUrl,
                        gitLabNewProjectAccessToken.personalAccessToken,
                        gitLabNewProjectAccessToken.projectId,
                        gitLabNewProjectAccessToken.tokenId,
                    );
                } catch (revokeError) {
                    logError(
                        "Failed to remove new GitLab project access token after repository update failure",
                        revokeError,
                    );
                }
            }
            throw error;
        }

        if (result.length === 0) {
            if (gitLabNewProjectAccessToken) {
                try {
                    await GitLabProvider.removeProjectAccessToken(
                        gitLabNewProjectAccessToken.baseUrl,
                        gitLabNewProjectAccessToken.personalAccessToken,
                        gitLabNewProjectAccessToken.projectId,
                        gitLabNewProjectAccessToken.tokenId,
                    );
                } catch (revokeError) {
                    logError(
                        "Failed to remove new GitLab project access token after repository update failure",
                        revokeError,
                    );
                }
            }
            throw new Error("Repository not found");
        }

        if (gitLabRevokeAfterUpdate) {
            try {
                await GitLabProvider.removeProjectAccessToken(
                    gitLabRevokeAfterUpdate.baseUrl,
                    gitLabRevokeAfterUpdate.personalAccessToken,
                    gitLabRevokeAfterUpdate.projectId,
                    gitLabRevokeAfterUpdate.tokenId,
                );
            } catch (error) {
                logError("Failed to remove old GitLab project access token after repository update", error);
            }
        }
        const savedKnowledgeSourceIdList =
            knowledgeSourceIdList !== undefined
                ? await this.saveKnowledgeSourceIdList(repositoryId, knowledgeSourceIdList)
                : await this.loadKnowledgeSourceIdList(repositoryId);
        const lastUsedAt = await db
            .select({ lastUsedAt: max(activityTable.createdAt) })
            .from(activityTable)
            .where(eq(activityTable.repositoryId, repositoryId))
            .limit(1);
        return this.toResponse(result[0], lastUsedAt[0].lastUsedAt ?? null, savedKnowledgeSourceIdList);
    }

    public async updateWebhookSecret(repositoryId: number, webhookSecret: string): Promise<void> {
        await db
            .update(repositoryTable)
            .set({ webhookSecret: this.encryptWebhookSecret(webhookSecret) })
            .where(eq(repositoryTable.id, repositoryId));
    }

    public async updateWebhookSigningToken(repositoryId: number, value: unknown): Promise<void> {
        const token = normalizeWebhookSigningToken(value);
        if (!token) throw new WebhookCredentialError("Signing token is required");
        await db
            .update(repositoryTable)
            .set({ webhookSigningToken: encrypt(token) })
            .where(eq(repositoryTable.id, repositoryId));
    }

    public async updatePath(repositoryId: number, path: string): Promise<RepositoryResponse> {
        const trimmed = path.trim();
        if (!trimmed) {
            throw new Error("Repository path cannot be empty");
        }
        const result = await db
            .update(repositoryTable)
            .set({ path: trimmed })
            .where(eq(repositoryTable.id, repositoryId))
            .returning();
        if (result.length === 0) {
            throw new Error("Repository not found");
        }
        const lastUsedAt = await db
            .select({ lastUsedAt: max(activityTable.createdAt) })
            .from(activityTable)
            .where(eq(activityTable.repositoryId, repositoryId))
            .limit(1);
        const knowledgeSourceIdList = await this.loadKnowledgeSourceIdList(repositoryId);
        return this.toResponse(result[0], lastUsedAt[0].lastUsedAt, knowledgeSourceIdList);
    }

    public async createGitProvider(repositoryId: number): Promise<GitProvider> {
        const repository = await this.findById(repositoryId);

        if (repository.provider === "gitlab") {
            if (repository.gitProviderAccessId == null || repository.gitProviderRepositoryId == null) {
                throw new Error("GitLab repository is missing access or project id");
            }
            const [{ accessToken }] = await db
                .select({ accessToken: repositoryTable.accessToken, accessTokenId: repositoryTable.accessTokenId })
                .from(repositoryTable)
                .where(eq(repositoryTable.id, repositoryId));
            if (!accessToken) {
                throw new Error("GitLab repository is missing access token");
            }
            const access = await accessService.findById(repository.gitProviderAccessId);
            return new GitLabProvider(access.baseUrl, decrypt(accessToken), repository.gitProviderRepositoryId);
        }

        if (repository.provider === "forgejo") {
            if (repository.gitProviderAccessId == null || repository.gitProviderRepositoryId == null) {
                throw new Error("Forgejo repository is missing access or repository id");
            }
            const path = repository.path.trim();
            const slash = path.indexOf("/");
            if (slash <= 0 || slash === path.length - 1) {
                throw new Error("Forgejo repository path must be owner/repo");
            }
            const owner = path.slice(0, slash);
            const repo = path.slice(slash + 1);
            const access = await accessService.findById(repository.gitProviderAccessId);
            const token = await accessService.getAccessToken(repository.gitProviderAccessId);
            return new ForgejoProvider(access.baseUrl, token, owner, repo, repository.gitProviderRepositoryId);
        }

        if (repository.provider === "github") {
            if (repository.githubInstallationId == null || repository.githubRepositoryId == null) {
                throw new Error("GitHub repository is missing installation or repository id");
            }

            const row = await db
                .select({
                    app: githubAppTable,
                    installation: githubInstallationTable,
                })
                .from(githubInstallationTable)
                .innerJoin(githubAppTable, eq(githubInstallationTable.appId, githubAppTable.id))
                .where(eq(githubInstallationTable.id, repository.githubInstallationId))
                .limit(1);

            if (row.length === 0) {
                throw new Error("GitHub installation not found");
            }

            const { app, installation } = row[0];
            const githubApp = new App({
                appId: app.appId,
                privateKey: decrypt(app.privateKey),
                Octokit,
            });
            const octokit = await githubApp.getInstallationOctokit(installation.installationId);
            if (!octokit) {
                throw new Error("Failed to get installation octokit");
            }

            const { data: repo } = await octokit.request("GET /repositories/:repository_id", {
                repository_id: repository.githubRepositoryId,
            });

            return new GitHubProvider(octokit, repo.owner.login, repo.name, `${app.slug}[bot]`);
        }

        throw new Error(`Unsupported repository provider: ${repository.provider}`);
    }

    public async refreshPathFromGitProvider(repositoryId: number): Promise<string> {
        const gitProvider = await this.createGitProvider(repositoryId);
        const path = await gitProvider.fetchRepositoryPath();
        const updated = await this.updatePath(repositoryId, path);
        return updated.path;
    }

    public toResponse(
        repository: Repository,
        lastUsedAt: Date | null,
        knowledgeSourceIdList: number[] = [],
    ): RepositoryResponse {
        const {
            webhookSecret: _webhookSecret,
            webhookSigningToken: _webhookSigningToken,
            accessToken: _accessToken,
            accessTokenId: _accessTokenId,
            ...rest
        } = repository;
        return { ...rest, lastUsedAt, knowledgeSourceIdList };
    }

    private async loadKnowledgeSourceIdMap(repositoryIdList: number[]): Promise<Map<number, number[]>> {
        const map = new Map<number, number[]>();
        if (repositoryIdList.length === 0) return map;
        const rowList = await db
            .select({
                repositoryId: repositoryKnowledgeSourceTable.repositoryId,
                sourceId: repositoryKnowledgeSourceTable.sourceId,
            })
            .from(repositoryKnowledgeSourceTable)
            .where(inArray(repositoryKnowledgeSourceTable.repositoryId, repositoryIdList));
        for (const row of rowList) {
            const existing = map.get(row.repositoryId) ?? [];
            existing.push(row.sourceId);
            map.set(row.repositoryId, existing);
        }
        return map;
    }

    private async loadKnowledgeSourceIdList(repositoryId: number): Promise<number[]> {
        const rowList = await db
            .select({ sourceId: repositoryKnowledgeSourceTable.sourceId })
            .from(repositoryKnowledgeSourceTable)
            .where(eq(repositoryKnowledgeSourceTable.repositoryId, repositoryId));
        return rowList.map((row) => row.sourceId);
    }

    private async saveKnowledgeSourceIdList(
        repositoryId: number,
        knowledgeSourceIdList: number[] | undefined,
    ): Promise<number[]> {
        if (knowledgeSourceIdList === undefined) return [];
        const uniqueIdList = [...new Set(knowledgeSourceIdList.filter((id) => Number.isSafeInteger(id) && id > 0))];
        await db
            .delete(repositoryKnowledgeSourceTable)
            .where(eq(repositoryKnowledgeSourceTable.repositoryId, repositoryId));
        if (uniqueIdList.length > 0) {
            await db.insert(repositoryKnowledgeSourceTable).values(
                uniqueIdList.map((sourceId) => ({
                    repositoryId,
                    sourceId,
                })),
            );
        }
        return uniqueIdList;
    }

    public async remove(id: number): Promise<void> {
        const repository = await this.findById(id);
        const [openActivityCount] = await db
            .select({ total: count() })
            .from(activityTable)
            .where(and(eq(activityTable.repositoryId, id), inArray(activityTable.status, ["queued", "started"])));
        if (openActivityCount.total > 0) {
            throw new Error(
                `There are ${openActivityCount.total} queued or running activities for this repository. Cancel them first.`,
            );
        }
        if (repository.provider === "gitlab") {
            try {
                if (repository.gitProviderAccessId == null || repository.gitProviderRepositoryId == null) {
                    throw new Error("GitLab repository is missing access or project id");
                }

                const personalAccessToken = await accessService.getAccessToken(repository.gitProviderAccessId);
                const { accessTokenId: projectAccessTokenId } = await this.getGitLabProjectAccessToken(id);
                const access = await accessService.findById(repository.gitProviderAccessId);

                await GitLabProvider.removeProjectAccessToken(
                    access.baseUrl,
                    personalAccessToken,
                    repository.gitProviderRepositoryId,
                    projectAccessTokenId,
                );
            } catch (error) {
                logError("Failed to remove GitLab project access token", error);
            }
        }
        await db.delete(repositoryTable).where(eq(repositoryTable.id, id));
    }

    public async bulkUpdate(input: RepositoryBulkUpdateInput): Promise<RepositoryBulkUpdateResponse> {
        const rawIdList = Array.isArray(input.repositoryIdList) ? input.repositoryIdList : [];
        const uniqueIdList = [...new Set(rawIdList.filter((id) => Number.isSafeInteger(id) && id > 0))];
        if (uniqueIdList.length === 0) {
            throw new Error("Select at least one repository");
        }
        const patch = input.patch ?? {};
        const columnPatch: Record<string, unknown> = {};

        if (patch.modelProviderId !== undefined) {
            if (!Number.isSafeInteger(patch.modelProviderId) || patch.modelProviderId <= 0) {
                throw new Error("modelProviderId must be a positive integer");
            }
            columnPatch.modelProviderId = patch.modelProviderId;
        }
        if (patch.modelName !== undefined) {
            if (typeof patch.modelName !== "string" || !patch.modelName.trim()) {
                throw new Error("modelName must be a non-empty string");
            }
            columnPatch.modelName = patch.modelName.trim();
        }
        if (patch.reasoningEffort !== undefined) {
            columnPatch.reasoningEffort = this.normalizeReasoningEffort(patch.reasoningEffort);
        }
        if (patch.language !== undefined) {
            if (typeof patch.language !== "string") {
                throw new Error("language must be a string");
            }
            columnPatch.language = patch.language.trim();
        }
        if (patch.userPrompt !== undefined) {
            columnPatch.userPrompt = this.normalizeUserPrompt(patch.userPrompt);
        }
        if (patch.maxRetries !== undefined) {
            if (!isValidMaxRetries(patch.maxRetries)) {
                throw new Error("maxRetries must be an integer from 1 to 3");
            }
            columnPatch.maxRetries = patch.maxRetries;
        }
        if (patch.prReviewOnPush !== undefined) {
            if (
                patch.prReviewOnPush !== "off" &&
                patch.prReviewOnPush !== "on_first_push" &&
                patch.prReviewOnPush !== "on_every_push"
            ) {
                throw new Error("prReviewOnPush must be off, on_first_push, or on_every_push");
            }
            columnPatch.prReviewOnPush = patch.prReviewOnPush;
        }
        if (patch.knowledgeSelectionMode !== undefined) {
            if (patch.knowledgeSelectionMode !== "global_default" && patch.knowledgeSelectionMode !== "selected") {
                throw new Error("knowledgeSelectionMode must be global_default or selected");
            }
            columnPatch.knowledgeSelectionMode = patch.knowledgeSelectionMode;
        }

        const booleanFieldList = [
            "autoRetry",
            "prEnabled",
            "prInlineReview",
            "prReviewOnTrigger",
            "prIgnoreDraft",
            "prReplyEnabled",
            "prMentionOnly",
            "knowledgeEnabled",
        ] as const;
        for (const field of booleanFieldList) {
            const value = patch[field];
            if (value === undefined) continue;
            if (typeof value !== "boolean") {
                throw new Error(`Boolean field ${field} must be true or false`);
            }
            columnPatch[field] = value;
        }

        if (patch.prReviewOnReviewer !== undefined) {
            if (patch.prReviewOnReviewer !== null && typeof patch.prReviewOnReviewer !== "boolean") {
                throw new Error("Boolean field prReviewOnReviewer must be true or false");
            }
        }

        let uniqueSourceIdList: number[] | undefined;
        if (patch.knowledgeSourceIdList !== undefined) {
            if (
                !Array.isArray(patch.knowledgeSourceIdList) ||
                patch.knowledgeSourceIdList.some((id) => !Number.isSafeInteger(id) || id <= 0)
            ) {
                throw new Error("knowledgeSourceIdList must be an array of positive integers");
            }
            uniqueSourceIdList = [...new Set(patch.knowledgeSourceIdList)];
        }

        const hasColumnPatch = Object.keys(columnPatch).length > 0;
        const hasReviewerPatch = patch.prReviewOnReviewer !== undefined;
        if (!hasColumnPatch && !hasReviewerPatch && uniqueSourceIdList === undefined) {
            throw new Error("Select at least one setting to update");
        }

        return db.transaction((tx) => {
            const existingList = tx
                .select({ id: repositoryTable.id, provider: repositoryTable.provider })
                .from(repositoryTable)
                .where(inArray(repositoryTable.id, uniqueIdList))
                .all();
            if (existingList.length === 0) {
                return { updatedCount: 0 };
            }
            const existingIdList = existingList.map((item) => item.id);

            if (hasColumnPatch) {
                tx.update(repositoryTable)
                    .set(columnPatch)
                    .where(inArray(repositoryTable.id, existingIdList))
                    .run();
            }

            if (hasReviewerPatch) {
                for (const repo of existingList) {
                    const reviewerValue = this.normalizePrReviewOnReviewer(repo.provider, patch.prReviewOnReviewer);
                    tx.update(repositoryTable)
                        .set({ prReviewOnReviewer: reviewerValue })
                        .where(eq(repositoryTable.id, repo.id))
                        .run();
                }
            }

            if (uniqueSourceIdList !== undefined) {
                tx.delete(repositoryKnowledgeSourceTable)
                    .where(inArray(repositoryKnowledgeSourceTable.repositoryId, existingIdList))
                    .run();
                if (uniqueSourceIdList.length > 0) {
                    const insertList = existingIdList.flatMap((repositoryId) =>
                        uniqueSourceIdList!.map((sourceId) => ({ repositoryId, sourceId })),
                    );
                    tx.insert(repositoryKnowledgeSourceTable).values(insertList).onConflictDoNothing().run();
                }
            }

            return { updatedCount: existingIdList.length };
        });
    }

    private normalizePrReviewOnReviewer(provider: Repository["provider"], value: unknown): boolean | null {
        if (provider === "github") {
            return null;
        }
        if (value === undefined || value === null) {
            return false;
        }
        if (typeof value !== "boolean") {
            throw new Error("prReviewOnReviewer must be a boolean");
        }
        return value;
    }

    private normalizeReasoningEffort(reasoningEffort: unknown): ReasoningEffort {
        if (reasoningEffort == null) {
            return null;
        }
        if (typeof reasoningEffort !== "string") {
            throw new Error("Reasoning effort must be a string");
        }
        const trimmed = reasoningEffort.trim();
        if (!trimmed) {
            return null;
        }
        return trimmed;
    }

    private normalizeUserPrompt(userPrompt: unknown): string | null {
        if (userPrompt == null) {
            return null;
        }
        if (typeof userPrompt !== "string") {
            throw new Error("Custom instructions must be a string");
        }
        const trimmed = userPrompt.trim();
        if (!trimmed) {
            return null;
        }
        if (trimmed.length > USER_PROMPT_MAX_LENGTH) {
            throw new Error(`Custom instructions must be at most ${USER_PROMPT_MAX_LENGTH} characters`);
        }
        return trimmed;
    }

    private removeUndefined<T extends Record<string, unknown>>(obj: T): Partial<T> {
        return Object.fromEntries(Object.entries(obj).filter(([_, v]) => v !== undefined)) as Partial<T>;
    }
}
