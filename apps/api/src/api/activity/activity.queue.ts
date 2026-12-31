import db, { activityTable, modelProviderTable, and, asc, eq } from "@proval/db";
import type { ActivityStartInput } from "./activity.service.js";
import { ActivityService } from "./activity.service.js";
import { decrypt } from "../../util/encrypt.js";
import { logError } from "../../util/log.js";
import { ModelProviderService } from "../model/model.service.js";

function isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Error && error.message.includes("UNIQUE constraint failed");
}

class ActivityQueue {
    private retryTimer: ReturnType<typeof setTimeout> | undefined;
    private isDraining = false;
    private hasPendingDrain = false;
    private isMerging = false;
    private isQueueStoppedForShutdown = false;
    private earlyLimitCache = new Map<number, { isEarlyLimitReached: boolean; expiresAt: number }>();

    public stopQueueForShutdown(): void {
        this.isQueueStoppedForShutdown = true;
        clearTimeout(this.retryTimer);
    }

    public async push(input: ActivityStartInput): Promise<number> {
        for (let attempt = 0; attempt < 3; attempt++) {
            if (input.type === "pr_review") {
                const queuedPullRequestReview = await this.findPullRequestReview(
                    input.repositoryId,
                    input.targetIid,
                    "queued",
                );
                if (queuedPullRequestReview) {
                    if (!input.forced && (!input.headSha || queuedPullRequestReview.headSha === input.headSha)) {
                        return queuedPullRequestReview.id;
                    }
                    const updated = await db
                        .update(activityTable)
                        .set(
                            input.forced
                                ? {
                                      // Keep the queued head because a push may have made it newer than the retried one.
                                      forced: true,
                                      modelProviderId: input.modelProviderId,
                                      modelName: input.modelName,
                                      reasoningEffort: input.reasoningEffort,
                                      retryCount: 0,
                                      retryAt: null,
                                  }
                                : { headSha: input.headSha, retryCount: 0, retryAt: null },
                        )
                        .where(
                            and(eq(activityTable.id, queuedPullRequestReview.id), eq(activityTable.status, "queued")),
                        )
                        .returning({ id: activityTable.id });
                    if (updated.length > 0) return queuedPullRequestReview.id;
                }
                const startedPullRequestReview = await this.findPullRequestReview(
                    input.repositoryId,
                    input.targetIid,
                    "started",
                );
                if (!input.forced && startedPullRequestReview?.headSha === input.headSha) {
                    return startedPullRequestReview.id;
                }
            }

            try {
                return await new ActivityService().start(input, "queued");
            } catch (error) {
                if (input.type !== "pr_review" || !isUniqueConstraintError(error) || attempt === 2) throw error;
                continue;
            }
        }
        throw new Error("Failed to queue pull request review");
    }

    public drain(): void {
        if (this.isQueueStoppedForShutdown || this.isMerging) return;
        if (this.isDraining) {
            this.hasPendingDrain = true;
            return;
        }
        this.isDraining = true;
        void this.drainLoop();
    }

    public async mergeDuplicated(): Promise<void> {
        this.isMerging = true;
        try {
            const startedList = await db
                .select({
                    id: activityTable.id,
                    type: activityTable.type,
                    repositoryId: activityTable.repositoryId,
                    repositoryPath: activityTable.repositoryPath,
                    provider: activityTable.provider,
                    modelProviderId: activityTable.modelProviderId,
                    modelName: activityTable.modelName,
                    reasoningEffort: activityTable.reasoningEffort,
                    targetIid: activityTable.targetIid,
                    targetCommentId: activityTable.targetCommentId,
                    targetInlineReviewId: activityTable.targetInlineReviewId,
                    headSha: activityTable.headSha,
                    queuedAt: activityTable.queuedAt,
                    retryCount: activityTable.retryCount,
                    forced: activityTable.forced,
                })
                .from(activityTable)
                .where(eq(activityTable.status, "started"));

            for (const started of startedList) {
                try {
                    if (started.type === "pr_review" && started.repositoryId != null) {
                        const queued = await this.findPullRequestReview(
                            started.repositoryId,
                            started.targetIid,
                            "queued",
                        );
                        if (queued) {
                            await this.closeInterrupted(
                                started.id,
                                "canceled",
                                "Canceled on restart because a queued review will run instead",
                            );
                            continue;
                        }
                    }
                    if (started.repositoryId == null || started.modelProviderId == null) {
                        await this.closeInterrupted(
                            started.id,
                            "failed",
                            "Repository or model provider is no longer linked to this activity",
                        );
                        continue;
                    }
                    const isCanceled = await this.closeInterrupted(
                        started.id,
                        "canceled",
                        "Canceled on restart because this activity was queued again",
                    );
                    if (!isCanceled) continue;
                    await db.insert(activityTable).values({
                        repositoryId: started.repositoryId,
                        repositoryPath: started.repositoryPath,
                        provider: started.provider,
                        modelProviderId: started.modelProviderId,
                        modelName: started.modelName,
                        reasoningEffort: started.reasoningEffort,
                        type: started.type,
                        status: "queued",
                        targetIid: started.targetIid,
                        targetCommentId: started.targetCommentId,
                        targetInlineReviewId: started.targetInlineReviewId,
                        headSha: started.headSha,
                        logVersion: "1",
                        queuedAt: started.queuedAt,
                        retryCount: started.retryCount,
                        forced: started.forced,
                    });
                } catch (error) {
                    logError("Failed to requeue interrupted activity", error);
                    await this.closeInterrupted(
                        started.id,
                        "failed",
                        "Server restarted while this activity was running",
                    );
                }
            }
        } finally {
            this.isMerging = false;
        }
    }

