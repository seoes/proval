import "../../util/log.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { JobCanceledError } from "../../agent/llm/loop.js";
import type { ApprovalEvidence } from "../../agent/pull-request/review/approval.js";
import type { GitProvider } from "../../git-provider/types.js";
import type { ActivityService } from "./activity.service.js";

// util/log.ts instantiates ActivityService at module load; load it before the type-only import chain.
await import("../../util/log.js");
const { ActivityService: LogActivityService } = await import("./activity.service.js");
const { settlePullRequestApproval } = await import("./pull-request-approval.js");

const headSha = "head111111111111111111111111111111111111";
const otherSha = "other2222222222222222222222222222222222";
const activityId = 77;
const repositoryId = 3;
const prIid = 12;

type ApprovalActivityService = Pick<
    ActivityService,
    "isCanceledOrFailed" | "updateApprovalStatus" | "findLastApprovedPullRequestReview"
>;

type HarnessOptions = {
    canceled?: boolean;
    cancelQueue?: boolean[];
    cancelError?: boolean;
    headSha?: string;
    headQueue?: string[];
    headError?: boolean;
    approveError?: boolean;
    unapproveError?: boolean;
    statusError?: boolean;
    statusFailOnce?: boolean;
    lastApproved?: { id: number; headSha: string | null } | null;
    lastApprovalError?: boolean;
};

function evidence(overrides: Partial<ApprovalEvidence> = {}): ApprovalEvidence {
    return {
        reviewedHeadSha: headSha,
        isPlanCompleted: true,
        reviewHandoffList: [
            {
                unitId: 1,
                unitName: "unit",
                files: ["src/a.ts"],
                summary: "summary",
                findingList: [],
                goodPointList: [],
            },
        ],
        priorFindingList: [],
        priorFindingCheckList: [],
        approvalRequest: { isRequested: true, reason: "All prior findings resolved" },
        ...overrides,
    };
}

function createHarness(options: HarnessOptions = {}) {
    const callList: string[] = [];
    const statusList: ("approved" | "held")[] = [];
    const logMessageList: string[] = [];
    let remainingStatusFailures = options.statusFailOnce ? 1 : 0;

    const provider = {
        async fetchPullRequestVersion() {
            callList.push("head");
            if (options.headError) throw new Error("head lookup failed");
            return {
                headSha: options.headQueue?.shift() ?? options.headSha ?? headSha,
                baseSha: "base000000000000000000000000000000000000",
                startSha: "start00000000000000000000000000000000000",
            };
        },
        async approvePullRequest(prNumber: number, sha: string) {
            callList.push(`approve:${sha}`);
            if (options.approveError) throw new Error("approve API failed");
        },
        async unapprovePullRequest() {
            callList.push("unapprove");
            if (options.unapproveError) throw new Error("unapprove API failed");
        },
    } as unknown as GitProvider;

    const service: ApprovalActivityService = {
        async isCanceledOrFailed() {
            callList.push("isCanceledOrFailed");
            if (options.cancelError) throw new Error("DB unavailable");
            return options.cancelQueue?.shift() ?? options.canceled ?? false;
        },
        async updateApprovalStatus(_id, status) {
            callList.push(`status:${status}`);
            statusList.push(status);
            const shouldFail = options.statusError || remainingStatusFailures > 0;
            if (remainingStatusFailures > 0) remainingStatusFailures--;
            if (shouldFail) throw new Error("status save failed");
        },
        async findLastApprovedPullRequestReview() {
            callList.push("findLastApproved");
            if (options.lastApprovalError) throw new Error("approval lookup failed");
            return options.lastApproved ?? null;
        },
    };

    const settle = (inputEvidence = evidence()) =>
        settlePullRequestApproval({
            provider,
            activityService: service,
            activityId,
            repositoryId,
            prIid,
            evidence: inputEvidence,
        });

    return { callList, statusList, logMessageList, settle };
}

const logMessages: string[] = [];
const logSpies: ReturnType<typeof spyOn>[] = [];

