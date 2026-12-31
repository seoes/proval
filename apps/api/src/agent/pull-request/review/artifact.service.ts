import { buildArtifactDocument } from "@proval/asset/artifact";
import tokenCss from "@proval/asset/token.css" with { type: "text" };
import type { GitProvider } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { ReviewUnit } from "./plan.schema.js";
import { JobCanceledError, runAgentLoop } from "../../llm/loop.js";
import type { ActivityTokenUsage, AgentLoopEvent, LlmSender } from "../../llm/loop.js";
import { REVIEW_ARTIFACT } from "./artifact.prompt.js";
import { getFileDiffTool, submitArtifactTool } from "../tool";
import { getFileContentTool, globTool, grepTool, listDirectoryTool } from "../../shared/tool";
import { ActivityService } from "../../../api/activity/activity.service.js";
import { logAgentError } from "../../../util/log.js";

/** Rejects only when the job is canceled. Any other failure is logged and the review goes on with the pages submitted so far. */
export async function runReviewArtifactAgent(
    provider: GitProvider,
    workspace: Workspace,
    sender: LlmSender,
    pullRequestContextPrompt: string,
    prIid: number,
    reviewUnitList: ReviewUnit[],
    language: string,
    activityId: number,
    agentInstructionPrompt: string,
    signal: AbortSignal,
    onEvent?: (event: AgentLoopEvent) => void,
): Promise<ActivityTokenUsage> {
    const label = `[PR #${prIid}] Artifact`;
    const activityService = new ActivityService();
    const submitToolList = (["product", "code", "change"] as const).map((name) =>
        submitArtifactTool(name, language, async (body) => {
            await activityService.saveArtifact(activityId, name, body);
            try {
                await provider.uploadArtifact?.(
                    prIid,
                    name === "product" ? "Proval - Product" : name === "code" ? "Proval - Code" : "Proval - Change",
                    buildArtifactDocument(body, tokenCss),
                );
            } catch (error) {
                // The page is already saved. Failing here would make the model submit it again, and a second save is rejected.
                logAgentError(activityId, `${name} artifact upload failed`, error, label);
            }
        }),
    );
    // Summed here because a failed loop returns no usage, and its tokens still count.
    const usage: ActivityTokenUsage = { inputToken: 0, cachedInputToken: 0, outputToken: 0 };

    try {
        const result = await runAgentLoop(
            sender,
            [REVIEW_ARTIFACT, agentInstructionPrompt].filter(Boolean).join("\n\n"),
            [pullRequestContextPrompt, `# Review units\n\n${JSON.stringify(reviewUnitList)}`].join("\n\n"),
            label,
            {
                toolList: [
                    getFileDiffTool(workspace),
                    grepTool(workspace),
                    globTool(workspace),
                    listDirectoryTool(workspace),
                    getFileContentTool(workspace),
                ],
                requiredToolList: submitToolList,
                endWhenRequiredToolsCalled: true,
                maxSteps: 30,
                activityId,
                onUsage: async (stepUsage) => {
                    usage.inputToken += stepUsage.inputToken;
                    usage.cachedInputToken += stepUsage.cachedInputToken;
                    usage.outputToken += stepUsage.outputToken;
                    await activityService.addTokenUsage(activityId, stepUsage);
                },
                onEvent,
                signal,
                skipQuotaRequeue: true,
            },
        );
        const missingToolList = submitToolList.filter((tool) => !result.toolCallCount[tool.name]);
        if (missingToolList.length > 0) {
            throw new Error(
                `${missingToolList.map((tool) => tool.name).join(", ")} did not succeed within the step limit`,
            );
        }
    } catch (error) {
        if (error instanceof JobCanceledError) throw error;
        logAgentError(activityId, "artifact failed, the review continues", error, label);
    }
    return usage;
}
