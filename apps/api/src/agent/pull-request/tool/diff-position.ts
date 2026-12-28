import type { GitDiff, GitDiffLine } from "../../../git-provider/types.js";
import type { Workspace } from "../../../git-provider/workspace.js";
import type { DiffPosition } from "../schema/inline-comment.schema.js";

const EXCERPT_CONTEXT_LINE_COUNT = 5;
const EXCERPT_MAX_LINE_COUNT = 60;

interface HunkLine {
    text: string;
    oldLine?: number;
    newLine?: number;
}

/** Hunk headers and hunk lines of a unified diff, each line numbered on the sides it exists on. */
function parseHunkLineList(diff: string): HunkLine[] {
    const hunkLineList: HunkLine[] = [];
    let oldLineNum = 0;
    let newLineNum = 0;
    let inHunk = false;
    for (const line of diff.split("\n")) {
        if (line.startsWith("@@")) {
            const match = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
            if (match) {
                oldLineNum = Number(match[1]);
                newLineNum = Number(match[2]);
                inHunk = true;
                // Every line is numbered, so only the function context after the ranges is worth keeping
                hunkLineList.push({ text: `@@${line.slice(match[0].length)}` });
            }
            continue;
        }
        if (!inHunk || line.startsWith("\\")) {
            continue;
        }
        if (line.startsWith(" ")) {
            hunkLineList.push({ text: line, oldLine: oldLineNum, newLine: newLineNum });
            oldLineNum += 1;
            newLineNum += 1;
        } else if (line.startsWith("+")) {
            hunkLineList.push({ text: line, newLine: newLineNum });
            newLineNum += 1;
        } else if (line.startsWith("-")) {
            hunkLineList.push({ text: line, oldLine: oldLineNum });
            oldLineNum += 1;
        }
    }
    return hunkLineList;
}

// No padding or | separator, they cost agents about a third more tokens on code
const formatHunkLine = (hunkLine: HunkLine) => `${hunkLine.newLine ?? hunkLine.oldLine ?? ""}${hunkLine.text}`;

/**
 * A file diff as plain text for agents. Every hunk line starts with the line number a
 * finding anchors to, new for + and context lines and old for - lines.
 */
export function formatNumberedDiff(fileDiff: GitDiff): string {
    const status = fileDiff.newFile
        ? "added"
        : fileDiff.deletedFile
          ? "deleted"
          : fileDiff.renamedFile
            ? `renamed from ${fileDiff.oldPath}`
            : "modified";
    const header = `${fileDiff.deletedFile ? fileDiff.oldPath : fileDiff.newPath} (${status})`;
    const hunkLineList = parseHunkLineList(fileDiff.diff);
    if (hunkLineList.length === 0) {
        return `${header}\nNo line changes to show (binary file, empty file, pure rename, or mode change only).`;
    }
    return [header, ...hunkLineList.map(formatHunkLine)].join("\n");
}

function isChangedFileNotFoundError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return message.startsWith("Changed file not found in pull request:");
}

/**
 * Checks an inline comment position against the PR start hunks and fills the
 * opposite side on context lines, which GitLab needs. Single line positions
 * resolve to the same start and end. excerpt is the hunk text around the
 * position so later agents see the real code without another lookup.
 */
