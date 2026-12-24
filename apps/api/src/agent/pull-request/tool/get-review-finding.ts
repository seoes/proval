import { z } from "zod";
import type { AgentTool } from "../../llm/loop.js";
import type { ReviewHandoff } from "../review/handoff.schema.js";

const getReviewFindingInputSchema = z.object({
    idList: z.array(z.string()).min(1).describe("Finding ids from the finding list in the user message."),
});

export function getReviewFindingTool(reviewHandoffList: ReviewHandoff[]): AgentTool {
    return {
        name: "get_review_finding",
        description: [
            "Fetch full details for review findings by id.",
            "Returns problem, impact, fix, verification, the hunk excerpt around the cited position, attached related code, and suggestedCode.",
            "Excerpt lines are the line number, one marker (space, + or -), then the code, with old numbers on - lines and new numbers on the rest. Related code lines are the line number, one space, then the code. Numbers and markers are not part of the code.",
            "Only inline candidates have ids. Use one call with several ids to read the findings you are considering publishing.",
        ].join(" "),
        untrustedResult: true,
        parameters: getReviewFindingInputSchema.toJSONSchema(),
        execute: async (args) => {
            const { idList } = getReviewFindingInputSchema.parse(args);
            const findingList = [];
            const missingIdList: string[] = [];
            for (const id of idList) {
                const handoff = reviewHandoffList.find((item) => item.findingList.some((finding) => finding.id === id));
                const finding = handoff?.findingList.find((item) => item.id === id);
                if (!handoff || !finding) {
                    missingIdList.push(id);
                    continue;
                }
                findingList.push({
                    id: finding.id,
                    unitId: handoff.unitId,
                    unitName: handoff.unitName,
                    priority: finding.priority,
                    position: finding.position,
                    severity: finding.severity,
                    verification: finding.verification,
                    problem: finding.problem,
                    impact: finding.impact,
                    fix: finding.fix,
                    suggestedCode: finding.suggestedCode,
                    excerpt: finding.excerpt,
                    relatedCodeList: finding.relatedCodeList,
                });
            }
            if (missingIdList.length > 0) {
                return { error: `Unknown review finding id: ${missingIdList.join(", ")}`, findingList };
            }
            return { findingList };
        },
    };
}
