import { afterAll, afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { resolve } from "node:path";
import type { ActivityLogEntryJson } from "@proval/db";

// Keep the module mocks below isolated from the other API tests
if (process.env.PROVAL_ACTIVITY_RETRY_TEST_CHILD !== "1") {
    it("passes activity retry integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_ACTIVITY_RETRY_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 30000);
} else {
    process.env.DB_FILE_NAME = ":memory:";
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 13).toString("base64");

    const usage = { inputToken: 1, cachedInputToken: 0, outputToken: 1 };
    const runPullRequestReviewMock = mock(async (_input: Record<string, unknown>) => usage);
    const runPullRequestReplyMock = mock(async (_input: Record<string, unknown>) => usage);
    const runIssueReplyOnOpenMock = mock(async (_input: Record<string, unknown>) => usage);
    const runIssueReplyMock = mock(async (_input: Record<string, unknown>) => usage);

    mock.module("../../agent/pull-request/index.js", () => ({
        runPullRequestReview: runPullRequestReviewMock,
        runPullRequestReply: runPullRequestReplyMock,
    }));
    mock.module("../../agent/issue/index.js", () => ({
        runIssueReplyOnOpen: runIssueReplyOnOpenMock,
        runIssueReply: runIssueReplyMock,
    }));

    const {
        default: db,
        and,
        desc,
        eq,
        gt,
        migrate,
        activityTable,
        commentTable,
        instanceSettingTable,
        gitProviderAccessTable,
        modelProviderTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../../util/encrypt.js");
    const { ActivityService, recoverLegacyReplyTargetComment } = await import("./activity.service.js");
    const { activityQueue } = await import("./activity.queue.js");
    const { GitLabProvider } = await import("../../git-provider/gitlab.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    afterAll(() => {
        consoleError.mockRestore();
    });

    const [modelProvider] = await db
        .insert(modelProviderTable)
        .values({
            provider: "openai",
            label: "Test",
            baseUrl: "http://localhost:1234/v1",
            apiKey: encrypt("test key"),
        })
        .returning({ id: modelProviderTable.id });
    const [access] = await db
        .insert(gitProviderAccessTable)
        .values({
            provider: "gitlab",
            name: "Test",
            baseUrl: "https://gitlab.example.com",
            accessToken: encrypt("glpat-test"),
        })
        .returning({ id: gitProviderAccessTable.id });
    const [repository] = await db
        .insert(repositoryTable)
        .values({
            path: "group/repo",
            provider: "gitlab",
            gitProviderAccessId: access.id,
            gitProviderRepositoryId: 5,
            accessToken: encrypt("glpat-repository"),
            modelProviderId: modelProvider.id,
            modelName: "test-model",
        })
        .returning({ id: repositoryTable.id });

    const service = new ActivityService();

    async function setPrompt(instancePrompt: string | null, repositoryPrompt: string | null) {
        await db.insert(instanceSettingTable).values({ id: 1 }).onConflictDoNothing();
        await db.update(instanceSettingTable).set({ userPrompt: instancePrompt }).where(eq(instanceSettingTable.id, 1));
        await db
            .update(repositoryTable)
            .set({ userPrompt: repositoryPrompt })
            .where(eq(repositoryTable.id, repository.id));
    }

    async function insertFailedActivity(values: {
        type: "pr_review" | "pr_reply" | "issue_open" | "issue_reply";
        targetIid: number;
        targetCommentId?: number | null;
        targetInlineReviewId?: string | null;
        logList?: ActivityLogEntryJson[];
    }): Promise<number> {
        const [activity] = await db
            .insert(activityTable)
            .values({
                repositoryId: repository.id,
                repositoryPath: "group/repo",
                provider: "gitlab",
                modelProviderId: modelProvider.id,
                modelName: "test-model",
                type: values.type,
                status: "failed",
                targetIid: values.targetIid,
                targetCommentId: values.targetCommentId ?? null,
                targetInlineReviewId: values.targetInlineReviewId ?? null,
                logVersion: "1",
                logs: values.logList ?? [],
                errorMessage: "boom",
            })
            .returning({ id: activityTable.id });
        return activity.id;
    }

    function toolCallEntry(toolName: string, message: string): ActivityLogEntryJson {
        return {
            type: "tool-call",
            level: "info",
            label: "[PR #21] Reply",
            toolName,
            toolCallId: "call-1",
            message,
            timestamp: new Date(0).toISOString(),
        };
    }

    async function waitForRetriedActivity(previousId: number) {
        const deadline = Date.now() + 3000;
        while (Date.now() < deadline) {
            const [activity] = await db
                .select()
                .from(activityTable)
                .where(and(eq(activityTable.repositoryId, repository.id), gt(activityTable.id, previousId)))
                .orderBy(desc(activityTable.id))
                .limit(1);
            if (activity?.status === "completed") {
                return activity;
            }
            await Bun.sleep(10);
        }
        throw new Error("Timed out waiting for the retried activity");
    }

    describe("activity retry", () => {
        it("replies to the same pull request comment", async () => {
            const failedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 7,
                targetCommentId: 4242,
                targetInlineReviewId: "discussion-1",
            });

            await service.retry(failedId);

            const retried = await waitForRetriedActivity(failedId);
            expect(runPullRequestReplyMock).toHaveBeenCalledWith(
                expect.objectContaining({ prIid: 7, commentId: 4242, inlineReviewId: "discussion-1" }),
            );
            expect(retried.targetCommentId).toBe(4242);
            expect(retried.targetInlineReviewId).toBe("discussion-1");
        });

        it("replies to the same issue comment", async () => {
            const failedId = await insertFailedActivity({
                type: "issue_reply",
                targetIid: 11,
                targetCommentId: 5151,
            });

            await service.retry(failedId);

            const retried = await waitForRetriedActivity(failedId);
            expect(runIssueReplyMock).toHaveBeenCalledWith(expect.objectContaining({ issueIid: 11, commentId: 5151 }));
            expect(retried.targetCommentId).toBe(5151);
        });

        it("still runs the issue open workflow", async () => {
            const failedId = await insertFailedActivity({ type: "issue_open", targetIid: 13 });

            await service.retry(failedId);

            const retried = await waitForRetriedActivity(failedId);
            expect(runIssueReplyOnOpenMock).toHaveBeenCalledWith(expect.objectContaining({ issueIid: 13 }));
            expect(retried.type).toBe("issue_open");
        });

        it("refuses a reply without a stored comment", async () => {
            const callCount = runPullRequestReplyMock.mock.calls.length;
            const failedId = await insertFailedActivity({ type: "pr_reply", targetIid: 7 });

            await expect(service.retry(failedId)).rejects.toThrow("This activity has no comment to reply to");
            expect(runPullRequestReplyMock.mock.calls.length).toBe(callCount);
        });
    });

    describe("completed review retry", () => {
        async function insertCompletedReview(targetIid: number) {
            const id = await insertFailedActivity({ type: "pr_review", targetIid });
            await db
                .update(activityTable)
                .set({ status: "completed", headSha: "head", completedAt: new Date() })
                .where(eq(activityTable.id, id));
            await db.insert(commentTable).values([
                { activityId: id, type: "comment", commentId: 1, body: "summary" },
                { activityId: id, type: "inline_review", commentId: 2, body: "finding" },
            ]);
            return id;
        }

        it("reviews the same head again with the chosen model", async () => {
            const id = await insertCompletedReview(41);
            const callCount = runPullRequestReviewMock.mock.calls.length;

            await service.retry(id, {
                model: { modelProviderId: modelProvider.id, modelName: "other-model", reasoningEffort: "high" },
            });

            const retried = await waitForRetriedActivity(id);
            expect(retried).toMatchObject({ modelName: "other-model", reasoningEffort: "high", forced: true });
            expect(runPullRequestReviewMock.mock.calls.length).toBe(callCount + 1);
            expect(runPullRequestReviewMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ previousHeadSha: null }),
            );
            expect(await db.select().from(commentTable).where(eq(commentTable.activityId, id))).toHaveLength(2);
        });

        it("deletes comments first and does not queue when a deletion fails", async () => {
            const id = await insertCompletedReview(42);
            const deleteSpy = spyOn(GitLabProvider.prototype, "deleteComment")
                .mockRejectedValueOnce(Object.assign(new Error("gone"), { status: 404 }))
                .mockRejectedValueOnce(Object.assign(new Error("forbidden"), { status: 403 }))
                .mockResolvedValue(undefined);
            try {
                await expect(service.retry(id, { deleteComment: true })).rejects.toThrow("forbidden");
                expect(await service.hasQueuedOrStartedPullRequestReview(repository.id, 42)).toBe(false);
                const remaining = await db.select().from(commentTable).where(eq(commentTable.activityId, id));
                expect(remaining.map((comment) => comment.commentId)).toEqual([2]);

                await service.retry(id, { deleteComment: true });
                await waitForRetriedActivity(id);
                expect(deleteSpy).toHaveBeenLastCalledWith({ type: "inline_review_comment", prIid: 42, commentId: 2 });
                expect(await db.select().from(commentTable).where(eq(commentTable.activityId, id))).toHaveLength(0);
                expect(await service.findById(id)).not.toBeNull();
            } finally {
                deleteSpy.mockRestore();
            }
        });
    });

    it.each(["head", "new-head"])("keeps the retry options when %s is queued during deletion", async (headSha) => {
        const targetIid = headSha === "head" ? 43 : 44;
        const id = await insertFailedActivity({ type: "pr_review", targetIid });
        await db
            .update(activityTable)
            .set({ status: "completed", headSha: "head", completedAt: new Date() })
            .where(eq(activityTable.id, id));
        await db.insert(commentTable).values({ activityId: id, type: "comment", commentId: 3, body: "summary" });
        const callCount = runPullRequestReviewMock.mock.calls.length;
        const deleteSpy = spyOn(GitLabProvider.prototype, "deleteComment").mockImplementation(async () => {
            await activityQueue.push({
                repositoryId: repository.id,
                modelProviderId: modelProvider.id,
                modelName: "test-model",
                type: "pr_review",
                targetIid,
                headSha,
            });
        });
        try {
            await service.retry(id, {
                model: { modelProviderId: modelProvider.id, modelName: "other-model", reasoningEffort: "high" },
                deleteComment: true,
            });
            const retried = await waitForRetriedActivity(id);
            expect(retried).toMatchObject({
                headSha,
                modelName: "other-model",
                reasoningEffort: "high",
                forced: true,
            });
            expect(runPullRequestReviewMock.mock.calls.length).toBe(callCount + 1);
        } finally {
            deleteSpy.mockRestore();
        }
    });

    describe("legacy reply recovery", () => {
        it("reads the replied comment back from the agent log", async () => {
            const legacyId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 21,
                logList: [toolCallEntry("get_pull_request_comment", '{"commentId":6097072063}')],
            });

            expect(recoverLegacyReplyTargetComment()).toBe(1);

            const [recovered] = await db.select().from(activityTable).where(eq(activityTable.id, legacyId));
            expect(recovered.targetCommentId).toBe(6097072063);

            await service.retry(legacyId);

            const retried = await waitForRetriedActivity(legacyId);
            expect(runPullRequestReplyMock).toHaveBeenCalledWith(
                expect.objectContaining({ prIid: 21, commentId: 6097072063 }),
            );
            expect(retried.targetCommentId).toBe(6097072063);
        });

        it("leaves an inline review reply alone and ignores a truncated log", async () => {
            const inlineId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 22,
                logList: [toolCallEntry("get_pull_request_inline_review_comment", '{"commentId":42}')],
            });
            const truncatedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 23,
                logList: [toolCallEntry("get_pull_request_comment", '{"commentId":43…')],
            });

            expect(recoverLegacyReplyTargetComment()).toBe(0);

            for (const id of [inlineId, truncatedId]) {
                const [row] = await db.select().from(activityTable).where(eq(activityTable.id, id));
                expect(row.targetCommentId).toBeNull();
            }
        });

        it("skips an unreadable fetch and reads the later one", async () => {
            const mixedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 24,
                logList: [
                    toolCallEntry("get_pull_request_comment", '{"commentId":43…'),
                    toolCallEntry("get_pull_request_comment", '{"commentId":77}'),
                ],
            });

            expect(recoverLegacyReplyTargetComment()).toBe(1);

            const [row] = await db.select().from(activityTable).where(eq(activityTable.id, mixedId));
            expect(row.targetCommentId).toBe(77);
        });
    });

    describe("prompt composition", () => {
        const combinedPrompt = [
            "## Instance instructions",
            "",
            "instance rules",
            "",
            "## Repository instructions",
            "",
            "repository rules",
        ].join("\n");

        afterEach(async () => {
            await setPrompt(null, null);
        });

        it("passes instance then repository instructions to review and replies", async () => {
            await setPrompt("instance rules", "repository rules");

            let failedId = await insertFailedActivity({ type: "pr_review", targetIid: 31 });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReviewMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ userPrompt: combinedPrompt }),
            );

            failedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 32,
                targetCommentId: 6101,
            });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReplyMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ userPrompt: combinedPrompt }),
            );

            failedId = await insertFailedActivity({
                type: "issue_reply",
                targetIid: 33,
                targetCommentId: 6102,
            });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runIssueReplyMock).toHaveBeenLastCalledWith(expect.objectContaining({ userPrompt: combinedPrompt }));
        });

        it("passes only the side that has instructions", async () => {
            await setPrompt("instance only", null);

            let failedId = await insertFailedActivity({ type: "pr_review", targetIid: 34 });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReviewMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ userPrompt: "## Instance instructions\n\ninstance only" }),
            );

            await setPrompt(null, "repository only");
            failedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 35,
                targetCommentId: 6103,
            });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReplyMock).toHaveBeenLastCalledWith(
                expect.objectContaining({ userPrompt: "## Repository instructions\n\nrepository only" }),
            );
        });

        it("passes null when both instructions are missing", async () => {
            await setPrompt(null, null);

            let failedId = await insertFailedActivity({ type: "pr_review", targetIid: 36 });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReviewMock).toHaveBeenLastCalledWith(expect.objectContaining({ userPrompt: null }));

            failedId = await insertFailedActivity({
                type: "pr_reply",
                targetIid: 37,
                targetCommentId: 6104,
            });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runPullRequestReplyMock).toHaveBeenLastCalledWith(expect.objectContaining({ userPrompt: null }));

            failedId = await insertFailedActivity({
                type: "issue_reply",
                targetIid: 38,
                targetCommentId: 6105,
            });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);
            expect(runIssueReplyMock).toHaveBeenLastCalledWith(expect.objectContaining({ userPrompt: null }));
        });

        it("does not pass a user prompt to issue_open", async () => {
            await setPrompt("instance rules", "repository rules");

            const callCount = runIssueReplyOnOpenMock.mock.calls.length;
            const failedId = await insertFailedActivity({ type: "issue_open", targetIid: 39 });
            await service.retry(failedId);
            await waitForRetriedActivity(failedId);

            const args = runIssueReplyOnOpenMock.mock.calls[callCount]?.[0];
            expect(args).toBeDefined();
            expect(Object.hasOwn(args ?? {}, "userPrompt")).toBe(false);
        });
    });
}
