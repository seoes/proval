import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { USER_PROMPT_MAX_LENGTH } from "@proval/types";
import { ApiClient } from "../client.js";
import type { OutputMode } from "../output.js";
import { runSettingsCommand } from "./settings.js";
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

async function withFile<T>(value: string, run: (path: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-settings-"));
    try {
        const path = join(directory, "prompt.txt");
        await writeFile(path, value, "utf8");
        return await run(path);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

const settingsResponse = {
    isAuthEnabled: true,
    isRegistrationEnabled: false,
    isRerunInterruptedActivity: false,
    isWaitForRunningActivityOnShutdown: false,
    userPrompt: "Be concise.",
    oidcIssuer: null,
    oidcClientId: null,
    hasOidcClientSecret: false,
    oidcScopes: "openid email profile",
    isSsoRequired: false,
    isSsoRegistrationEnabled: false,
};

describe("runSettingsCommand prompt", () => {
    test.each(["table", "json", "agent"] as const)("reads the prompt in %s mode", async (mode) => {
        const { client, requestList } = makeClient(() => ({ body: settingsResponse }));
        const { context, outputList } = makeContext(client, ["prompt", "get"], { mode });
        await runSettingsCommand(context);
        expect(requestList).toEqual([{ method: "GET", path: "/settings", query: {}, body: undefined }]);
        if (mode === "table") {
            expect(outputList.join("\n")).toContain("userPrompt: Be concise.");
        } else {
            expect(JSON.parse(outputList.join("\n"))).toEqual({ userPrompt: "Be concise." });
        }
    });

    test("sets the prompt from a file", async () => {
        await withFile("  New prompt\n", async (path) => {
            const { client, requestList } = makeClient((request) => ({
                body: { ...settingsResponse, userPrompt: (request.body as { userPrompt: string | null }).userPrompt },
            }));
            const { context, outputList } = makeContext(client, ["prompt", "set"], {
                mode: "json",
                flagMap: { file: path },
            });
            await runSettingsCommand(context);
            expect(requestList).toEqual([
                {
                    method: "PUT",
                    path: "/settings/user-prompt",
                    query: {},
                    body: { userPrompt: "New prompt" },
                },
            ]);
            expect(JSON.parse(outputList.join("\n"))).toEqual({ userPrompt: "New prompt" });
        });
    });

    test("rejects an empty or unreadable prompt file without a request", async () => {
        await withFile(" \n", async (path) => {
            for (const [file, message] of [
                [path, "prompt clear --yes"],
                ["/nonexistent/proval-prompt.txt", "ENOENT"],
            ]) {
                const { client, requestList } = makeClient(() => ({ body: settingsResponse }));
                const { context } = makeContext(client, ["prompt", "set"], { mode: "json", flagMap: { file } });
                const error = await runSettingsCommand(context).catch((cause: unknown) => cause);
                expect(error).toBeInstanceOf(UsageError);
                expect((error as Error).message).toContain(message);
                expect(requestList).toHaveLength(0);
            }
        });
    });

    test("rejects a missing or oversized prompt file without a request", async () => {
        const missing = makeClient(() => ({ body: settingsResponse }));
        const missingContext = makeContext(missing.client, ["prompt", "set"], { mode: "json" }).context;
        await expect(runSettingsCommand(missingContext)).rejects.toThrow(UsageError);
        expect(missing.requestList).toHaveLength(0);

        await withFile("a".repeat(USER_PROMPT_MAX_LENGTH + 1), async (path) => {
            const tooLong = makeClient(() => ({ body: settingsResponse }));
            const tooLongContext = makeContext(tooLong.client, ["prompt", "set"], {
                mode: "json",
                flagMap: { file: path },
            }).context;
            await expect(runSettingsCommand(tooLongContext)).rejects.toThrow(UsageError);
            expect(tooLong.requestList).toHaveLength(0);
        });
    });

    test("requires --yes before clearing and sends null when confirmed", async () => {
        const rejected = makeClient(() => ({ body: { ...settingsResponse, userPrompt: null } }));
        const rejectedContext = makeContext(rejected.client, ["prompt", "clear"], { mode: "json" }).context;
        await expect(runSettingsCommand(rejectedContext)).rejects.toThrow(UsageError);
        expect(rejected.requestList).toHaveLength(0);

        const confirmed = makeClient(() => ({ body: { ...settingsResponse, userPrompt: null } }));
        const confirmedContext = makeContext(confirmed.client, ["prompt", "clear"], {
            mode: "json",
            flagMap: { yes: true },
        }).context;
        await runSettingsCommand(confirmedContext);
        expect(confirmed.requestList).toEqual([
            {
                method: "PUT",
                path: "/settings/user-prompt",
                query: {},
                body: { userPrompt: null },
            },
        ]);
    });
});
