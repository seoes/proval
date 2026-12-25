import type {
    DiscussionNoteSchema,
    WebhookBaseNoteEventSchema,
    WebhookIssueEventSchema,
    WebhookIssueNoteEventSchema,
    WebhookMergeRequestEventSchema,
    WebhookMergeRequestNoteEventSchema,
} from "@gitbeaker/rest";
import type { Context } from "hono";
import { GitLabProvider } from "../../git-provider/gitlab.js";
import { log, logError } from "../../util/log.js";
import { isBotMentioned, isReviewRequested, shouldSkipReplyWithoutMention } from "../../util/mention.js";
import { isAllowedTargetBranch } from "../../util/allowed-target-branch.js";
import {
    isBotNewlyAddedReviewer,
    isSameUsername,
    queueTriggeredPullRequestReview,
    skipIfInsufficientAccess,
} from "../../util/webhook-controller.js";
import { ActivityService } from "../../api/activity/activity.service.js";
import { activityQueue } from "../../api/activity/activity.queue.js";
import { CommentService } from "../../api/comment/comment.service.js";
import {
    isPullRequestPushWhileClosed,
    isPullRequestReopenAction,
    skipPullRequestReviewBeforeQueue,
} from "../pull-request-review-guard.js";
import { revokePreviousApproval } from "../revoke-previous-approval.js";
import type { Access, ModelProvider, Repository } from "@proval/db";

export const handleGitLabWebhook = async (c: Context) => {
    const event = c.req.header("X-Gitlab-Event");

    const repository = c.get("repository") as Repository;
    const modelProvider = c.get("modelProvider") as ModelProvider;
    const access = c.get("access") as Access;

    try {
        // Handle Merge Request Hook (GitLab event name)
        if (event === "Merge Request Hook") {
            const payload: WebhookMergeRequestEventSchema = c.get("gitlabPayload");
            const response = await handleGitLabPullRequestWebhook(payload, repository, modelProvider, access);
            return response;
        }

        if (event === "Issue Hook") {
            const payload: WebhookIssueEventSchema = c.get("gitlabPayload");
            const response = await handleGitLabIssueWebhook(payload, repository, modelProvider, access);
            return response;
        }

        // Handle Note Hook
        if (event === "Note Hook") {
            const payload: WebhookBaseNoteEventSchema = c.get("gitlabPayload");
            const noteType = payload.object_attributes?.noteable_type ?? "";

            // Switch on note type
            switch (noteType) {
                case "MergeRequest": {
                    const response = await handleGitLabPullRequestNoteWebhook(
                        payload as WebhookMergeRequestNoteEventSchema,
                        repository,
                        modelProvider,
                        access,
                    );
                    return response;
                }
                case "Issue": {
                    const response = await handleGitLabIssueNoteWebhook(
                        payload as WebhookIssueNoteEventSchema,
                        repository,
                        modelProvider,
                        access,
                    );
                    return response;
                }
                default: {
                    return c.json({ message: `Skipped: note type is not supported` }, 200);
                }
            }
        }
    } catch (error) {
        logError("GitLab webhook handler failed", error);
        return c.json({ error: "Internal server error" }, 500);
    }

    return c.json({ message: `Skipped: event '${event}' is not supported` }, 200);
};

type HandleGitLabPullRequestWebhook = (
    payload: WebhookMergeRequestEventSchema,
    repository: Repository,
    modelProvider: ModelProvider,
    access: Access,
) => Promise<Response>;

