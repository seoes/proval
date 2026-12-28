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
});
