import { z } from "zod";
import type { CodeReference } from "../../../git-provider/symbol-graph.js";

export const skipFileSchema = z.object({
    path: z.string().describe("Repo-relative path from the changed file list."),
    reason: z.string().describe("Why this changed file is excluded from review."),
});

export type SkippedFile = z.infer<typeof skipFileSchema>;

const REVIEW_UNIT_DESCRIPTION_HELP =
    "Why these changed files belong together — architecture, data flow, contracts. No bug hypotheses or review findings.";

export const reviewUnitRelatedSchema = z.object({
    path: z
        .string()
        .describe(
            "Full repo-root-relative file path at PR head (e.g. apps/web/modules/foo.tsx). Not an import alias (@/…), package name, or path relative to another file.",
        ),
    reason: z.string().describe("What the sub-agent should verify in this file."),
});

/** Payload accepted by append_review_unit; server assigns monotonic id. */
export const reviewUnitAppendSchema = z.object({
    files: z
        .array(z.string())
        .min(1)
        .describe(
            "Full repo-root-relative paths from the PR changed file list (exact strings from context). A path may appear in multiple units.",
        ),
    name: z.string().describe("Short label for this review unit."),
    description: z.string().describe(REVIEW_UNIT_DESCRIPTION_HELP),
    related: z
        .array(reviewUnitRelatedSchema)
        .optional()
        .default([])
        .describe(
            "Optional files related by meaning rather than by code reference, such as data schemas and columns, contracts, config, similar existing patterns, or files that now own moved logic. Each path must be a resolved full repo-root file path and must not duplicate this unit's files[].",
        ),
    references: z
        .array(reviewUnitRelatedSchema)
        .optional()
        .default([])
        .describe(
            "Optional files that call, import, or otherwise use code changed in this unit's files[]. The server merges them with callers found by syntax parsing. Each path must be a resolved full repo-root file path and must not duplicate this unit's files[].",
        ),
});

export type ReviewUnitAppendInput = z.infer<typeof reviewUnitAppendSchema>;

/** references merge the planner's paths with the symbol graph, so an entry may have usages, a reason, or both. */
export type ReviewUnit = Omit<ReviewUnitAppendInput, "references"> & {
    id: number;
    references: (CodeReference & { reason?: string })[];
};

/** Payload accepted by submit_summary. */
export const planSummarySchema = z.object({
    summary: z
        .string()
        .describe(
            "Prose summary of what this pull request changes and the intent it appears to serve. Do not judge correctness or report defects. On a follow-up review, also say what changed in this push.",
        ),
});

export type PlanSummaryInput = z.infer<typeof planSummarySchema>;
