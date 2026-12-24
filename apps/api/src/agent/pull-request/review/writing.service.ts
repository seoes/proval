import type { ActivityTokenUsage } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types";
import type { Workspace } from "../../../git-provider/workspace.js";
import { runAgentLoop, type AgentLoopEvent, type LlmSender } from "../../llm/loop";
import { buildAuthorMentionPolicy, COMMENT_LANGUAGE_RULE } from "../../shared/prompt";
import {
    INLINE_COMMENT_RULE,
    PR_APPROVAL_RULE,
    PR_REVIEW_WRITING_USER_PROMPT_HEADER,
    WRITING_EVALUATION_RULE,
    WRITING_WORKFLOW,
} from "./writing.prompt.js";
import { FOLLOW_UP_REVIEW_RULE } from "./follow-up.prompt.js";
import {
    createMultiLineCommentTool,
    createSingleLineCommentTool,
    getReviewFindingTool,
    postPullRequestCommentTool,
    requestPullRequestApprovalTool,
} from "../tool";
import { ActivityService } from "../../../api/activity/activity.service.js";
import { generateUserPrompt } from "../../../util/user-prompt.js";
import type { ApprovalRequest, PriorFindingCheck } from "./approval.js";
import type { ReviewHandoff } from "./handoff.schema.js";

const PRIOR_SUMMARY_MAX_CHARS = 4000;

export async function runReviewWritingAgent(
    provider: GitProvider,
    workspace: Workspace,
    sender: LlmSender,
    pullRequestContextPrompt: string,
    pullRequestTitle: string,
    pullRequestBody: string | null,
    prAuthor: string,
    prIid: number,
    baseSha: string,
    headSha: string,
    startSha: string,
    reviewHandoffList: ReviewHandoff[],
    isInlineReview: boolean,
    language: string,
    activityId: number,
    isFollowUpReview = false,
    priorBotSummary: string | null = null,
    userPrompt: string | null = null,
    agentInstructionPrompt = "",
    onEvent?: (event: AgentLoopEvent) => void,
    approvalEnabled = false,
    priorFindingCheckList: PriorFindingCheck[] | null = null,
): Promise<ActivityTokenUsage & { approvalRequest: ApprovalRequest | null }> {
    // Only the first review judges the pull request. Follow up reviews skip the verdict.
    const isEvaluationRequired = !isFollowUpReview;
    const approvalRequestState: { value: ApprovalRequest | null } = { value: null };

    const system = [
        WRITING_WORKFLOW,
        isEvaluationRequired ? WRITING_EVALUATION_RULE : FOLLOW_UP_REVIEW_RULE,
        isInlineReview ? INLINE_COMMENT_RULE : null,
        approvalEnabled ? PR_APPROVAL_RULE : null,
        COMMENT_LANGUAGE_RULE,
        buildAuthorMentionPolicy(prAuthor, "review"),
        agentInstructionPrompt,
        generateUserPrompt(PR_REVIEW_WRITING_USER_PROMPT_HEADER, userPrompt),
    ]
        .filter(Boolean)
        .join("\n\n");

    const findingSummaryList = reviewHandoffList.flatMap((handoff) =>
        handoff.findingList.map((finding) => {
            const location =
                "start" in finding.position
                    ? `${finding.position.newPath}:${finding.position.start.newLine ?? finding.position.start.oldLine}-${finding.position.end.newLine ?? finding.position.end.oldLine}`
                    : `${finding.position.newPath}:${finding.position.newLine ?? finding.position.oldLine}`;
            return {
                id: finding.id,
                unit: handoff.unitName,
                location,
                severity: finding.severity,
                summary: finding.problem.split(/(?<=[.!?])\s/)[0],
            };
        }),
    );
    const goodPointList = reviewHandoffList.flatMap((handoff) =>
        handoff.goodPointList.map((goodPoint) => ({ unit: handoff.unitName, ...goodPoint })),
    );
    const ruledOutList = reviewHandoffList
        .filter((handoff) => handoff.ruledOut?.trim())
        .map((handoff) => ({ unit: handoff.unitName, ruledOut: handoff.ruledOut }));

    const promptPartList = [
        pullRequestContextPrompt,
        [
            "# Pull request overview material",
            `Title: ${pullRequestTitle}`,
            `Body:\n${pullRequestBody?.trim() || "(no description)"}`,
        ].join("\n\n"),
        isFollowUpReview && priorBotSummary
            ? `Prior Proval review summary (already posted, do not repeat the same findings):\n\n${priorBotSummary}`
            : null,
        approvalEnabled
            ? [
                  "# Prior Proval finding checks",
                  priorFindingCheckList === null
                      ? "Prior findings are unavailable. Do not claim they were resolved."
                      : JSON.stringify(priorFindingCheckList, null, 2),
              ].join("\n\n")
            : null,
        [
            "# Review candidates",
            "Finding list (id, unit, location, severity, one-line summary). Call get_review_finding with the ids you are considering.",
            JSON.stringify(findingSummaryList, null, 2),
            "Good points (all candidates).",
            JSON.stringify(goodPointList, null, 2),
            "Unit ruledOut notes (context for contradictions between units).",
            JSON.stringify(ruledOutList, null, 2),
        ].join("\n\n"),
    ].filter(Boolean);

    const activityService = new ActivityService();

    const result = await runAgentLoop(sender, system, promptPartList.join("\n\n"), `[PR #${prIid}] Writing`, {
        toolList: [
            ...(approvalEnabled ? [requestPullRequestApprovalTool(approvalRequestState)] : []),
            getReviewFindingTool(reviewHandoffList),
            isInlineReview
                ? createSingleLineCommentTool(
                      provider,
                      workspace,
                      prIid,
                      language,
                      baseSha,
                      headSha,
                      startSha,
                      activityId,
                  )
                : null,
            isInlineReview
                ? createMultiLineCommentTool(
                      provider,
                      workspace,
                      prIid,
                      language,
                      baseSha,
                      headSha,
                      startSha,
                      activityId,
                  )
                : null,
        ],
        requiredToolList: [
            ...(approvalEnabled ? [requestPullRequestApprovalTool(approvalRequestState)] : []),
            postPullRequestCommentTool(provider, prIid, language, activityId, isEvaluationRequired),
        ],
        endWhenRequiredToolsCalled: true,
        activityId,
        onUsage: (stepUsage) => activityService.addTokenUsage(activityId, stepUsage),
        onEvent,
    });

    return { ...result.usage, approvalRequest: approvalRequestState.value };
}

export function truncatePriorSummary(body: string): string {
    if (body.length <= PRIOR_SUMMARY_MAX_CHARS) return body;
    return `${body.slice(0, PRIOR_SUMMARY_MAX_CHARS)}\n… (truncated)`;
}
