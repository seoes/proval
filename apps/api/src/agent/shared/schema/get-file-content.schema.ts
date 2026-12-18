import z from "zod";

export const FILE_CONTENT_MAX_LINES = 300;

export const getFileContentInputSchema = z
    .object({
        filePath: z
            .string()
            .describe(
                "Repository-relative path to the file. Only read files, not directories. If you need to list a directory, use list_directory instead.",
            ),
        fromLine: z.number().int().min(1).optional().describe("First line to include (1-based)."),
        toLine: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(`Last line to include (1-based). At most ${FILE_CONTENT_MAX_LINES} lines are returned.`),
    })
    .strict();
