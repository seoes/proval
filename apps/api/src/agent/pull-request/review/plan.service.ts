import type { ActivityTokenUsage } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { LlmSender } from "../../llm/loop";
import type { ReviewUnit, SkippedFile } from "./plan.schema.js";
import type { PriorFinding, PriorFindingCheck } from "./approval.js";
import { generateUserPrompt } from "../../../util/user-prompt.js";
import { wrapUntrustedToolContent } from "../../shared/prompt/index.js";
import {
    FILE_COVERAGE_RULE,
    PRIOR_FINDING_CHECK_RULE,
    PR_REVIEW_PLAN_USER_PROMPT_HEADER,
    REVIEW_PLAN,
} from "./plan.prompt.js";
import { FOLLOW_UP_PLAN_HINT, FOLLOW_UP_PUSH_PLAN_HINT } from "./follow-up.prompt.js";
import {
    appendReviewUnitTool,
    getChangedFileListTool,
    getFileDiffTool,
    getPullRequestCommentListTool,
    getPullRequestCommentTool,
    getPullRequestInlineReviewCommentTool,
    getPullRequestInlineReviewListTool,
    getPushChangedFileListTool,
    getPushFileDiffTool,
    findCodeReferenceTool,
    skipFileTool,
    submitPriorFindingCheckTool,
    submitSummaryTool,
} from "../tool";
import { getFileContentTool, globTool, grepTool, listDirectoryTool } from "../../shared/tool";
import { runAgentLoop, type AgentLoopEvent } from "../../llm/loop";
import { ActivityService } from "../../../api/activity/activity.service.js";
import type { SymbolGraph } from "../../../git-provider/symbol-graph.js";

const PRIOR_FINDING_BODY_PREVIEW_MAX_CHARS = 300;

function buildPriorFindingPrompt(priorFindingList: PriorFinding[]): string {
    const previewList = priorFindingList.map((finding) => ({
        id: finding.id,
        source: finding.source,
        commentId: finding.commentId,
        path: finding.path,
        line: finding.line,
        isMarkedResolved: finding.isMarkedResolved,
        bodyPreview: finding.body.slice(0, PRIOR_FINDING_BODY_PREVIEW_MAX_CHARS),
        isTruncated: finding.body.length > PRIOR_FINDING_BODY_PREVIEW_MAX_CHARS,
    }));
    return [
        "# Prior Proval findings",
        "Verify each finding below against the current head code, then call submit_prior_finding_check before submit_summary.",
        "For entries with isTruncated=true, read the full body with the matching comment read tool.",
        wrapUntrustedToolContent(JSON.stringify(previewList, null, 2)),
    ].join("\n\n");
}

export async function runReviewPlanAgent(
    provider: GitProvider,
    workspace: Workspace,
    sender: LlmSender,
    pullRequestContextPrompt: string,
    prIid: number,
    activityId: number,
    isFollowUpReview = false,
    usePushScope = false,
    userPrompt: string | null = null,
    agentInstructionPrompt = "",
    onEvent?: (event: AgentLoopEvent) => void,
    unitBudget: number | null = null,
    symbolGraph: SymbolGraph | null = null,
    priorFindingList: PriorFinding[] | null = null,
): Promise<
    ActivityTokenUsage & {
        reviewUnitList: ReviewUnit[];
        skippedFileList: SkippedFile[];
        plannerSummary: string | null;
        priorFindingCheckList: PriorFindingCheck[] | null;
    }
> {
    const reviewUnitList: ReviewUnit[] = [];
    const skippedFileList: SkippedFile[] = [];
    const plannerSummaryState: { value: string | null } = { value: null };
    const priorFindingCheckState: { value: PriorFindingCheck[] | null } = { value: null };
    const hasPriorFindings = (priorFindingList?.length ?? 0) > 0;
    const canReadPriorComments = isFollowUpReview || hasPriorFindings;
    const changedFileList = await workspace.changedFiles();
    const coverageFileList = usePushScope ? await workspace.pushChangedFileList() : changedFileList;

    const system = [
        REVIEW_PLAN,
        isFollowUpReview ? FOLLOW_UP_PLAN_HINT : null,
        usePushScope ? FOLLOW_UP_PUSH_PLAN_HINT : null,
        FILE_COVERAGE_RULE,
        hasPriorFindings ? PRIOR_FINDING_CHECK_RULE : null,
        unitBudget === null
            ? null
            : `# Unit budget\n\nGroup the changed files into at most ${unitBudget} review unit(s). Merge related files into one unit rather than dropping any. Every changed path must still be covered or explicitly skipped.`,
        agentInstructionPrompt,
        generateUserPrompt(PR_REVIEW_PLAN_USER_PROMPT_HEADER, userPrompt),
    ]
        .filter(Boolean)
        .join("\n\n");

    const toolList = [
        getFileDiffTool(workspace),
        usePushScope ? getPushChangedFileListTool(workspace) : null,
        usePushScope ? getPushFileDiffTool(workspace) : null,
        isFollowUpReview ? getChangedFileListTool(workspace) : null,
        grepTool(workspace),
        symbolGraph ? findCodeReferenceTool(symbolGraph) : null,
        globTool(workspace),
        listDirectoryTool(workspace),
        getFileContentTool(workspace),
        isFollowUpReview ? getPullRequestCommentListTool(provider, prIid) : null,
        canReadPriorComments ? getPullRequestCommentTool(provider, prIid) : null,
        isFollowUpReview ? getPullRequestInlineReviewListTool(provider, prIid) : null,
        canReadPriorComments ? getPullRequestInlineReviewCommentTool(provider, prIid) : null,
        appendReviewUnitTool(
            workspace,
            [...changedFileList, ...coverageFileList],
            reviewUnitList,
            unitBudget,
            symbolGraph,
        ),
        skipFileTool(skippedFileList),
    ];

    const activityService = new ActivityService();

    const result = await runAgentLoop(
        sender,
        system,
        [
            pullRequestContextPrompt,
            priorFindingList && hasPriorFindings ? buildPriorFindingPrompt(priorFindingList) : null,
        ]
            .filter(Boolean)
            .join("\n\n"),
        `[PR #${prIid}] Plan`,
        {
            toolList,
            requiredToolList: [
                ...(hasPriorFindings ? [submitPriorFindingCheckTool(priorFindingCheckState, priorFindingList)] : []),
                submitSummaryTool(plannerSummaryState, coverageFileList, reviewUnitList, skippedFileList),
            ],
            endWhenRequiredToolsCalled: true,
            activityId,
            onUsage: (stepUsage) => activityService.addTokenUsage(activityId, stepUsage),
            onEvent,
        },
    );

    return {
        reviewUnitList,
        skippedFileList,
        plannerSummary: plannerSummaryState.value,
        priorFindingCheckList: priorFindingList === null ? null : hasPriorFindings ? priorFindingCheckState.value : [],
        ...result.usage,
    };
}
