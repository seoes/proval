import { afterEach, beforeEach, expect, it, mock, spyOn } from "bun:test";
import { resolve } from "node:path";

if (process.env.PROVAL_PUSH_APPROVAL_REVOCATION_TEST_CHILD !== "1") {
    it("passes push approval revocation webhook tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: {
                ...process.env,
                PROVAL_PUSH_APPROVAL_REVOCATION_TEST_CHILD: "1",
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
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 29).toString("base64");

    const installationOctokitCalls: number[] = [];
    class FakeApp {
        constructor(_options: unknown) {}

        public async getInstallationOctokit(installationId: number) {
            installationOctokitCalls.push(installationId);
            return {
                request: async (route: string) => {
                    if (route === "GET /repositories/:repository_id") {
                        return { data: { owner: { login: "owner" }, name: "repo" } };
                    }
                    throw new Error(`Unexpected Octokit request: ${route}`);
                },
            };
        }
    }
    mock.module("@octokit/app", () => ({ App: FakeApp }));

    const { Hono } = await import("hono");
    const {
        default: db,
        migrate,
        activityTable,
        gitProviderAccessTable,
        githubAppTable,
        githubInstallationTable,
        modelProviderTable,
        repositoryTable,
    } = await import("@proval/db");
    const { encrypt } = await import("../util/encrypt.js");
    const { handleGitHubWebhook } = await import("./github/github.controller.js");
    const { handleGitLabWebhook } = await import("./gitlab/gitlab.controller.js");
    const { handleForgejoWebhook } = await import("./forgejo/forgejo.controller.js");
    const { GitHubProvider } = await import("../git-provider/github.js");
    const { GitLabProvider } = await import("../git-provider/gitlab.js");
    const { ForgejoProvider } = await import("../git-provider/forgejo.js");
    const { activityQueue } = await import("../api/activity/activity.queue.js");

    migrate(db, { migrationsFolder: resolve(import.meta.dir, "../../../../packages/db/src/migration") });

    type ProviderName = "github" | "gitlab" | "forgejo";
    type RepositoryRow = typeof repositoryTable.$inferSelect;
    type ModelProviderRow = typeof modelProviderTable.$inferSelect;
    type AccessRow = typeof gitProviderAccessTable.$inferSelect;
    type GitHubAppRow = typeof githubAppTable.$inferSelect;
    type GitHubInstallationRow = typeof githubInstallationTable.$inferSelect;
    type Option = {
        prEnabled?: boolean;
        prApprovalEnabled?: boolean;
        prReviewOnPush?: RepositoryRow["prReviewOnPush"];
        prReviewOnReviewer?: boolean;
        prIgnoreDraft?: boolean;
        prMinAccessLevel?: number;
        prAllowedTargetBranchList?: string[];
    };

    let repository: RepositoryRow;
    let modelProvider: ModelProviderRow;
    let access: AccessRow;
    let githubApp: GitHubAppRow;
    let githubInstallation: GitHubInstallationRow;
    let fixtureCounter = 0;

    let unapproveSpies: Array<ReturnType<typeof spyOn>> = [];
    let versionSpies: Array<ReturnType<typeof spyOn>> = [];
    let permissionSpies: Array<ReturnType<typeof spyOn>> = [];
    let otherSpies: Array<ReturnType<typeof spyOn>> = [];
    let queuePushSpy: ReturnType<typeof spyOn>;
    let queueDrainSpy: ReturnType<typeof spyOn>;

    const app = new Hono<{
        Variables: {
            githubPayload: unknown;
            gitlabPayload: unknown;
            forgejoPayload: unknown;
            repository: RepositoryRow;
            modelProvider: ModelProviderRow;
            access: AccessRow;
            githubApp: GitHubAppRow;
            githubInstallation: GitHubInstallationRow;
        };
    }>();

    app.use("*", async (c, next) => {
        const payload = await c.req.json();
        c.set("githubPayload", payload);
        c.set("gitlabPayload", payload);
        c.set("forgejoPayload", payload);
        c.set("repository", repository);
        c.set("modelProvider", modelProvider);
        c.set("access", access);
        c.set("githubApp", githubApp);
        c.set("githubInstallation", githubInstallation);
        await next();
    });
    app.post("/github", handleGitHubWebhook);
    app.post("/gitlab", handleGitLabWebhook);
    app.post("/forgejo", handleForgejoWebhook);

    async function insertRepository(provider: ProviderName, option?: Option) {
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
                provider: provider === "github" ? "gitlab" : provider,
                name: `Test-${suffix}`,
                baseUrl: `https://${provider}.example.com/${suffix}`,
                accessToken: encrypt("token"),
            })
            .returning();
        const [insertedApp] = await db
            .insert(githubAppTable)
            .values({
                appId: fixtureCounter,
                slug: `bot-${suffix}`,
                privateKey: encrypt("private-key"),
                webhookSecret: encrypt("secret"),
            })
            .returning();
        const [insertedInstallation] = await db
            .insert(githubInstallationTable)
            .values({
                installationId: fixtureCounter,
                appId: insertedApp.id,
            })
            .returning();
        const [insertedRepository] = await db
            .insert(repositoryTable)
            .values({
                path: `owner/repo-${suffix}`,
                provider,
                githubInstallationId: provider === "github" ? insertedInstallation.id : null,
                githubRepositoryId: provider === "github" ? fixtureCounter : null,
                gitProviderAccessId: provider === "github" ? null : insertedAccess.id,
                gitProviderRepositoryId: provider === "github" ? null : fixtureCounter,
                accessToken: provider === "gitlab" ? "token" : null,
                modelProviderId: insertedModelProvider.id,
                modelName: "test-model",
                prEnabled: option?.prEnabled ?? true,
                prApprovalEnabled: option?.prApprovalEnabled ?? false,
                prReviewOnPush: option?.prReviewOnPush ?? "off",
                prReviewOnReviewer: option?.prReviewOnReviewer ?? false,
                prIgnoreDraft: option?.prIgnoreDraft ?? true,
                prMinAccessLevel: option?.prMinAccessLevel ?? 0,
                prAllowedTargetBranchList: option?.prAllowedTargetBranchList ?? [],
            })
            .returning();

        repository = insertedRepository;
        modelProvider = insertedModelProvider;
        access = insertedAccess;
        githubApp = insertedApp;
        githubInstallation = insertedInstallation;
    }

    async function insertActivity(override?: {
        repositoryId?: number;
        targetIid?: number;
        headSha?: string | null;
        approvalStatus?: "approved" | "held" | null;
        status?: "completed" | "failed" | "queued";
        type?: "pr_review" | "issue_open";
    }) {
        await db.insert(activityTable).values({
            repositoryId: override?.repositoryId ?? repository.id,
            repositoryPath: repository.path,
            provider: repository.provider,
            modelProviderId: modelProvider.id,
            modelName: repository.modelName,
            type: override?.type ?? "pr_review",
            targetIid: override?.targetIid ?? 42,
            headSha: override && "headSha" in override ? override.headSha : "sha-old",
            approvalStatus: override && "approvalStatus" in override ? override.approvalStatus : "approved",
            status: override?.status ?? "completed",
            completedAt: new Date(),
        });
    }

    function buildGitHubPayload(override?: {
        action?: string;
        prNumber?: number;
        headSha?: string;
        draft?: boolean;
        baseRef?: string;
        targetBranch?: string;
        state?: string;
        authorLogin?: string;
    }) {
        return {
            action: override?.action ?? "synchronize",
            pull_request: {
                number: override?.prNumber ?? 42,
                title: "Test PR",
                draft: override?.draft ?? false,
                base: { ref: override?.baseRef ?? override?.targetBranch ?? "main" },
                head: { sha: override?.headSha ?? "sha-new" },
                state: override?.state ?? "open",
                user: { login: override?.authorLogin ?? "author" },
            },
            repository: { id: fixtureCounter },
            installation: { id: fixtureCounter },
        };
    }

    function buildGitLabPayload(override?: {
        action?: string;
        iid?: number;
        oldrev?: string | null;
        headSha?: string;
        draft?: boolean;
        targetBranch?: string;
        baseRef?: string;
        state?: string;
        changes?: Record<string, unknown>;
        authorId?: number;
    }) {
        return {
            object_kind: "merge_request",
            event_type: "merge_request",
            user: { id: 200, username: "requester" },
            project: { id: fixtureCounter, path_with_namespace: repository.path },
            object_attributes: {
                iid: override?.iid ?? 42,
                title: "Test MR",
                action: override?.action ?? "update",
                state: override?.state ?? "opened",
                draft: override?.draft ?? false,
                work_in_progress: override?.draft ?? false,
                target_branch: override?.targetBranch ?? override?.baseRef ?? "main",
                source_branch: "feat/test",
                author_id: override?.authorId ?? 100,
                oldrev: override && "oldrev" in override ? override.oldrev : "sha-old",
                last_commit: { id: override?.headSha ?? "sha-new" },
            },
            changes: override?.changes ?? {},
        };
    }

    function buildForgejoPayload(override?: {
        action?: string;
        prNumber?: number;
        headSha?: string;
        draft?: boolean;
        baseRef?: string;
        targetBranch?: string;
        state?: string;
    }) {
        const prNumber = override?.prNumber ?? 42;
        return {
            action: override?.action ?? "synchronized",
            number: prNumber,
            pull_request: {
                number: prNumber,
                title: "Test PR",
                body: "Body",
                state: override?.state ?? "open",
                merged: false,
                draft: override?.draft ?? false,
                base: { ref: override?.baseRef ?? override?.targetBranch ?? "main" },
                head: { sha: override?.headSha ?? "sha-new" },
                user: { login: "author" },
            },
            repository: {
                id: fixtureCounter,
                full_name: repository.path,
                owner: { login: "owner" },
                name: `repo-${fixtureCounter}`,
            },
        };
    }

    async function postWebhook(provider: ProviderName, body: Record<string, unknown>, event = "pull_request_sync") {
        const header: Record<string, string> =
            provider === "github"
                ? { "X-GitHub-Event": "pull_request" }
                : provider === "gitlab"
                  ? { "X-Gitlab-Event": "Merge Request Hook" }
                  : { "X-Forgejo-Event": event };
        return app.request(`/${provider}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...header },
            body: JSON.stringify(body),
        });
    }

    function postPush(provider: ProviderName, override?: Record<string, unknown>) {
        if (provider === "github") return postWebhook(provider, buildGitHubPayload(override));
        if (provider === "gitlab") return postWebhook(provider, buildGitLabPayload(override));
        return postWebhook(provider, buildForgejoPayload(override));
    }

    const providers: ProviderName[] = ["github", "gitlab", "forgejo"];

    beforeEach(async () => {
        await insertRepository("github");
        installationOctokitCalls.length = 0;

        unapproveSpies = [
            spyOn(GitHubProvider.prototype, "unapprovePullRequest").mockResolvedValue(),
            spyOn(GitLabProvider.prototype, "unapprovePullRequest").mockResolvedValue(),
            spyOn(ForgejoProvider.prototype, "unapprovePullRequest").mockResolvedValue(),
        ];
        versionSpies = [
            spyOn(GitHubProvider.prototype, "fetchPullRequestVersion").mockResolvedValue({
                baseSha: "base-sha",
                headSha: "sha-new",
                startSha: "start-sha",
            }),
            spyOn(GitLabProvider.prototype, "fetchPullRequestVersion").mockResolvedValue({
                baseSha: "base-sha",
                headSha: "sha-new",
                startSha: "start-sha",
            }),
            spyOn(ForgejoProvider.prototype, "fetchPullRequestVersion").mockResolvedValue({
                baseSha: "base-sha",
                headSha: "sha-new",
                startSha: "start-sha",
            }),
        ];
        otherSpies = [
            ...versionSpies,
            spyOn(GitHubProvider.prototype, "fetchCurrentUser").mockResolvedValue({ username: "proval-bot" }),
            spyOn(GitHubProvider.prototype, "fetchPullRequestDetail").mockResolvedValue({
                title: "Test PR",
                description: "Body",
                state: "opened",
                author: "author",
                sourceBranch: "feat/test",
                targetBranch: "main",
            }),
            spyOn(GitHubProvider.prototype, "fetchPullRequestChangedFileCount").mockResolvedValue(2),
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
            spyOn(ForgejoProvider.prototype, "fetchCurrentUser").mockResolvedValue({ username: "proval-bot" }),
            spyOn(ForgejoProvider.prototype, "fetchPullRequestDetail").mockResolvedValue({
                title: "Test PR",
                description: "Body",
                state: "opened",
                author: "author",
                sourceBranch: "feat/test",
                targetBranch: "main",
            }),
            spyOn(ForgejoProvider.prototype, "fetchPullRequestChangedFileCount").mockResolvedValue(2),
            spyOn(ForgejoProvider.prototype, "fetchPullRequestReviewerList").mockResolvedValue([]),
        ];
        permissionSpies = [
            spyOn(GitHubProvider.prototype, "fetchUserPermission").mockResolvedValue(5),
            spyOn(GitLabProvider.prototype, "fetchUserPermission").mockResolvedValue(5),
            spyOn(ForgejoProvider.prototype, "fetchUserPermission").mockResolvedValue(5),
        ];
        queuePushSpy = spyOn(activityQueue, "push").mockResolvedValue(1);
        queueDrainSpy = spyOn(activityQueue, "drain").mockImplementation(() => {});
    });

    afterEach(() => {
        for (const spy of [...unapproveSpies, ...permissionSpies, ...otherSpies, queuePushSpy, queueDrainSpy]) {
            spy.mockRestore();
        }
    });

    for (const provider of providers) {
        const unapproveSpy = () => unapproveSpies[providers.indexOf(provider)];
        const versionSpy = () => versionSpies[providers.indexOf(provider)];

        it(`${provider}: revokes previous approval on push when automatic review is off`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity();

            const response = await postPush(provider);

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ message: "Skipped: automatic review is off" });
            expect(unapproveSpy().mock.calls.length).toBe(1);
            expect(unapproveSpy().mock.calls[0]).toEqual([42]);
            expect(queuePushSpy.mock.calls.length).toBe(0);
        });

        it(`${provider}: does not create provider or revoke without approval record`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });

            const response = await postPush(provider);

            expect(response.status).toBe(200);
            expect(unapproveSpy().mock.calls.length).toBe(0);
            if (provider === "github") expect(installationOctokitCalls.length).toBe(0);
        });

        it(`${provider}: does not revoke when approval head matches push head`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity({ headSha: "sha-new" });

            const response = await postPush(provider, { headSha: "sha-new" });

            expect(response.status).toBe(200);
            expect(unapproveSpy().mock.calls.length).toBe(0);
        });

        it(`${provider}: revokes when approval has no headSha`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity({ headSha: null });

            await postPush(provider);

            expect(unapproveSpy().mock.calls.length).toBe(1);
            expect(versionSpy().mock.calls.length).toBe(0);
        });

        it(`${provider}: does not revoke a valid approval for an out-of-order push`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity({ headSha: "sha-new" });

            const response = await postPush(provider, { headSha: "sha-old" });

            expect(response.status).toBe(200);
            expect(unapproveSpy().mock.calls.length).toBe(0);
        });

        it(`${provider}: continues review when unapprove throws and approval is enabled`, async () => {
            unapproveSpy().mockRejectedValue(new Error("unapprove failed"));
            await insertRepository(provider, { prReviewOnPush: "on_every_push", prApprovalEnabled: true });
            await insertActivity();

            const response = await postPush(provider);

            expect(response.status).toBe(202);
            expect(await response.json()).toEqual({ message: "Review queued" });
            expect(queuePushSpy.mock.calls.length).toBe(1);
        });

        it(`${provider}: fails webhook when unapprove throws and approval is disabled`, async () => {
            unapproveSpy().mockRejectedValue(new Error("unapprove failed"));
            await insertRepository(provider, { prReviewOnPush: "on_every_push", prApprovalEnabled: false });
            await insertActivity();

            const response = await postPush(provider);

            expect(response.status).toBe(500);
            expect(queuePushSpy.mock.calls.length).toBe(0);
        });

        it(`${provider}: continues review when current head lookup throws and approval is enabled`, async () => {
            versionSpy().mockRejectedValueOnce(new Error("version lookup failed"));
            await insertRepository(provider, { prReviewOnPush: "on_every_push", prApprovalEnabled: true });
            await insertActivity();

            const response = await postPush(provider);

            expect(response.status).toBe(202);
            expect(queuePushSpy.mock.calls.length).toBe(1);
            expect(unapproveSpy().mock.calls.length).toBe(0);
        });

        it(`${provider}: finishes revocation before queueing review`, async () => {
            const order: string[] = [];
            unapproveSpy().mockImplementation(async () => {
                order.push("unapprove");
            });
            queuePushSpy.mockImplementation(async () => {
                order.push("queue");
                return 1;
            });
            await insertRepository(provider, { prReviewOnPush: "on_every_push" });
            await insertActivity();

            const response = await postPush(provider);

            expect(response.status).toBe(202);
            expect(order).toEqual(["unapprove", "queue"]);
        });

        it(`${provider}: revokes even when prApprovalEnabled is false`, async () => {
            await insertRepository(provider, {
                prApprovalEnabled: false,
                prReviewOnPush: "off",
                prReviewOnReviewer: false,
            });
            await insertActivity();

            await postPush(provider);

            expect(unapproveSpy().mock.calls.length).toBe(1);
        });

        it.each<[string, Record<string, unknown>, Option]>([
            ["draft", { draft: true }, { prIgnoreDraft: true, prReviewOnPush: "on_every_push" }],
            [
                "target branch",
                { baseRef: "release" },
                { prAllowedTargetBranchList: ["main"], prReviewOnPush: "on_every_push" },
            ],
            ["insufficient access", {}, { prMinAccessLevel: 10, prReviewOnPush: "on_every_push" }],
            ["on_first_push", {}, { prReviewOnPush: "on_first_push" }],
        ])(`${provider}: revokes on skipped review (%s)`, async (_label, override, option) => {
            for (const spy of permissionSpies) spy.mockResolvedValue(1);
            await insertRepository(provider, option);
            await insertActivity({ status: "completed" });

            const response = await postPush(provider, override);

            expect(response.status).toBe(200);
            expect(queuePushSpy.mock.calls.length).toBe(0);
            expect(unapproveSpy().mock.calls.length).toBe(1);
        });

        it(`${provider}: finds last approved record after held and null reviews`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity({ headSha: "sha-old", approvalStatus: "approved" });
            await insertActivity({ headSha: "sha-new", approvalStatus: "held", status: "failed" });
            await insertActivity({ headSha: "sha-new", approvalStatus: null, status: "failed" });

            await postPush(provider);

            expect(unapproveSpy().mock.calls.length).toBe(1);
        });

        it(`${provider}: ignores approvals for other pull requests and repositories`, async () => {
            await insertRepository(provider, { prReviewOnPush: "off", prReviewOnReviewer: false });
            await insertActivity({ targetIid: 99 });
            const current = { repository, modelProvider, access, githubApp, githubInstallation };
            await insertRepository(provider);
            const otherRepositoryId = repository.id;
            repository = current.repository;
            modelProvider = current.modelProvider;
            access = current.access;
            githubApp = current.githubApp;
            githubInstallation = current.githubInstallation;
            await insertActivity({ repositoryId: otherRepositoryId, targetIid: 42 });

            await postPush(provider);

            expect(unapproveSpy().mock.calls.length).toBe(0);
        });
    }

    it("GitLab: revokes on push with oldrev and reviewer change even when automatic review is off", async () => {
        await insertRepository("gitlab", { prReviewOnPush: "off", prReviewOnReviewer: true });
        await insertActivity();

        const response = await postPush("gitlab", {
            oldrev: "sha-old",
            changes: {
                reviewers: { previous: [], current: [{ username: "proval-bot" }] },
            },
        });

        expect(response.status).toBe(202);
        expect(await response.json()).toEqual({ message: "Review queued" });
        expect(unapproveSpies[1].mock.calls.length).toBe(1);
        expect(queuePushSpy.mock.calls.length).toBe(1);
    });

    it("GitLab: returns failure when reviewer assignment is skipped after revocation failure", async () => {
        await insertRepository("gitlab", {
            prReviewOnPush: "off",
            prReviewOnReviewer: true,
            prApprovalEnabled: true,
            prMinAccessLevel: 10,
        });
        await insertActivity();
        unapproveSpies[1].mockRejectedValue(new Error("unapprove failed"));

        const response = await postPush("gitlab", {
            oldrev: "sha-old",
            changes: {
                reviewers: { previous: [], current: [{ username: "proval-bot" }] },
            },
        });

        expect(response.status).toBe(500);
        expect(queuePushSpy.mock.calls.length).toBe(0);
    });

    it.each<[string, Record<string, unknown>]>([
        ["title change without oldrev", { oldrev: null, changes: { title: { previous: "a", current: "b" } } }],
        ["draft without oldrev", { oldrev: null, draft: true, changes: {} }],
        [
            "reviewer change without oldrev",
            {
                oldrev: null,
                changes: { reviewers: { previous: [], current: [{ username: "proval-bot" }] } },
            },
        ],
    ])("GitLab: does not revoke on %s", async (_label, override) => {
        await insertRepository("gitlab", { prReviewOnPush: "off", prReviewOnReviewer: true });
        await insertActivity();

        await postPush("gitlab", override);

        expect(unapproveSpies[1].mock.calls.length).toBe(0);
    });

    it.each(["synchronized", "synchronize"])("Forgejo: revokes on action %s", async (action) => {
        await insertRepository("forgejo", { prReviewOnPush: "off", prReviewOnReviewer: false });
        await insertActivity();

        await postWebhook("forgejo", buildForgejoPayload({ action }), "pull_request_sync");

        expect(unapproveSpies[2].mock.calls.length).toBe(1);
    });

    it("GitHub: revokes on reopened when the head changed while closed", async () => {
        await insertRepository("github", { prReviewOnPush: "off", prReviewOnReviewer: false });
        await insertActivity();

        await postPush("github", { action: "reopened" });

        expect(unapproveSpies[0].mock.calls.length).toBe(1);
    });

    it("GitLab: revokes on reopen when the head changed while closed", async () => {
        await insertRepository("gitlab", { prReviewOnPush: "off", prReviewOnReviewer: false });
        await insertActivity();

        await postPush("gitlab", { action: "reopen" });

        expect(unapproveSpies[1].mock.calls.length).toBe(1);
    });

    it("Forgejo: revokes on reopened when the head changed while closed", async () => {
        await insertRepository("forgejo", { prReviewOnPush: "off", prReviewOnReviewer: false });
        await insertActivity();

        await postWebhook("forgejo", buildForgejoPayload({ action: "reopened" }), "pull_request");

        expect(unapproveSpies[2].mock.calls.length).toBe(1);
    });

    it("Forgejo: does not revoke on review_requested", async () => {
        await insertRepository("forgejo", { prReviewOnPush: "off", prReviewOnReviewer: true });
        await insertActivity();

        await postWebhook(
            "forgejo",
            { ...buildForgejoPayload({ action: "review_requested" }), requested_reviewer: { login: "proval-bot" } },
            "pull_request_review_request",
        );

        expect(unapproveSpies[2].mock.calls.length).toBe(0);
    });

    it.each(["opened", "ready_for_review"])("GitHub: does not revoke on action %s", async (action) => {
        await insertRepository("github", { prReviewOnPush: "on_every_push" });
        await insertActivity();

        const response = await postPush("github", { action });

        expect(response.status).toBe(202);
        expect(unapproveSpies[0].mock.calls.length).toBe(0);
    });
}
