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
                code: "1 line one\n2 line two",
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

    it("normalizes omitted oldPath, combined newLine/oldLine with type, start without end, and stringified line numbers", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        const baseFinding = {
            severity: "problem" as const,
            verification: "Checked the caller.",
            problem: "Missing guard.",
            impact: "May throw.",
            fix: "Add guard.",
        };

        const result = (await tool.execute({
            summary: "Unit summary.",
            findingList: [
                {
                    ...baseFinding,
                    priority: 1,
                    position: { newPath: "src/a.ts", newLine: "3" },
                },
                {
                    ...baseFinding,
                    priority: 2,
                    position: { newPath: "src/a.ts", newLine: 3, oldLine: 3, type: "new" },
                },
                {
                    ...baseFinding,
                    priority: 3,
                    position: { newPath: "src/a.ts", start: { type: "new", newLine: 3 } },
                },
            ],
            goodPointList: [],
        })) as { submitted: ReviewHandoff };

        expect(result.submitted.findingList.map((f) => f.position)).toEqual([
            { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
        ]);
    });

    it("still rejects conflicting newLine and oldLine without a type hint", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        priority: 1,
                        position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3, oldLine: 1 },
                        severity: "problem",
                        verification: "Checked the caller.",
                        problem: "Missing guard.",
                        impact: "May throw.",
                        fix: "Add guard.",
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("Provide only newLine or oldLine, not both.");
    });

    it("reminds once when changed code or related files have not been read yet", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const unitWithRelated: ReviewUnit = {
            id: 1,
            name: "auth flow",
            files: ["src/a.ts", "README.md", ".env.example"],
            description: "Scope: handler.",
            related: [
                { path: "src/long.ts", reason: "helper" },
                { path: "src/deleted.ts", reason: "removed file" },
            ],
            references: [],
        };
        const readPathSet = new Set<string>();
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitWithRelated, {
            getReadPathSet: () => readPathSet,
        });

        await expect(
            tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] }),
        ).rejects.toThrow("src/a.ts, src/long.ts");
        expect(reviewHandoffList).toHaveLength(0);

        // Second attempt proceeds even if files remain unread so loops cannot stall.
        const secondResult = await tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });
        expect(secondResult).toMatchObject({ ok: true });
        expect(reviewHandoffList).toHaveLength(1);
    });

    it("does not remind when required code and related files were already read", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const unitWithRelated: ReviewUnit = {
            id: 1,
            name: "auth flow",
            files: ["src/a.ts", "README.md"],
            description: "Scope: handler.",
            related: [{ path: "src/long.ts", reason: "helper" }],
            references: [],
        };
        const readPathSet = new Set<string>(["/src/a.ts", "src/long.ts"]);
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitWithRelated, {
            getReadPathSet: () => readPathSet,
        });

        const result = await tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });
        expect(result).toMatchObject({ ok: true });
    });

    it("reminds once when top pre-fetched knowledge notes have not been read yet", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const readKnowledgePathSet = new Set<string>(["obsidian/project/autenticacao-integracoes.md"]);
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA, {
            requiredKnowledgePathList: [
                "obsidian/project/envio-de-email.md",
                "obsidian/project/autenticacao-integracoes.md",
            ],
            getReadKnowledgePathSet: () => readKnowledgePathSet,
        });

        await expect(
            tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] }),
        ).rejects.toThrow("obsidian/project/envio-de-email.md");
        expect(reviewHandoffList).toHaveLength(0);

        const secondResult = await tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });
        expect(secondResult).toMatchObject({ ok: true });
        expect(reviewHandoffList).toHaveLength(1);
    });

    it("does not remind when required pre-fetched knowledge notes were already read", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const readKnowledgePathSet = new Set<string>([
            "/obsidian/project/envio-de-email.md",
            "autenticacao-integracoes.md",
        ]);
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA, {
            requiredKnowledgePathList: [
                "obsidian/project/envio-de-email.md",
                "obsidian/project/autenticacao-integracoes.md",
            ],
            getReadKnowledgePathSet: () => readKnowledgePathSet,
        });

        const result = await tool.execute({ summary: "Unit summary.", findingList: [], goodPointList: [] });
        expect(result).toMatchObject({ ok: true });
    });

    it("normalizes single-sided relatedCodeList line numbers and rejects when both are omitted", async () => {
        const reviewHandoffList: ReviewHandoff[] = [];
        const tool = submitReviewHandoffTool(createWorkspace(), reviewHandoffList, unitA);
        const baseFinding = {
            priority: 1,
            position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 3 },
            severity: "problem" as const,
            verification: "Checked the caller.",
            problem: "Missing guard.",
            impact: "May throw.",
            fix: "Add guard.",
        };

        const result = (await tool.execute({
            summary: "Unit summary.",
            findingList: [
                {
                    ...baseFinding,
                    relatedCodeList: [
                        { path: "src/a.ts", endLine: 2, reason: "Only endLine supplied." },
                        { path: "src/a.ts", startLine: 1, reason: "Only startLine supplied." },
                    ],
                },
            ],
            goodPointList: [],
        })) as { submitted: ReviewHandoff };

        expect(result.submitted.findingList[0]?.relatedCodeList).toEqual([
            { path: "src/a.ts", startLine: 2, endLine: 2, reason: "Only endLine supplied.", code: "2 line two" },
            { path: "src/a.ts", startLine: 1, endLine: 1, reason: "Only startLine supplied.", code: "1 line one" },
        ]);

        await expect(
            tool.execute({
                summary: "Unit summary.",
                findingList: [
                    {
                        ...baseFinding,
                        relatedCodeList: [{ path: "src/a.ts", reason: "Missing both lines." }],
                    },
                ],
                goodPointList: [],
            }),
        ).rejects.toThrow("Either startLine or endLine is required.");
    });
});
