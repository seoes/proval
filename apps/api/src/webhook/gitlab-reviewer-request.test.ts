import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_GITLAB_REVIEWER_REQUEST_TEST_CHILD !== "1") {
    it("passes GitLab reviewer request webhook tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_GITLAB_REVIEWER_REQUEST_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 29).toString("base64");

    const { Hono } = await import("hono");
    const {
        default: db,
        migrate,
        activityTable,
        gitProviderAccessTable,
        modelProviderTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../util/encrypt.js");
    const { handleGitLabWebhook } = await import("./gitlab/gitlab.controller.js");
    const { GitLabProvider } = await import("../git-provider/gitlab.js");
    const { activityQueue } = await import("../api/activity/activity.queue.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../packages/db/src/migration") });

    type RepositoryRow = typeof repositoryTable.$inferSelect;
    type ModelProviderRow = typeof modelProviderTable.$inferSelect;
    type AccessRow = typeof gitProviderAccessTable.$inferSelect;

    let repository: RepositoryRow;
    let modelProvider: ModelProviderRow;
    let access: AccessRow;
    let fixtureCounter = 0;

    let fetchCurrentUserSpy: ReturnType<typeof spyOn>;
    let fetchPullRequestDetailSpy: ReturnType<typeof spyOn>;
    let fetchPullRequestVersionSpy: ReturnType<typeof spyOn>;
    let fetchPullRequestChangedFileCountSpy: ReturnType<typeof spyOn>;
    let fetchPullRequestReviewerListSpy: ReturnType<typeof spyOn>;
    let queuePushSpy: ReturnType<typeof spyOn>;
    let queueDrainSpy: ReturnType<typeof spyOn>;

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
            c.set("repository", repository);
            c.set("modelProvider", modelProvider);
            c.set("access", access);
            await next();
        },
        handleGitLabWebhook,
    );

    async function insertRepository(option?: {
        prEnabled?: boolean;
        prReviewOnPush?: RepositoryRow["prReviewOnPush"];
        prReviewOnReviewer?: boolean;
        prIgnoreDraft?: boolean;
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
                accessToken: encrypt("token"),
            })
            .returning();
        const [insertedRepository] = await db
            .insert(repositoryTable)
            .values({
                path: `group/project-${suffix}`,
                provider: "gitlab",
                gitProviderAccessId: insertedAccess.id,
                gitProviderRepositoryId: fixtureCounter,
                accessToken: "token",
                modelProviderId: insertedModelProvider.id,
                modelName: "test-model",
                prEnabled: option?.prEnabled ?? true,
                prReviewOnPush: option?.prReviewOnPush ?? "off",
                prReviewOnReviewer: option?.prReviewOnReviewer ?? true,
                prIgnoreDraft: option?.prIgnoreDraft ?? true,
            })
            .returning();

        repository = insertedRepository;
        modelProvider = insertedModelProvider;
        access = insertedAccess;
    }

    function buildPayload(override?: {
        action?: string;
        iid?: number;
        draft?: boolean;
        oldrev?: string;
        headSha?: string;
        previousReviewerList?: Array<{ username?: string }>;
        currentReviewerList?: Array<{ username?: string }>;
        includeReviewerChange?: boolean;
        userId?: number;
        authorId?: number;
    }) {
        const iid = override?.iid ?? 42;
        const hasReviewerChange =
            override?.includeReviewerChange ??
            (override?.previousReviewerList !== undefined || override?.currentReviewerList !== undefined);
        return {
            object_kind: "merge_request",
            event_type: "merge_request",
            user: { id: override?.userId ?? 200, username: "requester" },
            project: {
                id: fixtureCounter,
                path_with_namespace: repository.path,
            },
            object_attributes: {
                iid,
                title: "Test MR",
                action: override?.action ?? "update",
                state: "opened",
                draft: override?.draft ?? false,
                work_in_progress: override?.draft ?? false,
                target_branch: "main",
                source_branch: "feat/test",
                author_id: override?.authorId ?? 100,
                oldrev: override?.oldrev,
                last_commit: { id: override?.headSha ?? "sha-1" },
            },
            changes: hasReviewerChange
                ? {
                      reviewers: {
                          previous: override?.previousReviewerList ?? [],
                          current: override?.currentReviewerList ?? [],
                      },
                  }
                : {},
        };
    }

    async function postGitLabWebhook(body: Record<string, unknown>) {
        return app.request("/hook", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Gitlab-Event": "Merge Request Hook",
            },
            body: JSON.stringify(body),
        });
    }

    beforeEach(async () => {
        await insertRepository();
        fetchCurrentUserSpy = spyOn(GitLabProvider.prototype, "fetchCurrentUser").mockResolvedValue({
            username: "proval-bot",
        });
        fetchPullRequestDetailSpy = spyOn(GitLabProvider.prototype, "fetchPullRequestDetail").mockResolvedValue({
            title: "Test MR",
            description: "Body",
            state: "opened",
            author: "author",
            sourceBranch: "feat/test",
            targetBranch: "main",
        });
        fetchPullRequestVersionSpy = spyOn(GitLabProvider.prototype, "fetchPullRequestVersion").mockResolvedValue({
            baseSha: "base-sha",
            headSha: "sha-1",
            startSha: "start-sha",
        });
        fetchPullRequestChangedFileCountSpy = spyOn(
            GitLabProvider.prototype,
            "fetchPullRequestChangedFileCount",
        ).mockResolvedValue(2);
        fetchPullRequestReviewerListSpy = spyOn(
            GitLabProvider.prototype,
            "fetchPullRequestReviewerList",
        ).mockResolvedValue([]);
        queuePushSpy = spyOn(activityQueue, "push").mockResolvedValue(1);
        queueDrainSpy = spyOn(activityQueue, "drain").mockImplementation(() => {});
    });

    afterEach(() => {
        fetchCurrentUserSpy.mockRestore();
        fetchPullRequestDetailSpy.mockRestore();
        fetchPullRequestVersionSpy.mockRestore();
        fetchPullRequestChangedFileCountSpy.mockRestore();
        fetchPullRequestReviewerListSpy.mockRestore();
        queuePushSpy.mockRestore();
        queueDrainSpy.mockRestore();
    });

    it("queues review on update when bot is newly added to changes reviewers case insensitively and prReviewOnPush is off", async () => {
        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                previousReviewerList: [{ username: "alice" }],
                currentReviewerList: [{ username: "alice" }, { username: "Proval-Bot" }],
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("skips update when bot was already in changes reviewers previous and another reviewer is added", async () => {
        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                previousReviewerList: [{ username: "proval-bot" }],
                currentReviewerList: [{ username: "proval-bot" }, { username: "alice" }],
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: bot was not newly assigned as reviewer" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips update when only another user is added to changes reviewers", async () => {
        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                previousReviewerList: [],
                currentReviewerList: [{ username: "alice" }],
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: bot was not newly assigned as reviewer" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips update when prReviewOnReviewer is false", async () => {
        await insertRepository({ prReviewOnPush: "on_every_push", prReviewOnReviewer: false });

        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                previousReviewerList: [],
                currentReviewerList: [{ username: "proval-bot" }],
            }),
        );

        expect(response.status).toBe(200);
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("queues review on open when prReviewOnPush is off and prReviewOnReviewer is true and bot is already assigned", async () => {
        fetchPullRequestReviewerListSpy.mockResolvedValue(["alice", "Proval-Bot"]);

        const response = await postGitLabWebhook(
            buildPayload({
                action: "open",
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("skips open when prReviewOnPush is off and prReviewOnReviewer is true and bot is not assigned", async () => {
        fetchPullRequestReviewerListSpy.mockResolvedValue(["alice", "bob"]);

        const response = await postGitLabWebhook(
            buildPayload({
                action: "open",
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: bot is not assigned as reviewer" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips push update when prReviewOnPush is off even if prReviewOnReviewer is true", async () => {
        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                oldrev: "old-sha-0",
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: automatic review is off" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("queues review on draft MR when bot is newly assigned as reviewer", async () => {
        await insertRepository({ prReviewOnPush: "off", prReviewOnReviewer: true, prIgnoreDraft: true });
        fetchPullRequestDetailSpy.mockResolvedValue({
            title: "Draft MR",
            description: "Body",
            state: "opened",
            author: "author",
            sourceBranch: "feat/draft",
            targetBranch: "main",
        });

        const response = await postGitLabWebhook(
            buildPayload({
                action: "update",
                draft: true,
                previousReviewerList: [],
                currentReviewerList: [{ username: "proval-bot" }],
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("skips same headSha on re request and queues on new headSha", async () => {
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
            completedAt: new Date(),
        });

        const firstResponse = await postGitLabWebhook(
            buildPayload({
                action: "update",
                headSha: "sha-1",
                previousReviewerList: [],
                currentReviewerList: [{ username: "proval-bot" }],
            }),
        );

        expect(firstResponse.status).toBe(200);
        expect(await firstResponse.json()).toEqual({ message: "Skipped: head already reviewed" });
        expect(queuePushSpy.mock.calls.length).toBe(0);

        fetchPullRequestVersionSpy.mockResolvedValue({
            baseSha: "base-sha",
            headSha: "sha-2",
            startSha: "start-sha",
        });

        const secondResponse = await postGitLabWebhook(
            buildPayload({
                action: "update",
                headSha: "sha-2",
                previousReviewerList: [],
                currentReviewerList: [{ username: "proval-bot" }],
            }),
        );

        expect(secondResponse.status).toBe(202);
        expect(await secondResponse.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });
}