const handleGitLabPullRequestWebhook: HandleGitLabPullRequestWebhook = async (
    payload,
    repository,
    modelProvider,
    access,
) => {
    const project = payload.project;
    const token = repository.accessToken;
    if (!token) {
        return new Response(JSON.stringify({ error: "Repository has no GitLab access token" }), {
            status: 500,
        });
    }

    const pullRequest = payload.object_attributes;
    const action = pullRequest?.action ?? "";
    const oldrev = (pullRequest as { oldrev?: string | null } | undefined)?.oldrev;
    const hasPush = typeof oldrev === "string" && oldrev.length > 0;

    let revocationFailed = false;
    if (((action === "update" && hasPush) || isPullRequestReopenAction(action, "gitlab")) && pullRequest) {
        revocationFailed = !(await revokePreviousApproval({
            repositoryId: repository.id,
            targetIid: pullRequest.iid,
            label: "GitLab",
            activityService: new ActivityService(),
            createProvider: () => new GitLabProvider(access.baseUrl, token, project.id),
        }));
    }
    const revocationFailure = () =>
        new Response(JSON.stringify({ error: "Failed to revoke previous approval" }), { status: 500 });
    const skipped = (message: string) =>
        revocationFailed ? revocationFailure() : new Response(JSON.stringify({ message }), { status: 200 });

    const reviewMode = repository.prReviewOnPush;
    if (!repository.prEnabled || (reviewMode === "off" && !repository.prReviewOnReviewer)) {
        return skipped("Skipped: automatic review is off");
    }

    if (!action) {
        return skipped("No action found");
    }

    const isDraft = Boolean(
        (pullRequest as { draft?: boolean; work_in_progress?: boolean }).draft ||
        (pullRequest as { draft?: boolean; work_in_progress?: boolean }).work_in_progress,
    );
    const changes = (
        payload as {
            changes?: {
                draft?: { previous?: boolean; current?: boolean };
                reviewers?: {
                    previous?: Array<{ username?: string }>;
                    current?: Array<{ username?: string }>;
                };
            };
        }
    ).changes;
    const becameReady = changes?.draft?.previous === true && changes?.draft?.current === false;
    const authorId = (pullRequest as { author_id?: number }).author_id;

    if (
        action === "update" &&
        repository.prReviewOnReviewer &&
        changes?.reviewers &&
        (reviewMode === "off" || (!hasPush && !becameReady))
    ) {
        const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);
        const botUsername = (await gitlabProvider.fetchCurrentUser()).username;
        if (isBotNewlyAddedReviewer(botUsername, changes.reviewers.previous, changes.reviewers.current)) {
            if (revocationFailed && !repository.prApprovalEnabled) return revocationFailure();
            const requesterId = payload.user?.id ?? authorId;
            const response = await queueTriggeredPullRequestReview(
                gitlabProvider,
                repository,
                modelProvider,
                pullRequest.iid,
                null,
                requesterId == null ? null : { userId: requesterId },
            );
            return revocationFailed && response.status !== 202 ? revocationFailure() : response;
        }
        return skipped("Skipped: bot was not newly assigned as reviewer");
    }

    if (reviewMode === "off") {
        if (action === "open" && repository.prReviewOnReviewer) {
            const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);
            const botUsername = (await gitlabProvider.fetchCurrentUser()).username;
            const reviewerList = await gitlabProvider.fetchPullRequestReviewerList(pullRequest.iid);
            if (reviewerList.some((username) => isSameUsername(username, botUsername))) {
                if (revocationFailed && !repository.prApprovalEnabled) return revocationFailure();
                const response = await queueTriggeredPullRequestReview(
                    gitlabProvider,
                    repository,
                    modelProvider,
                    pullRequest.iid,
                    null,
                    authorId == null ? null : { userId: authorId },
                );
                return revocationFailed && response.status !== 202 ? revocationFailure() : response;
            }
            return skipped("Skipped: bot is not assigned as reviewer");
        }
        return skipped("Skipped: automatic review is off");
    }

    const allowedAction = action === "open" || action === "reopen" || (action === "update" && (hasPush || becameReady));
    if (!allowedAction) {
        return skipped(`Skipped: action '${action}'`);
    }

    if (repository.prIgnoreDraft && isDraft && !becameReady) {
        return skipped("Skipped: draft merge request");
    }

    const prInfo = `[!${pullRequest.iid}]: ${(pullRequest as { title?: string }).title ?? ""}`;

    const targetBranch = (pullRequest as { target_branch?: string }).target_branch ?? "";
    if (!isAllowedTargetBranch(repository.prAllowedTargetBranchList, targetBranch)) {
        const message = `Skipped: target branch '${targetBranch}' is not allowed`;
        log(`${message} - ${prInfo}`, "GitLab");
        return skipped(message);
    }

    const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);
    const accessSkip = await skipIfInsufficientAccess(
        gitlabProvider,
        authorId == null ? null : { userId: authorId },
        repository.prMinAccessLevel,
        "Skipped: missing author",
    );
    if (accessSkip) return revocationFailed ? revocationFailure() : accessSkip;

    const isReopen = isPullRequestReopenAction(action, "gitlab");
    const pullRequestState = (pullRequest as { state?: string }).state;
    if (
        isPullRequestPushWhileClosed({
            provider: "gitlab",
            action,
            pullRequestState,
        })
    ) {
        return skipped("Skipped: pull request is closed");
    }

    const activityService = new ActivityService();
    const prIid = pullRequest.iid;

    const version = await gitlabProvider.fetchPullRequestVersion(prIid);
    const headSha = (pullRequest as { last_commit?: { id?: string } }).last_commit?.id ?? version.headSha;

    const skipMessage = await skipPullRequestReviewBeforeQueue(activityService, {
        repositoryId: repository.id,
        targetIid: prIid,
        headSha,
        reviewMode,
        event: isReopen ? "reopen" : "push",
    });
    if (skipMessage) {
        return skipped(skipMessage);
    }

    const changedFileCount = await gitlabProvider.fetchPullRequestChangedFileCount(prIid);
    if (changedFileCount === 0) {
        return skipped("Skipped: no changed files");
    }

    if (revocationFailed && !repository.prApprovalEnabled) {
        return revocationFailure();
    }

    await activityQueue.push({
        repositoryId: repository.id,
        modelProviderId: modelProvider.id,
        modelName: repository.modelName,
        type: "pr_review",
        targetIid: prIid,
        headSha,
    });
    activityQueue.drain();

    return new Response(JSON.stringify({ message: "Review queued" }), { status: 202 });
};

