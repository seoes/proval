import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import type { AgentTool, LlmResponse, LlmSender } from "./loop.js";

// util/log.ts constructs ActivityService at module load; importing it first avoids the circular init order.
await import("../../util/log.js");
const { ActivityService } = await import("../../api/activity/activity.service.js");
const { runAgentLoop } = await import("./loop.js");

// mock.module is never undone and would leak into every test file that runs after this one.
const spyList: ReturnType<typeof spyOn>[] = [];

beforeAll(() => {
    spyList.push(
        spyOn(ActivityService.prototype, "isCanceledOrFailed").mockResolvedValue(false),
        spyOn(ActivityService.prototype, "findById").mockResolvedValue(null),
        spyOn(ActivityService.prototype, "appendLog").mockResolvedValue(undefined),
        spyOn(console, "log").mockImplementation(() => {}),
        spyOn(console, "error").mockImplementation(() => {}),
    );
});

afterAll(() => {
    for (const spy of spyList) spy.mockRestore();
});

function assistantDone(content: string, inputToken = 100): LlmResponse {
    return {
        message: { role: "assistant", content, toolCalls: undefined },
        finishReason: "stop",
        requestId: null,
        usage: { inputToken, cachedInputToken: 0, outputToken: 10 },
    };
}

function assistantWithTool(inputToken = 100): LlmResponse {
    return {
        message: {
            role: "assistant",
            content: null,
            toolCalls: [{ id: "tc1", name: "noop", arguments: "{}" }],
        },
        finishReason: "tool_calls",
        requestId: null,
        usage: { inputToken, cachedInputToken: 0, outputToken: 10 },
    };
}

const noopTool: AgentTool = {
    name: "noop",
    description: "noop",
    parameters: { type: "object", properties: {} },
    execute: async () => "ok",
};

it("retains Responses output when continuing after text and tool calls", async () => {
    const textResponse = assistantDone("Still reviewing");
    textResponse.message.responseOutputList = [
        { type: "reasoning", id: "rs_text", summary: [], encrypted_content: "encrypted-text" },
    ];
    const toolResponse = assistantWithTool();
    toolResponse.message.responseOutputList = [
        { type: "reasoning", id: "rs_tool", summary: [], encrypted_content: "encrypted-tool" },
        { type: "function_call", id: "fc1", call_id: "tc1", name: "noop", arguments: "{}" },
    ];
    let sendCount = 0;
    const sender: LlmSender = {
        getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
        async send(messageList) {
            sendCount++;
            if (sendCount === 1) return textResponse;
            expect(messageList.find((message) => message.content === "Still reviewing")?.responseOutputList).toEqual(
                textResponse.message.responseOutputList,
            );
            if (sendCount === 2) return toolResponse;
            expect(messageList.find((message) => message.toolCalls)?.responseOutputList).toEqual(
                toolResponse.message.responseOutputList,
            );
            return assistantDone("Finished");
        },
    };

    const result = await runAgentLoop(sender, "sys", "task", "test", {
        activityId: -1,
        requiredToolList: [noopTool],
        maxSteps: 4,
    });
    expect(result.finalMessage).toBe("Finished");
    expect(result.toolCallCount.noop).toBe(1);
});

it("returns invalid tool arguments to the model and keeps valid JSON in history", async () => {
    const badResponse = assistantWithTool();
    badResponse.message.toolCalls = [{ id: "tc1", name: "noop", arguments: '{"a":1}{"a":2}' }];
    let sendCount = 0;
    const sender: LlmSender = {
        getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
        async send(messageList) {
            sendCount++;
            if (sendCount === 1) return badResponse;
            expect(messageList.find((message) => message.toolCalls)?.toolCalls?.[0]?.arguments).toBe("{}");
            expect(messageList.find((message) => message.role === "tool")?.content).toContain("Invalid JSON arguments");
            return assistantDone("Finished");
        },
    };

    const result = await runAgentLoop(sender, "sys", "task", "test", {
        activityId: -1,
        toolList: [noopTool],
        maxSteps: 4,
    });
    expect(result.finalMessage).toBe("Finished");
    expect(result.toolCallCount.noop).toBeUndefined();
});

