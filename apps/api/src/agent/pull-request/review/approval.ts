import { z } from "zod";
import type { ReviewHandoff } from "./handoff.schema.js";

/** A finding Proval previously posted on this pull request. IDs are assigned by the server ("p-1", "p-2"). */
export type PriorFinding = {
    id: string;
    source: "inline_review" | "comment";
    commentId: number;
    path: string | null;
    line: number | null;
    body: string;
    isMarkedResolved: boolean;
};

export const priorFindingCheckSchema = z.object({
    id: z.string().min(1).describe('Prior finding ID, e.g. "p-1".'),
    status: z
        .enum(["resolved", "unresolved"])
        .describe(
            "resolved: fixed at the current head, invalid as stated, or confirmed to have no critical/problem issue. unresolved: cannot confirm that.",
        ),
    evidence: z
        .string()
        .trim()
        .min(1)
        .describe("Concrete evidence from the current code or the prior comment why this status applies."),
});

export const priorFindingCheckListSchema = z.object({
    checkList: z.array(priorFindingCheckSchema),
});

export type PriorFindingCheck = z.infer<typeof priorFindingCheckSchema>;

export const approvalRequestSchema = z.object({
    isRequested: z.boolean(),
    reason: z.string().trim().min(1).describe("Concrete reason for requesting approval or for holding it back."),
});

export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;

export type ApprovalEvidence = {
    reviewedHeadSha: string;
    isPlanCompleted: boolean;
    reviewHandoffList: ReviewHandoff[];
    priorFindingList: PriorFinding[] | null;
    priorFindingCheckList: PriorFindingCheck[] | null;
    approvalRequest: ApprovalRequest | null;
};

export type ApprovalHoldReason =
    | "review_incomplete"
    | "blocking_finding"
    | "prior_finding_unavailable"
    | "prior_finding_missing"
    | "prior_finding_unresolved"
    | "approval_not_requested"
    | "previous_approval_failed"
    | "head_check_failed"
    | "head_changed";

/** Returns every evidence-based hold reason in priority order; an empty list allows approval. */
export function findApprovalHoldReasonList(evidence: ApprovalEvidence): ApprovalHoldReason[] {
    const reasonList: ApprovalHoldReason[] = [];
    const handoffList = evidence.reviewHandoffList;

    if (!evidence.isPlanCompleted || handoffList.length === 0) {
        reasonList.push("review_incomplete");
    }
    if (
        handoffList.some((handoff) =>
            handoff.findingList.some((finding) => finding.severity === "critical" || finding.severity === "problem"),
        )
    ) {
        reasonList.push("blocking_finding");
    }
    if (evidence.priorFindingList === null) {
        reasonList.push("prior_finding_unavailable");
    } else {
        const checkMap = new Map((evidence.priorFindingCheckList ?? []).map((check) => [check.id, check]));
        if (evidence.priorFindingList.some((finding) => !checkMap.has(finding.id))) {
            reasonList.push("prior_finding_missing");
        }
        if ((evidence.priorFindingCheckList ?? []).some((check) => check.status === "unresolved")) {
            reasonList.push("prior_finding_unresolved");
        }
    }
    if (!evidence.approvalRequest?.isRequested) {
        reasonList.push("approval_not_requested");
    }
    return reasonList;
}

/** Finding IDs behind a hold, for traceable approval logs. */
export function findApprovalHoldFindingIdList(evidence: ApprovalEvidence): string[] {
    const idSet = new Set<string>();
    for (const handoff of evidence.reviewHandoffList) {
        for (const finding of handoff.findingList) {
            if (finding.severity === "critical" || finding.severity === "problem") idSet.add(finding.id);
        }
    }
    const checkMap = new Map((evidence.priorFindingCheckList ?? []).map((check) => [check.id, check]));
    for (const finding of evidence.priorFindingList ?? []) {
        if (!checkMap.has(finding.id)) idSet.add(finding.id);
    }
    for (const check of evidence.priorFindingCheckList ?? []) {
        if (check.status === "unresolved") idSet.add(check.id);
    }
    return [...idSet];
}