    private async drainLoop(): Promise<void> {
        const modelProviderService = new ModelProviderService();
        let didCheckRateLimit = false;
        try {
            await modelProviderService.checkAllAndRemoveRateLimitIfReset();
            didCheckRateLimit = true;
            while (!this.isQueueStoppedForShutdown) {
                this.hasPendingDrain = false;
                const executableQueuedActivityList = await this.findExecutableQueuedActivity();
                if (executableQueuedActivityList.length === 0) break;

                let isActivityStarted = false;
                for (const executableQueuedActivity of executableQueuedActivityList) {
                    const startedActivityList = await this.startQueuedActivity(executableQueuedActivity.id);
                    if (startedActivityList.length === 0) {
                        this.hasPendingDrain = true;
                        continue;
                    }
                    isActivityStarted = true;
                }
                if (!isActivityStarted && !this.hasPendingDrain) break;
            }
        } catch (error) {
            logError("Activity queue drain failed", error);
        } finally {
            this.isDraining = false;
            if (didCheckRateLimit && this.hasPendingDrain) this.drain();
        }
    }

    private async findExecutableQueuedActivity() {
        const queuedActivityList = await db
            .select({
                id: activityTable.id,
                type: activityTable.type,
                retryAt: activityTable.retryAt,
                repositoryId: activityTable.repositoryId,
                targetIid: activityTable.targetIid,
                modelProviderId: activityTable.modelProviderId,
            })
            .from(activityTable)
            .where(eq(activityTable.status, "queued"))
            .orderBy(asc(activityTable.queuedAt), asc(activityTable.id));

        const now = Date.now();
        let earliestRetry = Infinity;
        for (const activity of queuedActivityList) {
            const due = activity.retryAt?.getTime();
            if (due !== undefined && due > now) earliestRetry = Math.min(earliestRetry, due);
        }
        clearTimeout(this.retryTimer);
        if (Number.isFinite(earliestRetry) && !this.isQueueStoppedForShutdown) {
            this.retryTimer = setTimeout(() => this.drain(), earliestRetry - now);
        }

        const modelProviderList = await db
            .select({
                id: modelProviderTable.id,
                activityConcurrency: modelProviderTable.activityConcurrency,
                rateLimitResetAt: modelProviderTable.rateLimitResetAt,
                baseUrl: modelProviderTable.baseUrl,
                apiKey: modelProviderTable.apiKey,
                earlyLimitFiveHourPercent: modelProviderTable.earlyLimitFiveHourPercent,
                earlyLimitWeeklyPercent: modelProviderTable.earlyLimitWeeklyPercent,
                earlyLimitMonthlyPercent: modelProviderTable.earlyLimitMonthlyPercent,
            })
            .from(modelProviderTable);
        const modelProviderById = new Map(modelProviderList.map((modelProvider) => [modelProvider.id, modelProvider]));
        const activityConcurrencyByProviderId = new Map(
            modelProviderList.map((modelProvider) => [modelProvider.id, modelProvider.activityConcurrency]),
        );
        const rateLimitResetAtByProviderId = new Map(
            modelProviderList.map((modelProvider) => [modelProvider.id, modelProvider.rateLimitResetAt]),
        );

        const runningActivityList = await db
            .select({ modelProviderId: activityTable.modelProviderId })
            .from(activityTable)
            .where(eq(activityTable.status, "started"));
        const runningCountByProviderId = new Map<number, number>();
        for (const runningActivity of runningActivityList) {
            if (runningActivity.modelProviderId == null) continue;
            runningCountByProviderId.set(
                runningActivity.modelProviderId,
                (runningCountByProviderId.get(runningActivity.modelProviderId) ?? 0) + 1,
            );
        }

        const startedPullRequestReviewList = await db
            .select({ repositoryId: activityTable.repositoryId, targetIid: activityTable.targetIid })
            .from(activityTable)
            .where(and(eq(activityTable.type, "pr_review"), eq(activityTable.status, "started")));
        const startedPullRequestReviewKeySet = new Set(
            startedPullRequestReviewList.map(
                (startedPullRequestReview) =>
                    `${startedPullRequestReview.repositoryId}:${startedPullRequestReview.targetIid}`,
            ),
        );

        const executableQueuedActivityList = [];
        for (const queuedActivity of queuedActivityList) {
            if (queuedActivity.retryAt && queuedActivity.retryAt.getTime() > now) continue;
            if (queuedActivity.modelProviderId == null) continue;
            const rateLimitResetAt = rateLimitResetAtByProviderId.get(queuedActivity.modelProviderId);
            if (rateLimitResetAt && rateLimitResetAt > new Date()) continue;
            const modelProvider = modelProviderById.get(queuedActivity.modelProviderId);
            const earlyLimitList = [
                ["fiveHour", modelProvider?.earlyLimitFiveHourPercent],
                ["weekly", modelProvider?.earlyLimitWeeklyPercent],
                ["monthly", modelProvider?.earlyLimitMonthlyPercent],
            ] as const;
            if (
                queuedActivity.type === "pr_review" &&
                modelProvider?.apiKey &&
                earlyLimitList.some(([, percent]) => percent != null)
            ) {
                let earlyLimit = this.earlyLimitCache.get(modelProvider.id);
                if (!earlyLimit || earlyLimit.expiresAt <= Date.now()) {
                    const quota = await new ModelProviderService().getQuotaFromUrl(
                        modelProvider.baseUrl,
                        decrypt(modelProvider.apiKey),
                    );
                    const now = new Date();
                    const isEarlyLimitReached = earlyLimitList.some(([windowName, percent]) => {
                        const window = quota?.[windowName];
                        return window != null && percent != null && window.resetAt > now && window.usage >= percent;
                    });
                    earlyLimit = { isEarlyLimitReached, expiresAt: Date.now() + 30_000 };
                    this.earlyLimitCache.set(modelProvider.id, earlyLimit);
                }
                if (earlyLimit.isEarlyLimitReached) continue;
            }
            const activityConcurrency = activityConcurrencyByProviderId.get(queuedActivity.modelProviderId);
            const runningActivityCount = runningCountByProviderId.get(queuedActivity.modelProviderId) ?? 0;
            if (activityConcurrency != null && runningActivityCount >= activityConcurrency) continue;
            const pullRequestReviewKey = `${queuedActivity.repositoryId}:${queuedActivity.targetIid}`;
            if (queuedActivity.type === "pr_review" && startedPullRequestReviewKeySet.has(pullRequestReviewKey)) {
                continue;
            }
            executableQueuedActivityList.push(queuedActivity);
            runningCountByProviderId.set(queuedActivity.modelProviderId, runningActivityCount + 1);
            if (queuedActivity.type === "pr_review") startedPullRequestReviewKeySet.add(pullRequestReviewKey);
        }
        return executableQueuedActivityList;
    }

