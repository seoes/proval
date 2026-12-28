import type { ActivityTokenUsage } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { LlmSender } from "../../llm/loop";
import type { ReviewUnit, SkippedFile } from "./plan.schema.js";
import { generateUserPrompt } from "../../../util/user-prompt.js";
import { FILE_COVERAGE_RULE, PR_REVIEW_PLAN_USER_PROMPT_HEADER, REVIEW_PLAN } from "./plan.prompt.js";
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
    submitSummaryTool,
} from "../tool";
import {
    getFileContentTool,
    getKnowledgeNoteTool,
    globTool,
    grepTool,
    listDirectoryTool,
    listKnowledgeNoteTool,
    searchKnowledgeTool,
} from "../../shared/tool";
import { runAgentLoop, type AgentLoopEvent } from "../../llm/loop";
import { ActivityService } from "../../../api/activity/activity.service.js";
import type { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import type { ResolvedKnowledgeContext } from "../../../knowledge/knowledge.service.js";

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
    knowledgeContext: ResolvedKnowledgeContext | null = null,
    knowledgePrompt = "",
    localRelatedBySourceMap?: Map<string, { path: string; reason: string }[]>,
): Promise<
    ActivityTokenUsage & {
        reviewUnitList: ReviewUnit[];
        skippedFileList: SkippedFile[];
        plannerSummary: string | null;
    }
> {
    const reviewUnitList: ReviewUnit[] = [];
    const skippedFileList: SkippedFile[] = [];
    const plannerSummaryState: { value: string | null } = { value: null };
    const changedFileList = await workspace.changedFiles();
    const coverageFileList = usePushScope ? await workspace.pushChangedFileList() : changedFileList;

    const system = [
        REVIEW_PLAN,
        knowledgePrompt,
        isFollowUpReview ? FOLLOW_UP_PLAN_HINT : null,
        usePushScope ? FOLLOW_UP_PUSH_PLAN_HINT : null,
        FILE_COVERAGE_RULE,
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
        ...(knowledgeContext && knowledgeContext.sourceList.length > 0
            ? [
                  searchKnowledgeTool(knowledgeContext.sourceList, knowledgeContext.maxSearchResultCount, {
                      repositoryPath: knowledgeContext.repositoryPath,
                      workflow: knowledgeContext.workflow,
                  }),
                  getKnowledgeNoteTool(knowledgeContext.sourceList, knowledgeContext.maxNoteCharacterCount),
                  listKnowledgeNoteTool(knowledgeContext.sourceList),
              ]
            : []),
        isFollowUpReview ? getPullRequestCommentListTool(provider, prIid) : null,
        isFollowUpReview ? getPullRequestCommentTool(provider, prIid) : null,
        isFollowUpReview ? getPullRequestInlineReviewListTool(provider, prIid) : null,
        isFollowUpReview ? getPullRequestInlineReviewCommentTool(provider, prIid) : null,
        appendReviewUnitTool(
            workspace,
            [...changedFileList, ...coverageFileList],
            reviewUnitList,
            unitBudget,
            symbolGraph,
            localRelatedBySourceMap,
        ),
        skipFileTool(skippedFileList),
    ];

    const activityService = new ActivityService();

    const result = await runAgentLoop(sender, system, pullRequestContextPrompt, `[PR #${prIid}] Plan`, {
        toolList,
        requiredToolList: [submitSummaryTool(plannerSummaryState, coverageFileList, reviewUnitList, skippedFileList)],
        endWhenRequiredToolsCalled: true,
        activityId,
        onUsage: (stepUsage) => activityService.addTokenUsage(activityId, stepUsage),
        onEvent,
    });

    return {
        reviewUnitList,
        skippedFileList,
        plannerSummary: plannerSummaryState.value,
        ...result.usage,
    };
}
