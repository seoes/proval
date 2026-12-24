import type { AgentTool } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import {
    REVIEW_HANDOFF_RELATED_CODE_MAX_LINES,
    reviewHandoffInputSchema,
    type AttachedReviewHandoffFinding,
    type ReviewHandoff,
} from "../review/handoff.schema.js";
import type { ReviewUnit } from "../review/plan.schema.js";
import { resolveDiffPosition } from "./diff-position.js";

export function submitReviewHandoffTool(
    workspace: Workspace,
    reviewHandoffList: ReviewHandoff[],
    reviewUnit: ReviewUnit,
): AgentTool {
    return {
        name: "submit_review_handoff",
        description: [
            "Submit this review unit's handoff for the writing agent.",
            "Call exactly once when Phase B is done.",
            "summary is required and describes what this unit's change does, without judging it.",
            "findingList and goodPointList may be empty arrays when there are no findings or good points.",
            "Do not use comment or approval tools.",
            "Do not put the handoff in your final assistant message.",
            "A second call for the same unit replaces the previous submission.",
            "Each finding needs an inline position from the PR diff hunk and a verification summary.",
            "relatedCodeList takes path and line ranges only. The server attaches the code, so do not paste code.",
            `The server rejects positions outside the PR diff hunk, related code paths that do not exist, and ranges over ${REVIEW_HANDOFF_RELATED_CODE_MAX_LINES} lines.`,
        ].join(" "),
        parameters: reviewHandoffInputSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = reviewHandoffInputSchema.parse(args);
            const attachedFindingList: AttachedReviewHandoffFinding[] = [];

            for (const [index, finding] of parsed.findingList.entries()) {
                const resolved = await resolveDiffPosition(workspace, finding.position);
                if ("error" in resolved) {
                    throw new Error(`findingList[${index}].position: ${resolved.error}`);
                }

                const relatedCodeList: AttachedReviewHandoffFinding["relatedCodeList"] = [];
                for (const [relatedIndex, related] of finding.relatedCodeList.entries()) {
                    if (related.endLine < related.startLine) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: endLine must be >= startLine.`,
                        );
                    }
                    const rangeSize = related.endLine - related.startLine + 1;
                    if (rangeSize > REVIEW_HANDOFF_RELATED_CODE_MAX_LINES) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: range ${related.startLine}-${related.endLine} exceeds ${REVIEW_HANDOFF_RELATED_CODE_MAX_LINES} lines.`,
                        );
                    }
                    let content: string;
                    try {
                        content = await workspace.read(related.path);
                    } catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        throw new Error(`findingList[${index}].relatedCodeList[${relatedIndex}]: ${message}`);
                    }
                    const lineList = content.replace(/\r?\n$/, "").split(/\r?\n/);
                    if (related.endLine > lineList.length) {
                        throw new Error(
                            `findingList[${index}].relatedCodeList[${relatedIndex}]: endLine ${related.endLine} exceeds ${related.path} (${lineList.length} lines).`,
                        );
                    }
                    relatedCodeList.push({
                        ...related,
                        code: lineList
                            .slice(related.startLine - 1, related.endLine)
                            .map((line, offset) => `${related.startLine + offset} ${line}`)
                            .join("\n"),
                    });
                }

                attachedFindingList.push({
                    ...finding,
                    id: `f-${reviewUnit.id}-${index + 1}`,
                    excerpt: resolved.excerpt,
                    relatedCodeList,
                });
            }

            const submitted: ReviewHandoff = {
                unitId: reviewUnit.id,
                unitName: reviewUnit.name,
                files: reviewUnit.files,
                summary: parsed.summary,
                findingList: attachedFindingList,
                goodPointList: parsed.goodPointList,
                ruledOut: parsed.ruledOut,
            };

            const existingIndex = reviewHandoffList.findIndex((item) => item.unitId === reviewUnit.id);
            if (existingIndex >= 0) {
                reviewHandoffList[existingIndex] = submitted;
            } else {
                reviewHandoffList.push(submitted);
            }

            return {
                ok: true,
                submitted,
                total: reviewHandoffList.length,
            };
        },
    };
}
