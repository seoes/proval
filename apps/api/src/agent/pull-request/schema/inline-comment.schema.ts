import { z } from "zod";
import { reviewFindingSchemaForLanguage } from "./review.schema";

export const singleLinePositionSchema = z.object({
    oldPath: z.string(),
    newPath: z.string(),
    newLine: z.number().optional().describe("1-based line on the new file."),
    oldLine: z.number().optional().describe("1-based line on the old file."),
});

export const multiLineEndpointSchema = z.object({
    type: z.enum(["old", "new"]),
    newLine: z.number().optional().describe("1-based line on the new file. Required when type is new."),
    oldLine: z.number().optional().describe("1-based line on the old file. Required when type is old."),
});

export const multiLinePositionSchema = z.object({
    oldPath: z.string(),
    newPath: z.string(),
    start: multiLineEndpointSchema,
    end: multiLineEndpointSchema,
});

/** Inline position accepted by the review handoff and comment tools. Multi-line is listed first so its start/end keys are not stripped by the single-line object. */
export const diffPositionSchema = z.union([multiLinePositionSchema, singleLinePositionSchema]);

export type DiffPosition = z.infer<typeof diffPositionSchema>;

export function createSingleLineCommentInputSchema(language: string) {
    return reviewFindingSchemaForLanguage(language).extend({
        position: singleLinePositionSchema,
    });
}

export function createMultiLineCommentInputSchema(language: string) {
    return reviewFindingSchemaForLanguage(language).extend({
        position: multiLinePositionSchema,
    });
}
