import type { AgentTool } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types.js";
import { buildCommentToolLanguageNote, buildCommentBodyDescription } from "../../shared/prompt/index.js";
import { CommentService } from "../../../api/comment/comment.service.js";
import { logAgentError } from "../../../util/log.js";

export function postPullRequestCommentTool(
    provider: GitProvider,
    prIid: number,
    language: string,
    activityId: number,
    isEvaluationRequired: boolean,
    inlineRequirement?: { hasMainIssueCandidate: boolean; getInlineCount: () => number },
): AgentTool {
    const commentService = new CommentService();
    let inlineReminderSent = false;
    return {
        name: "post_pull_request_comment",
        description: [
            "Post the single top-level PR summary note (merge recommendation + short overview). Call exactly ONCE after inline reviews (if any). Do not put full duplicate write-ups of every inline finding here.",
            buildCommentToolLanguageNote(language),
        ].join(" "),
        parameters: {
            type: "object",
            properties: {
                body: {
                    type: "string",
                    description: buildCommentBodyDescription(language),
                },
                ...(isEvaluationRequired && {
                    isGood: {
                        type: "boolean",
                        description: "Your overall verdict on this pull request. Follow the evaluation rule.",
                    },
                }),
            },
            required: isEvaluationRequired ? ["body", "isGood"] : ["body"],
        },
        execute: async (args) => {
            if (
                inlineRequirement?.hasMainIssueCandidate &&
                inlineRequirement.getInlineCount() === 0 &&
                !inlineReminderSent
            ) {
                inlineReminderSent = true;
                throw new Error(
                    "Inline comments are enabled and this review has critical or problem findings. Call create_single_line_comment or create_multi_line_comment for each Main Issue first, then call post_pull_request_comment.",
                );
            }
            const body = String(args.body);
            const comment = await provider.createPullRequestComment(prIid, body);
            await commentService.create(activityId, "comment", comment.id, comment.body);
            for (const flushed of provider.takeFlushedInlineCommentList()) {
                await commentService.create(activityId, "inline_review", flushed.id, flushed.body);
            }
            if (isEvaluationRequired && args.isGood === true) {
                try {
                    await provider.addEmoji({ type: "pull_request", prIid }, "👍");
                } catch (error) {
                    // The summary is already posted. Failing here would make the model call this tool again and duplicate it.
                    logAgentError(activityId, "pull request evaluation emoji failed", error, `[PR #${prIid}] Writing`);
                }
            }
            return comment;
        },
    };
}
