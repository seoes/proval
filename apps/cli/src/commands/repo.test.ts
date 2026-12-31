import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RepositoryResponse } from "@proval/types";
import { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";
import { runRepoCommand } from "./repo.js";
import { UsageError, type CommandContext } from "./shared.js";

function makeRepository(override: Partial<RepositoryResponse> = {}): RepositoryResponse {
    return {
        id: 7,
        path: "group/repo",
        prReviewOnReviewer: false,
        ...override,
    } as unknown as RepositoryResponse;
}

describe("runRepoCommand", () => {
    test.each([
        [true, "yes"],
        [false, "no"],
    ] as const)("sets prReviewOnReviewer to %s and prints the updated value", async (value, label) => {
        const putCallList: Array<{ path: string; body: unknown }> = [];
        const outputList: string[] = [];

        const client = {
            get: async (path: string) => {
                expect(path).toBe("/repository");
                return [makeRepository({ prReviewOnReviewer: !value })];
            },
            put: async (path: string, body: unknown) => {
                putCallList.push({ path, body });
                return makeRepository({ prReviewOnReviewer: value });
            },
        } as unknown as ApiClient;

        const context: CommandContext = {
            client,
            mode: "table",
            flagMap: {},
            argumentList: ["set", "group/repo", "prReviewOnReviewer", String(value)],
            write: (line) => outputList.push(line),
        };

        await runRepoCommand(context);

        expect(putCallList).toEqual([{ path: "/repository/7", body: { prReviewOnReviewer: value } }]);
        expect(outputList.join("\n")).toContain(`prReviewOnReviewer: ${label}`);
    });

    test("sets prApprovalEnabled to true and prints the updated value", async () => {
        const putCallList: Array<{ path: string; body: unknown }> = [];
        const outputList: string[] = [];

        const client = {
            get: async (path: string) => {
                expect(path).toBe("/repository");
                return [makeRepository({ prApprovalEnabled: false })];
            },
            put: async (path: string, body: unknown) => {
                putCallList.push({ path, body });
                return makeRepository({ prApprovalEnabled: true });
            },
        } as unknown as ApiClient;

        const context: CommandContext = {
            client,
            mode: "table",
            flagMap: {},
            argumentList: ["set", "group/repo", "prApprovalEnabled", "true"],
            write: (line) => outputList.push(line),
        };

        await runRepoCommand(context);

        expect(putCallList).toEqual([{ path: "/repository/7", body: { prApprovalEnabled: true } }]);
        expect(outputList.join("\n")).toContain("prApprovalEnabled: yes");
    });

    test("sets prApprovalEnabled to false and prints the updated value", async () => {
        const putCallList: Array<{ path: string; body: unknown }> = [];
        const outputList: string[] = [];

        const client = {
            get: async (path: string) => {
                expect(path).toBe("/repository");
                return [makeRepository({ prApprovalEnabled: true })];
            },
            put: async (path: string, body: unknown) => {
                putCallList.push({ path, body });
                return makeRepository({ prApprovalEnabled: false });
            },
        } as unknown as ApiClient;

        const context: CommandContext = {
            client,
            mode: "table",
            flagMap: {},
            argumentList: ["set", "group/repo", "prApprovalEnabled", "false"],
            write: (line) => outputList.push(line),
        };

        await runRepoCommand(context);

        expect(putCallList).toEqual([{ path: "/repository/7", body: { prApprovalEnabled: false } }]);
        expect(outputList.join("\n")).toContain("prApprovalEnabled: no");
    });
});

interface CapturedRequest {
    method: string;
    path: string;
    query: Record<string, string>;
    body: unknown;
}

function makeClient(handler: (request: CapturedRequest) => { status?: number; body?: unknown }) {
    const requestList: CapturedRequest[] = [];
    const client = new ApiClient({ url: "https://proval.example", token: "test-token" }, async (input, init) => {
        const url = new URL(input);
        const query: Record<string, string> = {};
        for (const [key, value] of url.searchParams) query[key] = value;
        const request: CapturedRequest = {
            method: init?.method ?? "GET",
            path: url.pathname.replace(/^\/api/, ""),
            query,
            body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
        };
        requestList.push(request);
        const result = handler(request);
        return new Response(result.body === undefined ? null : JSON.stringify(result.body), {
            status: result.status ?? 200,
        });
    });
    return { client, requestList };
}

function makeContext(
    client: ApiClient,
    argumentList: string[],
    option: { mode?: OutputMode; flagMap?: Record<string, string | boolean> } = {},
) {
    const outputList: string[] = [];
    const context: CommandContext = {
        client,
        mode: option.mode ?? "table",
        flagMap: option.flagMap ?? {},
        argumentList,
        write: (line) => outputList.push(line),
    };
    return { context, outputList };
}

async function withSecretFile<T>(value: string, run: (path: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-repo-"));
    try {
        const path = join(directory, "secret.txt");
        await writeFile(path, value, "utf8");
        return await run(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const accessFixture = {
    id: 3,
    provider: "gitlab",
    name: "GitLab",
    baseUrl: "https://gitlab.example",
    autoCreateEnabled: false,
};

const targetRepository = {
    id: 99,
    name: "proj",
    fullName: "group/proj",
    description: "desc",
    defaultBranch: "main",
    alreadyConnected: false,
};

describe("repo command coverage", () => {
    test("adds a GitLab repository and prints the webhook link to stderr", async () => {
        await withSecretFile("hook-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient((request) => {
                if (request.path === "/access/3") return { body: accessFixture };
                if (request.path === "/access/3/repository") return { body: [targetRepository] };
                if (request.path === "/repository" && request.method === "POST") {
                    return { status: 201, body: { id: 7, path: "group/proj", provider: "gitlab" } };
                }
                return { status: 500, body: {} };
            });
            const { context, outputList } = makeContext(client, ["add"], {
                mode: "json",
                flagMap: {
                    access: "3",
                    repository: "group/proj",
                    "model-provider": "5",
                    "model-name": "gpt-4o",
                    "secret-file": secretPath,
                },
            });
            const stderrList: string[] = [];
            const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
                stderrList.push(String(chunk));
                return true;
            });
            try {
                await runRepoCommand(context);
            } finally {
                stderrSpy.mockRestore();
            }
            expect(requestList.map((request) => `${request.method} ${request.path}`)).toEqual([
                "GET /access/3",
                "GET /access/3/repository",
                "POST /repository",
            ]);
            expect(requestList[2].body).toEqual({
                provider: "gitlab",
                path: "group/proj",
                description: "desc",
                gitProviderAccessId: 3,
                gitProviderRepositoryId: 99,
                modelProviderId: 5,
                modelName: "gpt-4o",
                webhookSecret: "hook-secret",
            });
            expect(outputList.join("\n")).not.toContain("hook-secret");
            expect(stderrList.join("")).toContain("https://proval.app/docs/gitlab");
        });
    });

    test("uses webhookSigningToken when --signing-token is given", async () => {
        await withSecretFile("whsec_secret\n", async (secretPath) => {
            const { client, requestList } = makeClient((request) => {
                if (request.path === "/access/3") return { body: accessFixture };
                if (request.path === "/access/3/repository") return { body: [targetRepository] };
                return { status: 201, body: { id: 7, path: "group/proj", provider: "gitlab" } };
            });
            const { context, outputList } = makeContext(client, ["add"], {
                mode: "json",
                flagMap: {
                    access: "3",
                    repository: "99",
                    "model-provider": "5",
                    "model-name": "gpt-4o",
                    "secret-file": secretPath,
                    "signing-token": true,
                },
            });
            const stderrSpy = spyOn(process.stderr, "write").mockImplementation(() => true);
            try {
                await runRepoCommand(context);
            } finally {
                stderrSpy.mockRestore();
            }
            expect(requestList[2].body).toMatchObject({ webhookSigningToken: "whsec_secret" });
            expect(requestList[2].body).not.toHaveProperty("webhookSecret");
            expect(outputList.join("\n")).not.toContain("whsec_secret");
        });
    });

    test("rejects --signing-token for Forgejo without creating a repository", async () => {
        const { client, requestList } = makeClient(() => ({
            body: { ...accessFixture, provider: "forgejo" },
        }));
        const { context } = makeContext(client, ["add"], {
            mode: "json",
            flagMap: {
                access: "3",
                repository: "group/proj",
                "model-provider": "5",
                "model-name": "gpt-4o",
                "secret-stdin": true,
                "signing-token": true,
            },
        });
        await expect(runRepoCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toEqual([{ method: "GET", path: "/access/3", query: {}, body: undefined }]);
    });

    test("rejects an already connected repository before POST", async () => {
        await withSecretFile("hook-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient((request) => {
                if (request.path === "/access/3") return { body: accessFixture };
                return { body: [{ ...targetRepository, alreadyConnected: true }] };
            });
            const { context } = makeContext(client, ["add"], {
                mode: "json",
                flagMap: {
                    access: "3",
                    repository: "group/proj",
                    "model-provider": "5",
                    "model-name": "gpt-4o",
                    "secret-file": secretPath,
                },
            });
            await expect(runRepoCommand(context)).rejects.toThrow(UsageError);
            expect(requestList.map((request) => `${request.method} ${request.path}`)).toEqual([
                "GET /access/3",
                "GET /access/3/repository",
            ]);
        });
    });

    test.each(["webhook-secret", "webhook-signing-token"])("updates %s without leaking it", async (verb) => {
        await withSecretFile("hook-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient((request) =>
                request.method === "GET"
                    ? { body: [makeRepository()] }
                    : { body: { message: "Webhook credential updated" } },
            );
            const { context, outputList } = makeContext(client, [verb, "group/repo"], {
                mode: "json",
                flagMap: { "secret-file": secretPath },
            });
            await runRepoCommand(context);
            expect(requestList[1]).toEqual({
                method: "PATCH",
                path: `/repository/7/${verb}`,
                query: {},
                body: { value: "hook-secret" },
            });
            expect(outputList.join("\n")).not.toContain("hook-secret");
        });
    });

    test("requires --yes before deleting and deletes when confirmed", async () => {
        const rejected = makeClient(() => ({ body: [makeRepository()] }));
        const rejectedContext = makeContext(rejected.client, ["delete", "group/repo"], { mode: "json" }).context;
        await expect(runRepoCommand(rejectedContext)).rejects.toThrow(UsageError);
        expect(rejected.requestList).toHaveLength(0);

        const confirmed = makeClient((request) =>
            request.method === "GET" ? { body: [makeRepository()] } : { body: { message: "Repository deleted" } },
        );
        const confirmedContext = makeContext(confirmed.client, ["delete", "group/repo"], {
            mode: "json",
            flagMap: { yes: true },
        }).context;
        await runRepoCommand(confirmedContext);
        expect(confirmed.requestList.map((request) => `${request.method} ${request.path}`)).toEqual([
            "GET /repository",
            "DELETE /repository/7",
        ]);
    });

    test("refreshes the repository path", async () => {
        const { client, requestList } = makeClient((request) =>
            request.method === "GET" ? { body: [makeRepository()] } : { body: { path: "group/new-path" } },
        );
        const { context, outputList } = makeContext(client, ["refresh-path", "group/repo"], { mode: "json" });
        await runRepoCommand(context);
        expect(requestList[1]).toEqual({
            method: "POST",
            path: "/repository/7/refresh-path",
            query: {},
            body: undefined,
        });
        expect(JSON.parse(outputList.join("\n"))).toEqual({ path: "group/new-path" });
    });

    test("prints the bot username", async () => {
        const { client, requestList } = makeClient((request) =>
            request.method === "GET" && request.path === "/repository"
                ? { body: [makeRepository()] }
                : { body: { username: "proval-bot" } },
        );
        const { context, outputList } = makeContext(client, ["bot", "group/repo"], { mode: "json" });
        await runRepoCommand(context);
        expect(requestList[1]).toEqual({
            method: "GET",
            path: "/repository/7/bot-username",
            query: {},
            body: undefined,
        });
        expect(JSON.parse(outputList.join("\n"))).toEqual({ username: "proval-bot" });
    });

    test.each([
        ["autoRetry", "yes", { autoRetry: true }],
        ["prTriageEnabled", "true", { prTriageEnabled: true }],
        ["prArtifactEnabled", "false", { prArtifactEnabled: false }],
        ["issueLabelOnOpenEnabled", "on", { issueLabelOnOpenEnabled: true }],
        ["maxRetries", "2", { maxRetries: 2 }],
        ["prReviewOnClose", "continue_if_started", { prReviewOnClose: "continue_if_started" }],
        ["prAllowedTargetBranchList", "main, release,,dev", { prAllowedTargetBranchList: ["main", "release", "dev"] }],
        ["prAllowedTargetBranchList", "", { prAllowedTargetBranchList: [] }],
        ["modelProviderId", "5", { modelProviderId: 5 }],
        ["reasoningEffort", "", { reasoningEffort: null }],
        ["reasoningEffort", "high", { reasoningEffort: "high" }],
    ] as const)("sets %s with a single-field body", async (field, value, expectedBody) => {
        const { client, requestList } = makeClient((request) =>
            request.method === "GET"
                ? { body: [makeRepository()] }
                : { body: { ...makeRepository(), ...(request.body as Record<string, unknown>) } },
        );
        const { context } = makeContext(client, ["set", "group/repo", field, value], { mode: "json" });
        await runRepoCommand(context);
        expect(requestList[1]).toEqual({
            method: "PUT",
            path: "/repository/7",
            query: {},
            body: expectedBody,
        });
    });

    test.each([
        ["maxRetries", "4"],
        ["maxRetries", "0"],
        ["prReviewOnClose", "stop"],
        ["modelProviderId", "7abc"],
        ["modelProviderId", "0"],
        ["autoRetry", "maybe"],
    ] as const)("rejects invalid repo set %s=%s without a PUT", async (field, value) => {
        const { client, requestList } = makeClient(() => ({ body: [makeRepository()] }));
        const { context } = makeContext(client, ["set", "group/repo", field, value], { mode: "json" });
        await expect(runRepoCommand(context)).rejects.toThrow(UsageError);
        expect(requestList.filter((request) => request.method === "PUT")).toHaveLength(0);
    });
});
