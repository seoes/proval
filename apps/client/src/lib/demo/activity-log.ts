import type {
    ActivityLogEntry,
    ActivityResponse,
    CommonLogEntry,
    ToolCallLogEntry,
    ToolErrorLogEntry,
    ToolResultLogEntry,
} from "@proval/types";
import { mulberry32, randInt } from "./random.js";
import { scenarioList, type Scenario, type ScenarioFinding } from "./scenario.js";

type DiffMarker = " " | "+" | "-";

type DiffLine = {
    marker: DiffMarker;
    text: string;
    oldLine?: number;
    newLine?: number;
};

type PreparedFile = {
    path: string;
    status: "added" | "modified" | null;
    lineList: DiffLine[];
    headLineList: string[];
    hunkList: DiffLine[][];
};

type DiffPosition = {
    oldPath: string;
    newPath: string;
    newLine?: number;
    oldLine?: number;
};

type HandoffInputFinding = {
    priority: number;
    position: DiffPosition;
    severity: string;
    verification: string;
    problem: string;
    impact: string;
    fix: string;
    suggestedCode?: string;
    relatedCodeList?: unknown[];
};

type AttachedFinding = HandoffInputFinding & {
    id: string;
    excerpt: string;
    relatedCodeList: unknown[];
};

type HandoffRecord = {
    unitId: number;
    unitName: string;
    files: string[];
    summary: string;
    findingList: AttachedFinding[];
    goodPointList: unknown[];
    ruledOut?: string;
};

type ToolExecutionResult = {
    type: "tool-result" | "tool-error";
    message: string;
    counted: boolean;
};

type ToolCallSpec = {
    name: string;
    args: Record<string, unknown>;
    unitId?: number;
};

type LoopStepSpec = {
    callList: ToolCallSpec[];
};

type LoopDraft = {
    label: string;
    stepCount: number;
    toolCountMap: Map<string, number>;
    summaryFraction: number;
    elapsedSecond: number;
    tokenUsage: {
        inputToken: number;
        cachedInputToken: number;
        outputToken: number;
    };
};

type EntryInput =
    | Omit<CommonLogEntry, "timestamp">
    | Omit<ToolCallLogEntry, "timestamp">
    | Omit<ToolResultLogEntry, "timestamp">
    | Omit<ToolErrorLogEntry, "timestamp">;

function prepareFile(file: Scenario["fileList"][number]): PreparedFile | null {
    if (file.status === null) return null;
    const lineList: DiffLine[] = [];
    const headLineList: string[] = [];
    let oldLineNum = 1;
    let newLineNum = 1;
    for (const rawLine of file.body.split("\n")) {
        const marker = rawLine[0];
        if (marker !== " " && marker !== "+" && marker !== "-") {
            throw new Error(`Invalid diff marker in ${file.path}: ${JSON.stringify(rawLine)}`);
        }
        const text = rawLine.slice(1);
        if (marker === " ") {
            lineList.push({ marker, text, oldLine: oldLineNum, newLine: newLineNum });
            headLineList.push(text);
            oldLineNum += 1;
            newLineNum += 1;
        } else if (marker === "+") {
            lineList.push({ marker, text, newLine: newLineNum });
            headLineList.push(text);
            newLineNum += 1;
        } else {
            lineList.push({ marker, text, oldLine: oldLineNum });
            oldLineNum += 1;
        }
    }
    const rangeList: { start: number; end: number }[] = [];
    for (const [index, line] of lineList.entries()) {
        if (line.marker === " ") continue;
        const start = Math.max(0, index - 3);
        const end = Math.min(lineList.length - 1, index + 3);
        const lastRange = rangeList.at(-1);
        if (lastRange && start <= lastRange.end + 1) {
            lastRange.end = Math.max(lastRange.end, end);
        } else {
            rangeList.push({ start, end });
        }
    }
    return {
        path: file.path,
        status: file.status,
        lineList,
        headLineList,
        hunkList: rangeList.map((range) => lineList.slice(range.start, range.end + 1)),
    };
}

function formatDiffLine(line: DiffLine): string {
    if (line.marker === "+") return `${line.newLine}+${line.text}`;
    if (line.marker === "-") return `${line.oldLine}-${line.text}`;
    return `${line.newLine} ${line.text}`;
}

function allocateTokenList(total: number, weightList: number[]): number[] {
    if (weightList.length === 0) return [];
    const weightSum = weightList.reduce((sum, weight) => sum + weight, 0);
    const valueList: number[] = [];
    let allocated = 0;
    for (const [index, weight] of weightList.entries()) {
        if (index === weightList.length - 1) {
            valueList.push(total - allocated);
            break;
        }
        const value = Math.floor((total * weight) / weightSum);
        valueList.push(value);
        allocated += value;
    }
    return valueList;
}

