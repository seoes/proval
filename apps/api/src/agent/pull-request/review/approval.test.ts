import { describe, expect, it } from "bun:test";
import {
    findApprovalHoldFindingIdList,
    findApprovalHoldReasonList,
    type ApprovalEvidence,
    type ApprovalHoldReason,
    type PriorFinding,
} from "./approval.js";
import type { ReviewHandoff } from "./handoff.schema.js";

const headSha = "head111111111111111111111111111111111111";

function priorFinding(id: string): PriorFinding {
    return {
        id,
        source: "comment",
        commentId: 100,
        path: null,
        line: null,
        body: `Finding ${id}`,
        isMarkedResolved: false,
    };
}

function handoff(findingList: { id: string; severity: "critical" | "problem" | "suggestion" }[] = []): ReviewHandoff {
    return {
        unitId: 1,
        unitName: "unit",
        files: ["src/a.ts"],
        summary: "Unit summary",
        findingList: findingList.map((finding) => ({
            ...finding,
            priority: 1,
            position: { oldPath: "src/a.ts", newPath: "src/a.ts", newLine: 1 },
            verification: "verification",
            problem: "problem",
            impact: "impact",
            fix: "fix",
            excerpt: "excerpt",
            relatedCodeList: [],
        })),
        goodPointList: [],
    };
}

function evidence(overrides: Partial<ApprovalEvidence> = {}): ApprovalEvidence {
    return {
        reviewedHeadSha: headSha,
        isPlanCompleted: true,
        reviewHandoffList: [handoff()],
        priorFindingList: [],
        priorFindingCheckList: [],
        approvalRequest: { isRequested: true, reason: "All clear" },
        ...overrides,
    };
}

describe("findApprovalHoldReasonList", () => {
    const caseList: { name: string; input: ApprovalEvidence; expected: ApprovalHoldReason[] }[] = [
        {
            name: "allows approval when every condition holds",
            input: evidence(),
            expected: [],
        },
        {
            name: "holds on an incomplete plan",
            input: evidence({ isPlanCompleted: false }),
            expected: ["review_incomplete"],
        },
        {
            name: "allows a completed plan with no review handoff when every file was skipped",
            input: evidence({ reviewHandoffList: [] }),
            expected: [],
        },
        {
            name: "holds on a critical handoff finding even if not posted",
            input: evidence({
                reviewHandoffList: [handoff([{ id: "h-1", severity: "critical" }])],
            }),
            expected: ["blocking_finding"],
        },
        {
            name: "holds on a problem handoff finding",
            input: evidence({
                reviewHandoffList: [handoff([{ id: "h-2", severity: "problem" }])],
            }),
            expected: ["blocking_finding"],
        },
        {
            name: "does not hold on suggestion-only handoff findings",
            input: evidence({
                reviewHandoffList: [handoff([{ id: "h-3", severity: "suggestion" }])],
            }),
            expected: [],
        },
        {
            name: "holds when the prior finding list could not be loaded",
            input: evidence({
                priorFindingList: null,
                priorFindingCheckList: null,
            }),
            expected: ["prior_finding_unavailable"],
        },
        {
            name: "skips missing and unresolved checks when the prior list is null",
            input: evidence({
                priorFindingList: null,
                priorFindingCheckList: [{ id: "p-1", status: "unresolved", evidence: "still broken" }],
            }),
            expected: ["prior_finding_unavailable"],
        },
        {
            name: "holds on missing prior finding checks even when checks exist",
            input: evidence({
                priorFindingList: [priorFinding("p-1"), priorFinding("p-2")],
                priorFindingCheckList: [{ id: "p-1", status: "resolved", evidence: "fixed" }],
            }),
            expected: ["prior_finding_missing"],
        },
        {
            name: "holds on missing checks when checkList is null",
            input: evidence({
                priorFindingList: [priorFinding("p-1")],
                priorFindingCheckList: null,
            }),
            expected: ["prior_finding_missing"],
        },
        {
            name: "holds on an unresolved prior finding",
            input: evidence({
                priorFindingList: [priorFinding("p-1")],
                priorFindingCheckList: [{ id: "p-1", status: "unresolved", evidence: "still broken" }],
            }),
            expected: ["prior_finding_unresolved"],
        },
        {
            name: "allows zero prior findings without checks",
            input: evidence({ priorFindingList: [], priorFindingCheckList: [] }),
            expected: [],
        },
        {
            name: "holds when approval was not requested",
            input: evidence({ approvalRequest: { isRequested: false, reason: "Not ready" } }),
            expected: ["approval_not_requested"],
        },
        {
            name: "holds when the approval request tool was not called",
            input: evidence({ approvalRequest: null }),
            expected: ["approval_not_requested"],
        },
        {
            name: "returns every reason in priority order",
            input: evidence({
                isPlanCompleted: false,
                reviewHandoffList: [handoff([{ id: "h-1", severity: "critical" }])],
                priorFindingList: [priorFinding("p-1"), priorFinding("p-2")],
                priorFindingCheckList: [
                    { id: "p-1", status: "unresolved", evidence: "still broken" },
                    { id: "p-9", status: "resolved", evidence: "unknown id ignored" },
                ],
                approvalRequest: null,
            }),
            expected: [
                "review_incomplete",
                "blocking_finding",
                "prior_finding_missing",
                "prior_finding_unresolved",
                "approval_not_requested",
            ],
        },
        {
            name: "returns unavailable before approval_not_requested",
            input: evidence({
                priorFindingList: null,
                priorFindingCheckList: null,
                approvalRequest: { isRequested: false, reason: "No" },
            }),
            expected: ["prior_finding_unavailable", "approval_not_requested"],
        },
    ];

    for (const testCase of caseList) {
        it(testCase.name, () => {
            expect(findApprovalHoldReasonList(testCase.input)).toEqual(testCase.expected);
        });
    }

    it("lists blocking handoff findings and unchecked or unresolved prior findings for logs", () => {
        const input = evidence({
            reviewHandoffList: [handoff([{ id: "h-1", severity: "problem" }])],
            priorFindingList: [priorFinding("p-1"), priorFinding("p-2"), priorFinding("p-3")],
            priorFindingCheckList: [
                { id: "p-1", status: "unresolved", evidence: "still broken" },
                { id: "p-2", status: "resolved", evidence: "fixed" },
            ],
        });
        expect(findApprovalHoldFindingIdList(input)).toEqual(["h-1", "p-3", "p-1"]);
    });
});