describe("runAgentLoop context compression", () => {
    it("recovers from overflow by compacting and keeps system plus original user", async () => {
        let agentSendCount = 0;
        let compressSendCount = 0;

        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send(_messages, tools) {
                if (tools.length === 0) {
                    compressSendCount++;
                    return assistantDone("inspected src/a.ts", 50);
                }

                agentSendCount++;
                if (agentSendCount === 1) {
                    return assistantWithTool(200);
                }
                if (agentSendCount === 2) {
                    throw new Error("maximum context length exceeded");
                }
                return assistantDone("finished", 300);
            },
        };

        const result = await runAgentLoop(sender, "sys", "task", "test", {
            activityId: -1,
            toolList: [noopTool],
            maxSteps: 5,
        });

        expect(result.finalMessage).toBe("finished");
        expect(compressSendCount).toBe(1);
        expect(result.messages).toHaveLength(3);
        expect(result.messages[0].role).toBe("system");
        expect(result.messages[1].content).toBe("task");
        expect(result.messages[2].role).toBe("user");
        expect(result.messages[2].content).toContain("Compressed working memory:");
        expect(result.messages[2].content).toContain("inspected src/a.ts");
    });

    it("compresses proactively when current context exceeds ratio of maximum", async () => {
        let agentSendCount = 0;
        let compressSendCount = 0;

        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send(_messages, tools) {
                if (tools.length === 0) {
                    compressSendCount++;
                    return assistantDone("proactive summary", 40);
                }

                agentSendCount++;
                if (agentSendCount === 1) {
                    return assistantWithTool(600_000);
                }
                return assistantDone("done after proactive compress", 200);
            },
        };

        const result = await runAgentLoop(sender, "sys", "task", "test", {
            activityId: -1,
            toolList: [noopTool],
            maxSteps: 5,
        });

        expect(compressSendCount).toBe(1);
        expect(result.finalMessage).toBe("done after proactive compress");
        expect(result.messages.some((message) => message.content?.includes("proactive summary"))).toBe(true);
    });

    it("drops turns during summarize when compress send overflows twice", async () => {
        let agentSendCount = 0;
        let compressSendCount = 0;

        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send(_messages, tools) {
                if (tools.length === 0) {
                    compressSendCount++;
                    if (compressSendCount <= 2) {
                        throw new Error("prompt is too long");
                    }
                    return assistantDone("summary after drops", 30);
                }

                agentSendCount++;
                if (agentSendCount <= 3) {
                    return assistantWithTool(200);
                }
                if (agentSendCount === 4) {
                    throw new Error("maximum context length exceeded");
                }
                return assistantDone("done", 100);
            },
        };

        const result = await runAgentLoop(sender, "sys", "task", "test", {
            activityId: -1,
            toolList: [noopTool],
            maxSteps: 8,
        });

        expect(compressSendCount).toBe(3);
        expect(result.messages[2].content).toContain("summary after drops");
        expect(result.finalMessage).toBe("done");
    });
});

function assistantWithNamedTool(toolName: string, callId: string, inputToken = 100): LlmResponse {
    return {
        message: {
            role: "assistant",
            content: null,
            toolCalls: [{ id: callId, name: toolName, arguments: "{}" }],
        },
        finishReason: "tool_calls",
        requestId: null,
        usage: { inputToken, cachedInputToken: 0, outputToken: 10 },
    };
}

function recordingTool(name: string, calls: string[]): AgentTool {
    return {
        name,
        description: name,
        parameters: { type: "object", properties: {} },
        execute: async () => {
            calls.push(name);
            return "ok";
        },
    };
}