class ScenarioToolRuntime {
    readonly fileMap = new Map<string, PreparedFile>();
    private readonly pathList: string[];
    private readonly changedFileList: PreparedFile[];
    private readonly handoffList: HandoffRecord[] = [];
    private commentCount = 0;

    constructor(
        private readonly scenario: Scenario,
        private readonly activity: ActivityResponse,
    ) {
        const preparedList = scenario.fileList
            .map((file) => prepareFile(file))
            .filter((file): file is PreparedFile => file !== null);
        this.changedFileList = preparedList;
        for (const file of preparedList) {
            if (this.fileMap.has(file.path)) {
                throw new Error(`Duplicate scenario file: ${file.path}`);
            }
            this.fileMap.set(file.path, file);
        }
        for (const file of scenario.fileList) {
            if (file.status !== null) continue;
            if (this.fileMap.has(file.path)) {
                throw new Error(`Duplicate scenario file: ${file.path}`);
            }
            const rawLineList = file.body.split("\n");
            const headLineList = rawLineList.map((line) => {
                if (line[0] !== " " && line[0] !== "+" && line[0] !== "-") {
                    throw new Error(`Invalid diff marker in ${file.path}: ${JSON.stringify(line)}`);
                }
                return line.slice(1);
            });
            this.fileMap.set(file.path, {
                path: file.path,
                status: null,
                lineList: [],
                headLineList,
                hunkList: [],
            });
        }
        this.pathList = [...this.fileMap.keys()].sort();
        for (const unit of scenario.unitList) {
            for (const finding of unit.findingList) {
                this.findAnchorLine(finding.path, finding.anchor);
            }
        }
        this.findAnchorLine(scenario.thread.path, scenario.thread.anchor);
    }

    get changedFiles(): PreparedFile[] {
        return this.changedFileList;
    }

    findAnchorLine(path: string, anchor: string): number {
        const file = this.fileMap.get(path);
        if (file?.status == null) {
            throw new Error(`Scenario finding path is not a changed file: ${path}`);
        }
        const lineNumberList: number[] = [];
        for (const [index, line] of file.headLineList.entries()) {
            if (line.includes(anchor)) lineNumberList.push(index + 1);
        }
        if (lineNumberList.length !== 1) {
            throw new Error(
                `Scenario anchor must match exactly one head line in ${path}, matched ${lineNumberList.length}: ${anchor}`,
            );
        }
        const lineNumber = lineNumberList[0];
        const inHunk = file.hunkList.some((hunk) => hunk.some((line) => line.newLine === lineNumber));
        if (!inHunk) {
            throw new Error(`Scenario anchor is outside the diff hunk in ${path}: ${anchor}`);
        }
        return lineNumber;
    }

    buildHandoffArgs(unitIndex: number): Record<string, unknown> {
        const unit = this.scenario.unitList[unitIndex];
        if (!unit) throw new Error(`Unknown review unit: ${unitIndex + 1}`);
        return {
            summary: unit.summary,
            findingList: unit.findingList.map((finding, index) => this.buildHandoffFinding(finding, index + 1)),
            goodPointList: [],
            ruledOut: unit.ruledOut,
        };
    }

    private buildHandoffFinding(finding: ScenarioFinding, priority: number): Record<string, unknown> {
        const lineNumber = this.findAnchorLine(finding.path, finding.anchor);
        return {
            priority,
            position: { oldPath: finding.path, newPath: finding.path, newLine: lineNumber },
            severity: finding.severity,
            verification: finding.verification,
            problem: finding.problem,
            impact: finding.impact,
            fix: finding.fix,
            ...(finding.suggestedCode !== undefined
                ? { suggestedCode: "```typescript\n" + finding.suggestedCode + "\n```" }
                : {}),
            relatedCodeList: [],
        };
    }

    executeTool(name: string, args: Record<string, unknown>, unitIndex?: number): ToolExecutionResult {
        const result = this.runTool(name, args, unitIndex);
        const message = typeof result === "string" ? result : JSON.stringify(result);
        const isError =
            result !== null && typeof result === "object" && "error" in result && typeof result.error === "string";
        return {
            type: isError ? "tool-error" : "tool-result",
            message,
            counted: true,
        };
    }

    private runTool(name: string, args: Record<string, unknown>, unitIndex?: number): unknown {
        switch (name) {
            case "get_file_diff":
                return this.runGetFileDiff(args);
            case "get_file_content":
                return this.runGetFileContent(args);
            case "grep":
                return this.runGrep(args);
            case "glob":
                return this.runGlob(args);
            case "list_directory":
                return this.runListDirectory(args);
            case "append_review_unit":
                return this.runAppendReviewUnit(args);
            case "submit_summary":
                return { ok: true };
            case "submit_review_handoff":
                return this.runSubmitReviewHandoff(args, unitIndex);
            case "get_review_finding":
                return this.runGetReviewFinding(args);
            case "create_single_line_comment":
                return this.runCreateSingleLineComment(args);
            case "post_pull_request_comment":
                return this.createComment(typeof args.body === "string" ? args.body : "");
            default:
                return { error: `Unknown tool: ${name}` };
        }
    }

