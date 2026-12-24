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
