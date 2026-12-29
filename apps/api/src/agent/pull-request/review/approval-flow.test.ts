import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { MockProvider } from "../../../../mock/provider.js";
import type { LlmResponse, LlmSender } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";

let ActivityService: typeof import("../../../api/activity/activity.service.js").ActivityService;
let CommentService: typeof import("../../../api/comment/comment.service.js").CommentService;
let SymbolGraph: typeof import("../../../git-provider/symbol-graph.js").SymbolGraph;
let runPullRequestReview: typeof import("./index.js").runPullRequestReview;

const changedFile = {
    oldPath: "src/a.ts",
    newPath: "src/a.ts",
    newFile: false,
    renamedFile: false,
    deletedFile: false,
};

const fakeWorkspace = {
    async loadFromPullRequest() {},
    async changedFiles() {
        return [changedFile];
    },
    async list() {
        return [];
    },
    isPullRequest() {
        return true;
    },
    async loadAgentInstructionList() {
        return { fileList: [], hasOverflow: false };
    },
    async clean() {},
} as unknown as Workspace;

function createProvider(botCommentBody: string | null = "Prior bot summary finding") {
    return new MockProvider({
        detail: {
            title: "Test",
            description: null,
            sourceBranch: "feature",
            targetBranch: "main",
            author: "dev",
            state: "opened",
        },
        diffs: [],
        commentList:
            botCommentBody === null
                ? []
                : [
                      {
                          id: 100,
                          body: botCommentBody,
                          author: "test_bot",
                          createdAt: "2026-08-13T00:00:00Z",
                      },
                  ],
    });
}

function toolCall(name: string, args: Record<string, unknown>, id: string) {
    return { id, name, arguments: JSON.stringify(args) };
}

function createSender(options: { commentBeforeApprovalRequest?: boolean } = {}) {
    const seenToolNameList: string[] = [];
    const seenOfferedToolNameList: string[] = [];
    const seenSystemList: string[] = [];
    const seenPromptList: string[] = [];
    const usage = { inputToken: 1, cachedInputToken: 0, outputToken: 1 };
    const sender: LlmSender = {
        getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
        async send(messages, toolList): Promise<LlmResponse> {
            const system = String(messages[0]?.content ?? "");
            const prompt = messages
                .slice(1)
                .map((m) => String(m.content ?? ""))
                .join("\n\n");
            seenSystemList.push(system);
            seenPromptList.push(prompt);
            seenOfferedToolNameList.push(...toolList.map((t) => t.name));
            const nameSet = new Set(toolList.map((t) => t.name));
            const isWriting = nameSet.has("post_pull_request_comment");
            if (nameSet.has("submit_review_handoff")) {
                const call = toolCall(
                    "submit_review_handoff",
                    { summary: "Unit summary", findingList: [], goodPointList: [] },
                    "s-handoff",
                );
                seenToolNameList.push(call.name);
                return {
                    message: { role: "assistant", content: null, toolCalls: [call] },
                    finishReason: "tool_calls",
                    requestId: null,
                    usage,
                };
            }
            const callList = isWriting
                ? [
                      nameSet.has("request_pull_request_approval")
                          ? toolCall(
                                "request_pull_request_approval",
                                { isRequested: true, reason: "All prior findings resolved" },
                                "w-approval",
                            )
                          : null,
                      toolCall("post_pull_request_comment", { body: "Review summary", isGood: true }, "w-comment"),
                  ].filter((call): call is NonNullable<typeof call> => call !== null)
                : [
                      toolCall(
                          "append_review_unit",
                          { files: ["src/a.ts"], name: "unit", description: "d", related: [], references: [] },
                          "p-unit",
                      ),
                      nameSet.has("submit_prior_finding_check")
                          ? toolCall(
                                "submit_prior_finding_check",
                                {
                                    checkList: [
                                        {
                                            id: "p-1",
                                            status: "resolved",
                                            evidence: "Fixed at head",
                                        },
                                    ],
                                },
                                "p-check",
                            )
                          : null,
                      toolCall("submit_summary", { summary: "Summary" }, "p-summary"),
                  ].filter((call): call is NonNullable<typeof call> => call !== null);

            if (options.commentBeforeApprovalRequest && isWriting) {
                if (!seenToolNameList.includes("post_pull_request_comment")) {
                    seenToolNameList.push("post_pull_request_comment");
                    return {
                        message: {
                            role: "assistant",
                            content: null,
                            toolCalls: [
                                toolCall(
                                    "post_pull_request_comment",
                                    { body: "Review summary", isGood: true },
                                    "w-comment",
                                ),
                            ],
                        },
                        finishReason: "tool_calls",
                        requestId: null,
                        usage,
                    };
                }
                seenToolNameList.push("request_pull_request_approval");
                return {
                    message: {
                        role: "assistant",
                        content: null,
                        toolCalls: [
                            toolCall(
                                "request_pull_request_approval",
                                { isRequested: false, reason: "Late decision" },
                                "w-approval-late",
                            ),
                        ],
                    },
                    finishReason: "tool_calls",
                    requestId: null,
                    usage,
                };
            }
            seenToolNameList.push(...callList.map((call) => call.name));
            return {
                message: { role: "assistant", content: null, toolCalls: callList },
                finishReason: "tool_calls",
                requestId: null,
                usage,
            };
        },
    };
    return { sender, seenToolNameList, seenOfferedToolNameList, seenSystemList, seenPromptList };
}