type HandleGitLabPullRequestNoteWebhook = (
    payload: WebhookMergeRequestNoteEventSchema,
    repository: Repository,
    modelProvider: ModelProvider,
    access: Access,
) => Promise<Response>;

const handleGitLabPullRequestNoteWebhook: HandleGitLabPullRequestNoteWebhook = async (
    payload,
    repository,
    modelProvider,
    access,
) => {
    if (!repository.prEnabled || (!repository.prReplyEnabled && !repository.prReviewOnTrigger)) {
        return new Response(JSON.stringify({ message: "Reply mode is off, skipping" }), { status: 200 });
    }

    const action = (payload.object_attributes as unknown as { action?: string }).action;
    if (action && action !== "create") {
        log(`Skipped: action '${action}'`);
        return new Response(JSON.stringify({ message: `Skipped: action '${action}'` }), {
            status: 200,
        });
    }

    const project = payload.project;
    const token = repository.accessToken;
    if (!token) {
        return new Response(JSON.stringify({ error: "Repository has no GitLab access token" }), {
            status: 500,
        });
    }
    const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);

    const botUserData = await gitlabProvider.fetchCurrentUser();
    const botUsername = botUserData.username;

    const commentId = payload.object_attributes?.id;
    if (commentId == null) {
        return new Response(JSON.stringify({ message: "No comment id found" }), { status: 200 });
    }
    const isInlineReviewComment = (payload.object_attributes as unknown as DiscussionNoteSchema).type === "DiffNote";
    const postedComment = await new CommentService().find(
        repository.id,
        isInlineReviewComment ? "inline_review" : "comment",
        commentId,
    );
    if (postedComment) {
        return new Response(JSON.stringify({ message: "Skipped: own comment" }), { status: 200 });
    }

    const noteBody: string = payload.object_attributes?.note;
    const commenterId = payload.user?.id;
    if (
        repository.prEnabled &&
        repository.prReviewOnTrigger &&
        !isInlineReviewComment &&
        isReviewRequested(noteBody, [botUsername])
    ) {
        return await queueTriggeredPullRequestReview(
            gitlabProvider,
            repository,
            modelProvider,
            payload.merge_request.iid,
            commentId,
            commenterId == null ? null : { userId: commenterId },
        );
    }

    // If reply to pull request comment is off, skip
    if (!repository.prEnabled || !repository.prReplyEnabled) {
        return new Response(JSON.stringify({ message: "Reply mode is off, skipping" }), {
            status: 200,
        });
    }

    const mentioned = isBotMentioned(noteBody, [botUsername]);
    if (shouldSkipReplyWithoutMention(repository.prMentionOnly, mentioned)) {
        return new Response(JSON.stringify({ message: "Skipped: bot not mentioned" }), { status: 200 });
    }
    const accessSkip = await skipIfInsufficientAccess(
        gitlabProvider,
        commenterId == null ? null : { userId: commenterId },
        repository.prMinAccessLevel,
        "Skipped: missing user",
    );
    if (accessSkip) return accessSkip;

    const prIid = payload.merge_request.iid;

    const inlineReviewId = isInlineReviewComment ? (payload.object_attributes.discussion_id ?? null) : null;

    await activityQueue.push({
        repositoryId: repository.id,
        modelProviderId: modelProvider.id,
        modelName: repository.modelName,
        type: "pr_reply",
        targetIid: prIid,
        targetCommentId: commentId,
        targetInlineReviewId: inlineReviewId,
    });
    activityQueue.drain();

    return new Response(JSON.stringify({ message: "Reply queued" }), { status: 202 });
};