    private runGetFileDiff(args: Record<string, unknown>): unknown {
        const filePath = String(args.filePath ?? "");
        const file = this.fileMap.get(filePath);
        if (file?.status == null) {
            return { error: `Changed file not found in pull request: ${filePath}` };
        }
        const status = file.status;
        if (file.hunkList.length === 0) {
            return `${file.path} (${status})\nNo line changes to show (binary file, empty file, pure rename, or mode change only).`;
        }
        const lineList = [`${file.path} (${status})`];
        for (const hunk of file.hunkList) {
            lineList.push("@@");
            for (const line of hunk) {
                lineList.push(formatDiffLine(line));
            }
        }
        return lineList.join("\n");
    }

    private runGetFileContent(args: Record<string, unknown>): unknown {
        const filePath = String(args.filePath ?? "");
        const file = this.fileMap.get(filePath);
        if (!file) {
            return { error: `File not found: ${filePath}` };
        }
        const lineList = file.headLineList;
        if (lineList.length === 0) return "File is empty.";
        let fromLine = typeof args.fromLine === "number" ? args.fromLine : 1;
        let toLine = typeof args.toLine === "number" ? args.toLine : Math.max(fromLine, lineList.length);
        if (fromLine > toLine) [fromLine, toLine] = [toLine, fromLine];
        if (fromLine > lineList.length) {
            return `File has ${lineList.length} lines, so line ${fromLine} does not exist.`;
        }
        toLine = Math.min(toLine, lineList.length, fromLine + 299);
        const numbered = lineList
            .slice(fromLine - 1, toLine)
            .map((line, index) => `${fromLine + index} ${line}`)
            .join("\n");
        if (fromLine === 1 && toLine === lineList.length) return numbered;
        return `${numbered}\n(Showing lines ${fromLine} to ${toLine} of ${lineList.length}. Use fromLine and toLine for other lines.)`;
    }

    private runGrep(args: Record<string, unknown>): unknown {
        const pattern = typeof args.pattern === "string" ? args.pattern : "";
        const path = typeof args.path === "string" && args.path ? args.path.replace(/^\/+|\/+$/g, "") : null;
        const targetPathList = this.pathList.filter(
            (item) => path === null || item === path || item.startsWith(`${path}/`),
        );
        const matchList: { path: string; line: number; text: string }[] = [];
        for (const targetPath of targetPathList) {
            const file = this.fileMap.get(targetPath);
            if (!file) continue;
            for (const [index, text] of file.headLineList.entries()) {
                if (text.includes(pattern)) {
                    matchList.push({ path: targetPath, line: index + 1, text });
                }
            }
        }
        if (matchList.length === 0) return "No matches found.";
        const fileCount = new Set(matchList.map((match) => match.path)).size;
        const lineList = [
            `${matchList.length} matching ${matchList.length === 1 ? "line" : "lines"} in ${fileCount} ${fileCount === 1 ? "file" : "files"}.`,
            ...matchList.map((match) => `${match.path}:${match.line}:${match.text}`),
        ];
        return lineList.join("\n");
    }

    private runGlob(args: Record<string, unknown>): unknown {
        const pattern = typeof args.pattern === "string" ? args.pattern : "";
        let patternText = "";
        for (let index = 0; index < pattern.length; index += 1) {
            const char = pattern[index];
            if (char === "*") {
                if (pattern[index + 1] === "*") {
                    index += 1;
                    if (pattern[index + 1] === "/") {
                        index += 1;
                        patternText += "(?:.*/)?";
                    } else {
                        patternText += ".*";
                    }
                } else {
                    patternText += "[^/]*";
                }
            } else if (char === "?") {
                patternText += "[^/]";
            } else {
                patternText += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
            }
        }
        const matcher = new RegExp(`^${patternText}$`);
        const paths = this.pathList.filter((path) => matcher.test(path)).slice(0, 100);
        return {
            paths,
            message:
                paths.length >= 100
                    ? "Found many files. Returned the first 100 paths."
                    : `Found ${paths.length} files.`,
        };
    }

