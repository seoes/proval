import type { AgentTool } from "../../llm/loop.js";
import { planSummarySchema } from "../review/plan.schema.js";

export function submitSummaryTool(summaryState: { value: string | null }): AgentTool {
    return {
        name: "submit_summary",
        description: [
            "Submit one prose summary of what this pull request changes and the intent it appears to serve.",
            "This summary is shared with the specialist sub-agents and the writing agent as context.",
            "Describe what changed and why it looks intentional. Do not judge correctness, hunt for bugs, or suggest fixes.",
            "On a follow-up review, also describe what changed in this push.",
            "Call exactly once before DONE.",
        ].join(" "),
        parameters: planSummarySchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = planSummarySchema.parse(args);
            summaryState.value = parsed.summary;
            return { ok: true };
        },
    };
}
