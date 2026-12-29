import type { AgentTool } from "../../llm/loop.js";
import { approvalRequestSchema, type ApprovalRequest } from "../review/approval.js";

export function requestPullRequestApprovalTool(state: { value: ApprovalRequest | null }): AgentTool {
    return {
        name: "request_pull_request_approval",
        description: [
            "Submit whether you request approval for this pull request and the concrete reason.",
            "Submit this before post_pull_request_comment, even when isRequested is false.",
            "The server makes the final decision based on the review evidence; this tool does not approve the pull request.",
        ].join(" "),
        parameters: approvalRequestSchema.toJSONSchema(),
        execute: async (args) => {
            state.value = approvalRequestSchema.parse(args);
            return { ok: true };
        },
    };
}
