import { beforeEach, describe, expect, it, mock } from "bun:test";
import { USER_PROMPT_MAX_LENGTH } from "@proval/types";
import type { Repository } from "@proval/db";

const isChild = process.env.PROVAL_REPOSITORY_TEST_CHILD === "1";

if (!isChild) {
    it("passes repository service tests in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_REPOSITORY_TEST_CHILD: "1" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 30000);
}

async function runRepositoryServiceTests() {
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

    const insertReturningMock = mock<() => Promise<Repository[]>>(() => Promise.resolve([]));
    const insertValuesMock = mock((_value: unknown) => ({
        returning: insertReturningMock,
    }));
    const insertMock = mock(() => ({
        values: insertValuesMock,
    }));

    let selectResultQueue: unknown[][] = [];

    function createWhereChain(result: unknown[]) {
        return {
            limit: mock(() => Promise.resolve(result)),
            then(resolve: (value: unknown) => void) {
                resolve(result);
            },
        };
    }

    const selectMock = mock(() => ({
        from: mock(() => ({
            where: mock(() => createWhereChain(selectResultQueue.shift() ?? [])),
        })),
    }));

    const updateReturningMock = mock<() => Promise<Repository[]>>(() => Promise.resolve([]));
    const updateSetMock = mock((_data: unknown) => ({
        where: mock(() => ({
            returning: updateReturningMock,
        })),
    }));
    const updateMock = mock(() => ({
        set: updateSetMock,
    }));

    const findByIdMock = mock(async () => ({
        id: 1,
        provider: "gitlab" as const,
        name: "GitLab Access",
        baseUrl: "https://gitlab.example.com",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    }));
    const getAccessTokenMock = mock(async () => "glpat-personal");

    const deleteWhereMock = mock(() => Promise.resolve());
    const deleteMock = mock(() => ({
        where: deleteWhereMock,
    }));

    const schema = await import("@proval/db/schema");
    mock.module("@proval/db", () => ({
        ...schema,
        default: {
            insert: insertMock,
            select: selectMock,
            update: updateMock,
            delete: deleteMock,
        },
    }));

    mock.module("../access/access.service.js", () => ({
        GitLabAccessService: class {
            public findById = findByIdMock;
            public getAccessToken = getAccessTokenMock;
        },
    }));

    const createProjectAccessTokenMock = mock(async () => ({
        token: "glpat-project-new",
        tokenId: 99,
    }));

    const removeProjectAccessTokenMock = mock(async () => undefined);

    mock.module("../../git-provider/gitlab.js", () => ({
        GitLabProvider: class {
            public static createProjectAccessToken = createProjectAccessTokenMock;
            public static removeProjectAccessToken = removeProjectAccessTokenMock;
            public static rotateProjectAccessToken = mock(async () => ({ token: "rotated", tokenId: 43 }));
        },
    }));

    const { RepositoryService } = await import("./repository.service.js");
    const { decrypt } = await import("../../util/encrypt.js");

    function makeRepositoryRow(overrides: Partial<Repository> = {}): Repository {
        return {
            id: 1,
            path: "group/repo",
            description: null,
            provider: "gitlab",
            webhookSecret: "webhook-secret",
            webhookSigningToken: null,
            language: "English",
            accessToken: "glpat-project",
            accessTokenId: 42,
            githubInstallationId: null,
            githubRepositoryId: null,
            gitProviderAccessId: 1,
            gitProviderRepositoryId: 100,
            prEnabled: true,
            prMinAccessLevel: 0,
            prInlineReview: true,
            prReviewOnPush: "on_every_push",
            prReviewOnReviewer: false,
            prReviewOnTrigger: true,
            prReviewOnClose: "continue",
            prIgnoreDraft: true,
            prTriageEnabled: false,
            prArtifactEnabled: false,
            prApprovalEnabled: false,
            autoRetry: false,
            maxRetries: 1,
            prAllowedTargetBranchList: [],
            userPrompt: null,
            prReplyEnabled: true,
            prMentionOnly: false,
            issueEnabled: true,
            issueMinAccessLevel: 0,
            issueCommentOnOpenEnabled: true,
            issueLabelOnOpenEnabled: true,
            issueReplyEnabled: true,
            issueMentionOnly: false,
            modelProviderId: null,
            modelName: "test-model",
            reasoningEffort: null,
            createdAt: new Date("2026-01-01T00:00:00.000Z"),
            updatedAt: new Date("2026-01-01T00:00:00.000Z"),
            ...overrides,
        };
    }

    describe("Create GitLab Repository", () => {
        const repositoryService = new RepositoryService();

        beforeEach(() => {
            insertMock.mockClear();
            insertValuesMock.mockClear();
            insertReturningMock.mockClear();
            updateMock.mockClear();
            updateSetMock.mockClear();
            updateReturningMock.mockClear();
            deleteMock.mockClear();
            deleteWhereMock.mockClear();
            findByIdMock.mockClear();
            getAccessTokenMock.mockClear();
            createProjectAccessTokenMock.mockClear();
            removeProjectAccessTokenMock.mockClear();

            insertReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        accessToken: null,
                        accessTokenId: null,
                    }),
                ]),
            );
            updateReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        accessToken: "glpat-project-new",
                        accessTokenId: 99,
                    }),
                ]),
            );
        });

        describe("Valid inputs", () => {
            it("should insert repository first, then create project access token and persist token + tokenId", async () => {
                const result = await repositoryService.create({
                    path: "group/repo",
                    provider: "gitlab",
                    webhookSecret: "webhook-secret",
                    gitProviderAccessId: 1,
                    gitProviderRepositoryId: 100,
                    language: "English",
                    modelName: "test-model",
                });

                expect(insertValuesMock).toHaveBeenCalledTimes(1);
                const insertValues = insertValuesMock.mock.calls[0][0] as {
                    accessToken: null;
                    accessTokenId: null;
                    gitProviderAccessId: number;
                    gitProviderRepositoryId: number;
                    webhookSecret: string;
                };
                expect(insertValues).toMatchObject({
                    accessToken: null,
                    accessTokenId: null,
                    gitProviderAccessId: 1,
                    gitProviderRepositoryId: 100,
                });
                expect(decrypt(insertValues.webhookSecret)).toBe("webhook-secret");

                expect(createProjectAccessTokenMock).toHaveBeenCalledTimes(1);
                expect(createProjectAccessTokenMock).toHaveBeenCalledWith(
                    "https://gitlab.example.com",
                    "glpat-personal",
                    100,
                );

                expect(updateSetMock).toHaveBeenCalledTimes(1);
                const updateValues = updateSetMock.mock.calls[0][0] as {
                    accessToken: string;
                    accessTokenId: number;
                };
                expect(decrypt(updateValues.accessToken)).toBe("glpat-project-new");
                expect(updateValues.accessTokenId).toBe(99);
                expect(deleteMock).not.toHaveBeenCalled();

                expect(result).toEqual(
                    expect.objectContaining({
                        id: 1,
                        path: "group/repo",
                        provider: "gitlab",
                        gitProviderRepositoryId: 100,
                        lastUsedAt: null,
                        prApprovalEnabled: false,
                    }),
                );
                expect(result).not.toHaveProperty("accessToken");
                expect(result).not.toHaveProperty("accessTokenId");
                expect(result).not.toHaveProperty("webhookSecret");
            });
        });
    });

    describe("Update GitLab Repository", () => {
        const repositoryService = new RepositoryService();

        beforeEach(() => {
            selectMock.mockClear();
            updateMock.mockClear();
            updateSetMock.mockClear();
            updateReturningMock.mockClear();
            findByIdMock.mockClear();
            getAccessTokenMock.mockClear();
            createProjectAccessTokenMock.mockClear();
            removeProjectAccessTokenMock.mockClear();

            selectResultQueue = [
                [
                    {
                        gitProviderRepositoryId: 100,
                        accessToken: "glpat-project-old",
                        accessTokenId: 42,
                    },
                ],
                [{ lastUsedAt: null }],
            ];

            updateReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        gitProviderRepositoryId: 200,
                        accessToken: "glpat-project-new",
                        accessTokenId: 99,
                        path: "group/new-repo",
                        language: "Korean",
                    }),
                ]),
            );
        });

        describe("Valid inputs", () => {
            it("should create new project access token, update repository, then revoke the old token", async () => {
                await repositoryService.update(1, {
                    provider: "gitlab",
                    gitProviderAccessId: 1,
                    gitProviderRepositoryId: 200,
                    path: "group/new-repo",
                    language: "Korean",
                });

                expect(createProjectAccessTokenMock.mock.invocationCallOrder[0]).toBeLessThan(
                    updateSetMock.mock.invocationCallOrder[0],
                );
                expect(updateSetMock.mock.invocationCallOrder[0]).toBeLessThan(
                    removeProjectAccessTokenMock.mock.invocationCallOrder[0],
                );

                expect(createProjectAccessTokenMock).toHaveBeenCalledWith(
                    "https://gitlab.example.com",
                    "glpat-personal",
                    200,
                );

                const updateValues = updateSetMock.mock.calls[0][0] as {
                    accessToken: string;
                    accessTokenId: number;
                    gitProviderRepositoryId: number;
                    path: string;
                    language: string;
                };
                expect(decrypt(updateValues.accessToken)).toBe("glpat-project-new");
                expect(updateValues).toMatchObject({
                    accessTokenId: 99,
                    gitProviderRepositoryId: 200,
                    path: "group/new-repo",
                    language: "Korean",
                });

                expect(removeProjectAccessTokenMock).toHaveBeenCalledWith(
                    "https://gitlab.example.com",
                    "glpat-personal",
                    100,
                    42,
                );
            });

            it("preserves prApprovalEnabled on partial update", async () => {
                updateReturningMock.mockImplementation(() =>
                    Promise.resolve([makeRepositoryRow({ prApprovalEnabled: true })]),
                );

                const result = await repositoryService.update(1, { prApprovalEnabled: true });

                expect(updateSetMock).toHaveBeenCalledTimes(1);
                expect(updateSetMock.mock.calls[0][0]).toMatchObject({ prApprovalEnabled: true });
                expect(result.prApprovalEnabled).toBe(true);
            });
        });

        it("rejects userPrompt longer than the max length", async () => {
            await expect(
                repositoryService.update(1, { userPrompt: "a".repeat(USER_PROMPT_MAX_LENGTH + 1) }),
            ).rejects.toThrow(`Custom instructions must be at most ${USER_PROMPT_MAX_LENGTH} characters`);
        });

        it("rejects userPrompt when it is not a string", async () => {
            await expect(repositoryService.update(1, { userPrompt: 42 as unknown as string })).rejects.toThrow(
                "Custom instructions must be a string",
            );
        });
    });

    describe("prReviewOnReviewer normalization", () => {
        const repositoryService = new RepositoryService();

        beforeEach(() => {
            insertMock.mockClear();
            insertValuesMock.mockClear();
            insertReturningMock.mockClear();
            selectMock.mockClear();
            updateMock.mockClear();
            updateSetMock.mockClear();
            updateReturningMock.mockClear();
            findByIdMock.mockClear();
            getAccessTokenMock.mockClear();
            createProjectAccessTokenMock.mockClear();
            removeProjectAccessTokenMock.mockClear();
            selectResultQueue = [];
        });

        it("forces prReviewOnReviewer to null when creating a github repository even if true is sent", async () => {
            insertReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "github",
                        prReviewOnReviewer: null,
                        webhookSecret: null,
                        githubInstallationId: 1,
                        githubRepositoryId: 200,
                        gitProviderAccessId: null,
                        gitProviderRepositoryId: null,
                    }),
                ]),
            );

            const result = await repositoryService.create({
                path: "owner/repo",
                provider: "github",
                githubInstallationId: 1,
                githubRepositoryId: 200,
                prReviewOnReviewer: true,
            });

            expect(insertValuesMock).toHaveBeenCalledTimes(1);
            expect(insertValuesMock.mock.calls[0][0]).toMatchObject({
                provider: "github",
                prReviewOnReviewer: null,
            });
            expect(result.prReviewOnReviewer).toBeNull();
        });

        it("defaults prReviewOnReviewer to false when creating a gitlab or forgejo repository", async () => {
            insertReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "forgejo",
                        prReviewOnReviewer: false,
                    }),
                ]),
            );

            const forgejoResult = await repositoryService.create({
                path: "group/repo",
                provider: "forgejo",
                webhookSecret: "webhook-secret",
                gitProviderAccessId: 1,
                gitProviderRepositoryId: 100,
            });

            expect(insertValuesMock.mock.calls[0][0]).toMatchObject({
                provider: "forgejo",
                prReviewOnReviewer: false,
            });
            expect(forgejoResult.prReviewOnReviewer).toBe(false);

            insertValuesMock.mockClear();
            insertReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "gitlab",
                        prReviewOnReviewer: false,
                        accessToken: null,
                        accessTokenId: null,
                    }),
                ]),
            );
            updateReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "gitlab",
                        prReviewOnReviewer: false,
                        accessToken: "glpat-project-new",
                        accessTokenId: 99,
                    }),
                ]),
            );

            const gitlabResult = await repositoryService.create({
                path: "group/repo",
                provider: "gitlab",
                webhookSecret: "webhook-secret",
                gitProviderAccessId: 1,
                gitProviderRepositoryId: 100,
            });

            expect(insertValuesMock.mock.calls[0][0]).toMatchObject({
                provider: "gitlab",
                prReviewOnReviewer: false,
            });
            expect(gitlabResult.prReviewOnReviewer).toBe(false);
        });

        it("forces prReviewOnReviewer to null on partial update of a github repository without provider in payload", async () => {
            selectResultQueue = [[{ provider: "github" }], [{ lastUsedAt: null }]];
            updateReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "github",
                        prReviewOnReviewer: null,
                    }),
                ]),
            );

            const result = await repositoryService.update(1, {
                prReviewOnReviewer: true,
            });

            expect(updateSetMock).toHaveBeenCalledTimes(1);
            expect(updateSetMock.mock.calls[0][0]).toMatchObject({
                prReviewOnReviewer: null,
            });
            expect(result.prReviewOnReviewer).toBeNull();
        });

        it("persists prReviewOnReviewer true on partial update of a forgejo repository", async () => {
            selectResultQueue = [[{ provider: "forgejo" }], [{ lastUsedAt: null }]];
            updateReturningMock.mockImplementation(() =>
                Promise.resolve([
                    makeRepositoryRow({
                        provider: "forgejo",
                        prReviewOnReviewer: true,
                    }),
                ]),
            );

            const result = await repositoryService.update(1, {
                prReviewOnReviewer: true,
            });

            expect(updateSetMock).toHaveBeenCalledTimes(1);
            expect(updateSetMock.mock.calls[0][0]).toMatchObject({
                prReviewOnReviewer: true,
            });
            expect(result.prReviewOnReviewer).toBe(true);
        });

        it("rejects non boolean prReviewOnReviewer for non github repositories", async () => {
            await expect(
                repositoryService.create({
                    path: "group/repo",
                    provider: "forgejo",
                    webhookSecret: "webhook-secret",
                    gitProviderAccessId: 1,
                    gitProviderRepositoryId: 100,
                    prReviewOnReviewer: "yes" as unknown as boolean,
                }),
            ).rejects.toThrow("prReviewOnReviewer must be a boolean");

            selectResultQueue = [[{ provider: "forgejo" }]];
            await expect(
                repositoryService.update(1, {
                    prReviewOnReviewer: "yes" as unknown as boolean,
                }),
            ).rejects.toThrow("prReviewOnReviewer must be a boolean");
        });
    });

    describe("prApprovalEnabled in GET responses", () => {
        const repositoryService = new RepositoryService();

        it("toResponse includes the stored value", () => {
            const result = repositoryService.toResponse(makeRepositoryRow({ prApprovalEnabled: true }), null);

            expect(result.prApprovalEnabled).toBe(true);
        });
    });
}

if (isChild) {
    await runRepositoryServiceTests();
}
