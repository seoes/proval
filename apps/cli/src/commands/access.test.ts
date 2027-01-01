import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccessResponse } from "@proval/types";
import { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";
import { runAccessCommand } from "./access.js";
import { UsageError, type CommandContext } from "./shared.js";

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
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-access-"));
    try {
        const path = join(directory, "secret.txt");
        await writeFile(path, value, "utf8");
        return await run(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

async function withConfigFile<T>(value: string, run: (path: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-access-config-"));
    try {
        const path = join(directory, "config.json");
        await writeFile(path, value, "utf8");
        return await run(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const accessResponse = {
    id: 3,
    provider: "gitlab",
    name: "GitLab",
    baseUrl: "https://gitlab.example",
    autoCreateEnabled: true,
    defaultModelProviderId: 5,
    defaultAutoRetry: true,
    defaultMaxRetries: 2,
    defaultModelName: "gpt-4o",
    defaultLanguage: "English",
    defaultPrEnabled: true,
    defaultPrMinAccessLevel: 0,
    defaultPrInlineReview: true,
    defaultPrReviewOnPush: "on_every_push",
    defaultPrReviewOnTrigger: true,
    defaultPrReviewOnReviewer: false,
    defaultPrReviewOnClose: "continue",
    defaultPrIgnoreDraft: true,
    defaultPrReplyEnabled: true,
    defaultPrMentionOnly: false,
    defaultIssueEnabled: true,
    defaultIssueMinAccessLevel: 0,
    defaultIssueCommentOnOpenEnabled: true,
    defaultIssueLabelOnOpenEnabled: true,
    defaultIssueReplyEnabled: true,
    defaultIssueMentionOnly: false,
    hasDefaultWebhookSecret: true,
    hasDefaultWebhookSigningToken: false,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
} as unknown as AccessResponse;

function expectedAccessUpdateBody() {
    const {
        id: _id,
        createdAt: _createdAt,
        updatedAt: _updatedAt,
        hasDefaultWebhookSecret: _hasDefaultWebhookSecret,
        hasDefaultWebhookSigningToken: _hasDefaultWebhookSigningToken,
        ...rest
    } = accessResponse as unknown as Record<string, unknown>;
    return rest;
}

describe("runAccessCommand", () => {
    test.each(["table", "json", "agent"] as const)("lists access configurations in %s mode", async (mode) => {
        const { client, requestList } = makeClient(() => ({ body: [accessResponse] }));
        const { context, outputList } = makeContext(client, ["list"], { mode });
        await runAccessCommand(context);
        expect(requestList[0]).toEqual({ method: "GET", path: "/access", query: {}, body: undefined });
        if (mode === "table") {
            expect(outputList.join("\n")).toContain("GitLab");
        } else if (mode === "json") {
            expect(JSON.parse(outputList.join("\n"))).toEqual([accessResponse]);
        } else {
            expect(JSON.parse(outputList[0])).toEqual(accessResponse);
        }
    });

    test("filters the list by provider and rejects unknown providers", async () => {
        const { client, requestList } = makeClient(() => ({ body: [accessResponse] }));
        const { context } = makeContext(client, ["list"], {
            mode: "json",
            flagMap: { provider: "forgejo" },
        });
        await runAccessCommand(context);
        expect(requestList[0].query).toEqual({ provider: "forgejo" });

        const invalid = makeClient(() => ({ body: [] }));
        const invalidContext = makeContext(invalid.client, ["list"], {
            mode: "json",
            flagMap: { provider: "github" },
        }).context;
        await expect(runAccessCommand(invalidContext)).rejects.toThrow(UsageError);
        expect(invalid.requestList).toHaveLength(0);
    });

    test("shows one access configuration and rejects a malformed id", async () => {
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context, outputList } = makeContext(client, ["show", "3"], { mode: "json" });
        await runAccessCommand(context);
        expect(requestList[0]).toEqual({ method: "GET", path: "/access/3", query: {}, body: undefined });
        expect(JSON.parse(outputList.join("\n"))).toEqual(accessResponse);

        const invalid = makeClient(() => ({ body: accessResponse }));
        const invalidContext = makeContext(invalid.client, ["show", "3abc"], { mode: "json" }).context;
        await expect(runAccessCommand(invalidContext)).rejects.toThrow(UsageError);
    });

    test("lists repositories reachable through an access configuration", async () => {
        const repositoryList = [
            {
                id: 99,
                name: "proj",
                fullName: "group/proj",
                description: "desc",
                defaultBranch: "main",
                alreadyConnected: false,
            },
        ];
        const { client, requestList } = makeClient(() => ({ body: repositoryList }));
        const { context, outputList } = makeContext(client, ["repository", "3"], { mode: "json" });
        await runAccessCommand(context);
        expect(requestList[0]).toEqual({
            method: "GET",
            path: "/access/3/repository",
            query: {},
            body: undefined,
        });
        expect(JSON.parse(outputList.join("\n"))).toEqual(repositoryList);
    });

    test("adds an access configuration without leaking the token", async () => {
        await withSecretFile("glpat-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({ status: 201, body: accessResponse }));
            const { context, outputList } = makeContext(client, ["add"], {
                mode: "json",
                flagMap: {
                    provider: "gitlab",
                    name: "GitLab",
                    "base-url": "https://gitlab.example",
                    "secret-file": secretPath,
                },
            });
            await runAccessCommand(context);
            expect(requestList).toEqual([
                {
                    method: "POST",
                    path: "/access",
                    query: {},
                    body: {
                        provider: "gitlab",
                        name: "GitLab",
                        baseUrl: "https://gitlab.example",
                        accessToken: "glpat-secret",
                    },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("glpat-secret");
        });
    });

    test("tests a saved access configuration", async () => {
        const { client, requestList } = makeClient(() => ({
            body: { success: true, message: "Authorized" },
        }));
        const { context } = makeContext(client, ["test", "3"], { mode: "json" });
        await runAccessCommand(context);
        expect(requestList).toEqual([{ method: "POST", path: "/access/3/test", query: {}, body: undefined }]);
    });

    test("checks candidate credentials without saving them", async () => {
        await withSecretFile("glpat-check\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({
                body: { success: true, message: "Authorized" },
            }));
            const { context, outputList } = makeContext(client, ["check"], {
                mode: "json",
                flagMap: {
                    provider: "forgejo",
                    "base-url": "https://forgejo.example",
                    "secret-file": secretPath,
                },
            });
            await runAccessCommand(context);
            expect(requestList).toEqual([
                {
                    method: "POST",
                    path: "/access/test",
                    query: {},
                    body: {
                        provider: "forgejo",
                        baseUrl: "https://forgejo.example",
                        accessToken: "glpat-check",
                    },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("glpat-check");
        });
    });

    test("replaces an access token without leaking it", async () => {
        await withSecretFile("glpat-new\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({
                body: { message: "Access token updated" },
            }));
            const { context, outputList } = makeContext(client, ["token", "3"], {
                mode: "json",
                flagMap: { "secret-file": secretPath },
            });
            await runAccessCommand(context);
            expect(requestList).toEqual([
                {
                    method: "PATCH",
                    path: "/access/3/access-token",
                    query: {},
                    body: { value: "glpat-new" },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("glpat-new");
        });
    });

    test.each(["name", "baseUrl"] as const)("updates %s while preserving auto create defaults", async (field) => {
        const nextValue = field === "name" ? "Renamed" : "https://new.example";
        const { client, requestList } = makeClient((request) => ({
            body: request.method === "GET" ? accessResponse : { ...accessResponse, [field]: nextValue },
        }));
        const { context } = makeContext(client, ["set", "3", field, nextValue], { mode: "json" });
        await runAccessCommand(context);
        expect(requestList[0].method).toBe("GET");
        expect(requestList[1]).toEqual({
            method: "PUT",
            path: "/access/3",
            query: {},
            body: { ...expectedAccessUpdateBody(), [field]: nextValue },
        });
        expect(requestList[1].body).not.toHaveProperty("id");
        expect(requestList[1].body).not.toHaveProperty("createdAt");
        expect(requestList[1].body).not.toHaveProperty("updatedAt");
        expect(requestList[1].body).not.toHaveProperty("hasDefaultWebhookSecret");
        expect(requestList[1].body).not.toHaveProperty("hasDefaultWebhookSigningToken");
    });

    test("enables auto create from default-only config and protects secrets", async () => {
        const config = JSON.stringify({
            defaultModelName: "new-model",
            defaultWebhookSecret: "default-secret-value",
        });
        const { client, requestList } = makeClient((request) => ({
            body:
                request.method === "GET"
                    ? accessResponse
                    : { ...accessResponse, autoCreateEnabled: true, defaultModelName: "new-model" },
        }));
        const { context, outputList } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config },
        });
        await runAccessCommand(context);
        expect(requestList[0]).toEqual({ method: "GET", path: "/access/3", query: {}, body: undefined });
        expect(requestList[1].method).toBe("PUT");
        expect(requestList[1].path).toBe("/access/3");
        expect(requestList[1].body).toMatchObject({
            ...expectedAccessUpdateBody(),
            defaultModelName: "new-model",
            defaultWebhookSecret: "default-secret-value",
            autoCreateEnabled: true,
        });
        expect(outputList.join("\n")).not.toContain("default-secret-value");
    });

    test("rejects unknown auto create config keys without a request", async () => {
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify({ name: "not allowed" }) },
        });
        await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);

        const invalidJson = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: "{" },
        }).context;
        await expect(runAccessCommand(invalidJson)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);

        const inheritedKey = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify({ constructor: { polluted: true } }) },
        }).context;
        await expect(runAccessCommand(inheritedKey)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test.each([
        ["defaultAutoRetry", "false"],
        ["defaultPrEnabled", 0],
        ["defaultIssueMentionOnly", null],
        ["defaultMaxRetries", 4],
        ["defaultMaxRetries", "2"],
        ["defaultPrMinAccessLevel", 6],
        ["defaultIssueMinAccessLevel", 1.5],
        ["defaultPrReviewOnPush", "always"],
        ["defaultPrReviewOnClose", "stop"],
        ["defaultModelProviderId", 0],
        ["defaultModelProviderId", 1.5],
        ["defaultModelProviderId", "5"],
        ["defaultModelName", "   "],
        ["defaultLanguage", ""],
        ["defaultWebhookSecret", " "],
        ["defaultWebhookSigningToken", "not-whsec"],
    ] as const)("rejects invalid auto create config value for %s", async (field, value) => {
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify({ [field]: value }) },
        });
        await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test("rejects null for every auto create config field without a request", async () => {
        const fieldList = [
            "defaultWebhookSecret",
            "defaultWebhookSigningToken",
            "defaultModelProviderId",
            "defaultAutoRetry",
            "defaultMaxRetries",
            "defaultModelName",
            "defaultLanguage",
            "defaultPrEnabled",
            "defaultPrMinAccessLevel",
            "defaultPrInlineReview",
            "defaultPrReviewOnPush",
            "defaultPrReviewOnTrigger",
            "defaultPrReviewOnReviewer",
            "defaultPrReviewOnClose",
            "defaultPrIgnoreDraft",
            "defaultPrReplyEnabled",
            "defaultPrMentionOnly",
            "defaultIssueEnabled",
            "defaultIssueMinAccessLevel",
            "defaultIssueCommentOnOpenEnabled",
            "defaultIssueLabelOnOpenEnabled",
            "defaultIssueReplyEnabled",
            "defaultIssueMentionOnly",
        ];
        for (const field of fieldList) {
            const { client, requestList } = makeClient(() => ({ body: accessResponse }));
            const { context } = makeContext(client, ["auto-create", "enable", "3"], {
                mode: "json",
                flagMap: { config: JSON.stringify({ [field]: null }) },
            });
            await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
            expect(requestList).toHaveLength(0);
        }
    });

    test("does not echo an invalid signing token value in the error message", async () => {
        const secretValue = "secret-token-value-that-must-not-appear";
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify({ defaultWebhookSigningToken: secretValue }) },
        });
        try {
            await runAccessCommand(context);
            throw new Error("expected UsageError");
        } catch (error) {
            expect(error).toBeInstanceOf(UsageError);
            expect((error as Error).message).toContain("defaultWebhookSigningToken");
            expect((error as Error).message).not.toContain(secretValue);
        }
        expect(requestList).toHaveLength(0);
    });

    test("sends every valid auto create config field with its original JSON type", async () => {
        const validConfig = {
            defaultWebhookSecret: "webhook-secret",
            defaultWebhookSigningToken: "whsec_valid",
            defaultModelProviderId: 5,
            defaultAutoRetry: true,
            defaultMaxRetries: 3,
            defaultModelName: "gpt-4o",
            defaultLanguage: "English",
            defaultPrEnabled: false,
            defaultPrMinAccessLevel: 5,
            defaultPrInlineReview: false,
            defaultPrReviewOnPush: "on_first_push",
            defaultPrReviewOnTrigger: false,
            defaultPrReviewOnReviewer: true,
            defaultPrReviewOnClose: "cancel",
            defaultPrIgnoreDraft: false,
            defaultPrReplyEnabled: false,
            defaultPrMentionOnly: true,
            defaultIssueEnabled: false,
            defaultIssueMinAccessLevel: 4,
            defaultIssueCommentOnOpenEnabled: false,
            defaultIssueLabelOnOpenEnabled: false,
            defaultIssueReplyEnabled: false,
            defaultIssueMentionOnly: true,
        };
        const { client, requestList } = makeClient((request) => ({
            body:
                request.method === "GET"
                    ? accessResponse
                    : { ...accessResponse, ...validConfig, autoCreateEnabled: true },
        }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify(validConfig) },
        });
        await runAccessCommand(context);
        expect(requestList[1]).toEqual({
            method: "PUT",
            path: "/access/3",
            query: {},
            body: { ...expectedAccessUpdateBody(), ...validConfig, autoCreateEnabled: true },
        });
    });

    test("reads auto create config from --config-file", async () => {
        const config = { defaultAutoRetry: false, defaultMaxRetries: 3 };
        await withConfigFile(JSON.stringify(config), async (configPath) => {
            const { client, requestList } = makeClient((request) => ({
                body:
                    request.method === "GET"
                        ? accessResponse
                        : { ...accessResponse, ...config, autoCreateEnabled: true },
            }));
            const { context } = makeContext(client, ["auto-create", "enable", "3"], {
                mode: "json",
                flagMap: { "config-file": configPath },
            });
            await runAccessCommand(context);
            expect(requestList[1].body).toMatchObject({ ...config, autoCreateEnabled: true });
        });
    });

    test("rejects invalid values read from --config-file without a request", async () => {
        await withConfigFile(JSON.stringify({ defaultAutoRetry: "false" }), async (configPath) => {
            const { client, requestList } = makeClient(() => ({ body: accessResponse }));
            const { context } = makeContext(client, ["auto-create", "enable", "3"], {
                mode: "json",
                flagMap: { "config-file": configPath },
            });
            await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
            expect(requestList).toHaveLength(0);
        });
    });

    test.each([
        [{ config: JSON.stringify({ defaultAutoRetry: true }), "config-file": "/tmp/config.json" }],
        [{}],
        [{ "config-file": true }],
        [{ config: true }],
    ] as const)("requires one usable config source", async (flagMap) => {
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], { mode: "json", flagMap });
        await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test("rejects invalid JSON from --config-file without a request", async () => {
        await withConfigFile("{", async (configPath) => {
            const { client, requestList } = makeClient(() => ({ body: accessResponse }));
            const { context } = makeContext(client, ["auto-create", "enable", "3"], {
                mode: "json",
                flagMap: { "config-file": configPath },
            });
            await expect(runAccessCommand(context)).rejects.toThrow(UsageError);
            expect(requestList).toHaveLength(0);
        });
    });

    test("lists every missing default at once and does not update", async () => {
        const freshAccess = Object.fromEntries(
            Object.entries(accessResponse).map(([key, value]) => [key, key.startsWith("default") ? null : value]),
        );
        const { client, requestList } = makeClient(() => ({
            body: { ...freshAccess, hasDefaultWebhookSecret: false, hasDefaultWebhookSigningToken: false },
        }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { config: JSON.stringify({ defaultModelName: "model" }) },
        });
        const error = await runAccessCommand(context).catch((cause: unknown) => cause);
        expect(error).toBeInstanceOf(UsageError);
        for (const key of ["defaultWebhookSecret", "defaultModelProviderId", "defaultIssueMentionOnly"]) {
            expect((error as Error).message).toContain(key);
        }
        expect((error as Error).message).not.toContain("defaultModelName");
        expect(requestList.map((request) => request.method)).toEqual(["GET"]);
    });

    test("reports why --config-file could not be read", async () => {
        const { client, requestList } = makeClient(() => ({ body: accessResponse }));
        const { context } = makeContext(client, ["auto-create", "enable", "3"], {
            mode: "json",
            flagMap: { "config-file": "/nonexistent/proval-config.json" },
        });
        const error = await runAccessCommand(context).catch((cause: unknown) => cause);
        expect(error).toBeInstanceOf(UsageError);
        expect((error as Error).message).toContain("ENOENT");
        expect(requestList).toHaveLength(0);
    });

    test("requires --yes before disabling auto create and clears it in the update", async () => {
        const rejected = makeClient(() => ({ body: accessResponse }));
        const rejectedContext = makeContext(rejected.client, ["auto-create", "disable", "3"], {
            mode: "json",
        }).context;
        await expect(runAccessCommand(rejectedContext)).rejects.toThrow(UsageError);
        expect(rejected.requestList).toHaveLength(0);

        const confirmed = makeClient((request) => ({
            body: request.method === "GET" ? accessResponse : { ...accessResponse, autoCreateEnabled: false },
        }));
        const confirmedContext = makeContext(confirmed.client, ["auto-create", "disable", "3"], {
            mode: "json",
            flagMap: { yes: true },
        }).context;
        await runAccessCommand(confirmedContext);
        expect(confirmed.requestList[1].method).toBe("PUT");
        expect(confirmed.requestList[1].body).toMatchObject({
            name: "GitLab",
            baseUrl: "https://gitlab.example",
            autoCreateEnabled: false,
        });
    });

    test("requires --yes before deleting", async () => {
        const rejected = makeClient(() => ({ body: { message: "Access configuration deleted" } }));
        const rejectedContext = makeContext(rejected.client, ["delete", "3"], { mode: "json" }).context;
        await expect(runAccessCommand(rejectedContext)).rejects.toThrow(UsageError);
        expect(rejected.requestList).toHaveLength(0);

        const confirmed = makeClient(() => ({ body: { message: "Access configuration deleted" } }));
        const confirmedContext = makeContext(confirmed.client, ["delete", "3"], {
            mode: "json",
            flagMap: { yes: true },
        }).context;
        await runAccessCommand(confirmedContext);
        expect(confirmed.requestList).toEqual([{ method: "DELETE", path: "/access/3", query: {}, body: undefined }]);
    });
});
