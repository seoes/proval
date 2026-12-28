import type { AgentTool } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { buildCommentToolLanguageNote } from "../../shared/prompt/index.js";
import { formatReviewFindingCommentBody } from "../schema/review.schema.js";
import { createMultiLineCommentInputSchema } from "../schema/inline-comment.schema.js";
import { CommentService } from "../../../api/comment/comment.service.js";
import { resolveDiffPosition } from "./diff-position.js";

export function createMultiLineCommentTool(
    provider: GitProvider,
    workspace: Workspace,
    prIid: number,
    language: string,
    baseSha: string,
    headSha: string,
    startSha: string,
    activityId: number,
    onInlinePosted?: () => void,
): AgentTool {
    const commentService = new CommentService();
    return {
        name: "create_multi_line_comment",
        description: [
            "Create one inline review that spans MULTIPLE lines of the PR diff.",
            "Use this for findings that span 2+ consecutive lines.",
            "Do NOT use this for findings that pin to exactly one line — use create_single_line_comment for that.",
            "Paths must match the diff (old_path/new_path).",
            "Provide start and end positions where each has a side (new/old) and the matching line number. Only the line number for that side is required. Start must come before end on the same side.",
            "Prefer covering additions/changes on the new side (type='new' with newLine).",
            "Use type='old' only for pure deletions on the old side.",
            "Start and end lines must appear in the PR diff hunk (+, -, or context). If unsure, put the finding in the summary only.",
            buildCommentToolLanguageNote(language),
        ].join("\n"),
        parameters: createMultiLineCommentInputSchema(language).toJSONSchema(),
        execute: async (args) => {
            const parsed = createMultiLineCommentInputSchema(language).parse(args);
            const { position, ...finding } = parsed;

            const resolved = await resolveDiffPosition(workspace, position);
            if ("error" in resolved) return resolved;

            const body = formatReviewFindingCommentBody(finding);

            const comment = await provider.createCommentToMultiLine(prIid, body, {
                baseSha,
                headSha,
                startSha,
                oldPath: resolved.oldPath,
                newPath: resolved.newPath,
                start: resolved.start,
                end: resolved.end,
            });
            await commentService.create(activityId, "inline_review", comment.id, comment.body);
            onInlinePosted?.();
            return comment;
        },
    };
}
