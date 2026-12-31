import { ActivityService } from "../../api/activity/activity.service.js";
import { ModelProviderService } from "../../api/model/model.service.js";
import { decrypt } from "../../util/encrypt.js";
import { logAgent, logAgentError, logAgentResult, logAgentTool } from "../../util/log.js";
import type { ReasoningEffort } from "@proval/types";
import {
    UNTRUSTED_WARNING_SYSTEM_PROMPT,
    wrapUntrustedToolContent,
} from "../shared/prompt/untrusted-warning.prompt.js";
import { compressMessages, isContextLengthExceeded } from "./compress.js";
import { CatalogService } from "../../api/catalog/catalog.service.js";
import { classifyModelError } from "./retryable-error.js";

export interface AgentTool {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
    /** When true, serialized tool results are wrapped with untrusted-input delimiters. */
    untrustedResult?: boolean;
    execute: (args: Record<string, unknown>) => Promise<unknown>;
}

export interface ToolCall {
    id: string;
    name: string;
    arguments: string;
}

export interface Message {
    role: "system" | "user" | "assistant" | "tool";
    content: string | null;
    toolCalls?: ToolCall[];
    toolCallId?: string;
    responseOutputList?: unknown[];
    /** Chat Completions reasoning, sent back under the field name the provider used. */
    reasoning?: { field: "reasoning_content" | "reasoning"; text: string };
}

export type ActivityTokenUsage = {
    inputToken: number;
    outputToken: number;
    cachedInputToken: number;
};

export interface LlmResponse {
    message: Message;
    finishReason: string;
    requestId: string | null;
    usage: ActivityTokenUsage;
}

export interface LlmSender {
    send(messages: Message[], tools: AgentTool[]): Promise<LlmResponse>;
    getModel(): { model: string; provider: string; baseUrl: string; reasoningEffort?: ReasoningEffort };
}

export class JobCanceledError extends Error {
    constructor() {
        super("Job canceled by user");
        this.name = "JobCanceledError";
    }
}

export interface AgentRunResult {
    finalMessage: string | null;
    messages: Message[];
    stepCount: number;
    toolCallCount: Record<string, number>;
    usage: ActivityTokenUsage;
}

export type AgentLoopEvent =
    | { type: "request-retry"; attempt: number; status: number | null }
    | { type: "compression"; reason: "proactive" | "overflow" }
    | {
          type: "loop-end";
          outcome: "completed" | "max-steps";
          stepCount: number;
          toolCallCount: Record<string, number>;
          elapsedMs: number;
      };

export class ProviderRateLimitError extends Error {
    constructor(
        public readonly providerId: number,
        public readonly resetAt: Date,
    ) {
        super(`Provider rate limit reached for provider ${providerId}. Resume after ${resetAt.toISOString()}.`);
        this.name = "ProviderRateLimitError";
    }
}

