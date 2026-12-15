import type { Context } from "hono";
import type { ModelProvider, Repository } from "@proval/db";
import type { GitProvider, GitUserPermissionIdentity } from "../git-provider/types.js";
import { ActivityService } from "../api/activity/activity.service.js";
import { activityQueue } from "../api/activity/activity.queue.js";
import { skipPullRequestReviewBeforeQueue } from "../webhook/pull-request-review-guard.js";
import { isAllowedTargetBranch } from "./allowed-target-branch.js";
import { log, logError } from "./log.js";

export async function skipIfInsufficientAccess(
    provider: GitProvider,
    identity: GitUserPermissionIdentity | null,
    minAccessLevel: number,
    missingMessage: string,
    logLabel?: string,
): Promise<Response | null> {
    if (minAccessLevel <= 0) return null;
    if (identity == null) {
        if (logLabel) log(missingMessage, logLabel);
        return new Response(JSON.stringify({ message: missingMessage }), { status: 200 });
    }
    let level = 0;
    try {
        level = await provider.fetchUserPermission(identity);
    } catch (error) {
        logError("permission lookup failed", error, logLabel);
        return new Response(JSON.stringify({ message: "Skipped: permission lookup failed" }), { status: 200 });
    }
    if (level < minAccessLevel) {
        if (logLabel) {
            log(
                `Skipped: insufficient permission (${"login" in identity ? identity.login : String(identity.userId)})`,
                logLabel,
            );
        }
        return new Response(JSON.stringify({ message: "Skipped: insufficient permission" }), { status: 200 });
    }
    return null;
}

/** Queues a review requested by a trigger word comment or reviewer assignment. Draft state is ignored because the request is explicit. */
export async function queueTriggeredPullRequestReview(
    provider: GitProvider,
    repository: Repository,
    modelProvider: ModelProvider,
    prIid: number,
    commentId: number | null,
    commenter: GitUserPermissionIdentity | null,
): Promise<Response> {
    const skip = (message: string) => new Response(JSON.stringify({ message }), { status: 200 });

    const accessSkip = await skipIfInsufficientAccess(
        provider,
        commenter,
        repository.prMinAccessLevel,
        "Skipped: missing user",
    );
    if (accessSkip) return accessSkip;

    const pullRequest = await provider.fetchPullRequestDetail(prIid);
    if (pullRequest.state === "closed" || pullRequest.state === "merged") {
        return skip("Skipped: pull request is closed");
    }
    if (!isAllowedTargetBranch(repository.prAllowedTargetBranchList, pullRequest.targetBranch)) {
        return skip(`Skipped: target branch '${pullRequest.targetBranch}' is not allowed`);
    }

    const { headSha } = await provider.fetchPullRequestVersion(prIid);
    if ((await provider.fetchPullRequestChangedFileCount(prIid)) === 0) {
        return skip("Skipped: no changed files");
    }

    const activityService = new ActivityService();
    const skipMessage = await skipPullRequestReviewBeforeQueue(activityService, {
        repositoryId: repository.id,
        targetIid: prIid,
        headSha,
        reviewMode: repository.prReviewOnPush,
        event: "trigger",
    });
    if (skipMessage) return skip(skipMessage);
    if (commentId == null) {
        const lastHeadSha = await activityService.findLastReviewedHeadSha(repository.id, prIid);
        if (lastHeadSha && lastHeadSha === headSha) {
            return skip("Skipped: head already reviewed");
        }
    } else if (await activityService.hasReviewForComment(repository.id, prIid, commentId)) {
        return skip("Skipped: review already requested by this comment");
    }

    await activityQueue.push({
        repositoryId: repository.id,
        modelProviderId: modelProvider.id,
        modelName: repository.modelName,
        type: "pr_review",
        targetIid: prIid,
        ...(commentId != null ? { targetCommentId: commentId } : {}),
        headSha,
    });
    activityQueue.drain();

    return new Response(JSON.stringify({ message: "Review queued" }), { status: 202 });
}

export function isSameUsername(first: string | null | undefined, second: string | null | undefined): boolean {
    const normalizedFirst = first?.trim().toLowerCase();
    const normalizedSecond = second?.trim().toLowerCase();
    return Boolean(normalizedFirst && normalizedSecond && normalizedFirst === normalizedSecond);
}

export function isBotNewlyAddedReviewer(
    botUsername: string,
    previousList: Array<{ username?: string }> | undefined,
    currentList: Array<{ username?: string }> | undefined,
): boolean {
    const inCurrent = (currentList ?? []).some((item) => isSameUsername(item?.username, botUsername));
    if (!inCurrent) return false;
    const inPrevious = (previousList ?? []).some((item) => isSameUsername(item?.username, botUsername));
    return !inPrevious;
}

export function resolveForgejoWebhookEvent(c: Context): string {
    const event =
        c.req.header("X-Forgejo-Event-Type") ||
        c.req.header("X-Gitea-Event-Type") ||
        c.req.header("X-GitHub-Event-Type") ||
        c.req.header("X-Forgejo-Event") ||
        c.req.header("X-Gitea-Event") ||
        c.req.header("X-GitHub-Event") ||
        "unknown";
    return event;
}