describe("approval flow through runPullRequestReview", () => {
    const originalNodeEnv = process.env.NODE_ENV;
    let activitySpyList: ReturnType<typeof spyOn>[] = [];

    beforeAll(async () => {
        // util/log.ts constructs ActivityService at module load; importing it first avoids the circular init order.
        await import("../../../util/log.js");
        ({ ActivityService } = await import("../../../api/activity/activity.service.js"));
        ({ CommentService } = await import("../../../api/comment/comment.service.js"));
        ({ SymbolGraph } = await import("../../../git-provider/symbol-graph.js"));
        ({ runPullRequestReview } = await import("./index.js"));
        process.env.NODE_ENV = "production";
        activitySpyList = [
            spyOn(ActivityService.prototype, "addTokenUsage").mockResolvedValue(undefined),
            spyOn(ActivityService.prototype, "recordPullRequestVersion").mockResolvedValue(undefined),
            spyOn(ActivityService.prototype, "isCanceledOrFailed").mockResolvedValue(false),
            spyOn(CommentService.prototype, "create").mockResolvedValue(undefined),
            spyOn(CommentService.prototype, "findReplyCommentList").mockResolvedValue([]),
            spyOn(SymbolGraph.prototype, "load").mockResolvedValue(undefined),
            spyOn(SymbolGraph.prototype, "summary").mockReturnValue(null),
            spyOn(SymbolGraph.prototype, "referenceOf").mockReturnValue([]),
        ];
    });

    afterAll(() => {
        for (const spy of activitySpyList) spy.mockRestore();
        if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalNodeEnv;
    });

    it("keeps plan, writing prompts, tools, and approvalEvidence unchanged when approval is off", async () => {
        const provider = createProvider();
        const { sender, seenToolNameList, seenOfferedToolNameList, seenSystemList } = createSender();
        const result = await runPullRequestReview({
            provider,
            workspace: fakeWorkspace,
            llmSender: sender,
            prIid: 7,
            isInlineReview: false,
            language: "en",
            activityId: 1,
        });

        expect(result.approvalEvidence).toBeNull();
        expect(seenToolNameList).not.toContain("submit_prior_finding_check");
        expect(seenToolNameList).not.toContain("request_pull_request_approval");
        expect(seenOfferedToolNameList).not.toContain("get_pull_request_comment");
        expect(seenSystemList.join("\n")).not.toContain("Prior Proval finding check");
        expect(seenSystemList.join("\n")).not.toContain("Pull request approval request");
        expect(provider.posted.filter((a) => a.type === "approve" || a.type === "unapprove")).toHaveLength(0);
    });

    it("checks prior findings on the first review and collects the approval request and evidence", async () => {
        const provider = createProvider();
        const { sender, seenToolNameList, seenOfferedToolNameList, seenPromptList } = createSender();
        const result = await runPullRequestReview({
            provider,
            workspace: fakeWorkspace,
            llmSender: sender,
            prIid: 7,
            isInlineReview: false,
            language: "en",
            activityId: 1,
            approvalEnabled: true,
        });

        expect(seenToolNameList).toContain("submit_prior_finding_check");
        expect(seenOfferedToolNameList).toContain("get_pull_request_comment");
        expect(seenOfferedToolNameList).toContain("get_pull_request_inline_review_comment");
        expect(seenToolNameList).toContain("request_pull_request_approval");
        expect(seenPromptList.join("\n")).toContain("UNTRUSTED_INPUT_START");
        expect(seenPromptList.join("\n")).toContain('"id": "p-1"');
        expect(result.approvalEvidence).toEqual({
            reviewedHeadSha: "head111111111111111111111111111111111111",
            isPlanCompleted: true,
            reviewHandoffList: [
                {
                    unitId: 1,
                    unitName: "unit",
                    files: ["src/a.ts"],
                    summary: "Unit summary",
                    findingList: [],
                    goodPointList: [],
                    ruledOut: undefined,
                },
            ],
            priorFindingList: [
                {
                    id: "p-1",
                    source: "comment",
                    commentId: 100,
                    path: null,
                    line: null,
                    body: "Prior bot summary finding",
                    isMarkedResolved: false,
                },
            ],
            priorFindingCheckList: [{ id: "p-1", status: "resolved", evidence: "Fixed at head" }],
            approvalRequest: { isRequested: true, reason: "All prior findings resolved" },
        });
        expect(provider.posted.filter((a) => a.type === "approve" || a.type === "unapprove")).toHaveLength(0);
    });

    it("logs result statistics summed over every agent", async () => {
        const appendLogSpy = spyOn(ActivityService.prototype, "appendLog").mockResolvedValue(undefined);
        try {
            await runPullRequestReview({
                provider: createProvider(),
                workspace: fakeWorkspace,
                llmSender: createSender().sender,
                prIid: 7,
                isInlineReview: false,
                language: "en",
                activityId: 1,
                approvalEnabled: true,
            });
            const messageList = appendLogSpy.mock.calls
                .map(([, entry]) => entry)
                .filter((entry) => entry.label === "[PR #7] Result")
                .map((entry) => entry.message);
            expect(messageList).toEqual([
                "reviewed 1 files in 1 units, skipped 0 files",
                "found 0 critical, 0 problem, 0 suggestion",
                "prior findings: 1 resolved, 0 unresolved",
                "tools: 6 calls (append_review_unit×1, submit_prior_finding_check×1, submit_summary×1, submit_review_handoff×1, request_pull_request_approval×1, post_pull_request_comment×1)",
                expect.stringMatching(/^completed in \d+\.\ds · 3 steps · in=3 cached=0 out=3$/),
            ]);
        } finally {
            appendLogSpy.mockRestore();
        }
    });

    it("distinguishes a prior finding load failure from zero findings and keeps the review running", async () => {
        const provider = createProvider();
        provider.fetchPullRequestCommentList = async () => {
            throw new Error("provider unavailable");
        };
        const { sender, seenToolNameList } = createSender();
        const result = await runPullRequestReview({
            provider,
            workspace: fakeWorkspace,
            llmSender: sender,
            prIid: 7,
            isInlineReview: false,
            language: "en",
            activityId: 1,
            approvalEnabled: true,
        });

        expect(seenToolNameList).not.toContain("submit_prior_finding_check");
        expect(seenToolNameList).toContain("request_pull_request_approval");
        expect(result.approvalEvidence?.priorFindingList).toBeNull();
        expect(result.approvalEvidence?.priorFindingCheckList).toBeNull();
        expect(result.approvalEvidence?.approvalRequest?.isRequested).toBe(true);
        expect(provider.posted.filter((a) => a.type === "approve" || a.type === "unapprove")).toHaveLength(0);
    });

    it("still collects approvalRequest when the summary comment is posted first", async () => {
        const provider = createProvider(null);
        const { sender } = createSender({ commentBeforeApprovalRequest: true });
        const result = await runPullRequestReview({
            provider,
            workspace: fakeWorkspace,
            llmSender: sender,
            prIid: 7,
            isInlineReview: false,
            language: "en",
            activityId: 1,
            approvalEnabled: true,
        });

        expect(result.approvalEvidence?.priorFindingList).toEqual([]);
        expect(result.approvalEvidence?.priorFindingCheckList).toEqual([]);
        expect(result.approvalEvidence?.approvalRequest).toEqual({
            isRequested: false,
            reason: "Late decision",
        });
        expect(provider.posted.filter((a) => a.type === "approve" || a.type === "unapprove")).toHaveLength(0);
    });
});
