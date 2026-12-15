import { afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_FORGEJO_REVIEWER_REQUEST_TEST_CHILD !== "1") {
    it("passes Forgejo reviewer request webhook tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_FORGEJO_REVIEWER_REQUEST_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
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
    const { handleForgejoWebhook } = await import("./forgejo/forgejo.controller.js");
    const { ForgejoProvider } = await import("../git-provider/forgejo.js");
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
            forgejoPayload: unknown;
            repository: RepositoryRow;
            modelProvider: ModelProviderRow;
            access: AccessRow;
        };
    }>();

    app.post(
        "/hook",
        async (c, next) => {
            const payload = await c.req.json();
            c.set("forgejoPayload", payload);
            c.set("repository", repository);
            c.set("modelProvider", modelProvider);
            c.set("access", access);
            await next();
        },
        handleForgejoWebhook,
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
                provider: "forgejo",
                name: `Test-${suffix}`,
                baseUrl: `https://forgejo.example.com/${suffix}`,
                accessToken: encrypt("token"),
            })
            .returning();
        const [insertedRepository] = await db
            .insert(repositoryTable)
            .values({
                path: `owner/repo-${suffix}`,
                provider: "forgejo",
                gitProviderAccessId: insertedAccess.id,
                gitProviderRepositoryId: fixtureCounter,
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
        prNumber?: number;
        draft?: boolean;
        headSha?: string;
        requestedReviewer?: { login?: string } | null;
        sender?: { login?: string };
    }) {
        const prNumber = override?.prNumber ?? 42;
        return {
            action: override?.action ?? "review_requested",
            number: prNumber,
            pull_request: {
                number: prNumber,
                title: "Test PR",
                body: "Body",
                state: "open",
                merged: false,
                draft: override?.draft ?? false,
                base: { ref: "main" },
                head: { sha: override?.headSha ?? "sha-1" },
                user: { login: "author" },
            },
            requested_reviewer: override && "requestedReviewer" in override ? override.requestedReviewer : undefined,
            sender: override?.sender ?? { login: "requester" },
            repository: {
                id: fixtureCounter,
                full_name: repository.path,
                owner: { login: "owner" },
                name: `repo-${fixtureCounter}`,
            },
        };
    }

    async function postForgejoWebhook(event: string, body: Record<string, unknown>) {
        return app.request("/hook", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Forgejo-Event": event,
            },
            body: JSON.stringify(body),
        });
    }

    beforeEach(async () => {
        await insertRepository();
        fetchCurrentUserSpy = spyOn(ForgejoProvider.prototype, "fetchCurrentUser").mockResolvedValue({
            username: "proval-bot",
        });
        fetchPullRequestDetailSpy = spyOn(ForgejoProvider.prototype, "fetchPullRequestDetail").mockResolvedValue({
            title: "Test PR",
            description: "Body",
            state: "opened",
            author: "author",
            sourceBranch: "feat/test",
            targetBranch: "main",
        });
        fetchPullRequestVersionSpy = spyOn(ForgejoProvider.prototype, "fetchPullRequestVersion").mockResolvedValue({
            baseSha: "base-sha",
            headSha: "sha-1",
            startSha: "start-sha",
        });
        fetchPullRequestChangedFileCountSpy = spyOn(
            ForgejoProvider.prototype,
            "fetchPullRequestChangedFileCount",
        ).mockResolvedValue(2);
        fetchPullRequestReviewerListSpy = spyOn(
            ForgejoProvider.prototype,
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

    it("queues review on pull_request_review_request event when requested_reviewer matches bot case insensitively and prReviewOnPush is off", async () => {
        const response = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                requestedReviewer: { login: "Proval-Bot" },
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("queues review on pull_request event with action review_requested when requested_reviewer matches bot", async () => {
        const response = await postForgejoWebhook(
            "pull_request",
            buildPayload({
                action: "review_requested",
                requestedReviewer: { login: "proval-bot" },
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("skips review_requested when prReviewOnReviewer is false", async () => {
        await insertRepository({ prReviewOnPush: "on_every_push", prReviewOnReviewer: false });

        const response = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                requestedReviewer: { login: "proval-bot" },
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: review on reviewer request is off" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips review_requested when requested_reviewer is another user", async () => {
        const response = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                requestedReviewer: { login: "alice" },
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: requested reviewer is not the bot" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips review_requested when requested_reviewer is missing for team review request", async () => {
        const response = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                requestedReviewer: null,
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: requested reviewer is not a user" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("queues review on opened when prReviewOnPush is off and prReviewOnReviewer is true and bot is already assigned", async () => {
        fetchPullRequestReviewerListSpy.mockResolvedValue(["other-user", "Proval-Bot"]);

        const response = await postForgejoWebhook(
            "pull_request",
            buildPayload({
                action: "opened",
            }),
        );

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("skips opened when prReviewOnPush is off and prReviewOnReviewer is true and bot is not assigned", async () => {
        fetchPullRequestReviewerListSpy.mockResolvedValue(["alice", "bob"]);

        const response = await postForgejoWebhook(
            "pull_request",
            buildPayload({
                action: "opened",
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: bot is not assigned as reviewer" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("skips synchronized push when prReviewOnPush is off even if prReviewOnReviewer is true", async () => {
        const response = await postForgejoWebhook(
            "pull_request_sync",
            buildPayload({
                action: "synchronized",
            }),
        );

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ message: "Skipped: automatic review is off" });
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it("queues review on draft PR when explicitly requested as reviewer", async () => {
        await insertRepository({ prReviewOnPush: "off", prReviewOnReviewer: true, prIgnoreDraft: true });
        fetchPullRequestDetailSpy.mockResolvedValue({
            title: "Draft PR",
            description: "Body",
            state: "opened",
            author: "author",
            sourceBranch: "feat/draft",
            targetBranch: "main",
        });

        const response = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                draft: true,
                requestedReviewer: { login: "proval-bot" },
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

        const firstResponse = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                headSha: "sha-1",
                requestedReviewer: { login: "proval-bot" },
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

        const secondResponse = await postForgejoWebhook(
            "pull_request_review_request",
            buildPayload({
                action: "review_requested",
                headSha: "sha-2",
                requestedReviewer: { login: "proval-bot" },
            }),
        );

        expect(secondResponse.status).toBe(202);
        expect(await secondResponse.json()).toEqual({ message: "Review queued" });
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });
}
