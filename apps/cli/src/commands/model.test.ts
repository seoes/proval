import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelProviderResponse } from "@proval/types";
import { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";
import { runModelCommand } from "./model.js";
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
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-model-"));
    try {
        const path = join(directory, "secret.txt");
        await writeFile(path, value, "utf8");
        return await run(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const providerResponse = {
    id: 7,
    provider: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    timeoutSecond: 600,
    requestConcurrency: null,
    activityConcurrency: null,
    reviewUnitCap: null,
    earlyLimitFiveHourPercent: null,
    earlyLimitWeeklyPercent: null,
    earlyLimitMonthlyPercent: null,
    authMethod: "api_key",
    oauthStatus: null,
    rateLimitResetAt: null,
    rateLimitDescription: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
} as unknown as ModelProviderResponse;

describe("runModelCommand", () => {
    test.each(["table", "json", "agent"] as const)("lists providers in %s mode", async (mode) => {
        const { client } = makeClient(() => ({ body: [providerResponse] }));
        const { context, outputList } = makeContext(client, ["list"], { mode });
        await runModelCommand(context);
        if (mode === "table") {
            expect(outputList.join("\n")).toContain("OpenAI");
        } else if (mode === "json") {
            expect(JSON.parse(outputList.join("\n"))).toEqual([providerResponse]);
        } else {
            expect(JSON.parse(outputList[0])).toEqual(providerResponse);
        }
    });

    test("shows one provider and rejects a malformed id", async () => {
        const { client, requestList } = makeClient(() => ({ body: providerResponse }));
        const { context, outputList } = makeContext(client, ["show", "7"], { mode: "json" });
        await runModelCommand(context);
        expect(requestList).toEqual([{ method: "GET", path: "/model-provider/7", query: {}, body: undefined }]);
        expect(JSON.parse(outputList.join("\n"))).toEqual(providerResponse);

        const invalid = makeClient(() => ({ body: providerResponse }));
        const invalidContext = makeContext(invalid.client, ["show", "7abc"], { mode: "json" }).context;
        await expect(runModelCommand(invalidContext)).rejects.toThrow(UsageError);
        expect(invalid.requestList).toHaveLength(0);
    });

    test("lists available models and explains an unavailable source", async () => {
        const available = makeClient(() => ({
            body: { models: [{ id: "gpt-4o" }, { id: "gpt-4.1" }], source: "openai_compatible" },
        }));
        const availableRun = makeContext(available.client, ["available", "7"], { mode: "json" });
        await runModelCommand(availableRun.context);
        expect(available.requestList[0].path).toBe("/model-provider/7/model");
        expect(JSON.parse(availableRun.outputList.join("\n"))).toEqual([{ id: "gpt-4o" }, { id: "gpt-4.1" }]);

        const unavailable = makeClient(() => ({ body: { models: [], source: "unavailable" } }));
        const unavailableRun = makeContext(unavailable.client, ["available", "7"], { mode: "json" });
        const stderrList: string[] = [];
        const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
            stderrList.push(String(chunk));
            return true;
        });
        try {
            await runModelCommand(unavailableRun.context);
        } finally {
            stderrSpy.mockRestore();
        }
        expect(JSON.parse(unavailableRun.outputList.join("\n"))).toEqual([]);
        expect(stderrList.join("")).toContain("unavailable");
    });

    test.each(["json", "agent"] as const)("looks up a catalog model by query in %s mode", async (mode) => {
        const catalogModel = {
            id: "gpt-4o",
            name: "GPT-4o",
            cost: { input: 1, output: 2, cachedInput: 0.5 },
            limit: { context: 128000, output: 4096 },
            reasoningEffort: ["high"],
        };
        const { client, requestList } = makeClient(() => ({ body: catalogModel }));
        const { context, outputList } = makeContext(client, ["catalog", "gpt-4o"], { mode });
        await runModelCommand(context);
        expect(requestList[0]).toEqual({
            method: "GET",
            path: "/catalog/model",
            query: { id: "gpt-4o" },
            body: undefined,
        });
        expect(JSON.parse(outputList.join("\n"))).toEqual(catalogModel);
    });

    test("renders catalog cost and limit fields in table mode", async () => {
        const { client, requestList } = makeClient(() => ({
            body: {
                id: "gpt-4o",
                name: "GPT-4o",
                cost: { input: 1, output: 2, cachedInput: 0.5 },
                limit: { context: 128000, output: 4096 },
                reasoningEffort: ["high"],
            },
        }));
        const { context, outputList } = makeContext(client, ["catalog", "gpt-4o"], { mode: "table" });
        await runModelCommand(context);
        expect(requestList[0].path).toBe("/catalog/model");
        const output = outputList.join("\n");
        expect(output).toContain("cost.input: 1");
        expect(output).toContain("cost.output: 2");
        expect(output).toContain("cost.cachedInput: 0.5");
        expect(output).toContain("limit.context: 128000");
        expect(output).toContain("limit.output: 4096");
        expect(output).not.toContain("[object Object]");
    });

    test("adds a provider without leaking the secret", async () => {
        await withSecretFile("sk-secret-value\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({ status: 201, body: providerResponse }));
            const { context, outputList } = makeContext(client, ["add"], {
                mode: "json",
                flagMap: {
                    provider: "openai",
                    label: "My OpenAI",
                    "base-url": "https://api.openai.com/v1",
                    "secret-file": secretPath,
                },
            });
            await runModelCommand(context);
            expect(requestList).toEqual([
                {
                    method: "POST",
                    path: "/model-provider",
                    query: {},
                    body: {
                        provider: "openai",
                        label: "My OpenAI",
                        baseUrl: "https://api.openai.com/v1",
                        apiKey: "sk-secret-value",
                    },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("sk-secret-value");
        });
    });

    test.each([
        ["provider", "anthropic", { provider: "anthropic" }],
        ["label", "New label", { label: "New label" }],
        ["baseUrl", "https://x.example", { baseUrl: "https://x.example" }],
        ["timeoutSecond", "600", { timeoutSecond: 600 }],
        ["requestConcurrency", "none", { requestConcurrency: null }],
        ["activityConcurrency", "4", { activityConcurrency: 4 }],
        ["reviewUnitCap", "none", { reviewUnitCap: null }],
        ["earlyLimitFiveHourPercent", "50", { earlyLimitFiveHourPercent: 50 }],
        ["earlyLimitWeeklyPercent", "none", { earlyLimitWeeklyPercent: null }],
        ["earlyLimitMonthlyPercent", "100", { earlyLimitMonthlyPercent: 100 }],
    ] as const)("sets %s", async (field, value, expectedBody) => {
        const { client, requestList } = makeClient((request) => ({
            body: { ...providerResponse, ...(request.body as Record<string, unknown>) },
        }));
        const { context } = makeContext(client, ["set", "7", field, value], { mode: "json" });
        await runModelCommand(context);
        expect(requestList).toEqual([{ method: "PUT", path: "/model-provider/7", query: {}, body: expectedBody }]);
    });

    test.each([
        ["timeoutSecond", "9"],
        ["timeoutSecond", "7201"],
        ["earlyLimitFiveHourPercent", "0"],
        ["earlyLimitFiveHourPercent", "101"],
        ["requestConcurrency", "0"],
        ["unknown", "1"],
    ] as const)("rejects invalid set %s=%s", async (field, value) => {
        const { client, requestList } = makeClient(() => ({ body: providerResponse }));
        const { context } = makeContext(client, ["set", "7", field, value], { mode: "json" });
        await expect(runModelCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test("updates the api key without leaking it", async () => {
        await withSecretFile("sk-new-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({ body: { message: "API key updated" } }));
            const { context, outputList } = makeContext(client, ["api-key", "7"], {
                mode: "json",
                flagMap: { "secret-file": secretPath },
            });
            await runModelCommand(context);
            expect(requestList).toEqual([
                {
                    method: "PATCH",
                    path: "/model-provider/7/api-key",
                    query: {},
                    body: { value: "sk-new-secret" },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("sk-new-secret");
        });
    });

    test("verifies a saved provider", async () => {
        const { client, requestList } = makeClient(() => ({
            body: { success: true, message: "Connection successful" },
        }));
        const { context } = makeContext(client, ["verify", "7"], {
            mode: "json",
            flagMap: { "model-name": "gpt-4o" },
        });
        await runModelCommand(context);
        expect(requestList).toEqual([
            {
                method: "POST",
                path: "/model-provider/7/verify",
                query: {},
                body: { modelName: "gpt-4o" },
            },
        ]);
    });

    test("checks credentials without saving them and does not leak the secret", async () => {
        await withSecretFile("sk-check-secret\n", async (secretPath) => {
            const { client, requestList } = makeClient(() => ({
                body: { success: true, message: "Connection successful" },
            }));
            const { context, outputList } = makeContext(client, ["check"], {
                mode: "json",
                flagMap: {
                    provider: "openai_responses",
                    "base-url": "https://api.example/v1",
                    "model-name": "gpt-5",
                    "secret-file": secretPath,
                },
            });
            await runModelCommand(context);
            expect(requestList).toEqual([
                {
                    method: "POST",
                    path: "/model-provider/verify",
                    query: {},
                    body: {
                        provider: "openai_responses",
                        baseUrl: "https://api.example/v1",
                        modelName: "gpt-5",
                        apiKey: "sk-check-secret",
                    },
                },
            ]);
            expect(outputList.join("\n")).not.toContain("sk-check-secret");
        });
    });

    test("resets the rate limit", async () => {
        const { client, requestList } = makeClient(() => ({ body: { message: "Quota reset" } }));
        const { context } = makeContext(client, ["reset-limit", "7"], { mode: "json" });
        await runModelCommand(context);
        expect(requestList).toEqual([
            { method: "POST", path: "/model-provider/7/rate-limit/reset", query: {}, body: undefined },
        ]);
    });

    test("requires --yes before deleting", async () => {
        const rejected = makeClient(() => ({ body: { message: "Model provider deleted" } }));
        const rejectedContext = makeContext(rejected.client, ["delete", "7"], { mode: "json" }).context;
        await expect(runModelCommand(rejectedContext)).rejects.toThrow(UsageError);
        expect(rejected.requestList).toHaveLength(0);

        const confirmed = makeClient(() => ({ body: { message: "Model provider deleted" } }));
        const confirmedContext = makeContext(confirmed.client, ["delete", "7"], {
            mode: "json",
            flagMap: { yes: true },
        }).context;
        await runModelCommand(confirmedContext);
        expect(confirmed.requestList).toEqual([
            { method: "DELETE", path: "/model-provider/7", query: {}, body: undefined },
        ]);
    });
});
