import { describe, expect, test } from "bun:test";
import type { RepositoryResponse } from "@proval/types";
import type { ApiClient } from "../client.js";
import { runRepoCommand } from "./repo.js";
import type { CommandContext } from "./shared.js";

function makeRepository(override: Partial<RepositoryResponse> = {}): RepositoryResponse {
    return {
        id: 7,
        path: "group/repo",
        prReviewOnReviewer: false,
        ...override,
    } as unknown as RepositoryResponse;
}

describe("runRepoCommand", () => {
    test("sets prReviewOnReviewer to true and prints the updated value", async () => {
        const putCallList: Array<{ path: string; body: unknown }> = [];
        const outputList: string[] = [];

        const client = {
            get: async (path: string) => {
                expect(path).toBe("/repository");
                return [makeRepository({ prReviewOnReviewer: false })];
            },
            put: async (path: string, body: unknown) => {
                putCallList.push({ path, body });
                return makeRepository({ prReviewOnReviewer: true });
            },
        } as unknown as ApiClient;

        const context: CommandContext = {
            client,
            mode: "table",
            flagMap: {},
            argumentList: ["set", "group/repo", "prReviewOnReviewer", "true"],
            write: (line) => outputList.push(line),
        };

        await runRepoCommand(context);

        expect(putCallList).toEqual([{ path: "/repository/7", body: { prReviewOnReviewer: true } }]);
        expect(outputList.join("\n")).toContain("prReviewOnReviewer: yes");
    });

    test("sets prReviewOnReviewer to false and prints the updated value", async () => {
        const putCallList: Array<{ path: string; body: unknown }> = [];
        const outputList: string[] = [];

        const client = {
            get: async (path: string) => {
                expect(path).toBe("/repository");
                return [makeRepository({ prReviewOnReviewer: true })];
            },
            put: async (path: string, body: unknown) => {
                putCallList.push({ path, body });
                return makeRepository({ prReviewOnReviewer: false });
            },
        } as unknown as ApiClient;

        const context: CommandContext = {
            client,
            mode: "table",
            flagMap: {},
            argumentList: ["set", "group/repo", "prReviewOnReviewer", "false"],
            write: (line) => outputList.push(line),
        };

        await runRepoCommand(context);

        expect(putCallList).toEqual([{ path: "/repository/7", body: { prReviewOnReviewer: false } }]);
        expect(outputList.join("\n")).toContain("prReviewOnReviewer: no");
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