type HandleGitLabIssueWebhook = (
    payload: WebhookIssueEventSchema,
    repository: Repository,
    modelProvider: ModelProvider,
    access: Access,
) => Promise<Response>;

const handleGitLabIssueWebhook: HandleGitLabIssueWebhook = async (payload, repository, modelProvider, access) => {
    const action = payload.object_attributes?.action ?? "";
    if (action !== "open") {
        return new Response(JSON.stringify({ message: `Skipped: action '${action}'` }), {
            status: 200,
        });
    }

    if (!repository.issueEnabled || !repository.issueCommentOnOpenEnabled) {
        return new Response(JSON.stringify({ message: "Skipped: issue comment on open is off" }), {
            status: 200,
        });
    }

    const project = payload.project;
    const token = repository.accessToken;
    if (!token) {
        return new Response(JSON.stringify({ error: "Repository has no GitLab access token" }), {
            status: 500,
        });
    }

    const issueIid = payload.object_attributes?.iid;
    if (issueIid == null) {
        return new Response(JSON.stringify({ message: "No issue IID found" }), { status: 200 });
    }

    const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);
    const authorId = payload.object_attributes?.author_id;
    const accessSkip = await skipIfInsufficientAccess(
        gitlabProvider,
        authorId == null ? null : { userId: authorId },
        repository.issueMinAccessLevel,
        "Skipped: missing author",
    );
    if (accessSkip) return accessSkip;

    await activityQueue.push({
        repositoryId: repository.id,
        modelProviderId: modelProvider.id,
        modelName: repository.modelName,
        type: "issue_open",
        targetIid: issueIid,
    });
    activityQueue.drain();

    return new Response(JSON.stringify({ message: "Issue comment queued" }), { status: 202 });
};

type HandleGitLabIssueNoteWebhook = (
    payload: WebhookIssueNoteEventSchema,
    repository: Repository,
    modelProvider: ModelProvider,
    access: Access,
) => Promise<Response>;

const handleGitLabIssueNoteWebhook: HandleGitLabIssueNoteWebhook = async (
    payload,
    repository,
    modelProvider,
    access,
) => {
    // If reply to issue comment is off, skip
    if (!repository.issueEnabled || !repository.issueReplyEnabled) {
        return new Response(JSON.stringify({ message: "Reply mode is off, skipping" }), {
            status: 200,
        });
    }

    const action = (payload.object_attributes as unknown as { action?: string }).action;
    if (action && action !== "create") {
        return new Response(JSON.stringify({ message: `Skipped: action '${action}'` }), {
            status: 200,
        });
    }

    const project = payload.project;
    const token = repository.accessToken;
    if (!token) {
        return new Response(JSON.stringify({ error: "Repository has no GitLab access token" }), {
            status: 500,
        });
    }
    const gitlabProvider = new GitLabProvider(access.baseUrl, token, project.id);

    const botUserData = await gitlabProvider.fetchCurrentUser();
    const botUsername = botUserData.username;

    const noteBody: string = payload.object_attributes?.note ?? "";
    const commentId = payload.object_attributes?.id;
    const issueIid = payload.issue?.iid;
    if (issueIid == null) {
        return new Response(JSON.stringify({ message: "No issue IID found" }), { status: 200 });
    }

    if (commentId == null) {
        return new Response(JSON.stringify({ message: "No comment id found" }), { status: 200 });
    }

    const postedComment = await new CommentService().find(repository.id, "comment", commentId);
    if (postedComment) {
        return new Response(JSON.stringify({ message: "Skipped: own comment" }), { status: 200 });
    }

    const mentioned = isBotMentioned(noteBody, [botUsername]);
    if (shouldSkipReplyWithoutMention(repository.issueMentionOnly, mentioned)) {
        return new Response(JSON.stringify({ message: "Skipped: bot not mentioned" }), { status: 200 });
    }
    const commenterId = payload.user?.id;
    const accessSkip = await skipIfInsufficientAccess(
        gitlabProvider,
        commenterId == null ? null : { userId: commenterId },
        repository.issueMinAccessLevel,
        "Skipped: missing user",
    );
    if (accessSkip) return accessSkip;

    await activityQueue.push({
        repositoryId: repository.id,
        modelProviderId: modelProvider.id,
        modelName: repository.modelName,
        type: "issue_reply",
        targetIid: issueIid,
        targetCommentId: commentId,
    });
    activityQueue.drain();

    return new Response(JSON.stringify({ message: "Issue reply queued" }), { status: 202 });
};
