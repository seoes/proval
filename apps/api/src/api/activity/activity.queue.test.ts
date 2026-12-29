import { afterAll, afterEach, beforeEach, describe, expect, it, mock, spyOn } from "bun:test";
import { resolve } from "node:path";
import { MockProvider } from "../../../mock/provider.js";
import type { ApprovalEvidence } from "../../agent/pull-request/review/approval.js";

if (process.env.PROVAL_ACTIVITY_QUEUE_TEST_CHILD !== "1") {
    it("passes activity queue integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_ACTIVITY_QUEUE_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 120000);
} else {
    process.env.DB_FILE_NAME = ":memory:";
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 17).toString("base64");

    const usage = { inputToken: 1, cachedInputToken: 0, outputToken: 1 };
    const approvalHeadSha = "head111111111111111111111111111111111111";
    let reviewHold: Promise<void> | null = null;
    let releaseReview: (() => void) | null = null;
    let approvalEvidence: ApprovalEvidence | null = null;

    const runPullRequestReviewMock = mock(async (input: { prIid?: number; approvalEnabled?: boolean }) => {
        if (reviewHold) await reviewHold;
        return { ...usage, approvalEvidence: input.approvalEnabled ? approvalEvidence : null };
    });
    const runPullRequestReplyMock = mock(async () => usage);
    const runIssueReplyOnOpenMock = mock(async () => usage);
    const runIssueReplyMock = mock(async () => usage);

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
        eq,
        migrate,
        activityTable,
        gitProviderAccessTable,
        modelProviderTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../../util/encrypt.js");
    const { ActivityService } = await import("./activity.service.js");
    const { ModelProviderService } = await import("../model/model.service.js");
    const { RepositoryService } = await import("../repository/repository.service.js");
    const { activityQueue } = await import("./activity.queue.js");
    const { queueTriggeredPullRequestReview } = await import("../../util/webhook-controller.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../../packages/db/src/migration") });

    const consoleError = spyOn(console, "error").mockImplementation(() => {});
    afterAll(() => {
        consoleError.mockRestore();
    });

    let fixtureCounter = 0;

    async function insertProvider(
        activityConcurrency: number | null = null,
        earlyLimitFiveHourPercent: number | null = null,
    ) {
        fixtureCounter++;
        const suffix = String(fixtureCounter);
        const [modelProvider] = await db
            .insert(modelProviderTable)
            .values({
                provider: "openai",
                label: "Test",
                baseUrl: "http://localhost:1234/v1",
                apiKey: encrypt("test key"),
                activityConcurrency,
                earlyLimitFiveHourPercent,
            })
            .returning();
        const [access] = await db
            .insert(gitProviderAccessTable)
            .values({
                provider: "gitlab",
                name: "Test",
                baseUrl: `https://gitlab.example.com/${suffix}`,
                accessToken: encrypt("glpat-test"),
            })
            .returning({ id: gitProviderAccessTable.id });
        const [repository] = await db
            .insert(repositoryTable)
            .values({
                path: `group/repo-${suffix}`,
                provider: "gitlab",
                gitProviderAccessId: access.id,
                gitProviderRepositoryId: 5,
                accessToken: encrypt("glpat-repository"),
                modelProviderId: modelProvider.id,
                modelName: "test-model",
            })
            .returning();
        return { modelProvider, repository };
    }

    function reviewInput(repositoryId: number, modelProviderId: number, prIid: number, headSha: string) {
        return {
            repositoryId,
            modelProviderId,
            modelName: "test-model",
            type: "pr_review" as const,
            targetIid: prIid,
            headSha,
        };
    }

    async function waitForStatus(id: number, status: string, timeoutMs = 15000) {
        let lastRow;
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            const [row] = await db.select().from(activityTable).where(eq(activityTable.id, id));
            if (row?.status === status) return row;
            lastRow = row;
            await Bun.sleep(10);
        }
        throw new Error(
            `Timed out waiting for activity ${id} to become ${status} (last status: ${lastRow?.status}, error: ${lastRow?.errorMessage})`,
        );
    }

    async function drainSettled() {
        activityQueue.drain();
        await Bun.sleep(50);
    }

    function createApprovalProvider() {
        const provider = new MockProvider({
            detail: {
                title: "Test",
                description: null,
                sourceBranch: "feature",
                targetBranch: "main",
                author: "dev",
                state: "opened",
            },
            diffs: [],
        });
        return provider;
    }

    function validApprovalEvidence(overrides: Partial<ApprovalEvidence> = {}): ApprovalEvidence {
        return {
            reviewedHeadSha: approvalHeadSha,
            isPlanCompleted: true,
            reviewHandoffList: [
                {
                    unitId: 1,
                    unitName: "unit",
                    files: ["src/a.ts"],
                    summary: "summary",
                    findingList: [],
                    goodPointList: [],
                },
            ],
            priorFindingList: [],
            priorFindingCheckList: [],
            approvalRequest: { isRequested: true, reason: "All clear" },
            ...overrides,
        };
    }

    describe("activity queue", () => {
        beforeEach(async () => {
            await db.delete(activityTable);
            runPullRequestReviewMock.mockClear();
            approvalEvidence = null;
            reviewHold = new Promise<void>((resolve) => {
                releaseReview = resolve;
            });
        });

        afterEach(() => {
            releaseReview?.();
            reviewHold = null;
            releaseReview = null;
        });

        for (const type of ["pr_review", "pr_reply", "issue_open", "issue_reply"] as const) {
            it(`schedules at most three automatic retries for ${type}`, async () => {
                const { modelProvider, repository } = await insertProvider();
                await db
                    .update(repositoryTable)
                    .set({ autoRetry: true, maxRetries: 3 })
                    .where(eq(repositoryTable.id, repository.id));
                const service = new ActivityService();
                const input = {
                    ...reviewInput(repository.id, modelProvider.id, 12, "head"),
                    type,
                    targetCommentId: 17,
                    targetInlineReviewId: "discussion",
                };
                const [original] = await db
                    .insert(activityTable)
                    .values({
                        ...input,
                        provider: "gitlab",
                        repositoryPath: "group/repo",
                        status: "started",
                    })
                    .returning();
                let id = original.id;
                for (const [index, delay] of [10000, 30000, 60000].entries()) {
                    const before = Date.now();
                    await service.fail(id, "Unauthorized");
                    await expect(service.fail(id, "Repeated failure")).rejects.toThrow("Activity not found");
                    const readLog = () =>
                        db
                            .select({ logs: activityTable.logs })
                            .from(activityTable)
                            .where(eq(activityTable.id, id))
                            .get()?.logs;
                    const deadline = Date.now() + 1000;
                    let log = readLog();
                    while (!log?.length && Date.now() < deadline) {
                        await Bun.sleep(10);
                        log = readLog();
                    }
                    expect(log?.map((entry) => entry.message)).toEqual([
                        `Automatic retry ${index + 1} of 3 scheduled in ${delay / 1000}s.`,
                    ]);
                    const queued = await db.select().from(activityTable).where(eq(activityTable.status, "queued"));
                    expect(queued).toHaveLength(1);
                    const [retry] = queued;
                    expect(retry).toMatchObject({ ...input, retryCount: index + 1 });
                    expect(retry.retryAt!.getTime()).toBeGreaterThanOrEqual(before + delay);
                    expect(retry.retryAt!.getTime()).toBeLessThanOrEqual(Date.now() + delay);
                    id = retry.id;
                    await db.update(activityTable).set({ status: "started" }).where(eq(activityTable.id, id));
                }
                await service.fail(id, "Another failure");
                expect(db.select().from(activityTable).where(eq(activityTable.id, id)).get()?.logs).toEqual([]);
                expect(await db.select().from(activityTable).where(eq(activityTable.status, "queued"))).toHaveLength(0);
            });
        }

        it("treats an invalid stored maximum as disabled", async () => {
            const { modelProvider, repository } = await insertProvider();
            db.$client.run("PRAGMA ignore_check_constraints = ON");
            try {
                await db
                    .update(repositoryTable)
                    .set({ autoRetry: true, maxRetries: 4 })
                    .where(eq(repositoryTable.id, repository.id));
            } finally {
                db.$client.run("PRAGMA ignore_check_constraints = OFF");
            }
            const [activity] = await db
                .insert(activityTable)
                .values({
                    ...reviewInput(repository.id, modelProvider.id, 12, "head"),
                    provider: "gitlab",
                    repositoryPath: "group/repo",
                    status: "started",
                })
                .returning();
            await new ActivityService().fail(activity.id, "Network failure");
            expect(await db.select().from(activityTable).where(eq(activityTable.status, "queued"))).toHaveLength(0);
        });

        it("wakes for a persisted retry without a second drain request", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db.update(repositoryTable).set({ autoRetry: true }).where(eq(repositoryTable.id, repository.id));
            const retryAt = new Date(Date.now() + 250);
            const [activity] = await db
                .insert(activityTable)
                .values({
                    ...reviewInput(repository.id, modelProvider.id, 12, "head"),
                    provider: "gitlab",
                    repositoryPath: "group/repo",
                    type: "issue_open",
                    status: "queued",
                    retryAt,
                    retryCount: 1,
                })
                .returning();
            await drainSettled();
            expect((await new ActivityService().findById(activity.id))?.status).toBe("queued");
            await waitForStatus(activity.id, "completed", 3000);
            expect(Date.now()).toBeGreaterThanOrEqual(retryAt.getTime());
        });

        it("cancels a queued retry when the repository turns automatic retries off", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db.update(repositoryTable).set({ autoRetry: true }).where(eq(repositoryTable.id, repository.id));
            runIssueReplyOnOpenMock.mockRejectedValueOnce(new Error("Invalid credentials"));
            const id = await activityQueue.push({
                ...reviewInput(repository.id, modelProvider.id, 42, "head"),
                type: "issue_open",
            });
            activityQueue.drain();
            await waitForStatus(id, "failed");
            const [retry] = await db.select().from(activityTable).where(eq(activityTable.status, "queued"));
            await db.update(repositoryTable).set({ autoRetry: false }).where(eq(repositoryTable.id, repository.id));
            await db
                .update(activityTable)
                .set({ retryAt: new Date(0) })
                .where(eq(activityTable.id, retry.id));
            const calls = runIssueReplyOnOpenMock.mock.calls.length;
            activityQueue.drain();
            await waitForStatus(retry.id, "canceled");
            expect(runIssueReplyOnOpenMock.mock.calls.length).toBe(calls);
        });

        it.each([true, false])("reviews the same head once per trigger comment with triage %s", async (enabled) => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prTriageEnabled: enabled })
                .where(eq(repositoryTable.id, repository.id));
            const provider = new MockProvider({
                detail: {
                    title: "Test",
                    description: null,
                    sourceBranch: "feature",
                    targetBranch: "main",
                    author: "dev",
                    state: "opened",
                },
                diffs: [],
            });
            provider.fetchPullRequestChangedFileCount = async () => 1;
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            const trigger = (commentId: number) =>
                queueTriggeredPullRequestReview(provider, repository, modelProvider, 12, commentId, { userId: 1 });
            try {
                const { headSha, startSha } = await provider.fetchPullRequestVersion(12);
                const input = reviewInput(repository.id, modelProvider.id, 12, headSha);
                await db.insert(activityTable).values({
                    ...input,
                    provider: repository.provider,
                    repositoryPath: repository.path,
                    status: "completed",
                    completedAt: new Date(),
                    startSha,
                });

                expect((await trigger(41)).status).toBe(202);
                const [review] = await db.select().from(activityTable).where(eq(activityTable.targetCommentId, 41));
                await waitForStatus(review.id, "started");
                expect((await trigger(42)).status).toBe(200);
                releaseReview?.();
                await waitForStatus(review.id, "completed");
                expect(runPullRequestReviewMock).toHaveBeenCalledWith(
                    expect.objectContaining({
                        isFollowUpReview: true,
                        previousHeadSha: null,
                        previousStartSha: null,
                        triageEnabled: enabled,
                    }),
                );

                expect((await trigger(41)).status).toBe(200);
                expect((await trigger(42)).status).toBe(202);
                const [next] = await db.select().from(activityTable).where(eq(activityTable.targetCommentId, 42));
                await waitForStatus(next.id, "completed");
                const automaticId = await activityQueue.push(input);
                activityQueue.drain();
                const automatic = await waitForStatus(automaticId, "completed");
                expect(automatic.logs[0]?.message).toBe("Skipped: head already reviewed");
                expect(runPullRequestReviewMock).toHaveBeenCalledTimes(2);
            } finally {
                createProvider.mockRestore();
            }
        });

        it("keeps the manual request when a newer push updates its queued head", async () => {
            const { modelProvider, repository } = await insertProvider();
            const input = reviewInput(repository.id, modelProvider.id, 1, "old");
            const id = await activityQueue.push({ ...input, targetCommentId: 31 });
            expect(await activityQueue.push({ ...input, headSha: "new" })).toBe(id);
            expect(await new ActivityService().findById(id)).toMatchObject({ headSha: "new", targetCommentId: 31 });
        });

        it("coalesces duplicate pr_review push into one queued row", async () => {
            const { modelProvider, repository } = await insertProvider();
            const firstId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-a"));
            const secondId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-b"));
            expect(secondId).toBe(firstId);
            const rows = await db
                .select()
                .from(activityTable)
                .where(and(eq(activityTable.repositoryId, repository.id), eq(activityTable.type, "pr_review")));
            expect(rows).toHaveLength(1);
            expect(rows[0].status).toBe("queued");
            expect(rows[0].headSha).toBe("sha-b");
        });

        it("limits concurrent activities per provider", async () => {
            const { modelProvider, repository } = await insertProvider(1);
            const idA = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-1"));
            const idB = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 2, "sha-2"));
            activityQueue.drain();
            await Bun.sleep(80);
            const rowA = await waitForStatus(idA, "started", 3000);
            const rowB = await db
                .select()
                .from(activityTable)
                .where(eq(activityTable.id, idB))
                .then((r) => r[0]);
            expect(rowA.status).toBe("started");
            expect(rowB.status).toBe("queued");
            releaseReview?.();
            reviewHold = new Promise<void>((resolve) => {
                releaseReview = resolve;
            });
            await waitForStatus(idA, "completed", 10000);
            activityQueue.drain();
            await waitForStatus(idB, "started", 10000);
        });

        it("starts the older queuedAt before a row created earlier", async () => {
            const { modelProvider, repository } = await insertProvider(1);
            const newerTicketId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-new"));
            const olderTicketId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 2, "sha-old"));
            await db
                .update(activityTable)
                .set({ queuedAt: new Date("2020-01-02"), createdAt: new Date("2019-01-01") })
                .where(eq(activityTable.id, newerTicketId));
            await db
                .update(activityTable)
                .set({ queuedAt: new Date("2020-01-01"), createdAt: new Date("2021-01-01") })
                .where(eq(activityTable.id, olderTicketId));
            activityQueue.drain();
            await waitForStatus(olderTicketId, "started", 5000);
            const [newer] = await db.select().from(activityTable).where(eq(activityTable.id, newerTicketId));
            expect(newer.status).toBe("queued");
        });

        it("does not start queued pr_review while same pr is started", async () => {
            const { modelProvider, repository } = await insertProvider(2);
            const startedId = await activityQueue.push({
                ...reviewInput(repository.id, modelProvider.id, 1, "sha-1"),
                targetCommentId: 31,
            });
            activityQueue.drain();
            await waitForStatus(startedId, "started", 3000);
            const queuedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-2"));
            expect(queuedId).not.toBe(startedId);
            expect(await new ActivityService().hasQueuedOrStartedActivity(startedId)).toBe(true);
            const otherId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 2, "sha-3"));
            activityQueue.drain();
            await Bun.sleep(80);
            const other = await waitForStatus(otherId, "started", 3000);
            expect(other.status).toBe("started");
            const [samePr] = await db.select().from(activityTable).where(eq(activityTable.id, startedId));
            expect(samePr.status).toBe("started");
        });

        it("serializes same pr_review without activity concurrency limit", async () => {
            const { modelProvider, repository } = await insertProvider(null);
            const startedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-1"));
            activityQueue.drain();
            await waitForStatus(startedId, "started", 3000);
            const queuedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-2"));
            expect(queuedId).not.toBe(startedId);
            activityQueue.drain();
            await Bun.sleep(80);
            const [startedRow] = await db.select().from(activityTable).where(eq(activityTable.id, startedId));
            const [queuedRow] = await db.select().from(activityTable).where(eq(activityTable.id, queuedId));
            expect(startedRow.status).toBe("started");
            expect(startedRow.startedAt).not.toBeNull();
            expect(queuedRow.status).toBe("queued");
            expect(queuedRow.startedAt).toBeNull();
        });

        it("does not run runner when queued row was canceled before claim", async () => {
            const callsBefore = runPullRequestReviewMock.mock.calls.length;
            const { modelProvider, repository } = await insertProvider();
            const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 9, "sha-x"));
            await new ActivityService().cancel(id);
            await drainSettled();
            expect(runPullRequestReviewMock.mock.calls.length).toBe(callsBefore);
        });

        it("starts next queued activity after cancel", async () => {
            const callsBefore = runPullRequestReviewMock.mock.calls.length;
            const { modelProvider, repository } = await insertProvider(1);
            const firstId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 1, "sha-1"));
            const secondId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 2, "sha-2"));
            await new ActivityService().cancel(secondId);
            activityQueue.drain();
            await waitForStatus(firstId, "started", 10000);
            const newCalls = runPullRequestReviewMock.mock.calls.slice(callsBefore);
            const callsForSecond = newCalls.filter((call) => call[0].prIid === 2);
            expect(callsForSecond.length).toBe(0);
        });

        it("refuses retry when pr_review is already queued", async () => {
            const { modelProvider, repository } = await insertProvider();
            const service = new ActivityService();
            const [failed] = await db
                .insert(activityTable)
                .values({
                    repositoryId: repository.id,
                    repositoryPath: "group/repo",
                    provider: "gitlab",
                    modelProviderId: modelProvider.id,
                    modelName: "test-model",
                    type: "pr_review",
                    status: "failed",
                    targetIid: 3,
                    headSha: "old-head",
                    logVersion: "1",
                    errorMessage: "boom",
                })
                .returning();
            await activityQueue.push(reviewInput(repository.id, modelProvider.id, 3, "queued-head"));
            await expect(service.retry(failed.id)).rejects.toThrow(
                "A review for this pull request is already queued or running",
            );
            const [queued] = await db
                .select()
                .from(activityTable)
                .where(and(eq(activityTable.status, "queued"), eq(activityTable.targetIid, 3)));
            expect(queued.headSha).toBe("queued-head");
        });

        it("mergeDuplicated cancels started pr_review when a queued review exists and drain runs that review", async () => {
            const { modelProvider, repository } = await insertProvider();
            const queuedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 7, "sha-queued"));
            const partialLog = {
                type: "common" as const,
                timestamp: "2020-01-01T00:00:00.000Z",
                level: "info" as const,
                message: "partial",
            };
            const [startedRow] = await db
                .insert(activityTable)
                .values({
                    repositoryId: repository.id,
                    repositoryPath: "group/repo",
                    provider: "gitlab",
                    modelProviderId: modelProvider.id,
                    modelName: "test-model",
                    type: "pr_review",
                    status: "started",
                    targetIid: 7,
                    headSha: "sha-old",
                    logVersion: "1",
                    logs: [partialLog],
                    startedAt: new Date(),
                    createdAt: new Date("2020-01-01"),
                })
                .returning();
            await activityQueue.mergeDuplicated();
            const [canceled] = await db.select().from(activityTable).where(eq(activityTable.id, startedRow.id));
            expect(canceled.status).toBe("canceled");
            expect(canceled.headSha).toBe("sha-old");
            expect(canceled.logs).toEqual([partialLog]);
            expect(canceled.errorMessage).toBe("Canceled on restart because a queued review will run instead");
            const [queued] = await db.select().from(activityTable).where(eq(activityTable.id, queuedId));
            expect(queued.status).toBe("queued");
            expect(queued.headSha).toBe("sha-queued");
            expect(queued.logs).toEqual([]);
            activityQueue.drain();
            await waitForStatus(queuedId, "started", 5000);
        });

        it("mergeDuplicated clones a lone started pr_review without running", async () => {
            const callsBefore = runPullRequestReviewMock.mock.calls.length;
            const { modelProvider, repository } = await insertProvider();
            const partialLog = {
                type: "common" as const,
                timestamp: "2020-01-01T00:00:00.000Z",
                level: "info" as const,
                message: "partial",
            };
            const queuedAt = new Date("2020-01-01");
            const [startedRow] = await db
                .insert(activityTable)
                .values({
                    repositoryId: repository.id,
                    repositoryPath: "group/repo",
                    provider: "gitlab",
                    modelProviderId: modelProvider.id,
                    modelName: "test-model",
                    type: "pr_review",
                    status: "started",
                    targetIid: 8,
                    headSha: "sha-lone",
                    logVersion: "1",
                    logs: [partialLog],
                    startedAt: new Date(),
                    queuedAt,
                })
                .returning();
            await activityQueue.mergeDuplicated();
            const rows = await db.select().from(activityTable).where(eq(activityTable.repositoryId, repository.id));
            const canceled = rows.find((row) => row.id === startedRow.id);
            const queued = rows.find((row) => row.id !== startedRow.id);
            expect(canceled?.status).toBe("canceled");
            expect(canceled?.logs).toEqual([partialLog]);
            expect(canceled?.errorMessage).toBe("Canceled on restart because this activity was queued again");
            expect(queued?.status).toBe("queued");
            expect(queued?.headSha).toBe("sha-lone");
            expect(queued?.logs).toEqual([]);
            expect(queued?.startedAt).toBeNull();
            expect(queued?.queuedAt?.getTime()).toBe(queuedAt.getTime());
            expect(queued?.createdAt?.getTime()).not.toBe(queuedAt.getTime());
            expect(runPullRequestReviewMock.mock.calls.length).toBe(callsBefore);
        });

        it("drain runs the cloned row after mergeDuplicated", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db.insert(activityTable).values({
                repositoryId: repository.id,
                repositoryPath: "group/repo",
                provider: "gitlab",
                modelProviderId: modelProvider.id,
                modelName: "test-model",
                type: "pr_review",
                status: "started",
                targetIid: 10,
                targetCommentId: 55,
                headSha: "sha-requeue",
                logVersion: "1",
                startedAt: new Date(),
            });
            await activityQueue.mergeDuplicated();
            const [queued] = await db
                .select()
                .from(activityTable)
                .where(
                    and(
                        eq(activityTable.repositoryId, repository.id),
                        eq(activityTable.targetIid, 10),
                        eq(activityTable.status, "queued"),
                    ),
                );
            expect(queued.status).toBe("queued");
            expect(queued.targetCommentId).toBe(55);
            activityQueue.drain();
            await waitForStatus(queued.id, "started", 5000);
        });

        it("drains queued rows after boot marks started as failed", async () => {
            const { modelProvider, repository } = await insertProvider();
            const queuedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 4, "sha-q"));
            await db.insert(activityTable).values({
                repositoryId: repository.id,
                repositoryPath: "group/repo",
                provider: "gitlab",
                modelProviderId: modelProvider.id,
                modelName: "test-model",
                type: "pr_review",
                status: "started",
                targetIid: 99,
                headSha: "dead",
                logVersion: "1",
            });
            await db.update(activityTable).set({ status: "failed" }).where(eq(activityTable.status, "started"));
            activityQueue.drain();
            await waitForStatus(queuedId, "started", 5000);
            const [stillQueued] = await db.select().from(activityTable).where(eq(activityTable.id, queuedId));
            expect(stillQueued.status).toBe("started");
        });

        it("early limit holds new pr_review while replies start and running review finishes", async () => {
            const quota = { fiveHour: { usage: 10, resetAt: new Date(Date.now() + 3_600_000) } };
            const getQuota = spyOn(ModelProviderService.prototype, "getQuotaFromUrl").mockImplementation(
                async () => quota,
            );
            const requeue = spyOn(ActivityService.prototype, "requeueByModelProviderId");
            try {
                const { modelProvider, repository } = await insertProvider(null, 99);
                const runningId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 30, "sha-run"));
                activityQueue.drain();
                await waitForStatus(runningId, "started", 5000);

                quota.fiveHour.usage = 99;
                activityQueue["earlyLimitCache"].clear();
                const heldId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 31, "sha-held"));
                const replyId = await activityQueue.push({
                    repositoryId: repository.id,
                    modelProviderId: modelProvider.id,
                    modelName: "test-model",
                    type: "pr_reply",
                    targetIid: 31,
                    targetCommentId: 1,
                });
                activityQueue.drain();
                await waitForStatus(replyId, "completed", 5000);

                releaseReview?.();
                await waitForStatus(runningId, "completed", 5000);
                await drainSettled();
                const [held] = await db.select().from(activityTable).where(eq(activityTable.id, heldId));
                expect(held.status).toBe("queued");
                expect(requeue).not.toHaveBeenCalled();
            } finally {
                getQuota.mockRestore();
                requeue.mockRestore();
            }
        });

        it("passes the approval toggle and approves the reviewed head when enabled", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prApprovalEnabled: true })
                .where(eq(repositoryTable.id, repository.id));
            approvalEvidence = validApprovalEvidence();
            const provider = createApprovalProvider();
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();
                const row = await waitForStatus(id, "completed");
                expect(runPullRequestReviewMock).toHaveBeenCalledWith(
                    expect.objectContaining({ approvalEnabled: true }),
                );
                expect(row.approvalStatus).toBe("approved");
                expect(provider.posted).toEqual([{ type: "approve", body: "", headSha: approvalHeadSha }]);
            } finally {
                createProvider.mockRestore();
            }
        });

        it("revokes a previous approval when a queued review fails before settlement", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prApprovalEnabled: true })
                .where(eq(repositoryTable.id, repository.id));
            const provider = createApprovalProvider();
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                await db.insert(activityTable).values({
                    ...reviewInput(repository.id, modelProvider.id, 12, "older-head"),
                    provider: repository.provider,
                    repositoryPath: repository.path,
                    status: "completed",
                    completedAt: new Date(),
                    approvalStatus: "approved",
                });
                runPullRequestReviewMock.mockRejectedValueOnce(new Error("review failed"));
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();

                const row = await waitForStatus(id, "failed");
                expect(row.status).toBe("failed");
                expect(provider.posted.map((action) => action.type)).toEqual(["unapprove"]);
            } finally {
                createProvider.mockRestore();
            }
        });

        it("logs when previous approval revocation fails after review failure", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prApprovalEnabled: true })
                .where(eq(repositoryTable.id, repository.id));
            const provider = createApprovalProvider();
            const unapproveSpy = spyOn(provider, "unapprovePullRequest").mockRejectedValue(
                new Error("unapprove failed"),
            );
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                await db.insert(activityTable).values({
                    ...reviewInput(repository.id, modelProvider.id, 12, "older-head"),
                    provider: repository.provider,
                    repositoryPath: repository.path,
                    status: "completed",
                    completedAt: new Date(),
                    approvalStatus: "approved",
                });
                runPullRequestReviewMock.mockRejectedValueOnce(new Error("review failed"));
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();

                const row = await waitForStatus(id, "failed");
                const logList = row.logs as Array<{ message?: string }>;
                expect(
                    logList.some((entry) =>
                        entry.message?.includes("Failed to revoke previous approval after review failure"),
                    ),
                ).toBe(true);
            } finally {
                createProvider.mockRestore();
                unapproveSpy.mockRestore();
            }
        });

        it("completes with held status when approval fails without automatic retry", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prApprovalEnabled: true })
                .where(eq(repositoryTable.id, repository.id));
            approvalEvidence = validApprovalEvidence();
            const provider = createApprovalProvider();
            const approveSpy = spyOn(provider, "approvePullRequest").mockRejectedValue(
                new Error("approve API unavailable"),
            );
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();
                const row = await waitForStatus(id, "completed");
                expect(row.approvalStatus).toBe("held");
                expect(approveSpy).toHaveBeenCalledTimes(1);
                expect(provider.posted.map((action) => action.type)).toEqual(["unapprove"]);
                expect(runPullRequestReviewMock).toHaveBeenCalledTimes(1);
            } finally {
                createProvider.mockRestore();
            }
        });

        it("leaves approvalStatus null and makes no approval calls when the toggle is off", async () => {
            const { modelProvider, repository } = await insertProvider();
            approvalEvidence = validApprovalEvidence();
            const provider = createApprovalProvider();
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();
                const row = await waitForStatus(id, "completed");
                expect(runPullRequestReviewMock).toHaveBeenCalledWith(
                    expect.objectContaining({ approvalEnabled: false }),
                );
                expect(row.approvalStatus).toBeNull();
                expect(provider.posted).toEqual([]);
            } finally {
                createProvider.mockRestore();
            }
        });

        it("revokes a previous approval on follow-up review with an unresolved prior finding", async () => {
            const { modelProvider, repository } = await insertProvider();
            await db
                .update(repositoryTable)
                .set({ prApprovalEnabled: true })
                .where(eq(repositoryTable.id, repository.id));
            approvalEvidence = validApprovalEvidence({
                priorFindingList: [
                    {
                        id: "p-1",
                        source: "comment",
                        commentId: 100,
                        path: null,
                        line: null,
                        body: "Still broken",
                        isMarkedResolved: false,
                    },
                ],
                priorFindingCheckList: [{ id: "p-1", status: "unresolved", evidence: "Still broken at head" }],
            });
            const provider = createApprovalProvider();
            const createProvider = spyOn(RepositoryService.prototype, "createGitProvider").mockResolvedValue(provider);
            try {
                await db.insert(activityTable).values({
                    ...reviewInput(repository.id, modelProvider.id, 12, "older-head"),
                    provider: repository.provider,
                    repositoryPath: repository.path,
                    status: "completed",
                    completedAt: new Date(),
                    approvalStatus: "approved",
                });
                const id = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 12, approvalHeadSha));
                releaseReview?.();
                activityQueue.drain();
                const row = await waitForStatus(id, "completed");
                expect(row.approvalStatus).toBe("held");
                expect(provider.posted.map((action) => action.type)).toEqual(["unapprove"]);
                const previous = await db
                    .select({ approvalStatus: activityTable.approvalStatus })
                    .from(activityTable)
                    .where(eq(activityTable.headSha, "older-head"));
                expect(previous[0]?.approvalStatus).toBe("approved");
            } finally {
                createProvider.mockRestore();
            }
        });

        it("stopQueueForShutdown leaves later queued activity while running review finishes", async () => {
            const { modelProvider, repository } = await insertProvider(1);
            const runningId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 20, "sha-run"));
            activityQueue.drain();
            await waitForStatus(runningId, "started", 5000);
            const nextQueuedId = await activityQueue.push(reviewInput(repository.id, modelProvider.id, 21, "sha-next"));
            activityQueue.stopQueueForShutdown();
            releaseReview?.();
            releaseReview = null;
            reviewHold = null;
            await waitForStatus(runningId, "completed", 5000);
            await Bun.sleep(100);
            const [next] = await db.select().from(activityTable).where(eq(activityTable.id, nextQueuedId));
            expect(next.status).toBe("queued");
        });
    });
}