    private runListDirectory(args: Record<string, unknown>): unknown {
        const prefix = typeof args.path === "string" ? args.path.replace(/^\/+|\/+$/g, "") : "";
        const entryMap = new Map<string, { name: string; path: string; type: "file" | "directory" }>();
        for (const filePath of this.pathList) {
            let relative: string;
            if (prefix === "") {
                relative = filePath;
            } else if (filePath.startsWith(`${prefix}/`)) {
                relative = filePath.slice(prefix.length + 1);
            } else {
                continue;
            }
            const slashIndex = relative.indexOf("/");
            if (slashIndex === -1) {
                entryMap.set(relative, { name: relative, path: filePath, type: "file" });
            } else {
                const name = relative.slice(0, slashIndex);
                const entryPath = prefix ? `${prefix}/${name}` : name;
                entryMap.set(entryPath, { name, path: entryPath, type: "directory" });
            }
        }
        return [...entryMap.values()].sort((a, b) => a.name.localeCompare(b.name));
    }

    private runAppendReviewUnit(args: Record<string, unknown>): unknown {
        const files = Array.isArray(args.files) ? args.files.map(String) : [];
        const name = typeof args.name === "string" ? args.name : "";
        const description = typeof args.description === "string" ? args.description : "";
        const related = Array.isArray(args.related) ? (args.related as { path: string; reason: string }[]) : [];
        this.appendedUnitCount += 1;
        const appended = {
            id: this.appendedUnitCount,
            files,
            name,
            description,
            related,
        };
        return { ok: true, appended, total: this.appendedUnitCount };
    }

    private appendedUnitCount = 0;

    private runSubmitReviewHandoff(args: Record<string, unknown>, unitIndex?: number): unknown {
        if (unitIndex === undefined) return { error: "Review unit is required" };
        const unit = this.scenario.unitList[unitIndex];
        if (!unit) return { error: `Unknown review unit: ${unitIndex + 1}` };
        const findingList = Array.isArray(args.findingList) ? (args.findingList as HandoffInputFinding[]) : [];
        const attachedFindingList: AttachedFinding[] = findingList.map((finding, index) => {
            const newLine = finding.position.newLine;
            if (typeof newLine !== "number") {
                throw new Error("Finding position must include newLine");
            }
            return {
                ...finding,
                id: `f-${unitIndex + 1}-${index + 1}`,
                excerpt: this.buildExcerpt(finding.position.newPath, newLine),
                relatedCodeList: finding.relatedCodeList ?? [],
            };
        });
        const submitted: HandoffRecord = {
            unitId: unitIndex + 1,
            unitName: unit.name,
            files: unit.files,
            summary: typeof args.summary === "string" ? args.summary : "",
            findingList: attachedFindingList,
            goodPointList: Array.isArray(args.goodPointList) ? args.goodPointList : [],
            ...(typeof args.ruledOut === "string" ? { ruledOut: args.ruledOut } : {}),
        };
        const existingIndex = this.handoffList.findIndex((item) => item.unitId === submitted.unitId);
        if (existingIndex >= 0) {
            this.handoffList[existingIndex] = submitted;
        } else {
            this.handoffList.push(submitted);
        }
        return {
            ok: true,
            submitted,
            total: this.handoffList.length,
        };
    }

    private buildExcerpt(path: string, newLine: number): string {
        const file = this.fileMap.get(path);
        if (!file) throw new Error(`Changed file not found in pull request: ${path}`);
        const hunk = file.hunkList.find((hunkLineList) => hunkLineList.some((line) => line.newLine === newLine));
        if (!hunk) throw new Error(`Line ${newLine} is not in the PR diff hunk for ${path}.`);
        const index = hunk.findIndex((line) => line.newLine === newLine);
        return hunk
            .slice(Math.max(0, index - 5), index + 6)
            .map(formatDiffLine)
            .join("\n");
    }

    private runGetReviewFinding(args: Record<string, unknown>): unknown {
        const idList = Array.isArray(args.idList) ? args.idList.map(String) : [];
        const findingList: Record<string, unknown>[] = [];
        const missingIdList: string[] = [];
        for (const id of idList) {
            const handoff = this.handoffList.find((item) => item.findingList.some((finding) => finding.id === id));
            const finding = handoff?.findingList.find((item) => item.id === id);
            if (!handoff || !finding) {
                missingIdList.push(id);
                continue;
            }
            findingList.push({
                id: finding.id,
                unitId: handoff.unitId,
                unitName: handoff.unitName,
                priority: finding.priority,
                position: finding.position,
                severity: finding.severity,
                verification: finding.verification,
                problem: finding.problem,
                impact: finding.impact,
                fix: finding.fix,
                suggestedCode: finding.suggestedCode,
                excerpt: finding.excerpt,
                relatedCodeList: finding.relatedCodeList,
            });
        }
        if (missingIdList.length > 0) {
            return { error: `Unknown review finding id: ${missingIdList.join(", ")}`, findingList };
        }
        return { findingList };
    }