export async function resolveDiffPosition(
    workspace: Workspace,
    position: DiffPosition,
): Promise<{ error: string } | { oldPath: string; newPath: string; start: GitDiffLine; end: GitDiffLine; excerpt: string }> {
    const oldPathInput = position.oldPath ?? position.newPath;
    let startRequest: GitDiffLine;
    let endRequest: GitDiffLine;
    if ("start" in position) {
        const endEndpoint = position.end ?? position.start;
        for (const [name, endpoint] of [
            ["start", position.start],
            ["end", endEndpoint],
        ] as const) {
            if ((endpoint.type === "new" ? endpoint.newLine : endpoint.oldLine) === undefined) {
                return {
                    error: `position.${name}.${endpoint.type}Line is required when position.${name}.type is '${endpoint.type}'.`,
                };
            }
        }
        startRequest = position.start;
        endRequest = endEndpoint;
        const startLine = position.start.type === "new" ? position.start.newLine : position.start.oldLine;
        const endLine = endEndpoint.type === "new" ? endEndpoint.newLine : endEndpoint.oldLine;
        if (startLine === undefined || endLine === undefined) {
            return { error: "position start and end lines are required." };
        }
        if (position.start.type === endEndpoint.type && startLine > endLine) {
            return { error: "position.start line must be <= position.end line on the same side." };
        }
    } else {
        const { newLine, oldLine, type } = position;
        if (newLine !== undefined && oldLine !== undefined) {
            if (type === "new") {
                startRequest = { type: "new", newLine };
            } else if (type === "old") {
                startRequest = { type: "old", oldLine };
            } else if (newLine === oldLine) {
                startRequest = { type: "new", newLine };
            } else {
                return { error: "Provide only newLine or oldLine, not both." };
            }
            endRequest = startRequest;
        } else if (newLine === undefined && oldLine === undefined) {
            return { error: "Either newLine or oldLine is required." };
        } else {
            if (newLine !== undefined && newLine < 1) {
                return { error: "position.newLine must be >= 1." };
            }
            if (oldLine !== undefined && oldLine < 1) {
                return { error: "position.oldLine must be >= 1." };
            }
            startRequest = newLine !== undefined ? { type: "new", newLine } : { type: "old", oldLine };
            endRequest = startRequest;
        }
    }

    let fileDiff: GitDiff;
    try {
        fileDiff = await workspace.getFileDiff(position.newPath, "start");
    } catch (error) {
        if (!isChangedFileNotFoundError(error)) {
            throw error;
        }
        try {
            fileDiff = await workspace.getFileDiff(oldPathInput, "start");
        } catch (fallbackError) {
            if (!isChangedFileNotFoundError(fallbackError)) {
                throw fallbackError;
            }
            return { error: `Changed file not found in pull request: ${position.newPath}` };
        }
    }

    const oldPathMismatch = position.oldPath !== undefined && fileDiff.oldPath !== position.oldPath;
    const newPathMismatch = fileDiff.newPath !== position.newPath && !(fileDiff.deletedFile && oldPathInput === fileDiff.oldPath);
    if (oldPathMismatch || newPathMismatch) {
        return {
            error: `position paths must match the pull request diff (${fileDiff.oldPath} / ${fileDiff.newPath}).`,
        };
    }
    if (!fileDiff.diff) {
        return {
            error: "No diff patch available for this file (too large or binary). Put this finding in the summary instead.",
        };
    }
    const usesOld = startRequest.type === "old" || endRequest.type === "old";
    const usesNew = startRequest.type === "new" || endRequest.type === "new";
    if (fileDiff.newFile && usesOld) {
        return { error: "Use newLine for new files, not oldLine." };
    }
    if (fileDiff.deletedFile && usesNew) {
        return { error: "Use oldLine for deleted files, not newLine." };
    }

    const hunkLineList = parseHunkLineList(fileDiff.diff);

    const resolveEndpoint = (endpoint: GitDiffLine): { error: string } | { index: number; line: GitDiffLine } => {
        // A context line carries both sides, so a lookup on the requested side also yields the other one.
        const index = hunkLineList.findIndex((hunkLine) =>
            endpoint.type === "new"
                ? hunkLine.newLine === endpoint.newLine
                : hunkLine.oldLine === endpoint.oldLine && (hunkLine.newLine === undefined || hunkLine.text[0] === " "),
        );
        if (index < 0) {
            return endpoint.type === "new"
                ? {
                      error: `Line ${endpoint.newLine} is not in the PR diff hunk for ${position.newPath}. Anchor to a + or context line on the new side, or put the finding in the summary.`,
                  }
                : {
                      error: `Line ${endpoint.oldLine} is not in the PR diff hunk for ${position.oldPath}. Anchor to a - or context line on the old side, or put the finding in the summary.`,
                  };
        }
        const hunkLine = hunkLineList[index];
        return { index, line: { type: endpoint.type, newLine: hunkLine.newLine, oldLine: hunkLine.oldLine } };
    };

    const start = resolveEndpoint(startRequest);
    if ("error" in start) return start;
    const end = resolveEndpoint(endRequest);
    if ("error" in end) return end;

    const fromIndex = Math.max(0, Math.min(start.index, end.index) - EXCERPT_CONTEXT_LINE_COUNT);
    const toIndex = Math.max(start.index, end.index) + EXCERPT_CONTEXT_LINE_COUNT + 1;
    const excerptLineList = hunkLineList.slice(fromIndex, toIndex).map(formatHunkLine);
    const excerpt =
        excerptLineList.length > EXCERPT_MAX_LINE_COUNT
            ? [...excerptLineList.slice(0, EXCERPT_MAX_LINE_COUNT), "… (excerpt truncated)"].join("\n")
            : excerptLineList.join("\n");

    return { oldPath: fileDiff.oldPath, newPath: fileDiff.newPath, start: start.line, end: end.line, excerpt };
}
