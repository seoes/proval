import type { AgentTool } from "../../llm/loop.js";
import { priorFindingCheckListSchema, type PriorFinding, type PriorFindingCheck } from "../review/approval.js";

export function submitPriorFindingCheckTool(
    state: { value: PriorFindingCheck[] | null },
    priorFindingList: PriorFinding[] | null,
): AgentTool {
    return {
        name: "submit_prior_finding_check",
        description: [
            "Submit one check result for every prior Proval finding listed in the prompt, then call submit_summary.",
            "Each entry needs the exact prior finding id, status, and concrete evidence from the current head.",
            "resolved means the finding is fixed at the current head, does not hold as stated, or the comment was confirmed to have no critical or problem issue.",
            "If a summary comment listed several issues, all of them must be resolved to mark it resolved.",
            "Use unresolved whenever you cannot confirm this; never assume an issue is fixed from a comment that merely says so.",
            "Every listed id must appear exactly once. Missing, duplicate, or unknown ids are rejected without changing the result; you may resubmit with a corrected list.",
        ].join(" "),
        parameters: priorFindingCheckListSchema.toJSONSchema(),
        execute: async (args) => {
            const { checkList } = priorFindingCheckListSchema.parse(args);
            if (priorFindingList === null) {
                throw new Error("Prior findings are unavailable, so prior finding checks cannot be submitted.");
            }
            const expectedIdList = priorFindingList.map((finding) => finding.id);
            const expectedIdSet = new Set(expectedIdList);
            const unknownIdList = checkList.map((check) => check.id).filter((id) => !expectedIdSet.has(id));
            if (unknownIdList.length > 0) {
                throw new Error(`Unknown prior finding id(s): ${unknownIdList.join(", ")}.`);
            }
            const seenIdSet = new Set<string>();
            const duplicateIdList: string[] = [];
            for (const check of checkList) {
                if (seenIdSet.has(check.id)) duplicateIdList.push(check.id);
                seenIdSet.add(check.id);
            }
            if (duplicateIdList.length > 0) {
                throw new Error(`Duplicate prior finding id(s): ${duplicateIdList.join(", ")}.`);
            }
            const missingIdList = expectedIdList.filter((id) => !seenIdSet.has(id));
            if (missingIdList.length > 0) {
                throw new Error(`Missing prior finding check(s): ${missingIdList.join(", ")}.`);
            }
            state.value = checkList;
            return { ok: true };
        },
    };
}