    private runCreateSingleLineComment(args: Record<string, unknown>): unknown {
        if (args.level !== "critical" && args.level !== "problem") {
            return { error: "level must be critical or problem" };
        }
        const title = typeof args.title === "string" ? args.title : "";
        const body = typeof args.body === "string" ? args.body : "";
        const rawSuggestion = args.codeSuggestion;
        let codeSuggestion: { language: string; suggestion: string } | undefined;
        if (rawSuggestion && typeof rawSuggestion === "object") {
            const value = rawSuggestion as { language?: unknown; suggestion?: unknown };
            if (typeof value.language === "string" && typeof value.suggestion === "string") {
                codeSuggestion = { language: value.language, suggestion: value.suggestion };
            }
        }
        const label = args.level === "critical" ? "🚨 [CRITICAL]" : "⚫️ [PROBLEM]";
        const lineList = [`${label} ${title}`, "", body];
        if (codeSuggestion) {
            lineList.push("", "```" + codeSuggestion.language, codeSuggestion.suggestion, "```");
        }
        return this.createComment(lineList.join("\n"));
    }

    private createComment(body: string): { id: number; body: string; author: string; createdAt: string } {
        this.commentCount += 1;
        const id = 800000000 + this.activity.id * 1000 + this.commentCount;
        const createdMs = Date.UTC(2026, 0, 1) + (this.activity.id * 24 + this.commentCount) * 60_000;
        return {
            id,
            body,
            author: "proval-demo",
            createdAt: new Date(createdMs).toISOString(),
        };
    }
}

