import { z } from "zod";
import { diffPositionSchema } from "../schema/inline-comment.schema.js";

export const reviewHandoffSeveritySchema = z
    .enum(["critical", "problem", "suggestion"])
    .describe(
        "critical: crash, security, data loss, or broken production behavior. problem: performance, weak error handling, realistic edge-case failures. suggestion: minor or stylistic improvements that should not be Main Issues.",
    );

export const reviewHandoffGoodPointCategorySchema = z
    .enum(["design", "testing", "clarity", "safety", "maintainability"])
    .describe("Category of the good point.");

export const REVIEW_HANDOFF_RELATED_CODE_MAX_ITEMS = 8;
export const REVIEW_HANDOFF_RELATED_CODE_MAX_LINES = 300;

export const reviewHandoffRelatedCodeSchema = z
    .object({
        path: z.string().describe("Repo-root-relative path of a file at PR head."),
        startLine: z.coerce
            .number()
            .int()
            .min(1)
            .optional()
            .describe("1-based first line to attach. Defaults to endLine when omitted."),
        endLine: z.coerce
            .number()
            .int()
            .min(1)
            .optional()
            .describe("1-based last line to attach. Defaults to startLine when omitted."),
        reason: z.string().describe("What this range shows that supports the finding."),
    })
    .refine((item) => item.startLine !== undefined || item.endLine !== undefined, {
        message: "Either startLine or endLine is required.",
    });

export type ReviewHandoffRelatedCode = z.infer<typeof reviewHandoffRelatedCodeSchema>;

export type AttachedReviewHandoffRelatedCode = {
    path: string;
    startLine: number;
    endLine: number;
    reason: string;
    code: string;
};

export const reviewHandoffFindingSchema = z.object({
    priority: z.coerce
        .number()
        .int()
        .min(1)
        .describe(
            "Importance within this unit. 1 = most important. Use consecutive integers starting at 1. Order findingList with priority 1 first.",
        ),
    position: diffPositionSchema.describe(
        "Inline comment position on the PR diff. Use a single line (oldPath, newPath, newLine or oldLine) or start/end endpoints for a multi-line range. Lines must be in the PR diff hunk.",
    ),
    severity: reviewHandoffSeveritySchema,
    verification: z
        .string()
        .describe(
            "2 to 4 sentences: what you checked to confirm this finding (callers, paths, conditions) and why it is not a false positive.",
        ),
    problem: z
        .string()
        .describe("2 to 4 sentences: what is wrong, naming concrete symbols or behavior at the cited position."),
    impact: z.string().describe("1 to 2 sentences: why this matters in production or maintainability."),
    fix: z.string().describe("1 to 3 sentences: what should change."),
    suggestedCode: z
        .string()
        .optional()
        .describe(
            "Optional concrete improved code for the author to apply. Use a markdown fenced code block with a language tag when helpful. Focus on the fix, not a full file rewrite.",
        ),
    relatedCodeList: z
        .array(reviewHandoffRelatedCodeSchema)
        .max(
            REVIEW_HANDOFF_RELATED_CODE_MAX_ITEMS,
            `At most ${REVIEW_HANDOFF_RELATED_CODE_MAX_ITEMS} related code ranges are allowed.`,
        )
        .optional()
        .default([])
        .describe(
            `Ranges of real workspace code that support the finding. Submit path and line range only; the server reads and attaches the text. At most ${REVIEW_HANDOFF_RELATED_CODE_MAX_ITEMS} ranges, each at most ${REVIEW_HANDOFF_RELATED_CODE_MAX_LINES} lines. Do not paste code yourself.`,
        ),
});

export type ReviewHandoffFinding = z.infer<typeof reviewHandoffFindingSchema>;

export const reviewHandoffGoodPointSchema = z.object({
    rank: z.coerce
        .number()
        .int()
        .min(1)
        .describe(
            "Quality within this unit. 1 = best or most notable. Use consecutive integers starting at 1. Order goodPointList with rank 1 first.",
        ),
    file: z.string().describe("Exact repo-root-relative path."),
    line: z.coerce.number().int().min(1).describe("1-based line number on the new file side."),
    category: reviewHandoffGoodPointCategorySchema,
    whatWentWell: z
        .string()
        .describe("2 to 3 sentences: what the author did well, with evidence from the cited file and line."),
    whyItMatters: z.string().describe("1 to 2 sentences: benefit for correctness, maintainability, or team workflow."),
});

export type ReviewHandoffGoodPoint = z.infer<typeof reviewHandoffGoodPointSchema>;

/** Payload accepted by submit_review_handoff; server adds unitId, unitName, files, ids and attached code. */
export const reviewHandoffInputSchema = z.object({
    summary: z
        .string()
        .describe(
            "Prose summary of what this unit's change actually does, confirmed against the code you read. Cover the changed behavior, data flow, and how the files fit together. Do not judge correctness, report defects, or suggest fixes, since those belong in findingList or ruledOut.",
        ),
    findingList: z
        .array(reviewHandoffFindingSchema)
        .describe("Findings in priority order. Empty array is valid when there are no findings."),
    goodPointList: z
        .array(reviewHandoffGoodPointSchema)
        .describe("Good points in rank order. Empty array is valid when there are none."),
    ruledOut: z
        .string()
        .optional()
        .describe(
            "Recommended when you investigated suspicions that did not become findings: brief list of what you checked and dismissed, so the writing agent knows what was already verified.",
        ),
});

export type ReviewHandoffInput = z.infer<typeof reviewHandoffInputSchema>;

/** Finding plus the server-attached evidence the writing agent reads. */
export type AttachedReviewHandoffFinding = Omit<ReviewHandoffFinding, "relatedCodeList"> & {
    id: string;
    excerpt: string;
    relatedCodeList: AttachedReviewHandoffRelatedCode[];
};

export type ReviewHandoff = {
    unitId: number;
    unitName: string;
    files: string[];
    summary: string;
    findingList: AttachedReviewHandoffFinding[];
    goodPointList: ReviewHandoffGoodPoint[];
    ruledOut?: string;
};
