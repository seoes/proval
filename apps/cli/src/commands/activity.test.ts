import { describe, expect, test } from "bun:test";
import { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";
import { runActivityCommand } from "./activity.js";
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

const activityRow = {
    id: 11,
    repositoryPath: "group/repo",
    type: "pr_review",
    status: "started",
    targetIid: 4,
    inputToken: 1500,
    outputToken: 200,
    createdAt: "2026-01-01T00:00:00.000Z",
    completedAt: null,
};

const activityPage = { itemList: [activityRow], page: 2, limit: 5, total: 1 };

const summaryResponse = {
    range: "7d",
    stats: { totalActivity: 3, errors: 1, prReviews: 2, prReplies: 1, issueReplies: 0 },
    recent: [],
    tokenSeries: [],
    tokensByModel: [],
    tokensByRepository: [],
    inProgress: [],
};

const artifactList = [
    { id: 1, name: "plan", body: "<h1>Plan</h1>", createdAt: "2026-01-01T00:00:00.000Z" },
    { id: 2, name: "report", body: "<h1>Report</h1>", createdAt: "2026-01-02T00:00:00.000Z" },
];

describe("runActivityCommand", () => {
    test("forwards every list filter and accepts comma separated enums", async () => {
        const { client, requestList } = makeClient(() => ({ body: activityPage }));
        const { context, outputList } = makeContext(client, ["list"], {
            mode: "json",
            flagMap: {
                status: "started,queued",
                type: "pr_review,issue_reply",
                repo: "7",
                from: "2026-01-01",
                to: "2026-01-02",
                page: "2",
                limit: "5",
            },
        });
        await runActivityCommand(context);
        expect(requestList).toEqual([
            {
                method: "GET",
                path: "/activity",
                query: {
                    status: "started,queued",
                    type: "pr_review,issue_reply",
                    repository: "7",
                    from: "2026-01-01",
                    to: "2026-01-02",
                    page: "2",
                    limit: "5",
                },
                body: undefined,
            },
        ]);
        expect(JSON.parse(outputList.join("\n"))).toEqual(activityPage.itemList);
    });

    test("resolves a repository path for list filters", async () => {
        const { client, requestList } = makeClient((request) =>
            request.path === "/repository"
                ? { body: [{ id: 7, path: "group/repo", prReviewOnReviewer: false }] }
                : { body: activityPage },
        );
        const { context } = makeContext(client, ["list"], {
            mode: "json",
            flagMap: { repo: "group/repo" },
        });
        await runActivityCommand(context);
        expect(requestList[0].path).toBe("/repository");
        expect(requestList[1].query.repository).toBe("7");
    });

    test.each([
        ["status", "bogus"],
        ["type", "bogus"],
        ["from", "2026-02-31"],
        ["to", "not-a-date"],
        ["page", "0"],
        ["limit", "7abc"],
    ] as const)("rejects invalid %s filter before making a request", async (flag, value) => {
        const { client, requestList } = makeClient(() => ({ body: activityPage }));
        const { context } = makeContext(client, ["list"], {
            mode: "json",
            flagMap: { [flag]: value },
        });
        await expect(runActivityCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test.each(["table", "json", "agent"] as const)("renders list output in %s mode", async (mode) => {
        const { client } = makeClient(() => ({ body: activityPage }));
        const { context, outputList } = makeContext(client, ["list"], { mode });
        await runActivityCommand(context);
        if (mode === "table") {
            expect(outputList.join("\n")).toContain("group/repo");
        } else if (mode === "json") {
            expect(JSON.parse(outputList.join("\n"))).toEqual([activityRow]);
        } else {
            expect(JSON.parse(outputList[0])).toEqual(activityRow);
        }
    });

    test("prints summary stats in table mode and the full response in json and agent modes", async () => {
        const table = makeClient(() => ({ body: summaryResponse }));
        const tableContext = makeContext(table.client, ["summary"], {
            mode: "table",
            flagMap: { range: "7d", repo: "7" },
        });
        await runActivityCommand(tableContext.context);
        expect(table.requestList[0]).toEqual({
            method: "GET",
            path: "/activity/summary",
            query: { range: "7d", repository: "7" },
            body: undefined,
        });
        const tableOutput = tableContext.outputList.join("\n");
        expect(tableOutput).toContain("range: 7d");
        expect(tableOutput).toContain("totalActivity: 3");

        for (const mode of ["json", "agent"] as const) {
            const full = makeClient(() => ({ body: summaryResponse }));
            const fullContext = makeContext(full.client, ["summary"], { mode });
            await runActivityCommand(fullContext.context);
            expect(JSON.parse(fullContext.outputList.join("\n"))).toEqual(summaryResponse);
        }

        const invalid = makeClient(() => ({ body: summaryResponse }));
        const invalidContext = makeContext(invalid.client, ["summary"], {
            mode: "json",
            flagMap: { range: "all" },
        }).context;
        await expect(runActivityCommand(invalidContext)).rejects.toThrow(UsageError);
        expect(invalid.requestList).toHaveLength(0);
    });

    test("gets activity status", async () => {
        const statusResponse = {
            status: "started",
            startedAt: "2026-01-01T00:00:00.000Z",
            completedAt: null,
            errorMessage: null,
            inputToken: 10,
            cachedInputToken: 0,
            outputToken: 5,
            approvalStatus: null,
        };
        const { client, requestList } = makeClient(() => ({ body: statusResponse }));
        const { context, outputList } = makeContext(client, ["status", "11"], { mode: "json" });
        await runActivityCommand(context);
        expect(requestList[0]).toEqual({
            method: "GET",
            path: "/activity/11/status",
            query: {},
            body: undefined,
        });
        expect(JSON.parse(outputList.join("\n"))).toEqual(statusResponse);
    });

    test("lists artifacts and prints the selected artifact body", async () => {
        const tableList = makeClient(() => ({ body: artifactList }));
        const tableContext = makeContext(tableList.client, ["artifact", "11"], { mode: "table" });
        await runActivityCommand(tableContext.context);
        expect(tableList.requestList[0].path).toBe("/activity/11/artifact");
        expect(tableContext.outputList.join("\n")).toContain("report");
        expect(tableContext.outputList.join("\n")).not.toContain("<h1>Report</h1>");

        const jsonList = makeClient(() => ({ body: artifactList }));
        const jsonContext = makeContext(jsonList.client, ["artifact", "11"], { mode: "json" });
        await runActivityCommand(jsonContext.context);
        expect(JSON.parse(jsonContext.outputList.join("\n"))).toEqual(artifactList);

        const body = makeClient(() => ({ body: artifactList }));
        const bodyContext = makeContext(body.client, ["artifact", "11"], {
            mode: "table",
            flagMap: { name: "report" },
        });
        await runActivityCommand(bodyContext.context);
        expect(bodyContext.outputList.join("\n")).toBe("<h1>Report</h1>");

        const selectedJson = makeClient(() => ({ body: artifactList }));
        const selectedJsonContext = makeContext(selectedJson.client, ["artifact", "11"], {
            mode: "json",
            flagMap: { name: "report" },
        });
        await runActivityCommand(selectedJsonContext.context);
        expect(JSON.parse(selectedJsonContext.outputList.join("\n"))).toEqual(artifactList[1]);

        const missing = makeClient(() => ({ body: artifactList }));
        const missingContext = makeContext(missing.client, ["artifact", "11"], {
            mode: "json",
            flagMap: { name: "missing" },
        }).context;
        await expect(runActivityCommand(missingContext)).rejects.toThrow(UsageError);
    });

    test.each(["table", "agent"] as const)("follows logs in %s mode without duplicates", async (mode) => {
        const entryList = [
            { type: "common", timestamp: "2026-01-01T00:00:00.000Z", level: "info", label: "a", message: "one" },
            { type: "common", timestamp: "2026-01-01T00:00:01.000Z", level: "info", label: "b", message: "two" },
        ];
        const lastEntry = {
            type: "common",
            timestamp: "2026-01-01T00:00:02.000Z",
            level: "info",
            label: "c",
            message: "three",
        };
        const { client, requestList } = makeClient((request) =>
            request.query.from === "0"
                ? { body: { status: "started", logVersion: "1", from: 0, entryList } }
                : { body: { status: "completed", logVersion: "1", from: 2, entryList: [lastEntry] } },
        );
        const { context, outputList } = makeContext(client, ["log", "11"], {
            mode,
            flagMap: { follow: true },
        });
        const waitList: number[] = [];
        await runActivityCommand(context, async (milliseconds) => {
            waitList.push(milliseconds);
        });
        expect(requestList.map((request) => request.query.from)).toEqual(["0", "2"]);
        expect(waitList).toEqual([2000]);
        expect(outputList).toHaveLength(3);
        expect(outputList.map((line) => JSON.parse(line).label)).toEqual(["a", "b", "c"]);
    });

    test("rejects --follow with --json before making a request", async () => {
        const { client, requestList } = makeClient(() => ({ body: { status: "completed", entryList: [] } }));
        const { context } = makeContext(client, ["log", "11"], {
            mode: "json",
            flagMap: { follow: true, json: true },
        });
        await expect(runActivityCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test("retries an activity with a model override and null effort by default", async () => {
        const { client, requestList } = makeClient(() => ({
            status: 202,
            body: { message: "Retry started" },
        }));
        const { context, outputList } = makeContext(client, ["retry", "11"], {
            mode: "json",
            flagMap: { "model-provider": "5", "model-name": "gpt-4o" },
        });
        await runActivityCommand(context);
        expect(requestList).toEqual([
            {
                method: "POST",
                path: "/activity/11/retry",
                query: {},
                body: { model: { modelProviderId: 5, modelName: "gpt-4o", reasoningEffort: null } },
            },
        ]);
        expect(JSON.parse(outputList.join("\n"))).toEqual({ id: 11, status: "retried" });
    });

    test("retries with reasoning effort and delete comment when confirmed", async () => {
        const { client, requestList } = makeClient(() => ({
            status: 202,
            body: { message: "Retry started" },
        }));
        const { context } = makeContext(client, ["retry", "11"], {
            mode: "json",
            flagMap: {
                "model-provider": "5",
                "model-name": "gpt-4o",
                "reasoning-effort": "high",
                "delete-comment": true,
                yes: true,
            },
        });
        await runActivityCommand(context);
        expect(requestList[0].body).toEqual({
            model: { modelProviderId: 5, modelName: "gpt-4o", reasoningEffort: "high" },
            deleteComment: true,
        });
    });

    test.each([
        [{ "model-provider": "5" }],
        [{ "model-name": "gpt-4o" }],
        [{ "reasoning-effort": "high" }],
        [{ "delete-comment": true }],
    ])("rejects invalid retry flags without a request: %p", async (flagMap) => {
        const { client, requestList } = makeClient(() => ({ body: { message: "Retry started" } }));
        const { context } = makeContext(client, ["retry", "11"], { mode: "json", flagMap });
        await expect(runActivityCommand(context)).rejects.toThrow(UsageError);
        expect(requestList).toHaveLength(0);
    });

    test("sends no body when retrying without options", async () => {
        const { client, requestList } = makeClient(() => ({
            status: 202,
            body: { message: "Retry started" },
        }));
        const { context } = makeContext(client, ["retry", "11"], { mode: "json" });
        await runActivityCommand(context);
        expect(requestList[0].body).toBeUndefined();
    });
});
