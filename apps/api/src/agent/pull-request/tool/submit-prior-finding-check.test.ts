import { describe, expect, it } from "bun:test";
import type { PriorFinding, PriorFindingCheck } from "../review/approval.js";
import { submitPriorFindingCheckTool } from "./submit-prior-finding-check.js";

const priorFindingList: PriorFinding[] = [
    {
        id: "p-1",
        source: "inline_review",
        commentId: 10,
        path: "src/a.ts",
        line: 4,
        body: "Null check missing",
        isMarkedResolved: false,
    },
    {
        id: "p-2",
        source: "comment",
        commentId: 20,
        path: null,
        line: null,
        body: "Problem in summary",
        isMarkedResolved: false,
    },
];

describe("submitPriorFindingCheckTool", () => {
    it("accepts exactly one check per prior id and replaces a previous submission", async () => {
        const state: { value: PriorFindingCheck[] | null } = { value: null };
        const tool = submitPriorFindingCheckTool(state, priorFindingList);

        const first = [
            { id: "p-1", status: "resolved" as const, evidence: "Guard added at src/a.ts:4" },
            { id: "p-2", status: "unresolved" as const, evidence: "Summary issue remains" },
        ];
        expect(await tool.execute({ checkList: first })).toEqual({ ok: true });
        expect(state.value).toEqual(first);

        const second = [
            { id: "p-1", status: "unresolved" as const, evidence: "Guard is still missing" },
            { id: "p-2", status: "resolved" as const, evidence: "Summary issue fixed" },
        ];
        expect(await tool.execute({ checkList: second })).toEqual({ ok: true });
        expect(state.value).toEqual(second);
    });

    it("rejects missing, duplicate, and unknown ids without changing state", async () => {
        const state: { value: import("../review/approval.js").PriorFindingCheck[] | null } = { value: null };
        const tool = submitPriorFindingCheckTool(state, priorFindingList);
        const valid = [
            { id: "p-1", status: "resolved" as const, evidence: "Fixed" },
            { id: "p-2", status: "resolved" as const, evidence: "Fixed" },
        ];
        await tool.execute({ checkList: valid });

        await expect(tool.execute({ checkList: [valid[0]] })).rejects.toThrow("p-2");
        await expect(tool.execute({ checkList: [valid[0], valid[0], valid[1]] })).rejects.toThrow("p-1");
        await expect(
            tool.execute({ checkList: [...valid, { id: "p-9", status: "resolved", evidence: "No" }] }),
        ).rejects.toThrow("p-9");
        expect(state.value).toEqual(valid);
    });

    it("rejects whitespace-only evidence", async () => {
        const state: { value: import("../review/approval.js").PriorFindingCheck[] | null } = { value: null };
        const tool = submitPriorFindingCheckTool(state, priorFindingList);
        await expect(
            tool.execute({
                checkList: [
                    { id: "p-1", status: "resolved", evidence: "   \n " },
                    { id: "p-2", status: "resolved", evidence: "Fixed" },
                ],
            }),
        ).rejects.toThrow();
        expect(state.value).toBeNull();
    });
});