describe("runAgentLoop ending once the required tools have been called", () => {
    it("stops after the required tool runs instead of spending another request", async () => {
        const sent: number[] = [];
        const calls: string[] = [];
        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send() {
                sent.push(sent.length);
                if (sent.length === 1) {
                    return assistantWithNamedTool("submit", "tc1");
                }
                return assistantDone("this turn should never be requested");
            },
        };

        const result = await runAgentLoop(sender, "sys", "prompt", "label", {
            requiredToolList: [recordingTool("submit", calls)],
            endWhenRequiredToolsCalled: true,
            activityId: 1,
        });

        // One request, not two: the confirming turn is what this option removes.
        expect(sent).toHaveLength(1);
        expect(calls).toEqual(["submit"]);
        expect(result.toolCallCount.submit).toBe(1);
        expect(result.stepCount).toBe(1);
    });

    it("still asks for another turn when the option is off", async () => {
        const sent: number[] = [];
        const calls: string[] = [];
        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send() {
                sent.push(sent.length);
                if (sent.length === 1) {
                    return assistantWithNamedTool("submit", "tc1");
                }
                return assistantDone("done");
            },
        };

        const result = await runAgentLoop(sender, "sys", "prompt", "label", {
            requiredToolList: [recordingTool("submit", calls)],
            activityId: 1,
        });

        expect(sent).toHaveLength(2);
        expect(result.finalMessage).toBe("done");
    });

    it("waits for every required tool, not just the first", async () => {
        const sent: number[] = [];
        const calls: string[] = [];
        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send() {
                sent.push(sent.length);
                if (sent.length === 1) return assistantWithNamedTool("first", "tc1");
                if (sent.length === 2) return assistantWithNamedTool("second", "tc2");
                return assistantDone("this turn should never be requested");
            },
        };

        const result = await runAgentLoop(sender, "sys", "prompt", "label", {
            requiredToolList: [recordingTool("first", calls), recordingTool("second", calls)],
            endWhenRequiredToolsCalled: true,
            activityId: 1,
        });

        expect(sent).toHaveLength(2);
        expect(calls).toEqual(["first", "second"]);
        expect(result.stepCount).toBe(2);
    });

    it("does not end early when only an optional tool was called", async () => {
        const sent: number[] = [];
        const calls: string[] = [];
        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send() {
                sent.push(sent.length);
                if (sent.length === 1) return assistantWithNamedTool("noop", "tc1");
                if (sent.length === 2) return assistantWithNamedTool("submit", "tc2");
                return assistantDone("this turn should never be requested");
            },
        };

        await runAgentLoop(sender, "sys", "prompt", "label", {
            toolList: [recordingTool("noop", calls)],
            requiredToolList: [recordingTool("submit", calls)],
            endWhenRequiredToolsCalled: true,
            activityId: 1,
        });

        expect(sent).toHaveLength(2);
        expect(calls).toEqual(["noop", "submit"]);
    });

    it("leaves an agent with no required tool unaffected", async () => {
        const sent: number[] = [];
        const sender: LlmSender = {
            getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
            async send() {
                sent.push(sent.length);
                if (sent.length === 1) return assistantWithTool();
                return assistantDone("finished");
            },
        };

        const result = await runAgentLoop(sender, "sys", "prompt", "label", {
            toolList: [noopTool],
            endWhenRequiredToolsCalled: true,
            activityId: 1,
        });

        expect(sent).toHaveLength(2);
        expect(result.finalMessage).toBe("finished");
    });
});

describe("model call retries", () => {
    const sender = (failures: unknown[]): { sender: LlmSender; calls: () => number } => {
        let count = 0;
        return {
            calls: () => count,
            sender: {
                getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
                async send() {
                    count++;
                    const failure = failures.shift();
                    if (failure !== undefined) throw failure;
                    return assistantDone("done");
                },
            },
        };
    };

    it("retries a timed out call instead of failing the loop", async () => {
        const timeout = Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" });
        const reset = Object.assign(new Error("socket closed"), { code: "ECONNRESET" });
        const s = sender([timeout, reset, timeout]);
        const result = await runAgentLoop(s.sender, "system", "prompt", "test", {
            activityId: 9001,
            retryBaseDelayMs: 1,
        });
        expect(result.finalMessage).toBe("done");
        expect(s.calls()).toBe(4);
    });

    it("gives up after four transient failures", async () => {
        const timeout = Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" });
        const s = sender([timeout, timeout, timeout, timeout]);
        await expect(
            runAgentLoop(s.sender, "system", "prompt", "test", { activityId: 9002, retryBaseDelayMs: 1 }),
        ).rejects.toThrow("Request timed out.");
        expect(s.calls()).toBe(4);
    });

    it("does not retry an authentication failure", async () => {
        const s = sender([Object.assign(new Error("unauthorized"), { status: 401 })]);
        await expect(
            runAgentLoop(s.sender, "system", "prompt", "test", { activityId: 9003, retryBaseDelayMs: 1 }),
        ).rejects.toThrow("unauthorized");
        expect(s.calls()).toBe(1);
    });

    it("keeps three attempts for a rate limit", async () => {
        const limited = Object.assign(new Error("slow down"), { status: 429 });
        const s = sender([limited, limited, limited]);
        await expect(
            runAgentLoop(s.sender, "system", "prompt", "test", { activityId: 9004, retryBaseDelayMs: 1 }),
        ).rejects.toThrow("slow down");
        expect(s.calls()).toBe(3);
    });

    it("makes no model call once its signal is aborted", async () => {
        const s = sender([]);
        await expect(
            runAgentLoop(s.sender, "system", "prompt", "test", { activityId: 9005, signal: AbortSignal.abort() }),
        ).rejects.toThrow("Job canceled");
        expect(s.calls()).toBe(0);
    });
});