export function buildActivityLog(
    activity: ActivityResponse,
    isInlineReview: boolean,
    _loadedAt: Date,
): ActivityLogEntry[] {
    if (activity.type !== "pr_review" || activity.status !== "completed") {
        throw new Error(`Demo activity log is not implemented for ${activity.type} in ${activity.status} state`);
    }
    const candidateList = scenarioList.filter((item) => item.repositoryPath === activity.repositoryPath);
    const scenario = candidateList[activity.targetIid % 2];
    if (!scenario) {
        throw new Error(`No demo scenario for ${activity.repositoryPath} #${activity.targetIid}`);
    }
    const runtime = new ScenarioToolRuntime(scenario, activity);
    const rng = mulberry32(activity.id);
    let headSha = activity.headSha;
    if (!headSha) {
        const hex = "0123456789abcdef";
        let value = "";
        for (let index = 0; index < 40; index += 1) {
            value += hex[Math.floor(rng() * 16)];
        }
        headSha = value;
    }
    if (!activity.startedAt || !activity.completedAt) {
        throw new Error("Completed demo activity requires startedAt and completedAt");
    }
    const startedAtMs = activity.startedAt.getTime();
    const completedAtMs = activity.completedAt.getTime();
    const spanMs = Math.max(0, completedAtMs - startedAtMs);
    const durationSecond = Math.round(spanMs / 1000);
    const timestampMsAt = (fraction: number): number => startedAtMs + Math.round(spanMs * fraction);
    const draftEntryList: { entry: ActivityLogEntry; timestampMs: number }[] = [];

    function pushEntry(input: EntryInput, fraction: number): void {
        const ms = timestampMsAt(fraction);
        draftEntryList.push({
            entry: { ...input, timestamp: new Date(ms).toISOString() },
            timestampMs: ms,
        });
    }

    const iid = activity.targetIid;
    const setupLabel = `[PR #${iid}] Setup`;
    const planLabel = `[PR #${iid}] Plan`;
    const writingLabel = `[PR #${iid}] Writing`;
    const resultLabel = `[PR #${iid}] Result`;
    const changedFileCount = runtime.changedFiles.length;
    let triageLineCount = 0;
    for (const file of scenario.fileList) {
        if (file.status === null) continue;
        for (const line of file.body.split("\n")) {
            if (line.startsWith("+") || line.startsWith("-")) triageLineCount += 1;
        }
    }
    let symbolCount = 0;
    for (const file of scenario.fileList) {
        if (file.status === null) continue;
        for (const line of file.body.split("\n")) {
            if (line.startsWith("-")) continue;
            if (/^\s*(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const)\s+/.test(line.slice(1))) {
                symbolCount += 1;
            }
        }
    }
    const triageMessage =
        triageLineCount <= 150
            ? `triage light (small-change): ${triageLineCount} changed lines is within the 150 line threshold, ${changedFileCount} files, ${triageLineCount} lines, not applied because triage is off`
            : `triage normal (default): no triage rule matched, ${changedFileCount} files, ${triageLineCount} lines, not applied because triage is off`;
    pushEntry({ type: "common", level: "info", label: setupLabel, message: "fetching pull request version" }, 0.001);
    pushEntry(
        {
            type: "common",
            level: "info",
            label: setupLabel,
            message: `version ready head=${headSha.slice(0, 12)}…`,
        },
        0.004,
    );
    pushEntry({ type: "common", level: "info", label: setupLabel, message: triageMessage }, 0.01);
    pushEntry(
        {
            type: "common",
            level: "info",
            label: setupLabel,
            message: `symbol graph ready (${symbolCount} changed definitions)`,
        },
        0.016,
    );
    pushEntry({ type: "common", level: "info", label: setupLabel, message: "building pull request prompt" }, 0.022);

    const loopList: LoopDraft[] = [];
    let callSequence = 0;

    function appendLoop(label: string, startFraction: number, endFraction: number, stepList: LoopStepSpec[]): void {
        const span = endFraction - startFraction;
        const fractionAtLocal = (local: number): number => startFraction + span * local;
        const stepCount = stepList.length;
        const toolCountMap = new Map<string, number>();
        pushEntry({ type: "common", level: "info", label, message: "loop started" }, fractionAtLocal(0));
        for (const [stepIndex, step] of stepList.entries()) {
            const callCount = step.callList.length;
            pushEntry(
                {
                    type: "common",
                    level: "info",
                    label,
                    message: `step ${stepIndex + 1}: ${callCount} tool call(s)`,
                },
                fractionAtLocal((stepIndex + 0.05) / stepCount),
            );
            for (const [callIndex, call] of step.callList.entries()) {
                const callLocal =
                    (stepIndex + 0.15 + (callCount > 1 ? (0.2 * callIndex) / (callCount - 1) : 0)) / stepCount;
                const resultLocal =
                    (stepIndex + 0.55 + (callCount > 1 ? (0.25 * callIndex) / (callCount - 1) : 0)) / stepCount;
                const pairKey = `pending-${callSequence}`;
                callSequence += 1;
                const execution = runtime.executeTool(call.name, call.args, call.unitId);
                pushEntry(
                    {
                        type: "tool-call",
                        level: "info",
                        label,
                        toolName: call.name,
                        toolCallId: pairKey,
                        message: JSON.stringify(call.args),
                    },
                    fractionAtLocal(callLocal),
                );
                if (execution.counted) {
                    toolCountMap.set(call.name, (toolCountMap.get(call.name) ?? 0) + 1);
                }
                if (execution.type === "tool-error") {
                    pushEntry(
                        {
                            type: "tool-error",
                            level: "error",
                            label,
                            toolName: call.name,
                            toolCallId: pairKey,
                            message: execution.message,
                        },
                        fractionAtLocal(resultLocal),
                    );
                } else {
                    pushEntry(
                        {
                            type: "tool-result",
                            level: "info",
                            label,
                            toolName: call.name,
                            toolCallId: pairKey,
                            message: execution.message,
                        },
                        fractionAtLocal(resultLocal),
                    );
                }
            }
        }
        pushEntry(
            {
                type: "common",
                level: "info",
                label,
                message: "every required tool has been called, ending the loop",
            },
            fractionAtLocal(1 - 0.08 / stepCount),
        );
        loopList.push({
            label,
            stepCount,
            toolCountMap,
            summaryFraction: fractionAtLocal(1 - 0.02 / stepCount),
            elapsedSecond: durationSecond * span,
            tokenUsage: { inputToken: 0, cachedInputToken: 0, outputToken: 0 },
        });
    }

    const planStepList: LoopStepSpec[] = [
        {
            callList: [
                { name: "list_directory", args: { path: "" } },
                { name: "glob", args: { pattern: "src/billing/**/*.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_diff", args: { filePath: "src/billing/export/invoice-csv.ts" } },
                { name: "get_file_diff", args: { filePath: "src/billing/export/export-invoice.route.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_diff", args: { filePath: "src/billing/export/download.ts" } },
                { name: "get_file_diff", args: { filePath: "src/billing/invoice/invoice.repository.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_diff", args: { filePath: "src/billing/export/invoice-csv.test.ts" } },
                { name: "get_file_content", args: { filePath: "src/billing/invoice/invoice.types.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_content", args: { filePath: "src/billing/invoice/invoice.service.ts" } },
                { name: "get_file_content", args: { filePath: "src/billing/invoice/invoice-query.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_content", args: { filePath: "src/billing/auth/require-session.ts" } },
                { name: "get_file_content", args: { filePath: "src/billing/audit/audit-log.ts" } },
            ],
        },
        {
            callList: [
                { name: "get_file_content", args: { filePath: "src/billing/invoice/invoice.database.ts" } },
                { name: "grep", args: { pattern: "listForExport" } },
                { name: "grep", args: { pattern: "parseInvoiceFilter", path: "src/billing" } },
            ],
        },
        {
            callList: [
                { name: "grep", args: { pattern: "recordAuditEvent", path: "src/billing" } },
                { name: "list_directory", args: { path: "src/billing/export" } },
            ],
        },
        ...scenario.unitList.map((unit) => ({
            callList: [
                {
                    name: "append_review_unit",
                    args: {
                        files: unit.files,
                        name: unit.name,
                        description: unit.description,
                        related: unit.related,
                        references: [],
                    },
                },
            ],
        })),
        {
            callList: [{ name: "submit_summary", args: { summary: scenario.planSummary } }],
        },
    ];
    appendLoop(planLabel, 0.03, 0.295, planStepList);

    const subPhaseStart = 0.3;
    const subPhaseEnd = 0.795;
    const subTotal = scenario.unitList.length;
    for (const [unitIndex, unit] of scenario.unitList.entries()) {
        const subLabel = `[PR #${iid}] Sub ${unitIndex + 1}/${subTotal}`;
        const startFraction = subPhaseStart + (unitIndex === 0 ? 0 : randInt(rng, 1, 3) / 100);
        const endFraction = subPhaseEnd - (unitIndex === subTotal - 1 ? 0 : randInt(rng, 1, 2) / 100);
        const stepList: LoopStepSpec[] = [];
        for (let index = 0; index < unit.files.length; index += 3) {
            const fileList = unit.files.slice(index, index + 3);
            stepList.push({
                callList: fileList.map((filePath) => ({
                    name: "get_file_diff",
                    args: { filePath },
                })),
            });
        }
        if (unitIndex === 0) {
            stepList.push(
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: "src/billing/invoice/invoice.types.ts" } },
                        { name: "grep", args: { pattern: "escapeCsvField", path: "src/billing/export" } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: { pattern: "buildInvoiceCsv", path: "src/billing/export" } },
                        {
                            name: "grep",
                            args: { pattern: "formatAmount", path: "src/billing/export/invoice-csv.ts" },
                        },
                        { name: "list_directory", args: { path: "src/billing/export" } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "get_file_content",
                            args: {
                                filePath: "src/billing/export/invoice-csv.ts",
                                fromLine: 1,
                                toLine: 45,
                            },
                        },
                        { name: "glob", args: { pattern: "src/billing/export/*.ts" } },
                    ],
                },
            );
        } else if (unitIndex === 1) {
            stepList.push(
                {
                    callList: [
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/invoice/invoice.query.ts" },
                        },
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/auth/require-session.ts" },
                        },
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/invoice/invoice.service.ts" },
                        },
                    ],
                },
                {
                    callList: [
                        { name: "glob", args: { pattern: "src/billing/invoice/*.ts" } },
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/invoice/invoice-query.ts" },
                        },
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/audit/audit-log.ts" },
                        },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: { pattern: "toDate", path: "src/billing/export" } },
                        {
                            name: "grep",
                            args: {
                                pattern: "listForExport",
                                path: "src/billing/invoice/invoice.repository.ts",
                            },
                        },
                        { name: "grep", args: { pattern: "parseInvoiceFilter", path: "src/billing" } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "grep",
                            args: {
                                pattern: "requireSession",
                                path: "src/billing/auth/require-session.ts",
                            },
                        },
                        {
                            name: "grep",
                            args: { pattern: "recordAuditEvent", path: "src/billing/audit" },
                        },
                        { name: "list_directory", args: { path: "src/billing/invoice" } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "get_file_content",
                            args: { filePath: "src/billing/invoice/invoice.types.ts" },
                        },
                    ],
                },
            );
        } else {
            stepList.push(
                {
                    callList: [
                        { name: "get_file_diff", args: { filePath: "src/billing/export/export-invoice.route.ts" } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: { pattern: "createObjectURL", path: "src/billing/export" } },
                        { name: "grep", args: { pattern: "CSV_MIME_TYPE", path: "src/billing/export" } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "get_file_content",
                            args: {
                                filePath: "src/billing/export/download.ts",
                                fromLine: 1,
                                toLine: 20,
                            },
                        },
                        { name: "glob", args: { pattern: "src/billing/export/*.ts" } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "grep",
                            args: { pattern: "buildInvoiceExportFileName", path: "src/billing/export" },
                        },
                        { name: "grep", args: { pattern: "invoices", path: "src/billing/export" } },
                        { name: "list_directory", args: { path: "src/billing/export" } },
                    ],
                },
            );
        }
        stepList.push({
            callList: [
                {
                    name: "submit_review_handoff",
                    args: runtime.buildHandoffArgs(unitIndex),
                    unitId: unitIndex,
                },
            ],
        });
        appendLoop(subLabel, startFraction, endFraction, stepList);
    }

    const writingStepList: LoopStepSpec[] = [
        {
            callList: [{ name: "get_review_finding", args: { idList: ["f-1-1", "f-2-1"] } }],
        },
        {
            callList: [{ name: "get_review_finding", args: { idList: ["f-2-2", "f-3-1"] } }],
        },
    ];
    if (isInlineReview) {
        const problemFindingList = scenario.unitList
            .flatMap((unit) => unit.findingList)
            .filter((finding) => finding.severity === "problem");
        writingStepList.push({
            callList: problemFindingList.map((finding) => {
                const lineNumber = runtime.findAnchorLine(finding.path, finding.anchor);
                return {
                    name: "create_single_line_comment",
                    args: {
                        level: finding.severity,
                        title: finding.title,
                        body: [finding.problem, finding.impact, finding.fix].join("\n\n"),
                        ...(finding.suggestedCode !== undefined
                            ? { codeSuggestion: { language: "typescript", suggestion: finding.suggestedCode } }
                            : {}),
                        position: { oldPath: finding.path, newPath: finding.path, newLine: lineNumber },
                    },
                };
            }),
        });
    }
    writingStepList.push({
        callList: [
            {
                name: "post_pull_request_comment",
                args: { body: scenario.reviewComment, isGood: false },
            },
        ],
    });
    appendLoop(writingLabel, 0.8, 0.98, writingStepList);

    const stepLoopList: LoopDraft[] = [];
    for (const loop of loopList) {
        for (let stepIndex = 0; stepIndex < loop.stepCount; stepIndex += 1) {
            stepLoopList.push(loop);
        }
    }
    const weightList = stepLoopList.map(() => randInt(rng, 60, 140));
    const inputList = allocateTokenList(activity.inputToken ?? 0, weightList);
    const cachedInputList = allocateTokenList(activity.cachedInputToken ?? 0, weightList);
    const outputList = allocateTokenList(activity.outputToken ?? 0, weightList);
    stepLoopList.forEach((loop, index) => {
        loop.tokenUsage.inputToken += inputList[index];
        loop.tokenUsage.cachedInputToken += cachedInputList[index];
        loop.tokenUsage.outputToken += outputList[index];
    });

    for (const loop of loopList) {
        const toolText =
            loop.toolCountMap.size === 0
                ? "none"
                : [...loop.toolCountMap.entries()].map(([name, count]) => `${name}×${count}`).join(", ");
        pushEntry(
            {
                type: "common",
                level: "info",
                label: loop.label,
                message: `completed in ${loop.elapsedSecond.toFixed(1)}s · ${loop.stepCount} steps · tools: ${toolText} · in=${loop.tokenUsage.inputToken} out=${loop.tokenUsage.outputToken}`,
            },
            loop.summaryFraction,
        );
    }

    const totalToolCountMap = new Map<string, number>();
    let totalStepCount = 0;
    for (const loop of loopList) {
        totalStepCount += loop.stepCount;
        for (const [name, count] of loop.toolCountMap) {
            totalToolCountMap.set(name, (totalToolCountMap.get(name) ?? 0) + count);
        }
    }
    const sortedToolList = [...totalToolCountMap.entries()].sort((a, b) => b[1] - a[1]);
    const totalCallCount = sortedToolList.reduce((sum, [, count]) => sum + count, 0);
    const findingCount = { critical: 0, problem: 0, suggestion: 0 };
    for (const unit of scenario.unitList) {
        for (const finding of unit.findingList) {
            findingCount[finding.severity] += 1;
        }
    }
    const reviewedFileCount = new Set(scenario.unitList.flatMap((unit) => unit.files)).size;
    const resultMessageList = [
        `reviewed ${reviewedFileCount} files in ${scenario.unitList.length} units, skipped 0 files`,
        `found ${findingCount.critical} critical, ${findingCount.problem} problem, ${findingCount.suggestion} suggestion`,
        `tools: ${totalCallCount} calls (${sortedToolList.map(([name, count]) => `${name}×${count}`).join(", ")})`,
        `completed in ${durationSecond.toFixed(1)}s · ${totalStepCount} steps · in=${activity.inputToken ?? 0} cached=${activity.cachedInputToken ?? 0} out=${activity.outputToken ?? 0}`,
    ];
    const resultFractionList = [0.981, 0.984, 0.987, 0.99];
    resultMessageList.forEach((message, index) => {
        pushEntry({ type: "common", level: "info", label: resultLabel, message }, resultFractionList[index]);
    });

    draftEntryList.sort((a, b) => a.timestampMs - b.timestampMs);
    const idMap = new Map<string, string>();
    let toolOrdinal = 0;
    for (const { entry } of draftEntryList) {
        if (entry.type !== "tool-call") continue;
        toolOrdinal += 1;
        idMap.set(entry.toolCallId, `demo-${activity.id}-${toolOrdinal}`);
    }
    for (const { entry } of draftEntryList) {
        if (entry.type === "common") continue;
        const mapped = idMap.get(entry.toolCallId);
        if (!mapped) {
            throw new Error(`Unpaired ${entry.type} for ${entry.toolName} ${entry.toolCallId}`);
        }
        entry.toolCallId = mapped;
    }
    return draftEntryList.map(({ entry }) => entry);
}