export async function runAgentLoop(
    sender: LlmSender,
    system: string,
    prompt: string,
    label: string,
    options: {
        toolList?: (AgentTool | null)[];
        maxSteps?: number;
        requiredToolList?: (AgentTool | null)[];
        /**
         * Ends the loop as soon as every required tool has been called, instead of
         * asking the model for one further turn that only confirms it is finished.
         *
         * An agent whose output is delivered by a required tool has nothing left to
         * say once that tool has run, so that extra turn re-sends the whole
         * transcript to be told so. Off by default, because an agent that is meant
         * to keep working after calling a required tool would be cut short.
         */
        endWhenRequiredToolsCalled?: boolean;
        activityId: number;
        onUsage?: (usage: ActivityTokenUsage) => Promise<void>;
        /** Optional diagnostic event sink. Production calls omit it and keep their behavior. */
        onEvent?: (event: AgentLoopEvent) => void;
        /** Base delay before a model call is retried. Tests shorten it; production omits it. */
        retryBaseDelayMs?: number;
        /** Stops the loop before its next model call. A call already in flight is not interrupted. */
        signal?: AbortSignal;
        /** For an agent whose failure must not fail or requeue the activity when the provider quota runs out. */
        skipQuotaRequeue?: boolean;
    },
): Promise<AgentRunResult> {
    const startedAt = performance.now();
    const activityId = options.activityId;
    const activityService = new ActivityService();

    const { model: modelId } = sender.getModel();

    const catalogService = new CatalogService();
    const metadata = await catalogService.matchModel(modelId);

    let maximumContextLength = metadata?.limit.context ?? 1_000_000;
    const compressRatio = 0.5;

    async function stopIfCanceledOrFailed(): Promise<void> {
        if (options.signal?.aborted) throw new JobCanceledError();
        if (!(await activityService.isCanceledOrFailed(activityId))) {
            return;
        }
        const activity = await activityService.findById(activityId);
        const detail = activity?.errorMessage?.trim();
        const reason =
            activity?.status === "failed"
                ? "Job failed. Stopping agent loop."
                : "Job canceled by user. Stopping agent loop.";
        const message = detail ? `${reason} ${detail}` : reason;
        logAgent(activityId, message, label);
        throw new JobCanceledError();
    }

    try {
        const usage: ActivityTokenUsage = {
            inputToken: 0,
            cachedInputToken: 0,
            outputToken: 0,
        };

        const fullSystem = [system, UNTRUSTED_WARNING_SYSTEM_PROMPT].filter(Boolean).join("\n\n");

        const messages: Message[] = [
            { role: "system", content: fullSystem },
            { role: "user", content: prompt },
        ];

        let currentContextLength = 0;

        const maxSteps = options.maxSteps ?? 100;

        const optionalToolList = options.toolList?.filter((t) => t !== null) ?? [];
        const requiredToolList = options.requiredToolList?.filter((t) => t !== null) ?? [];
        const requiredToolNameList = requiredToolList.map((t) => t.name);

        const toolList: AgentTool[] = [];
        const seenNameSet = new Set<string>();
        for (const tool of [...optionalToolList, ...requiredToolList]) {
            if (seenNameSet.has(tool.name)) continue;
            seenNameSet.add(tool.name);
            toolList.push(tool);
        }

        logAgent(activityId, "loop started", label);

        const toolCallCount: Record<string, number> = {};
        let stepCount = 0;
        for (let step = 0; step < maxSteps; step++) {
            stepCount++;
            const remainingSteps = maxSteps - step;

            await stopIfCanceledOrFailed();

            const compressThreshold = maximumContextLength * compressRatio;

            if (currentContextLength > compressThreshold && messages.length > 2) {
                logAgent(activityId, "compressing context (proactive)", label);
                options.onEvent?.({ type: "compression", reason: "proactive" });
                const summary = await compressMessages(sender, messages, options.onUsage);
                messages.splice(2);
                messages.push({
                    role: "user",
                    content: [
                        "Context was compressed because it exceeded the model limit. Prior tool results were dropped. Re-read files if you need the full content.",
                        "",
                        "Compressed working memory:",
                        summary,
                    ].join("\n"),
                });
                currentContextLength = 0;
            }

            let messagesWithStepInfo: Message[] = [
                ...messages,
                {
                    role: "user",
                    content: `[Step Budget: ${stepCount}/${maxSteps} steps used, ${remainingSteps} remaining]`,
                },
            ];

            let response: LlmResponse | null = null;
            let lastError: unknown;
            for (let i = 0; i < 4; i++) {
                await stopIfCanceledOrFailed();
                try {
                    response = await sender.send(messagesWithStepInfo, toolList);
                    break;
                } catch (error: unknown) {
                    lastError = error;

                    const status = (error as { status: unknown }).status;

                    if (isContextLengthExceeded(error)) {
                        if (messages.length <= 2) {
                            throw error;
                        }

                        if (currentContextLength > 0) {
                            maximumContextLength = currentContextLength;
                        }

                        logAgent(activityId, "compressing context (overflow)", label);
                        options.onEvent?.({ type: "compression", reason: "overflow" });
                        const summary = await compressMessages(sender, messages, options.onUsage);
                        messages.splice(2);
                        messages.push({
                            role: "user",
                            content: [
                                "Context was compressed because it exceeded the model limit. Prior tool results were dropped. Re-read files if you need the full content.",
                                "",
                                "Compressed working memory:",
                                summary,
                            ].join("\n"),
                        });
                        currentContextLength = 0;
                        messagesWithStepInfo = [
                            ...messages,
                            {
                                role: "user",
                                content: `[Step Budget: ${stepCount}/${maxSteps} steps used, ${remainingSteps} remaining]`,
                            },
                        ];
                        continue;
                    }

                    // A rate failure keeps its three attempts. A transient one (timeout, reset
                    // socket, 5xx) gets four, spaced further apart, because the provider
                    // usually recovers within a minute and failing here throws away every
                    // token the review has spent so far.
                    const kind = classifyModelError(error);
                    const attemptLimit = kind === "transient" ? 4 : 3;
                    if (kind === null || i + 1 >= attemptLimit) {
                        throw error;
                    }

                    options.onEvent?.({
                        type: "request-retry",
                        attempt: i + 1,
                        status: typeof status === "number" ? status : null,
                    });
                    logAgentError(activityId, "agent loop failed", error, label);
                    logAgent(activityId, `→ retrying (${kind})… ${i + 1}/${attemptLimit - 1}`, label);

                    const baseDelayMs = options.retryBaseDelayMs ?? 1000;
                    const delayMs = kind === "transient" ? baseDelayMs * 5 * 3 ** i : baseDelayMs * 2 ** i;
                    await new Promise((resolve) => setTimeout(resolve, delayMs));
                }
            }

            if (!response) {
                throw lastError ?? new Error("No response from agent");
            }

            usage.inputToken += response.usage.inputToken;
            usage.cachedInputToken += response.usage.cachedInputToken;
            usage.outputToken += response.usage.outputToken;

            currentContextLength = response.usage.inputToken;

            if (options.onUsage) {
                await options.onUsage({
                    inputToken: response.usage.inputToken,
                    cachedInputToken: response.usage.cachedInputToken,
                    outputToken: response.usage.outputToken,
                });
            }

            if (!response.message.toolCalls || response.message.toolCalls.length === 0) {
                if (
                    requiredToolNameList.length > 0 &&
                    requiredToolNameList.some(
                        (toolName) => toolCallCount[toolName] === undefined || toolCallCount[toolName] === 0,
                    )
                ) {
                    const missingToolNameList = requiredToolNameList.filter(
                        (toolName) => toolCallCount[toolName] === undefined || toolCallCount[toolName] === 0,
                    );
                    messages.push(response.message);
                    messages.push({
                        role: "user",
                        content: `[Required tool not called: ${missingToolNameList.join(", ")}]`,
                    });
                    continue;
                }
                const result: AgentRunResult = {
                    finalMessage: response.message.content,
                    messages,
                    stepCount,
                    toolCallCount,
                    usage,
                };
                options.onEvent?.({
                    type: "loop-end",
                    outcome: "completed",
                    stepCount,
                    toolCallCount: { ...toolCallCount },
                    elapsedMs: performance.now() - startedAt,
                });
                logAgentResult(activityId, label, result, performance.now() - startedAt, "completed");
                return result;
            }

            // Check if approaching max steps - stop gracefully
            if (step >= maxSteps - 1) {
                const result: AgentRunResult = {
                    finalMessage:
                        response.message.content ??
                        "Maximum steps reached. The agent was unable to complete the task within the allowed steps.",
                    messages,
                    stepCount,
                    toolCallCount,
                    usage,
                };
                options.onEvent?.({
                    type: "loop-end",
                    outcome: "max-steps",
                    stepCount,
                    toolCallCount: { ...toolCallCount },
                    elapsedMs: performance.now() - startedAt,
                });
                logAgent(activityId, `stopping at max steps (${maxSteps})`, label);
                logAgentResult(activityId, label, result, performance.now() - startedAt, "max_steps");
                return result;
            }

            messages.push(response.message);

            logAgent(activityId, `step ${stepCount}: ${response.message.toolCalls.length} tool call(s)`, label);

            await stopIfCanceledOrFailed();

            const results = await Promise.all(
                response.message.toolCalls.map(async (tc) => {
                    const toolLog = { label, toolName: tc.name, toolCallId: crypto.randomUUID() };
                    logAgentTool(activityId, { ...toolLog, type: "tool-call", message: tc.arguments });
                    const tool = toolList.find((t) => t.name === tc.name);
                    if (!tool) {
                        logAgentTool(activityId, {
                            ...toolLog,
                            type: "tool-error",
                            message: `Unknown tool ${tc.name}`,
                        });
                        return {
                            toolCallId: tc.id,
                            content: JSON.stringify({ error: `Unknown tool: ${tc.name}` }),
                        };
                    }

                    let args: Record<string, unknown>;
                    try {
                        args = JSON.parse(tc.arguments);
                    } catch (error) {
                        const errorMsg = error instanceof Error ? error.message : String(error);
                        logAgentTool(activityId, { ...toolLog, type: "tool-error", message: errorMsg }, error);
                        // tc is in history already and some providers reject invalid JSON arguments on the next request
                        tc.arguments = "{}";
                        return {
                            toolCallId: tc.id,
                            content: JSON.stringify({ error: `Invalid JSON arguments: ${errorMsg}` }),
                        };
                    }

                    try {
                        const result = await tool.execute(args);
                        toolCallCount[tool.name] = (toolCallCount[tool.name] ?? 0) + 1;
                        let content = typeof result === "string" ? result : (JSON.stringify(result) ?? "null");
                        const isToolError =
                            result !== null &&
                            typeof result === "object" &&
                            "error" in result &&
                            typeof result.error === "string";
                        logAgentTool(activityId, {
                            ...toolLog,
                            type: isToolError ? "tool-error" : "tool-result",
                            message: content,
                        });
                        if (tool.untrustedResult) {
                            content = wrapUntrustedToolContent(content);
                        }
                        return { toolCallId: tc.id, content };
                    } catch (err) {
                        const errorMsg = err instanceof Error ? err.message : String(err);
                        logAgentTool(activityId, { ...toolLog, type: "tool-error", message: errorMsg }, err);
                        return { toolCallId: tc.id, content: JSON.stringify({ error: errorMsg }) };
                    }
                }),
            );

            for (const r of results) {
                messages.push({
                    role: "tool",
                    content: r.content,
                    toolCallId: r.toolCallId,
                });
            }

            if (
                options.endWhenRequiredToolsCalled &&
                requiredToolNameList.length > 0 &&
                requiredToolNameList.every((toolName) => (toolCallCount[toolName] ?? 0) > 0)
            ) {
                // The agent delivered its output through the required tool, so the
                // turn that would follow can only confirm it is done, at the cost of
                // re-sending the entire transcript. This is each agent's largest
                // request, because the transcript is never longer than it is here.
                const result: AgentRunResult = {
                    finalMessage: response.message.content,
                    messages,
                    stepCount,
                    toolCallCount: { ...toolCallCount },
                    usage,
                };
                options.onEvent?.({
                    type: "loop-end",
                    outcome: "completed",
                    stepCount,
                    toolCallCount: { ...toolCallCount },
                    elapsedMs: performance.now() - startedAt,
                });
                logAgent(activityId, "every required tool has been called, ending the loop", label);
                logAgentResult(activityId, label, result, performance.now() - startedAt, "completed");
                return result;
            }
        }
    } catch (error: unknown) {
        if (error instanceof JobCanceledError) {
            throw error;
        }
        try {
            const activity = await activityService.findById(activityId);
            if (activity?.modelProviderId != null && !options.skipQuotaRequeue) {
                const modelProviderService = new ModelProviderService();
                const provider = await modelProviderService.findById(activity.modelProviderId);
                if (provider.apiKey) {
                    const quota = await modelProviderService.getQuotaFromUrl(
                        provider.baseUrl,
                        decrypt(provider.apiKey),
                    );
                    if (quota) {
                        const now = new Date();
                        let resetAt: Date | null = null;
                        let windowName = "";
                        for (const item of [
                            { window: quota.fiveHour, name: "5 hour" },
                            { window: quota.weekly, name: "Weekly" },
                            { window: quota.monthly, name: "Monthly" },
                        ]) {
                            if (!item.window || item.window.usage < 100 || item.window.resetAt <= now) continue;
                            if (resetAt == null || item.window.resetAt > resetAt) {
                                resetAt = item.window.resetAt;
                                windowName = item.name;
                            }
                        }
                        if (resetAt) {
                            const message = `${windowName} quota is exhausted`;
                            await modelProviderService.setRateLimit(provider.id, resetAt, message);
                            await activityService.requeueByModelProviderId(provider.id, message);
                            throw new ProviderRateLimitError(provider.id, resetAt);
                        }
                    }
                }
            }
        } catch (quotaError) {
            if (quotaError instanceof ProviderRateLimitError) throw quotaError;
        }
        logAgentError(activityId, "agent loop failed", error, label);
        throw error;
    }
    throw new Error(`${label} loop exited unexpectedly`);
}
