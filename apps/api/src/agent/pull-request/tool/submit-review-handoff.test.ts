import { describe, expect, it } from "bun:test";
import type { GitDiff } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { ReviewHandoff } from "../review/handoff.schema.js";
import type { ReviewUnit } from "../review/plan.schema.js";
import { submitReviewHandoffTool } from "./submit-review-handoff.js";

const unitA: ReviewUnit = {
    id: 1,
    name: "auth flow",
    files: ["src/a.ts"],
    description: "Scope: handler.",
    related: [],
    references: [],
};

const unitB: ReviewUnit = {
    id: 2,
    name: "api layer",
    files: ["src/b.ts"],
    description: "Scope: routes.",
    related: [],
    references: [],
};

const FILE_DIFF: GitDiff = {
    oldPath: "src/a.ts",
    newPath: "src/a.ts",
    newFile: false,
    renamedFile: false,
    deletedFile: false,
    diff: `@@ -1,3 +1,4 @@
 line one
 line two
+added line
 line three
`,
};

const FILE_CONTENT = "line one\nline two\nadded line\nline three";

function createWorkspace(): Workspace {
    return {
        getFileDiff: async () => FILE_DIFF,
        read: async (path: string) => {
            if (path === "src/a.ts") return FILE_CONTENT;
            if (path === "src/long.ts")
                return Array.from({ length: 301 }, (_, index) => `line ${index + 1}`).join("\n");
            throw new Error(`File not found: ${path}`);
        },
    } as unknown as Workspace;
}

describe("submitReviewHandoffTool", () => {
    it("accepts empty findingList and goodPointList", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        const result = await tool.execute({
            summary: "Unit summary.",
            findingList: [],
            goodPointList: [],
        });

        expect(result).toEqual({
            ok: true,
            submitted: {
                unitId: 1,
                unitName: "auth flow",
                files: ["src/a.ts"],
                summary: "Unit summary.",
                findingList: [],
                goodPointList: [],
                ruledOut: undefined,
            },
            total: 1,
        });
        expect(reviewHandoffList).toHaveLength(1);
    });

    it("validates the position and attaches the hunk excerpt and related code", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        const result = (await tool.execute({
            summary: "Unit summary.",
            findingList: [
                {
                    priority: 1,
                    position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
                    severity: "problem",
                    verification: "Checked the caller and confirmed the value is not guarded.",
                    problem: "Missing null check.",
                    impact: "May throw at runtime.",
                    fix: "Guard before access.",
                    relatedCodeList: [
                        {
                            path: "src/a.ts",
                            startLine: 1,
                            endLine: 2,
                            reason: "Unchecked input path.",
                        },
                    ],
                },
            ],
            goodPointList: [],
            ruledOut: "Checked error path in caller.",
        })) as { submitted: ReviewHandoff };

        expect(result.submitted.findingList).toHaveLength(1);
        const [finding] = result.submitted.findingList;
        if (!finding) throw new Error("missing finding");
        expect(finding.id).toBe("f-1-1");
        expect(finding.excerpt).toContain("+added line");
        expect(finding.relatedCodeList).toEqual([
            {
                path: "src/a.ts",
                startLine: 1,
                endLine: 2,
                reason: "Unchecked input path.",
                code: "    1|line one\n    2|line two",
            },
        ]);
        expect(result.submitted.ruledOut).toBe("Checked error path in caller.");
    });

    it("supports a multi-line handoff position", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        const result = (await tool.execute({
            summary: "Unit summary.",
            findingList: [
                {
                    priority: 1,
                    position: {
                        oldPath: "src/a.ts",
                        newPath: "src/a.ts",
                        start: { type: "new", newLine: 1 },
                        end: { type: "new", newLine: 2 },
                    },
                    severity: "problem",
                    verification: "Checked the caller.",
                    problem: "Missing null check.",
                    impact: "May throw at runtime.",
                    fix: "Guard before access.",
                },
            ],
            goodPointList: [],
        })) as { submitted: ReviewHandoff };

        const [finding] = result.submitted.findingList;
        if (!finding) throw new Error("missing finding");
        expect(finding.position).toEqual({
            oldPath: "src/a.ts",
            newPath: "src/a.ts",
            start: { type: "new", newLine: 1 },
            end: { type: "new", newLine: 2 },
        });
        expect(finding.excerpt).toContain("line one");
    });

    it("rejects a position outside the diff hunk", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        priority: 1,
                        position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 99 },
                        severity: "problem",
                        verification: "Checked the caller.",
                        problem: "Missing null check.",
                        impact: "May throw at runtime.",
                        fix: "Guard before access.",
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("not in the PR diff hunk");
        expect(reviewHandoffList).toHaveLength(0);
    });

    it("rejects related code paths and ranges that do not exist", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);
        const finding = {
            priority: 1,
            position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            severity: "problem",
            verification: "Checked the caller.",
            problem: "Missing null check.",
            impact: "May throw at runtime.",
            fix: "Guard before access.",
        };

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        ...finding,
                        relatedCodeList: [{ path: "src/missing.ts", startLine: 1, endLine: 1, reason: "Caller." }],
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("File not found: src/missing.ts");

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        ...finding,
                        relatedCodeList: [{ path: "src/a.ts", startLine: 1, endLine: 99, reason: "Caller." }],
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("endLine 99 exceeds src/a.ts");
        expect(reviewHandoffList).toHaveLength(0);
    });

    it("rejects related code ranges over the line cap", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);
        const finding = {
            priority: 1,
            position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            severity: "problem",
            verification: "Checked the caller.",
            problem: "Missing null check.",
            impact: "May throw at runtime.",
            fix: "Guard before access.",
        };

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        ...finding,
                        relatedCodeList: [{ path: "src/long.ts", startLine: 1, endLine: 301, reason: "Large range." }],
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("exceeds 300 lines");
        expect(reviewHandoffList).toHaveLength(0);
    });

    it("rejects more than the maximum number of related code ranges", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);
        const finding = {
            priority: 1,
            position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            severity: "problem",
            verification: "Checked the caller.",
            problem: "Missing null check.",
            impact: "May throw at runtime.",
            fix: "Guard before access.",
        };
        const relatedCodeList = Array.from({ length: 9 }, (_, index) => ({
            path: "src/a.ts",
            startLine: index + 1,
            endLine: index + 1,
            reason: "Caller.",
        }));

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [{ ...finding, relatedCodeList }],
                goodPointList: [],
            }),
        ).rejects.toThrow("At most 8 related code ranges");
        expect(reviewHandoffList).toHaveLength(0);
    });

    it("replaces handoff when the same unit submits again", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        await tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });

        const result = (await tool.execute({
            summary: "Unit summary.",
            findingList: [
                {
                    priority: 1,
                    position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
                    severity: "problem",
                    verification: "Checked the caller.",
                    problem: "Missing null check.",
                    impact: "May throw at runtime.",
                    fix: "Guard before access.",
                },
            ],
            goodPointList: [],
            ruledOut: "Checked error path in caller.",
        })) as { submitted: ReviewHandoff };

        expect(reviewHandoffList).toHaveLength(1);
        expect(result.submitted.findingList).toHaveLength(1);
        expect(result.submitted.ruledOut).toBe("Checked error path in caller.");
    });

    it("appends handoffs for different units", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const toolA = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);
        const toolB = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitB);

        await toolA.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });
        const result = (await toolB.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] })) as {
            total: number;
        };

        expect(reviewHandoffList).toHaveLength(2);
        expect(result.total).toBe(2);
        expect(reviewHandoffList.map((h) => h.unitId)).toEqual([1, 2]);
    });
});