beforeAll(() => {
    logSpies.push(
        spyOn(LogActivityService.prototype, "appendLog").mockResolvedValue(undefined),
        spyOn(console, "log").mockImplementation((message: unknown) => {
            logMessages.push(String(message));
        }),
        spyOn(console, "error").mockImplementation((message: unknown) => {
            logMessages.push(String(message));
        }),
    );
});

afterAll(() => {
    for (const spy of logSpies) spy.mockRestore();
});

beforeEach(() => {
    logMessages.length = 0;
});

describe("settlePullRequestApproval", () => {
    it("runs previous approval lookup, head check, approved save, approve, and post checks in order", async () => {
        const h = createHarness();
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "isCanceledOrFailed",
            "status:approved",
            `approve:${headSha}`,
            "head",
            "isCanceledOrFailed",
        ]);
        expect(h.statusList).toEqual(["approved"]);
        expect(logMessages.join("\n")).toContain(headSha.slice(0, 12));
        expect(logMessages.join("\n")).toContain("All prior findings resolved");
    });

    it("revokes an existing previous approval before approving again", async () => {
        const h = createHarness({ lastApproved: { id: 5, headSha } });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "unapprove",
            "head",
            "isCanceledOrFailed",
            "status:approved",
            `approve:${headSha}`,
            "head",
            "isCanceledOrFailed",
        ]);
        expect(h.statusList).toEqual(["approved"]);
    });

    it("holds without a head check or approve call when approval was not requested", async () => {
        const h = createHarness();
        await h.settle(evidence({ approvalRequest: { isRequested: false, reason: "Not safe" } }));
        expect(h.callList).toEqual(["isCanceledOrFailed", "findLastApproved", "status:held"]);
        expect(h.statusList).toEqual(["held"]);
        expect(logMessages.join("\n")).toContain("held: approval_not_requested");
    });

    it("puts the primary hold reason first and lists related finding IDs and other reasons", async () => {
        const h = createHarness();
        await h.settle(
            evidence({
                isPlanCompleted: false,
                approvalRequest: null,
                priorFindingList: [
                    {
                        id: "p-1",
                        source: "comment",
                        commentId: 1,
                        path: null,
                        line: null,
                        body: "x",
                        isMarkedResolved: false,
                    },
                ],
                priorFindingCheckList: [],
            }),
        );
        const heldLine = logMessages.find((line) => line.includes("held:")) ?? "";
        expect(heldLine.indexOf("review_incomplete")).toBeLessThan(heldLine.indexOf("prior_finding_missing"));
        expect(heldLine).toContain("p-1");
    });

    it("holds on a head change before approval", async () => {
        const h = createHarness({ headSha: otherSha });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["held"]);
        expect(logMessages.join("\n")).toContain("head_changed");
    });

    it("holds when the pre-approval head check fails", async () => {
        const h = createHarness({ headError: true });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["held"]);
        expect(logMessages.join("\n")).toContain("head_check_failed");
    });

    it("throws JobCanceledError without saving status when already canceled", async () => {
        const h = createHarness({ canceled: true });
        await expect(h.settle()).rejects.toBeInstanceOf(JobCanceledError);
        expect(h.callList).toEqual(["isCanceledOrFailed"]);
        expect(h.statusList).toEqual([]);
    });

    it("throws JobCanceledError without approving when canceled before the approve call", async () => {
        const h = createHarness({ cancelQueue: [false, true] });
        await expect(h.settle()).rejects.toBeInstanceOf(JobCanceledError);
        expect(h.callList).toEqual(["isCanceledOrFailed", "findLastApproved", "head", "isCanceledOrFailed"]);
        expect(h.statusList).toEqual([]);
    });

    it("attempts cleanup revoke and saves held when approve fails", async () => {
        const h = createHarness({ approveError: true });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "isCanceledOrFailed",
            "status:approved",
            `approve:${headSha}`,
            "unapprove",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["approved", "held"]);
    });

    for (const unapproveError of [false, true]) {
        it(`holds after approve failure when cleanup revoke ${unapproveError ? "fails" : "succeeds"}`, async () => {
            const h = createHarness({ approveError: true, unapproveError });
            await h.settle();
            expect(h.statusList.at(-1)).toBe("held");
        });
    }

    it("revokes and saves held when head changes after approval", async () => {
        const h = createHarness({ headQueue: [headSha, otherSha], cancelQueue: [false, false, false] });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "isCanceledOrFailed",
            "status:approved",
            `approve:${headSha}`,
            "head",
            "isCanceledOrFailed",
            "unapprove",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["approved", "held"]);
    });

    it("keeps approved in the DB when post-approval head changed and revoke failed", async () => {
        const h = createHarness({
            headQueue: [headSha, otherSha],
            unapproveError: true,
            cancelQueue: [false, false, false],
        });
        await h.settle();
        expect(h.statusList).toEqual(["approved"]);
        expect(h.callList.filter((call) => call === "unapprove")).toHaveLength(1);
    });

    it("revokes and saves held when the post-approval head check fails", async () => {
        const h = createHarness({ headError: true, cancelQueue: [false, false, false] });
        // First head check must succeed; only the post-approval check fails.
        let headCall = 0;
        const provider = {
            async fetchPullRequestVersion() {
                headCall++;
                if (headCall > 1) throw new Error("head lookup failed");
                return {
                    headSha,
                    baseSha: "base000000000000000000000000000000000000",
                    startSha: "start00000000000000000000000000000000000",
                };
            },
            async approvePullRequest() {},
            async unapprovePullRequest() {
                h.callList.push("unapprove");
            },
        } as unknown as GitProvider;
        // Reuse the real service path by wrapping the harness service indirectly through settle.
        await settlePullRequestApproval({
            provider,
            activityService: {
                async isCanceledOrFailed() {
                    return false;
                },
                async updateApprovalStatus(_id, status) {
                    h.statusList.push(status);
                },
                async findLastApprovedPullRequestReview() {
                    return null;
                },
            },
            activityId,
            repositoryId,
            prIid,
            evidence: evidence(),
        });
        expect(h.statusList).toEqual(["approved", "held"]);
        expect(h.callList).toEqual(["unapprove"]);
    });

    it("revokes and throws JobCanceledError when canceled after approval", async () => {
        const h = createHarness({ cancelQueue: [false, false, true] });
        await expect(h.settle()).rejects.toBeInstanceOf(JobCanceledError);
        expect(h.callList.slice(-2)).toEqual(["unapprove", "status:held"]);
        expect(h.statusList).toEqual(["approved", "held"]);
    });

    it("holds on previous approval lookup failure and does not call approve", async () => {
        const h = createHarness({ lastApprovalError: true });
        await h.settle();
        expect(h.callList).toEqual(["isCanceledOrFailed", "findLastApproved", "status:held"]);
        expect(h.statusList).toEqual(["held"]);
        expect(logMessages.join("\n")).toContain("previous_approval_failed");
    });

    it("holds on previous approval revoke failure and does not call approve", async () => {
        const h = createHarness({ lastApproved: { id: 5, headSha }, unapproveError: true });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "unapprove",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["held"]);
        expect(logMessages.join("\n")).toContain("previous_approval_failed");
    });

    it("does not call approve when saving approved fails and attempts to save held", async () => {
        const h = createHarness({ statusFailOnce: true });
        await h.settle();
        expect(h.callList).toEqual([
            "isCanceledOrFailed",
            "findLastApproved",
            "head",
            "isCanceledOrFailed",
            "status:approved",
            "status:held",
        ]);
        expect(h.statusList).toEqual(["approved", "held"]);
    });

    it("does not throw provider or DB errors out of the settlement function", async () => {
        const h = createHarness({ cancelError: true });
        await h.settle();
        expect(h.callList).toEqual(["isCanceledOrFailed"]);
        expect(h.statusList).toEqual([]);
    });
});
