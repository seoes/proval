import type { AgentTool } from "../../llm/loop.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import { FILE_CONTENT_MAX_LINES, getFileContentInputSchema } from "../schema/get-file-content.schema.js";
import { UNTRUSTED_WARNING_TOOL_PROMPT } from "../prompt/untrusted-warning.prompt.js";

function paginateLines(content: string, fromLine?: number, toLine?: number): string {
    // A trailing newline ends the last line, it does not start another one
    const text = content.replace(/\r?\n$/, "");
    if (text === "") return "File is empty.";
    const lines = text.split(/\r?\n/);

    let from = fromLine ?? 1;
    let to = toLine ?? Math.max(from, lines.length);
    if (from > to) [from, to] = [to, from];
    if (from > lines.length) return `File has ${lines.length} lines, so line ${from} does not exist.`;
    to = Math.min(to, lines.length, from + FILE_CONTENT_MAX_LINES - 1);

    const numbered = lines
        .slice(from - 1, to)
        .map((line, index) => `${from + index} ${line}`)
        .join("\n");
    if (from === 1 && to === lines.length) return numbered;
    return `${numbered}\n(Showing lines ${from} to ${to} of ${lines.length}. Use fromLine and toLine for other lines.)`;
}

export function getFileContentTool(workspace: Workspace): AgentTool {
    return {
        name: "get_file_content",
        description: [
            "Read file content from the workspace snapshot (PR head, or default-branch tip for issues).",
            "There is no base checkout — for before/after of a PR change, use get_file_diff first.",
            "Each line is its line number, one space, then the code. The number and that one space are not part of the code, any further spaces are indentation.",
            `At most ${FILE_CONTENT_MAX_LINES} lines per call. Use fromLine/toLine (1-based inclusive) to read only the range you need or to paginate.`,
            "Use this to: (1) read head context around a change, (2) trace caller/callee paths, (3) verify interface contracts.",
            "Do NOT read the whole repository — only files that validate a specific suspicion.",
            "filePath must be a file path only — not a directory.",
            UNTRUSTED_WARNING_TOOL_PROMPT,
        ].join(" "),
        untrustedResult: true,
        parameters: getFileContentInputSchema.toJSONSchema(),
        execute: async (args) => {
            const { filePath, fromLine, toLine } = getFileContentInputSchema.parse(args);
            try {
                const content = await workspace.read(filePath);
                return paginateLines(content, fromLine, toLine);
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (message.startsWith("File not found")) {
                    return { error: message };
                }
                throw error;
            }
        },
    };
}
