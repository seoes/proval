import { describe, expect, it } from "bun:test";
import type { ReviewUnit } from "../review/plan.schema.js";
import type { GitChangedFile } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { appendReviewUnitTool } from "./append-review-unit.js";

const workspace = {
    read: async (path: string) => {
        if (path === "d.ts") return "";
        throw new Error(`File not found: ${path}`);
    },
} as unknown as Workspace;
const changedFileList = ["src/a.ts", "src/b.ts", "a.ts", "b.ts", "c.ts"].map(
    (path) => ({ oldPath: path, newPath: path }) as GitChangedFile,
);

describe("appendReviewUnitTool", () => {
    it("assigns monotonic ids and appends units", async () => {
        const reviewUnitList: ReviewUnit[] = [];
        const tool = appendReviewUnitTool(workspace, changedFileList, reviewUnitList);

        const result = await tool.execute({
            files: ["src/a.ts", "src/b.ts"],
            name: "auth flow",
            description: "Scope: handler and service changed together.\nReferences:",
        });

        expect(result).toEqual({
            ok: true,
            appended: {
                id: 1,
                files: ["src/a.ts", "src/b.ts"],
                name: "auth flow",
                description: "Scope: handler and service changed together.\nReferences:",
                references: [],
            },
            total: 1,
        });
        expect(reviewUnitList).toHaveLength(1);
    });

    it("allows the same file in multiple units", async () => {
        const reviewUnitList: ReviewUnit[] = [];
        const tool = appendReviewUnitTool(workspace, changedFileList, reviewUnitList);

        await tool.execute({
            files: ["src/a.ts"],
            name: "unit 1",
            description: "Scope: entry layer.",
        });

        const result = await tool.execute({
            files: ["src/a.ts", "src/b.ts"],
            name: "unit 2",
            description: "Scope: shared contract with b.",
        });

        expect(result).toEqual({
            ok: true,
            appended: {
                id: 2,
                files: ["src/a.ts", "src/b.ts"],
                name: "unit 2",
                description: "Scope: shared contract with b.",
                references: [],
            },
            total: 2,
        });
        expect(reviewUnitList).toHaveLength(2);
    });

    it("merges a unit beyond the budget into the last unit instead of adding it", async () => {
        const reviewUnitList: ReviewUnit[] = [];
        const tool = appendReviewUnitTool(workspace, changedFileList, reviewUnitList, 2);
        await tool.execute({ files: ["a.ts"], name: "one", description: "first" });
        await tool.execute({ files: ["b.ts"], name: "two", description: "second" });
        const result = (await tool.execute({
            files: ["b.ts", "c.ts"],
            name: "three",
            description: "third",
            references: [{ path: "d.ts", reason: "caller" }],
        })) as { merged?: boolean; mergedInto?: number; total: number };

        expect(result.merged).toBe(true);
        expect(result.mergedInto).toBe(2);
        expect(reviewUnitList).toHaveLength(2);
        expect(reviewUnitList[1]?.files).toEqual(["b.ts", "c.ts"]);
        expect(reviewUnitList[1]?.references.map((r) => r.path)).toEqual(["d.ts"]);
    });

    it("rejects files outside the changed file list and references missing at head", async () => {
        const reviewUnitList: ReviewUnit[] = [];
        const tool = appendReviewUnitTool(workspace, changedFileList, reviewUnitList);

        await expect(tool.execute({ files: ["@/a"], name: "alias", description: "x" })).rejects.toThrow("@/a");
        await expect(
            tool.execute({
                files: ["a.ts"],
                name: "ref",
                description: "x",
                references: [{ path: "missing.ts", reason: "caller" }],
            }),
        ).rejects.toThrow("missing.ts");
        expect(reviewUnitList).toHaveLength(0);
    });
});
