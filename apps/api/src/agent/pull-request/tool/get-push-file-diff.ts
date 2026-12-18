import type { AgentTool } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../../shared/prompt/untrusted-warning.prompt.js";
import { formatNumberedDiff } from "./diff-position.js";

export function getPushFileDiffTool(workspace: Workspace): AgentTool {
    return {
        name: "get_push_file_diff",
        description: [
            "Get the unified diff for one file in THIS follow-up push only (previous reviewed head → current head).",
            "Unlike get_file_diff (PR start→head by default, or against=base for the merge target), this shows only what changed since the last Proval review.",
            "If the target branch was merged in or the branch was rebased and the target also changed this file, it returns the pull request diff (start → head) instead, so upstream edits stay out and hunks already reviewed may appear.",
            "On follow-up reviews, call this FIRST for assigned paths. Use get_file_diff only when you need older PR hunks for regression or consistency.",
            "The workspace snapshot is still head-only for get_file_content / grep.",
            "Output has the same numbered format as get_file_diff, except the first column is prev. prev numbers count from the commit this diff starts from and may differ from PR start numbers, so never use them as oldLine. Take oldLine for - lines from get_file_diff.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: {
            type: "object",
            properties: {
                filePath: {
                    type: "string",
                    description:
                        "Repository-relative path of the changed file. You may pass either the old path or the current path.",
                },
            },
            required: ["filePath"],
        },
        execute: async (args) => {
            const filePath = String(args.filePath);
            return formatNumberedDiff(await workspace.getPushFileDiff(filePath), "prev");
        },
    };
}
