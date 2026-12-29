import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { resolve } from "node:path";
import type { ApprovalEvidence } from "../agent/pull-request/review/approval.js";

if (process.env.PROVAL_PULL_REQUEST_APPROVAL_FLOW_TEST_CHILD !== "1") {
    it("passes pull request approval flow integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_PULL_REQUEST_APPROVAL_FLOW_TEST_CHILD: "1",
                DB_FILE_NAME: ":memory:",
            },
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 19).toString("base64");

    const usage = { inputToken: 3, cachedInputToken: 1, outputToken: 2 };

    type FlowState = {
        headSha: string;
        approvedHeadSha: string | null;
        eventList: string[];
        evidence: ApprovalEvidence | null;
        approveShouldFail: boolean;
        approveCallList: string[];
        unapproveCallCount: number;
        queuePushCount: number;
        reviewHold: Promise<void> | null;
        releaseReview: (() => void) | null;
        reviewStartedCount: number;
        reviewCallList: Array<{ activityId: number; approvalEnabled?: boolean }>;
        emojiAddCount: number;
        emojiRemoveCount: number;
        pendingEmoji: number;
    };

    const flow: FlowState = {
        headSha: "sha-1",
        approvedHeadSha: null,
        eventList: [],
        evidence: null,
        approveShouldFail: false,
        approveCallList: [],
        unapproveCallCount: 0,
        queuePushCount: 0,
        reviewHold: null,
        releaseReview: null,
        reviewStartedCount: 0,
        reviewCallList: [],
        emojiAddCount: 0,
        emojiRemoveCount: 0,
        pendingEmoji: 0,
    };

    const runPullRequestReviewMock = mock(async (input: { activityId: number; approvalEnabled?: boolean }) => {
        flow.reviewStartedCount++;
        flow.reviewCallList.push(input);
        if (flow.reviewHold) await flow.reviewHold;
        const evidence = input.approvalEnabled ? (flow.evidence satisfies ApprovalEvidence | null) : null;
        return { ...usage, approvalEvidence: evidence };
    });
    const runPullRequestReplyMock = mock(async () => usage);

    mock.module("../agent/pull-request/index.js", () => ({
        runPullRequestReview: runPullRequestReviewMock,
        runPullRequestReply: runPullRequestReplyMock,
    }));

    const { Hono } = await import("hono");
    const {
        default: db,
        migrate,
        asc,
        eq,
        activityTable,
        gitProviderAccessTable,
        modelProviderTable,
        repositoryTable,
    } = await import("@proval/db");
    const { decrypt, encrypt } = await import("../util/encrypt.js");
    const { handleGitLabWebhook } = await import("./gitlab/gitlab.controller.js");
    const { GitLabProvider } = await import("../git-provider/gitlab.js");
    const { activityQueue } = await import("../api/activity/activity.queue.js");
    const originalActivityQueuePush = activityQueue.push;

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../packages/db/src/migration") });

    type ActivityRow = typeof activityTable.$inferSelect;
    type RepositoryRow = typeof repositoryTable.$inferSelect;
    type ModelProviderRow = typeof modelProviderTable.$inferSelect;
    type AccessRow = typeof gitProviderAccessTable.$inferSelect;

    let repository: RepositoryRow;
    let modelProvider: ModelProviderRow;
    let access: AccessRow;
    let fixtureCounter = 0;

    let spies: Array<ReturnType<typeof spyOn>> = [];

    const app = new Hono<{
        Variables: {
            gitlabPayload: unknown;
            repository: RepositoryRow;
            modelProvider: ModelProviderRow;
            access: AccessRow;
        };
    }>();

    app.post(
        "/hook",
        async (c, next) => {
            const payload = await c.req.json();
            c.set("gitlabPayload", payload);
            c.set("repository", {
                ...repository,
                accessToken: repository.accessToken ? decrypt(repository.accessToken) : repository.accessToken,
            });
            c.set("modelProvider", modelProvider);
            c.set("access", { ...access, accessToken: decrypt(access.accessToken) });
            await next();
        },
        handleGitLabWebhook,
    );

    async function insertRepository(option?: {
        prApprovalEnabled?: boolean;
        prReviewOnPush?: RepositoryRow["prReviewOnPush"];
        autoRetry?: boolean;
    }) {
        fixtureCounter++;
        const suffix = String(fixtureCounter);
        const [insertedModelProvider] = await db
            .insert(modelProviderTable)
            .values({
                provider: "openai",
                label: `Test-${suffix}`,
                baseUrl: "http://localhost:1234/v1",
                apiKey: encrypt("key"),
            })
            .returning();
        const [insertedAccess] = await db
            .insert(gitProviderAccessTable)
            .values({
                provider: "gitlab",
                name: `Test-${suffix}`,
                baseUrl: `https://gitlab.example.com/${suffix}`,
                accessToken: encrypt("access-token"),
            })
            .returning();
        const [insertedRepository] = await db
            .insert(repositoryTable)
            .values({
                path: `group/project-${suffix}`,
                provider: "gitlab",
                gitProviderAccessId: insertedAccess.id,
                gitProviderRepositoryId: fixtureCounter,
                accessToken: encrypt("repo-token"),
                modelProviderId: insertedModelProvider.id,
                modelName: "test-model",
                prEnabled: true,
                prApprovalEnabled: option?.prApprovalEnabled ?? true,
                prReviewOnPush: option?.prReviewOnPush ?? "on_every_push",
                prReviewOnReviewer: false,
                prIgnoreDraft: true,
                autoRetry: option?.autoRetry ?? false,
            })
            .returning();

        repository = insertedRepository;
        modelProvider = insertedModelProvider;
        access = insertedAccess;
    }

    function buildPayload(override?: { action?: string; headSha?: string; oldrev?: string }) {
        return {
            object_kind: "merge_request",
            event_type: "merge_request",
            user: { id: 200, username: "requester" },
            project: {
                id: fixtureCounter,
                path_with_namespace: repository.path,
            },
            object_attributes: {
                iid: 42,
                title: "Test MR",
                action: override?.action ?? "update",
                state: "opened",
                draft: false,
                work_in_progress: false,
                target_branch: "main",
                source_branch: "feat/test",
                author_id: 100,
                oldrev: override?.oldrev,
                last_commit: { id: override?.headSha ?? flow.headSha },
            },
            changes: {},
        };
    }

    function postGitLabWebhook(body: Record<string, unknown>) {
        return app.request("/hook", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Gitlab-Event": "Merge Request Hook",
            },
            body: JSON.stringify(body),
        });
    }

    function createEvidence(overrides: Partial<ApprovalEvidence> = {}): ApprovalEvidence {
        return {
            reviewedHeadSha: flow.headSha,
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
        } satisfies ApprovalEvidence;
    }

    function holdReview() {
        flow.reviewHold = new Promise<void>((done) => {
            flow.releaseReview = done;
        });
    }

    function releaseReview() {
        flow.releaseReview?.();
        flow.reviewHold = null;
        flow.releaseReview = null;
    }

    async function waitUntil(predicate: () => boolean, label: string, timeoutMs = 15000): Promise<void> {
        const deadline = Date.now() + timeoutMs;
        while (!predicate()) {
            if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
            await Bun.sleep(10);
        }
    }

    async function waitForStatus(id: number, status: string): Promise<ActivityRow> {
        const deadline = Date.now() + 15000;
        let lastRow: ActivityRow | undefined;
        while (Date.now() < deadline) {
            const [row] = await db.select().from(activityTable).where(eq(activityTable.id, id));
            if (row?.status === status) return row;
            lastRow = row;
            await Bun.sleep(10);
        }
        throw new Error(`Timed out waiting for activity ${id} to become ${status} (last: ${lastRow?.status})`);
    }

    async function waitForReviewStart(expectedCount: number) {
        await waitUntil(() => flow.reviewStartedCount >= expectedCount, `review start #${expectedCount}`);
    }

    async function waitForActivityList() {
        return db.select().from(activityTable).orderBy(asc(activityTable.id));
    }

    async function waitForAllSettled() {
        const deadline = Date.now() + 15000;
        while (Date.now() < deadline) {
            const list = await waitForActivityList();
            if (list.every((row) => !["queued", "started"].includes(row.status))) return list;
            await Bun.sleep(10);
        }
        throw new Error("Timed out waiting for all activities to settle");
    }

    async function waitForEmojiCleanup() {
        await waitUntil(
            () => flow.emojiRemoveCount >= flow.emojiAddCount && flow.pendingEmoji === 0,
            `emoji cleanup (add=${flow.emojiAddCount}, remove=${flow.emojiRemoveCount})`,
        );
    }

    beforeEach(async () => {
        await db.delete(activityTable);
        flow.headSha = "sha-1";
        flow.approvedHeadSha = null;
        flow.eventList = [];
        flow.evidence = createEvidence();
        flow.approveShouldFail = false;
        flow.approveCallList = [];
        flow.unapproveCallCount = 0;
        flow.queuePushCount = 0;
        flow.reviewHold = null;
        flow.releaseReview = null;
        flow.reviewStartedCount = 0;
        flow.reviewCallList = [];
        flow.emojiAddCount = 0;
        flow.emojiRemoveCount = 0;
        flow.pendingEmoji = 0;

        await insertRepository();

        spies = [
            spyOn(globalThis, "fetch").mockImplementation((() => {
                throw new Error("Unexpected global fetch");
            }) as unknown as typeof fetch),
            spyOn(GitLabProvider.prototype, "fetchCurrentUser").mockResolvedValue({ username: "proval-bot" }),
            spyOn(GitLabProvider.prototype, "fetchPullRequestDetail").mockResolvedValue({
                title: "Test MR",
                description: "Body",
                state: "opened",
                author: "author",
                sourceBranch: "feat/test",
                targetBranch: "main",
            }),
            spyOn(GitLabProvider.prototype, "fetchPullRequestChangedFileCount").mockResolvedValue(2),
            spyOn(GitLabProvider.prototype, "fetchPullRequestReviewerList").mockResolvedValue([]),
            spyOn(GitLabProvider.prototype, "fetchUserPermission").mockResolvedValue(5),
            spyOn(GitLabProvider.prototype, "fetchPullRequestVersion").mockImplementation(async () => ({
                baseSha: "base-sha",
                headSha: flow.headSha,
                startSha: "start-sha",
            })),
            spyOn(GitLabProvider.prototype, "approvePullRequest").mockImplementation(
                async (_prIid: number, headSha: string) => {
                    flow.approveCallList.push(headSha);
                    if (flow.approveShouldFail) throw new Error("approve API rejected");
                    flow.approvedHeadSha = headSha;
                    flow.eventList.push(`approve:${headSha}`);
                },
            ),
            spyOn(GitLabProvider.prototype, "unapprovePullRequest").mockImplementation(async () => {
                flow.unapproveCallCount++;
                flow.approvedHeadSha = null;
                flow.eventList.push("unapprove");
            }),
            spyOn(GitLabProvider.prototype, "addEmoji").mockImplementation(async () => {
                flow.pendingEmoji++;
                try {
                    flow.emojiAddCount++;
                } finally {
                    flow.pendingEmoji--;
                }
            }),
            spyOn(GitLabProvider.prototype, "removeEmoji").mockImplementation(async () => {
                flow.pendingEmoji++;
                try {
                    flow.emojiRemoveCount++;
                } finally {
                    flow.pendingEmoji--;
                }
            }),
            spyOn(activityQueue, "push").mockImplementation(async (input) => {
                flow.eventList.push("queue");
                flow.queuePushCount++;
                return originalActivityQueuePush.call(activityQueue, input);
            }),
        ];
    }, 20000);

    afterEach(async () => {
        releaseReview();
        try {
            await waitForAllSettled();
            await waitForEmojiCleanup();
        } finally {
            for (const spy of spies) spy.mockRestore();
        }
    }, 20000);

    async function runReviewedWebhook(options: {
        action: "open" | "update";
        headSha: string;
        oldrev?: string;
        evidence: ApprovalEvidence | null;
    }): Promise<{ response: Response; activityId: number }> {
        flow.headSha = options.headSha;
        flow.evidence = options.evidence;
        holdReview();
        const response = await postGitLabWebhook(
            buildPayload({
                action: options.action,
                headSha: options.headSha,
                oldrev: options.oldrev,
            }),
        );
        await waitForReviewStart(flow.reviewStartedCount + 1);
        const list = await waitForActivityList();
        const activity = list.find((row) => row.headSha === options.headSha && row.status === "started");
        if (!activity) throw new Error(`Started activity for ${options.headSha} not found`);
        releaseReview();
        const completed = await waitForStatus(activity.id, "completed");
        return { response, activityId: completed.id };
    }

    it("reapproves on every push: approve, revoke, hold on unresolved findings, revoke, reapprove", async () => {
        const first = await runReviewedWebhook({
            action: "open",
            headSha: "sha-1",
            evidence: createEvidence(),
        });
        expect(first.response.status).toBe(202);
        expect(await first.response.json()).toEqual({ message: "Review queued" });
        expect(flow.queuePushCount).toBe(1);
        expect(flow.eventList).toEqual(["queue", "approve:sha-1"]);
        expect(flow.approveCallList).toEqual(["sha-1"]);
        expect(flow.unapproveCallCount).toBe(0);
        expect(flow.approvedHeadSha).toBe("sha-1");
        expect((await waitForStatus(first.activityId, "completed")).approvalStatus).toBe("approved");

        // Push sha-2 and verify revocation finishes before queueing while the review is gated.
        flow.headSha = "sha-2";
        flow.evidence = createEvidence({
            priorFindingList: [
                {
                    id: "p-1",
                    source: "comment",
                    commentId: 1,
                    path: "src/a.ts",
                    line: 1,
                    body: "Fix null handling",
                    isMarkedResolved: false,
                },
            ],
            priorFindingCheckList: [{ id: "p-1", status: "unresolved", evidence: "Still broken at sha-2" }],
        });
        holdReview();
        const secondResponse = await postGitLabWebhook(
            buildPayload({ action: "update", oldrev: "sha-1", headSha: "sha-2" }),
        );
        expect(secondResponse.status).toBe(202);
        expect(await secondResponse.json()).toEqual({ message: "Review queued" });
        expect(flow.eventList.slice(-2)).toEqual(["unapprove", "queue"]);
        expect(flow.approvedHeadSha).toBeNull();
        expect(flow.unapproveCallCount).toBe(1);
        expect(flow.queuePushCount).toBe(2);

        await waitForReviewStart(2);
        const secondActivity = (await waitForActivityList()).find(
            (row) => row.headSha === "sha-2" && row.status === "started",
        );
        if (!secondActivity) throw new Error("Started activity for sha-2 not found");
        releaseReview();
        const secondCompleted = await waitForStatus(secondActivity.id, "completed");
        expect(secondCompleted.approvalStatus).toBe("held");
        expect(flow.approveCallList).toEqual(["sha-1"]);
        expect(flow.unapproveCallCount).toBe(2);
        expect(flow.approvedHeadSha).toBeNull();

        // Push sha-3 with all prior findings resolved and approve again.
        flow.headSha = "sha-3";
        const third = await runReviewedWebhook({
            action: "update",
            headSha: "sha-3",
            oldrev: "sha-2",
            evidence: createEvidence({
                priorFindingList: [
                    {
                        id: "p-1",
                        source: "comment",
                        commentId: 1,
                        path: "src/a.ts",
                        line: 1,
                        body: "Fix null handling",
                        isMarkedResolved: false,
                    },
                ],
                priorFindingCheckList: [{ id: "p-1", status: "resolved", evidence: "Fixed at sha-3" }],
            }),
        });
        expect(third.response.status).toBe(202);
        expect((await waitForStatus(third.activityId, "completed")).approvalStatus).toBe("approved");
        expect(flow.approveCallList).toEqual(["sha-1", "sha-3"]);
        expect(flow.approvedHeadSha).toBe("sha-3");
        expect(flow.unapproveCallCount).toBe(4);
        expect(flow.queuePushCount).toBe(3);
        expect(flow.eventList).toEqual([
            "queue",
            "approve:sha-1",
            "unapprove",
            "queue",
            "unapprove",
            "unapprove",
            "queue",
            "unapprove",
            "approve:sha-3",
        ]);

        const list = await waitForActivityList();
        expect(list.map((row) => row.approvalStatus)).toEqual(["approved", "held", "approved"]);
    });

    it("on_first_push only revokes the stale approval without queueing or approving again", async () => {
        await insertRepository({ prApprovalEnabled: true, prReviewOnPush: "on_first_push" });
        const first = await runReviewedWebhook({
            action: "open",
            headSha: "sha-1",
            evidence: createEvidence(),
        });
        expect(first.response.status).toBe(202);
        expect((await waitForStatus(first.activityId, "completed")).approvalStatus).toBe("approved");
        expect(flow.approveCallList).toEqual(["sha-1"]);

        flow.headSha = "sha-2";
        const response = await postGitLabWebhook(buildPayload({ action: "update", oldrev: "sha-1", headSha: "sha-2" }));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: already reviewed (on_first_push)" });
        expect(flow.unapproveCallCount).toBe(1);
        expect(flow.approvedHeadSha).toBeNull();
        expect(flow.queuePushCount).toBe(1);
        expect(flow.approveCallList).toEqual(["sha-1"]);
        expect(flow.reviewStartedCount).toBe(1);

        const list = await waitForActivityList();
        expect(list.length).toBe(1);
        expect(list[0].approvalStatus).toBe("approved");
    });

    it("off only revokes the stale approval with no review queued", async () => {
        await insertRepository({ prApprovalEnabled: true, prReviewOnPush: "off" });
        await db.insert(activityTable).values({
            repositoryId: repository.id,
            repositoryPath: repository.path,
            provider: repository.provider,
            modelProviderId: modelProvider.id,
            modelName: repository.modelName,
            type: "pr_review",
            targetIid: 42,
            headSha: "sha-1",
            status: "completed",
            approvalStatus: "approved",
            completedAt: new Date(),
        });
        flow.approvedHeadSha = "sha-1";

        flow.headSha = "sha-2";
        const response = await postGitLabWebhook(buildPayload({ action: "update", oldrev: "sha-1", headSha: "sha-2" }));
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: automatic review is off" });
        expect(flow.unapproveCallCount).toBe(1);
        expect(flow.approvedHeadSha).toBeNull();
        expect(flow.queuePushCount).toBe(0);
        expect(flow.approveCallList).toEqual([]);
        expect((await waitForActivityList()).length).toBe(1);
    });

    it("holds approval when the review returns a new blocking finding even if approval was requested", async () => {
        const { response, activityId } = await runReviewedWebhook({
            action: "open",
            headSha: "sha-1",
            evidence: createEvidence({
                reviewHandoffList: [
                    {
                        unitId: 1,
                        unitName: "unit",
                        files: ["src/a.ts"],
                        summary: "summary",
                        findingList: [
                            {
                                id: "f-1",
                                excerpt: "",
                                priority: 1,
                                position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 1 },
                                severity: "problem",
                                verification: "Checked the caller and the guard.",
                                problem: "Null value is dereferenced on the error path.",
                                impact: "The worker crashes on malformed input.",
                                fix: "Return early when the value is null.",
                                relatedCodeList: [],
                            },
                        ],
                        goodPointList: [],
                    },
                ],
            }),
        });
        expect(response.status).toBe(202);
        expect((await waitForStatus(activityId, "completed")).approvalStatus).toBe("held");
        expect(flow.approveCallList).toEqual([]);
        expect(flow.unapproveCallCount).toBe(0);
        expect(flow.approvedHeadSha).toBeNull();
    });

    it("holds approval when the head changes during the review", async () => {
        flow.headSha = "sha-2";
        const evidence = createEvidence({ reviewedHeadSha: "sha-1" });
        const { response, activityId } = await runReviewedWebhook({
            action: "open",
            headSha: "sha-2",
            evidence,
        });
        expect(response.status).toBe(202);
        expect((await waitForStatus(activityId, "completed")).approvalStatus).toBe("held");
        expect(flow.approveCallList).toEqual([]);
        expect(flow.unapproveCallCount).toBe(0);
        expect(flow.approvedHeadSha).toBeNull();
    });

    it("saves held without retrying when the approve API fails and autoRetry is on", async () => {
        await insertRepository({ prApprovalEnabled: true, prReviewOnPush: "on_every_push", autoRetry: true });
        flow.approveShouldFail = true;
        const { response, activityId } = await runReviewedWebhook({
            action: "open",
            headSha: "sha-1",
            evidence: createEvidence(),
        });
        expect(response.status).toBe(202);
        const completed = await waitForStatus(activityId, "completed");
        expect(completed.approvalStatus).toBe("held");
        expect(completed.retryCount).toBe(0);
        expect(flow.approveCallList).toEqual(["sha-1"]);
        expect(flow.unapproveCallCount).toBe(1);
        expect(flow.approvedHeadSha).toBeNull();
        expect((await waitForActivityList()).length).toBe(1);
    });

    it("leaves approval status null when the feature is disabled", async () => {
        await insertRepository({ prApprovalEnabled: false, prReviewOnPush: "on_every_push" });
        const { response, activityId } = await runReviewedWebhook({
            action: "open",
            headSha: "sha-1",
            evidence: createEvidence(),
        });
        expect(response.status).toBe(202);
        expect((await waitForStatus(activityId, "completed")).approvalStatus).toBeNull();
        expect(flow.reviewCallList[0].approvalEnabled).toBe(false);
        expect(flow.approveCallList).toEqual([]);
        expect(flow.unapproveCallCount).toBe(0);
        expect(flow.approvedHeadSha).toBeNull();
    });
}