    private async startQueuedActivity(executableQueuedActivityId: number) {
        if (this.isQueueStoppedForShutdown) return [];
        try {
            const startedActivityList = await db
                .update(activityTable)
                .set({ status: "started", startedAt: new Date() })
                .where(and(eq(activityTable.id, executableQueuedActivityId), eq(activityTable.status, "queued")))
                .returning({ id: activityTable.id });
            if (startedActivityList.length === 0) return [];
            void new ActivityService()
                .runStarted(executableQueuedActivityId)
                .catch((error) => logError("Activity failed", error))
                .finally(() => this.drain());
            return startedActivityList;
        } catch (error) {
            if (isUniqueConstraintError(error)) return [];
            throw error;
        }
    }

    private async closeInterrupted(id: number, status: "canceled" | "failed", errorMessage: string): Promise<boolean> {
        const updated = await db
            .update(activityTable)
            .set({ status, completedAt: new Date(), errorMessage })
            .where(and(eq(activityTable.id, id), eq(activityTable.status, "started")))
            .returning({ id: activityTable.id });
        return updated.length > 0;
    }

    private async findPullRequestReview(repositoryId: number, targetIid: number, status: "queued" | "started") {
        const [pullRequestReview] = await db
            .select({ id: activityTable.id, headSha: activityTable.headSha })
            .from(activityTable)
            .where(
                and(
                    eq(activityTable.repositoryId, repositoryId),
                    eq(activityTable.targetIid, targetIid),
                    eq(activityTable.type, "pr_review"),
                    eq(activityTable.status, status),
                ),
            )
            .limit(1);
        return pullRequestReview;
    }
}

export const activityQueue = new ActivityQueue();
