import type { PullRequestReview, ReviewMeasureEvent } from "../index.js";
import type { ActivityTokenUsage, AgentLoopEvent } from "../../llm/loop.js";
import { postDevDebugPullRequestComment } from "../../shared/util/debug.js";
import { generatePullRequestPrompt } from "../prompt/context.js";
import { buildAgentInstructionPrompt } from "../prompt/agents-md.js";
import { runReviewPlanAgent } from "./plan.service.js";
import { runReviewArtifactAgent } from "./artifact.service.js";
import { runReviewSubAgent } from "./sub.service.js";
import type { ReviewHandoff } from "./handoff.schema.js";
import { runReviewWritingAgent, truncatePriorSummary } from "./writing.service.js";
import { buildFollowUpThreadContext, buildPushScopeContext } from "./follow-up.context.js";
import { logAgent, logAgentError } from "../../../util/log.js";
import { ActivityService } from "../../../api/activity/activity.service.js";
import { triagePullRequestReview } from "../triage/triage.service.js";
import { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import { loadPriorFindingList } from "./prior-finding.js";
import type { ApprovalEvidence, PriorFinding } from "./approval.js";

async function loadPriorBotSummary(
    provider: Parameters<PullRequestReview>[0]["provider"],
    prIid: number,
    activityId: number,
    label: string,
): Promise<string | null> {
    try {
        const bot = await provider.fetchCurrentUser();
        const commentList = await provider.fetchPullRequestCommentList(prIid);
        const botCommentList = [...commentList]
            .filter((comment) => comment.author === bot.username && comment.body.trim())
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
        const prior = botCommentList[botCommentList.length - 1];
        if (!prior) return null;
        return truncatePriorSummary(prior.body);
    } catch (error) {
        logAgentError(activityId, "prior bot summary load failed", error, label);
        return null;
    }
}

export const runPullRequestReview: PullRequestReview = async (params) => {
    const {
        provider,
        workspace,
        llmSender,
        prIid,
        isInlineReview,
        language,
        userPrompt = null,
        activityId,
        isFollowUpReview = false,
        previousHeadSha = null,
        previousStartSha = null,
        triageEnabled = false,
        artifactEnabled = false,
        approvalEnabled = false,
        reviewUnitCap = null,
        onEvent,
    } = params;
    const emit = (event: ReviewMeasureEvent) => onEvent?.(event);
    const startedAt = performance.now();
    let stepCount = 0;
    const toolCallCount: Record<string, number> = {};
    const emitLoop = (agent: string) => (event: AgentLoopEvent) => {
        if (event.type === "loop-end") {
            stepCount += event.stepCount;
            for (const [name, count] of Object.entries(event.toolCallCount)) {
                toolCallCount[name] = (toolCallCount[name] ?? 0) + count;
            }
        }
        emit({ type: "agent", agent, event });
    };
    const label = `[PR #${prIid}] Setup`;
    const activityService = new ActivityService();
    const artifactAbort = new AbortController();
    const artifactPromiseList: Promise<ActivityTokenUsage>[] = [];
    emit({ type: "phase-start", phase: "setup" });
    try {
        logAgent(activityId, "fetching pull request version", label);
        const detail = await provider.fetchPullRequestDetail(prIid);
        const version = await provider.fetchPullRequestVersion(prIid);
        const { baseSha, headSha, startSha } = version;
        logAgent(activityId, `version ready head=${headSha.slice(0, 12)}…`, label);
        await activityService.recordPullRequestVersion(activityId, headSha, startSha);

        await workspace.loadFromPullRequest({
            prIid,
            targetBranch: detail.targetBranch,
            headSha,
            startSha,
            baseSha,
            previousSha: previousHeadSha,
            previousStartSha,
        });

        const triage = await triagePullRequestReview({
            workspace,
            startSha,
            headSha,
            previous: previousHeadSha ? { headSha: previousHeadSha, startSha: previousStartSha } : null,
            title: detail.title,
            author: detail.author,
            enabled: triageEnabled,
            reviewUnitCap,
        });
        if (triage.deltaError) {
            logAgent(activityId, `triage compares the whole pull request because ${triage.deltaError}`, label);
        }
        const { record } = triage;
        logAgent(
            activityId,
            `triage ${record.depth} (${record.rule}): ${record.reason}, ${record.evidence.fileCount} files, ${record.evidence.lineCount} lines${triageEnabled ? "" : ", not applied because triage is off"}`,
            label,
        );
        if (triage.depth === "skip") {
            emit({ type: "phase-end", phase: "setup" });
            const approvalEvidence: ApprovalEvidence | null = approvalEnabled
                ? {
                      reviewedHeadSha: headSha,
                      isPlanCompleted: false,
                      reviewHandoffList: [],
                      priorFindingList: null,
                      priorFindingCheckList: null,
                      approvalRequest: null,
                  }
                : null;
            return {
                inputToken: 0,
                outputToken: 0,
                cachedInputToken: 0,
                reviewUnitList: [],
                skippedFileList: [],
                subAgentList: [],
                approvalEvidence,
            };
        }

        let priorFindingList: PriorFinding[] | null = null;
        if (approvalEnabled) {
            logAgent(activityId, "loading prior Proval findings", label);
            try {
                priorFindingList = await loadPriorFindingList(provider, prIid, activityId);
                logAgent(activityId, `prior findings ready (${priorFindingList.length})`, label);
            } catch (error) {
                priorFindingList = null;
                logAgentError(activityId, "prior finding list load failed, continuing without checks", error, label);
            }
        }

        let usePushScope = false;
        let pushScopePrompt: string | null = null;
        let previousShaForPrompt = previousHeadSha;

        if (previousHeadSha) {
            logAgent(
                activityId,
                `comparing push scope ${previousHeadSha.slice(0, 12)}… → ${headSha.slice(0, 12)}…`,
                label,
            );
            try {
                const pushFileList = await workspace.pushChangedFileList();
                const pushPathList = pushFileList
                    .map((file) => file.newPath || file.oldPath)
                    .filter((path) => path !== "");
                pushScopePrompt = buildPushScopeContext({
                    previousHeadSha,
                    headSha,
                    pushPathList,
                });
                usePushScope = true;
                logAgent(activityId, `push scope ready (${pushFileList.length} files)`, label);
            } catch (error) {
                previousShaForPrompt = null;
                logAgentError(activityId, "push scope failed, falling back to full pull request diffs", error, label);
            }
        }

        let symbolGraph: SymbolGraph | null = new SymbolGraph(workspace);
        try {
            await symbolGraph.load();
            logAgent(activityId, `symbol graph ready (${symbolGraph.symbolList.length} changed definitions)`, label);
        } catch (error) {
            symbolGraph = null;
            logAgentError(activityId, "symbol graph failed, reviewing without it", error, label);
        }
        const symbolGraphPrompt = symbolGraph?.summary() ?? null;

        logAgent(activityId, "building pull request prompt", label);
        let prompt = await generatePullRequestPrompt(workspace, prIid, version, previousShaForPrompt);
        const agentInstructionPrompt = await buildAgentInstructionPrompt(workspace, activityId, label);

        let priorBotSummary: string | null = null;
        let threadContext: string | null = null;
        if (isFollowUpReview) {
            logAgent(activityId, "loading prior bot review summary", label);
            priorBotSummary = await loadPriorBotSummary(provider, prIid, activityId, label);
            logAgent(activityId, "loading follow-up thread context", label);
            try {
                threadContext = await buildFollowUpThreadContext(provider, prIid);
            } catch (error) {
                logAgentError(activityId, "failed to load thread context", error, label);
            }
        }

        const promptPartList = [prompt, pushScopePrompt, threadContext, symbolGraphPrompt].filter(Boolean);
        prompt = promptPartList.join("\n\n");

        emit({ type: "phase-end", phase: "setup" });
        emit({ type: "phase-start", phase: "plan" });
        const planResult = await runReviewPlanAgent(
            provider,
            workspace,
            llmSender,
            prompt,
            prIid,
            activityId,
            isFollowUpReview,
            usePushScope,
            userPrompt,
            agentInstructionPrompt,
            emitLoop("plan"),
            triage.unitBudget,
            symbolGraph,
            priorFindingList,
        );
        emit({ type: "phase-end", phase: "plan" });
        const plannerSummary = planResult.plannerSummary;
        // Sub and writing agents get the pull request facts without the planner's workspace rules and thread context.
        const pullRequestPrompt = await generatePullRequestPrompt(workspace, prIid, version, previousShaForPrompt, {
            isWorkspacePromptIncluded: false,
        });
        const plannerSummaryPrompt = plannerSummary ? `# Planner summary\n\n${plannerSummary}` : null;
        const subPrompt = [pullRequestPrompt, plannerSummaryPrompt].filter(Boolean).join("\n\n");
        if (artifactEnabled && !previousHeadSha) {
            const artifactPromise = runReviewArtifactAgent(
                provider,
                workspace,
                llmSender,
                subPrompt,
                prIid,
                planResult.reviewUnitList,
                language,
                activityId,
                agentInstructionPrompt,
                artifactAbort.signal,
                emitLoop("artifact"),
            );
            // It can reject on cancel long before it is awaited below.
            artifactPromise.catch(() => {});
            artifactPromiseList.push(artifactPromise);
        }
        emit({ type: "phase-start", phase: "sub" });
        const total = planResult.reviewUnitList.length;
        const reviewHandoffList: ReviewHandoff[] = [];

        // Every sub agent shares this workspace and the cleanup in the finally
        // block below destroys it. Waiting for all of them to settle keeps a
        // single failure from leaving the rest running against a workspace that
        // no longer exists, which otherwise burns model token until the step
        // budget runs out.
        const subAgentSettledList = await Promise.allSettled(
            planResult.reviewUnitList.map(async (reviewUnit, index) => {
                emit({ type: "sub-start", index: index + 1, total });
                try {
                    const result = await runReviewSubAgent(
                        provider,
                        workspace,
                        llmSender,
                        subPrompt,
                        prIid,
                        reviewUnit,
                        reviewHandoffList,
                        index + 1,
                        total,
                        activityId,
                        usePushScope,
                        userPrompt,
                        agentInstructionPrompt,
                        emitLoop(`sub-${index + 1}`),
                    );
                    emit({ type: "sub-end", index: index + 1, ok: true });
                    return result;
                } catch (error) {
                    emit({ type: "sub-end", index: index + 1, ok: false });
                    throw error;
                }
            }),
        );
        emit({ type: "phase-end", phase: "sub" });
        emit({ type: "phase-start", phase: "writing" });

        const subAgentResultList: Awaited<ReturnType<typeof runReviewSubAgent>>[] = [];
        for (const settled of subAgentSettledList) {
            if (settled.status === "rejected") {
                throw settled.reason;
            }
            subAgentResultList.push(settled.value);
        }

        const sortedHandoffList = [...reviewHandoffList].sort((a, b) => a.unitId - b.unitId);
        const unitSummaryPrompt =
            sortedHandoffList.length > 0
                ? [
                      "# Unit summaries",
                      ...sortedHandoffList.map(
                          (handoff) =>
                              `## ${handoff.unitName}\n\nFiles: ${handoff.files.join(", ")}\n\n${handoff.summary}`,
                      ),
                  ].join("\n\n")
                : null;
        const writingContextPrompt = [
            pullRequestPrompt,
            pushScopePrompt,
            threadContext,
            plannerSummaryPrompt,
            unitSummaryPrompt,
        ]
            .filter(Boolean)
            .join("\n\n");

        const writingResult = await runReviewWritingAgent(
            provider,
            workspace,
            llmSender,
            writingContextPrompt,
            detail.title,
            detail.description,
            detail.author,
            prIid,
            baseSha,
            headSha,
            startSha,
            sortedHandoffList,
            isInlineReview,
            language,
            activityId,
            isFollowUpReview,
            priorBotSummary,
            userPrompt,
            agentInstructionPrompt,
            emitLoop("writing"),
            approvalEnabled,
            planResult.priorFindingCheckList,
        );
        emit({ type: "phase-end", phase: "writing" });
        emit({ type: "phase-start", phase: "finalize" });

        const artifactUsageList = await Promise.all(artifactPromiseList);
        const approvalEvidence: ApprovalEvidence | null = approvalEnabled
            ? {
                  reviewedHeadSha: headSha,
                  isPlanCompleted: plannerSummary !== null,
                  reviewHandoffList: sortedHandoffList,
                  priorFindingList,
                  priorFindingCheckList: planResult.priorFindingCheckList,
                  approvalRequest: writingResult.approvalRequest,
              }
            : null;

        const usage = {
            inputToken:
                planResult.inputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.inputToken, 0) +
                writingResult.inputToken +
                artifactUsageList.reduce((acc, curr) => acc + curr.inputToken, 0),
            outputToken:
                planResult.outputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.outputToken, 0) +
                writingResult.outputToken +
                artifactUsageList.reduce((acc, curr) => acc + curr.outputToken, 0),
            cachedInputToken:
                planResult.cachedInputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.cachedInputToken, 0) +
                writingResult.cachedInputToken +
                artifactUsageList.reduce((acc, curr) => acc + curr.cachedInputToken, 0),
        };

        await postDevDebugPullRequestComment(provider, prIid, activityId, {
            sender: llmSender,
            workflow: "PR Review",
            usage,
            fields: {
                "Pull Request IID": prIid,
                "Inline Review": isInlineReview,
                "Follow Up Review": isFollowUpReview,
                "Push Scope": usePushScope,
            },
        });

        const resultLabel = `[PR #${prIid}] Result`;
        const reviewedFileCount = new Set(sortedHandoffList.flatMap((handoff) => handoff.files)).size;
        logAgent(
            activityId,
            `reviewed ${reviewedFileCount} files in ${total} units, skipped ${planResult.skippedFileList.length} files`,
            resultLabel,
        );
        const findingCount = { critical: 0, problem: 0, suggestion: 0 };
        for (const finding of sortedHandoffList.flatMap((handoff) => handoff.findingList)) {
            findingCount[finding.severity]++;
        }
        logAgent(
            activityId,
            `found ${findingCount.critical} critical, ${findingCount.problem} problem, ${findingCount.suggestion} suggestion`,
            resultLabel,
        );
        const priorFindingCheckList = planResult.priorFindingCheckList ?? [];
        if (priorFindingCheckList.length > 0) {
            const resolvedCount = priorFindingCheckList.filter((check) => check.status === "resolved").length;
            logAgent(
                activityId,
                `prior findings: ${resolvedCount} resolved, ${priorFindingCheckList.length - resolvedCount} unresolved`,
                resultLabel,
            );
        }
        const toolCallList = Object.entries(toolCallCount).sort((a, b) => b[1] - a[1]);
        logAgent(
            activityId,
            `tools: ${toolCallList.reduce((sum, [, count]) => sum + count, 0)} calls (${toolCallList.map(([name, count]) => `${name}×${count}`).join(", ")})`,
            resultLabel,
        );
        logAgent(
            activityId,
            `completed in ${((performance.now() - startedAt) / 1000).toFixed(1)}s · ${stepCount} steps · in=${usage.inputToken} cached=${usage.cachedInputToken} out=${usage.outputToken}`,
            resultLabel,
        );

        emit({ type: "phase-end", phase: "finalize" });
        return {
            ...usage,
            reviewUnitList: planResult.reviewUnitList,
            skippedFileList: planResult.skippedFileList,
            subAgentList: subAgentResultList.map((result, index) => ({
                index: index + 1,
                total,
                reviewUnit: planResult.reviewUnitList[index],
                handoff: result.handoff,
                inputToken: result.inputToken,
                outputToken: result.outputToken,
                cachedInputToken: result.cachedInputToken,
            })),
            approvalEvidence,
        };
    } finally {
        // Artifact agents read the workspace, so they have to stop first. Their error must not replace the review error.
        artifactAbort.abort();
        await Promise.allSettled(artifactPromiseList);
        await workspace.clean();
    }
};
