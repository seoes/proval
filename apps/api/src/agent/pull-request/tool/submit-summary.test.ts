import { describe, expect, it } from "bun:test";
import type { GitChangedFile } from "../../../git-provider/types.js";
import type { ReviewUnit, SkippedFile } from "../review/plan.schema.js";
import { submitSummaryTool } from "./submit-summary.js";

describe("submitSummaryTool", () => {
    it("rejects until every changed file is in a unit or skipped, matching renames by either path", async () => {
        const coverageFileList = [
            { oldPath: "src/old.ts", newPath: "src/new.ts" },
            { oldPath: "yarn.lock", newPath: "yarn.lock" },
        ] as GitChangedFile[];
        const reviewUnitList: ReviewUnit[] = [];
        const skippedFileList: SkippedFile[] = [];
        const summaryState = { value: null as string | null };
        const tool = submitSummaryTool(summaryState, coverageFileList, reviewUnitList, skippedFileList);

        await expect(tool.execute({ summary: "s" })).rejects.toThrow("src/new.ts, yarn.lock");
        expect(summaryState.value).toBeNull();

        reviewUnitList.push({ id: 1, files: ["src/old.ts"], name: "n", description: "d", related: [], references: [] });
        skippedFileList.push({ path: "yarn.lock", reason: "lockfile" });
        expect(await tool.execute({ summary: "s" })).toEqual({ ok: true });
        expect(summaryState.value).toBe("s");
    });
});
