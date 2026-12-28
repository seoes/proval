import type { ActivityTokenUsage } from "../../llm/loop.js";
import type { GitProvider } from "../../../git-provider/types";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { LlmSender } from "../../llm/loop";
import type { ReviewHandoff } from "./handoff.schema.js";
import type { ReviewUnit } from "./plan.schema.js";
import {
    PR_REVIEW_SUB_USER_PROMPT_HEADER,
    REVIEW_CHECKLIST,
    REVIEW_SUB_AGENT_BODY,
    REVIEW_SUB_AGENT_HANDOFF_FIELDS,
} from "./sub.prompt.js";
import { FOLLOW_UP_PUSH_SUB_HINT } from "./follow-up.prompt.js";
import { getFileDiffTool, getPushFileDiffTool, submitReviewHandoffTool } from "../tool";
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
import { generateUserPrompt } from "../../../util/user-prompt.js";
import type { ResolvedKnowledgeContext } from "../../../knowledge/knowledge.service.js";

export async function runReviewSubAgent(
    provider: GitProvider,
    workspace: Workspace,
    sender: LlmSender,
    pullRequestContextPrompt: string,
    prIid: number,
    reviewUnit: ReviewUnit,
    reviewHandoffList: ReviewHandoff[],
    index: number,
    totalIndex: number,
    activityId: number,
    usePushScope = false,
    userPrompt: string | null = null,
    agentInstructionPrompt = "",
    onEvent?: (event: AgentLoopEvent) => void,
    knowledgeContext: ResolvedKnowledgeContext | null = null,
    knowledgePrompt = "",
    prefetchedKnowledgePathList: string[] = [],
): Promise<ActivityTokenUsage & { handoff: ReviewHandoff }> {
    const system = [
        REVIEW_SUB_AGENT_BODY,
        knowledgePrompt,
        REVIEW_SUB_AGENT_HANDOFF_FIELDS,
        usePushScope ? FOLLOW_UP_PUSH_SUB_HINT : null,
        REVIEW_CHECKLIST,
        agentInstructionPrompt,
        generateUserPrompt(PR_REVIEW_SUB_USER_PROMPT_HEADER, userPrompt),
    ]
        .filter(Boolean)
        .join("\n\n");
    const prompt = [pullRequestContextPrompt, `review unit: ${JSON.stringify(reviewUnit)}`].join("\n\n");
    const readPathSet = new Set<string>();
    const readKnowledgePathSet = new Set<string>();
    const baseGetFileContentTool = getFileContentTool(workspace);
    const trackedGetFileContentTool = {
        ...baseGetFileContentTool,
        execute: async (args: Record<string, unknown>) => {
            const result = await baseGetFileContentTool.execute(args);
            const hasError =
                result !== null && typeof result === "object" && "error" in result && typeof result.error === "string";
            if (!hasError && typeof args.filePath === "string") {
                readPathSet.add(args.filePath.replace(/\\/g, "/").replace(/^\/+/, ""));
            }
            return result;
        },
    };
    const trackedGetKnowledgeNoteTool =
        knowledgeContext && knowledgeContext.sourceList.length > 0
            ? (() => {
                  const baseKnowledgeTool = getKnowledgeNoteTool(
                      knowledgeContext.sourceList,
                      knowledgeContext.maxNoteCharacterCount,
                  );
                  return {
                      ...baseKnowledgeTool,
                      execute: async (args: Record<string, unknown>) => {
                          const result = await baseKnowledgeTool.execute(args);
                          const hasError =
                              result !== null &&
                              typeof result === "object" &&
                              "error" in result &&
                              typeof result.error === "string";
                          if (!hasError && typeof args.path === "string") {
                              readKnowledgePathSet.add(args.path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase());
                          }
                          return result;
                      },
                  };
              })()
            : null;
    const toolList = [
        usePushScope ? getPushFileDiffTool(workspace) : null,
        getFileDiffTool(workspace),
        grepTool(workspace),
        globTool(workspace),
        listDirectoryTool(workspace),
        trackedGetFileContentTool,
        ...(knowledgeContext && knowledgeContext.sourceList.length > 0
            ? [
                  searchKnowledgeTool(knowledgeContext.sourceList, knowledgeContext.maxSearchResultCount),
                  trackedGetKnowledgeNoteTool,
                  listKnowledgeNoteTool(knowledgeContext.sourceList),
              ]
            : []),
    ];

    const activityService = new ActivityService();

    const result = await runAgentLoop(sender, system, prompt, `[PR #${prIid}] Sub ${index}/${totalIndex}`, {
        toolList,
        requiredToolList: [
            submitReviewHandoffTool(workspace, reviewHandoffList, reviewUnit, {
                getReadPathSet: () => readPathSet,
                requiredKnowledgePathList: prefetchedKnowledgePathList,
                getReadKnowledgePathSet: () => readKnowledgePathSet,
            }),
        ],
        endWhenRequiredToolsCalled: true,
        activityId,
        onUsage: (stepUsage) => activityService.addTokenUsage(activityId, stepUsage),
        onEvent,
    });

    const handoff = reviewHandoffList.find((item) => item.unitId === reviewUnit.id);
    if (!handoff) {
        throw new Error(
            `Sub agent failed to submit handoff for unit ${reviewUnit.id}: ${JSON.stringify({
                stepCount: result.stepCount,
                toolCallCount: result.toolCallCount,
            })}`,
        );
    }

    return {
        handoff,
        ...result.usage,
    };
}
