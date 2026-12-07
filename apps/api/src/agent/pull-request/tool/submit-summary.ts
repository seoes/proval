import type { AgentTool } from "../../llm/loop.js";
import type { GitChangedFile } from "../../../git-provider/types.js";
import { planSummarySchema, type ReviewUnit, type SkippedFile } from "../review/plan.schema.js";

export function submitSummaryTool(
    summaryState: { value: string | null },
    coverageFileList: GitChangedFile[],
    reviewUnitList: ReviewUnit[],
    skippedFileList: SkippedFile[],
): AgentTool {
    return {
        name: "submit_summary",
        description: [
            "Submit one prose summary of what this pull request changes and the intent it appears to serve.",
            "This summary is shared with the specialist sub-agents and the writing agent as context.",
            "Describe what changed and why it looks intentional. Do not judge correctness, hunt for bugs, or suggest fixes.",
            "On a follow-up review, also describe what changed in this push.",
            "Call it last. It ends planning, and the server rejects it while any changed file is neither in a review unit nor skipped.",
        ].join(" "),
        parameters: planSummarySchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = planSummarySchema.parse(args);
            const coveredPathSet = new Set([
                ...reviewUnitList.flatMap((unit) => unit.files),
                ...skippedFileList.map((file) => file.path),
            ]);
            const uncoveredPathList = coverageFileList
                .filter((file) => !coveredPathSet.has(file.newPath) && !coveredPathSet.has(file.oldPath))
                .map((file) => file.newPath || file.oldPath);
            // Throwing keeps the required tool uncalled, so the loop goes on until every file is placed.
            if (uncoveredPathList.length > 0) {
                throw new Error(
                    `Changed files not yet in a review unit or skipped: ${uncoveredPathList.join(", ")}. Place each with append_review_unit or skip_file, then call submit_summary again.`,
                );
            }
            summaryState.value = parsed.summary;
            return { ok: true };
        },
    };
}
