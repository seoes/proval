import type { PullRequestReview, ReviewMeasureEvent } from "../index.js";
import type { AgentLoopEvent } from "../../llm/loop.js";
import { postDevDebugPullRequestComment } from "../../shared/util/debug.js";
import { generatePullRequestPrompt } from "../prompt/context.js";
import { buildAgentInstructionPrompt } from "../prompt/agents-md.js";
import { runReviewPlanAgent } from "./plan.service.js";
import { runReviewSubAgent } from "./sub.service.js";
import type { ReviewHandoff } from "./handoff.schema.js";
import { runReviewWritingAgent, truncatePriorSummary } from "./writing.service.js";
import { buildFollowUpThreadContext, buildPushScopeContext } from "./follow-up.context.js";
import { logAgent, logAgentError } from "../../../util/log.js";
import { ActivityService } from "../../../api/activity/activity.service.js";
import { triagePullRequestReview } from "../triage/triage.service.js";
import { SymbolGraph } from "../../../git-provider/symbol-graph.js";
import {
    buildKnowledgePrompt,
    buildPrefetchedKnowledgeContext,
    prefetchPullRequestKnowledge,
} from "../../../knowledge/knowledge.service.js";
import { isGeneratedPath } from "../triage/rules.js";
import { buildLocalContextPrompt, discoverLocalReviewContext } from "./local-context.js";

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
        reviewUnitCap = null,
        knowledgeContext = null,
        onEvent,
    } = params;
    const emit = (event: ReviewMeasureEvent) => onEvent?.(event);
    const emitLoop = (agent: string) => (event: AgentLoopEvent) => emit({ type: "agent", agent, event });
    const label = `[PR #${prIid}] Setup`;
    const activityService = new ActivityService();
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
            return {
                inputToken: 0,
                outputToken: 0,
                cachedInputToken: 0,
                reviewUnitList: [],
                skippedFileList: [],
                subAgentList: [],
            };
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
        const activeKnowledgeContext =
            knowledgeContext && knowledgeContext.sourceList.length > 0 ? knowledgeContext : null;
        const knowledgePrompt = activeKnowledgeContext ? buildKnowledgePrompt(activeKnowledgeContext.sourceList) : "";

        const changedFileList = await workspace.changedFiles();
        const pathList = changedFileList.map((file) => file.newPath || file.oldPath).filter((path) => path !== "");
        const diffTextList: string[] = [];
        for (const filePath of pathList.slice(0, 8)) {
            try {
                const fileDiff = await workspace.getFileDiff(filePath, "start");
                if (fileDiff.diff) diffTextList.push(fileDiff.diff.slice(0, 8000));
            } catch {
                // ignore individual file diff error
            }
        }

        let localRelatedBySourceMap = new Map<string, { path: string; reason: string }[]>();
        let localContextPrompt: string | null = null;
        try {
            const localContext = await discoverLocalReviewContext(workspace, pathList, diffTextList);
            localRelatedBySourceMap = localContext.relatedBySourceMap;
            localContextPrompt = buildLocalContextPrompt(localContext) || null;
            if (localContext.relatedList.length > 0 || localContext.hygieneNoteList.length > 0) {
                logAgent(
                    activityId,
                    `local context discovered ${localContext.relatedList.length} file(s), ${localContext.hygieneNoteList.length} hygiene note(s)`,
                    label,
                );
            }
        } catch (error) {
            logAgentError(activityId, "local context discovery failed, continuing without it", error, label);
        }

        let prefetchedKnowledgePrompt: string | null = null;
        let prefetchedKnowledgePathList: string[] = [];
        if (activeKnowledgeContext) {
            logAgent(
                activityId,
                `knowledge base enabled (${activeKnowledgeContext.sourceList.length} source(s))`,
                label,
            );
            try {
                const fileExcerptList: string[] = [];
                const readablePathList = pathList.filter((filePath) => !isGeneratedPath(filePath)).slice(0, 5);
                for (const filePath of readablePathList) {
                    try {
                        const content = await workspace.read(filePath);
                        if (content) fileExcerptList.push(content.slice(0, 8000));
                    } catch {
                        // ignore deleted or unreadable file
                    }
                }
                const hitList = await prefetchPullRequestKnowledge(
                    activeKnowledgeContext.sourceList,
                    {
                        title: detail.title,
                        description: detail.description,
                        pathList,
                        diffTextList,
                        fileExcerptList,
                    },
                    {
                        maxHitCount: Math.min(activeKnowledgeContext.maxSearchResultCount ?? 5, 5),
                        repositoryPath: activeKnowledgeContext.repositoryPath,
                        workflow: activeKnowledgeContext.workflow,
                    },
                );
                prefetchedKnowledgePrompt = buildPrefetchedKnowledgeContext(hitList) || null;
                prefetchedKnowledgePathList = hitList.slice(0, 2).map((h) => h.path);
                logAgent(
                    activityId,
                    hitList.length > 0
                        ? `knowledge pre-fetch matched ${hitList.length} note(s): ${hitList.map((h) => `${h.sourceName}:${h.path}`).join(", ")}`
                        : "knowledge pre-fetch matched 0 notes",
                    label,
                );
            } catch (error) {
                logAgentError(activityId, "knowledge pre-fetch failed, continuing with tools only", error, label);
            }
        }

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

        const promptPartList = [
            prompt,
            pushScopePrompt,
            threadContext,
            symbolGraphPrompt,
            localContextPrompt,
            prefetchedKnowledgePrompt,
        ].filter(Boolean);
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
            activeKnowledgeContext,
            knowledgePrompt,
            localRelatedBySourceMap,
        );
        emit({ type: "phase-end", phase: "plan" });
        const plannerSummary = planResult.plannerSummary;
        // Sub and writing agents get the pull request facts without the planner's workspace rules and thread context.
        const pullRequestPrompt = await generatePullRequestPrompt(workspace, prIid, version, previousShaForPrompt, {
            isWorkspacePromptIncluded: false,
        });
        const plannerSummaryPrompt = plannerSummary ? `# Planner summary\n\n${plannerSummary}` : null;
        const subPrompt = [pullRequestPrompt, plannerSummaryPrompt, localContextPrompt, prefetchedKnowledgePrompt]
            .filter(Boolean)
            .join("\n\n");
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
                        activeKnowledgeContext,
                        knowledgePrompt,
                        prefetchedKnowledgePathList,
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
        const writingContextPrompt = [
            pullRequestPrompt,
            pushScopePrompt,
            threadContext,
            plannerSummaryPrompt,
            sortedHandoffList.length > 0
                ? [
                      "# Unit summaries",
                      ...sortedHandoffList.map(
                          (handoff) =>
                              `## ${handoff.unitName}\n\nFiles: ${handoff.files.join(", ")}\n\n${handoff.summary}`,
                      ),
                  ].join("\n\n")
                : null,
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
        );
        emit({ type: "phase-end", phase: "writing" });
        emit({ type: "phase-start", phase: "finalize" });

        const usage = {
            inputToken:
                planResult.inputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.inputToken, 0) +
                writingResult.inputToken,
            outputToken:
                planResult.outputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.outputToken, 0) +
                writingResult.outputToken,
            cachedInputToken:
                planResult.cachedInputToken +
                subAgentResultList.reduce((acc, curr) => acc + curr.cachedInputToken, 0) +
                writingResult.cachedInputToken,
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
        };
    } finally {
        await workspace.clean();
    }
};
