import z from "zod";
import type { AgentTool } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

// Models often send numbers as strings, and output size is bounded by head_limit
const contextSchema = z.coerce.number().int().min(0).optional();

const grepInputSchema = z
    .object({
        pattern: z.string().describe("Regex in Rust syntax. Set fixed_strings for literal text such as foo( or a[0]."),
        path: z
            .string()
            .optional()
            .describe("File or directory to search, relative to repository root. Default is root."),
        glob: z.string().optional().describe('Filter files by glob, e.g. "*.ts" or "*.{ts,tsx}". Prefix ! to exclude.'),
        type: z.string().optional().describe("ripgrep file type, e.g. ts, js, py, go, rust, java."),
        output_mode: z
            .enum(["content", "files_with_matches", "count"])
            .optional()
            .describe(
                "content shows matching lines (default), files_with_matches shows paths, count shows lines per file.",
            ),
        "-i": z.boolean().optional().describe("Case insensitive."),
        "-w": z.boolean().optional().describe("Match whole words only."),
        fixed_strings: z.boolean().optional().describe("Treat pattern as literal text."),
        multiline: z.boolean().optional().describe("Let patterns and . match across lines."),
        "-A": contextSchema.describe("Lines after each match. content mode only."),
        "-B": contextSchema.describe("Lines before each match. content mode only."),
        "-C": contextSchema.describe("Lines before and after each match. content mode only."),
        context: contextSchema.describe("Same as -C."),
        "-n": z.boolean().optional().describe("Ignored. Line numbers are always shown."),
        head_limit: z.coerce
            .number()
            .int()
            .min(1)
            .max(200)
            .optional()
            .describe("Max output lines or files. Default 50."),
        offset: z.coerce
            .number()
            .int()
            .min(0)
            .max(1000)
            .optional()
            .describe(
                "Skip this many output lines or files first. Default 0, max 1000. Narrow with path, type or glob instead of paging further.",
            ),
    })
    .strict();

export function grepTool(workspace: Workspace): AgentTool {
    return {
        name: "grep",
        description: [
            "Search file contents in the checked-out workspace with ripgrep.",
            "Output follows rg: path:line:text for matches, path-line-text for context lines, -- between groups.",
            "Respects .gitignore. Generated files, .yarn and files over 1MB are skipped unless path names the file. Lines over 300 chars are truncated.",
            "fixed_strings disables all regex syntax, and patterns spanning lines such as \\n or [\\s\\S] need multiline.",
            "Prefer one symbol per call and narrow with path, type or glob before paging with offset.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: grepInputSchema.toJSONSchema(),
        execute: async (args) => {
            const parsed = grepInputSchema.safeParse(args);
            if (!parsed.success) return { error: z.prettifyError(parsed.error) };
            const input = parsed.data;
            const contextLine = input["-C"] ?? input.context;
            const mode = input.output_mode ?? "content";
            const offset = input.offset ?? 0;
            const limit = input.head_limit ?? 50;
            let result;
            try {
                result = await workspace.grep(input.pattern, {
                    path: input.path,
                    glob: input.glob,
                    type: input.type,
                    ignoreCase: input["-i"],
                    wordRegexp: input["-w"],
                    fixedStrings: input.fixed_strings,
                    multiline: input.multiline,
                    before: input["-B"] ?? contextLine,
                    after: input["-A"] ?? contextLine,
                    ...(mode === "content" ? { lineLimit: offset + limit } : { fileLimit: offset + limit }),
                });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (message.startsWith("Path not found")) return { error: `${message}. Use glob to locate it.` };
                throw error;
            }
            const { matchList, fileList, skippedFileCount, isNothingSearched, isTruncated } = result;
            if (isNothingSearched)
                return "No files left to search after glob and type filters. Check paths with the glob tool.";
            const skippedNote = skippedFileCount
                ? ` Skipped matches in ${skippedFileCount} generated ${skippedFileCount === 1 ? "file" : "files"}, set path to the file to search it.`
                : "";
            if (!isTruncated && fileList.length === 0) return `No matches found.${skippedNote}`;

            const lineList: string[] = [];
            if (mode === "files_with_matches") lineList.push(...fileList.map((file) => file.path));
            else if (mode === "count") lineList.push(...fileList.map((file) => `${file.path}:${file.count}`));
            else {
                const hasContext = matchList.some((match) => match.isContext);
                matchList.forEach((match, index) => {
                    const prev = matchList[index - 1];
                    if (hasContext && prev && (prev.path !== match.path || prev.line + 1 < match.line)) {
                        lineList.push("--");
                    }
                    const sep = match.isContext ? "-" : ":";
                    lineList.push(`${match.path}${sep}${match.line}${sep}${match.text}`);
                });
            }

            const total = fileList.reduce((sum, file) => sum + file.count, 0);
            const resultList = [
                isTruncated
                    ? `Search stopped early, so totals are not counted.${skippedNote}`
                    : `${total} matching ${total === 1 ? "line" : "lines"} in ${fileList.length} ${fileList.length === 1 ? "file" : "files"}.${skippedNote}`,
                ...lineList.slice(offset, offset + limit),
            ];
            if (isTruncated || offset + limit < lineList.length) {
                resultList.push(
                    `Showing ${offset + 1} to ${offset + limit}${isTruncated ? ". More exist" : ` of ${lineList.length}`}. Page with offset or narrow with path, type or glob.`,
                );
            }
            return resultList.join("\n");
        },
    };
}
