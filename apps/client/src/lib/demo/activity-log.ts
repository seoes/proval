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
    loggedStepCount: number;
    stepCount: number;
    emitSummary: boolean;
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
    private readonly targetCreatedAt: string;
    private commentCount = 0;
    private executedAtMs = 0;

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
        const activityStartMs = (activity.startedAt ?? activity.createdAt).getTime();
        this.targetCreatedAt = new Date(activityStartMs - 60_000).toISOString();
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

    getEffectiveFindingList(): ScenarioFinding[] {
        return this.scenario.unitList.flatMap((unit) =>
            unit.findingList.filter((finding) => this.isEffectiveFinding(finding)),
        );
    }

    getFindingIdList(): string[] {
        return this.handoffList.flatMap((handoff) => handoff.findingList.map((finding) => finding.id));
    }

    getBlockingFindingIdList(): string[] {
        return this.handoffList.flatMap((handoff) =>
            handoff.findingList
                .filter((finding) => finding.severity === "critical" || finding.severity === "problem")
                .map((finding) => finding.id),
        );
    }

    private isEffectiveFinding(finding: ScenarioFinding): boolean {
        return this.activity.approvalStatus !== "approved" || finding.severity === "suggestion";
    }

    buildHandoffArgs(unitIndex: number): Record<string, unknown> {
        const unit = this.scenario.unitList[unitIndex];
        if (!unit) throw new Error(`Unknown review unit: ${unitIndex + 1}`);
        const findingList = unit.findingList.filter((finding) => this.isEffectiveFinding(finding));
        return {
            summary: unit.summary,
            findingList: findingList.map((finding, index) => this.buildHandoffFinding(finding, index + 1)),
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

    executeTool(
        name: string,
        args: Record<string, unknown>,
        unitIndex: number | undefined,
        executedAtMs: number,
    ): ToolExecutionResult {
        this.executedAtMs = executedAtMs;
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
            case "request_pull_request_approval":
            case "submit_product_artifact":
            case "submit_code_artifact":
            case "submit_change_artifact":
                return { ok: true };
            case "submit_review_handoff":
                return this.runSubmitReviewHandoff(args, unitIndex);
            case "get_review_finding":
                return this.runGetReviewFinding(args);
            case "create_single_line_comment":
                return this.runCreateSingleLineComment(args);
            case "post_pull_request_comment":
                return this.createComment(typeof args.body === "string" ? args.body : "");
            case "get_changed_file_list":
                return this.runGetChangedFileList();
            case "get_pull_request_detail":
                return this.runGetPullRequestDetail();
            case "get_pull_request_comment":
                return this.runGetPullRequestComment(args);
            case "get_pull_request_comment_list":
                return this.runGetPullRequestCommentList(args);
            case "get_pull_request_inline_review_list":
                return this.runGetPullRequestInlineReviewList(args);
            case "get_pull_request_inline_review_comment":
                return this.runGetPullRequestInlineReviewComment(args);
            case "get_issue_detail":
                return this.runGetIssueDetail();
            case "get_issue_comment":
                return this.runGetIssueComment(args);
            case "get_issue_comment_list":
                return this.runGetIssueCommentList(args);
            case "search_issue_list":
                return this.runRelatedItemList(args, "issues");
            case "search_pull_request_list":
                return this.runRelatedItemList(args, "pull");
            case "add_issue_label":
                return this.runAddIssueLabel(args);
            case "post_reply_comment":
                return this.createMentionComment(this.scenario.thread.author, String(args.body ?? ""));
            case "post_pull_request_inline_review_reply":
                return this.createMentionComment(this.scenario.thread.author, String(args.body ?? ""));
            case "post_issue_comment":
                return this.createComment(String(args.body ?? ""));
            case "post_issue_reply":
                return this.createMentionComment(this.scenario.issue.author, String(args.body ?? ""));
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

    private getCommentId(): number {
        return this.activity.targetCommentId ?? 700000000 + this.activity.id;
    }

    private previewBody(body: string): string {
        return body.length > 100 ? body.slice(0, 100) + "..." : body;
    }

    private createMentionComment(author: string, body: string): unknown {
        const mention = author.toLowerCase().replace(/[^a-z0-9]/g, "") || "user";
        return this.createComment("@" + mention + "\n\n" + body);
    }

    private createComment(body: string): { id: number; body: string; author: string; createdAt: string } {
        this.commentCount += 1;
        const id = 800000000 + this.activity.id * 1000 + this.commentCount;
        return {
            id,
            body,
            author: "proval-demo",
            createdAt: new Date(this.executedAtMs).toISOString(),
        };
    }

    private runGetChangedFileList(): unknown {
        return this.changedFileList.map((file) => ({
            oldPath: file.path,
            newPath: file.path,
            newFile: file.status === "added",
            renamedFile: false,
            deletedFile: false,
        }));
    }

    private runGetPullRequestDetail(): unknown {
        return {
            title: this.scenario.title,
            description: this.scenario.description,
            sourceBranch: this.scenario.sourceBranch,
            targetBranch: "main",
            author: this.scenario.author,
            state: "opened",
        };
    }

    private runGetPullRequestComment(args: Record<string, unknown>): unknown {
        return {
            id: Number(args.commentId),
            body: this.scenario.thread.question,
            author: this.scenario.thread.author,
            createdAt: this.targetCreatedAt,
        };
    }

    private runGetPullRequestCommentList(args: Record<string, unknown>): unknown {
        const page = Number(args.page);
        const limit = Number(args.limit);
        const comment = {
            id: this.getCommentId(),
            author: this.scenario.thread.author,
            createdAt: this.targetCreatedAt,
            bodyPreview: this.previewBody(this.scenario.thread.question),
        };
        return {
            itemList: page === 1 && limit > 0 ? [comment] : [],
            page,
            limit,
            total: 1,
        };
    }

    private runGetPullRequestInlineReviewList(args: Record<string, unknown>): unknown {
        const page = Number(args.page);
        const limit = Number(args.limit);
        const thread = {
            id: this.activity.targetInlineReviewId ?? "discussion-" + this.activity.id,
            path: this.scenario.thread.path,
            isResolved: false,
            createdAt: this.targetCreatedAt,
            commentList: [
                {
                    id: this.getCommentId(),
                    author: this.scenario.thread.author,
                    createdAt: this.targetCreatedAt,
                    bodyPreview: this.previewBody(this.scenario.thread.question),
                },
            ],
        };
        return {
            itemList: page === 1 && limit > 0 ? [thread] : [],
            page,
            limit,
            total: 1,
        };
    }

    private runGetPullRequestInlineReviewComment(args: Record<string, unknown>): unknown {
        return {
            id: Number(args.commentId),
            body: this.scenario.thread.question,
            author: this.scenario.thread.author,
            createdAt: this.targetCreatedAt,
        };
    }

    private runGetIssueDetail(): unknown {
        return {
            title: this.scenario.issue.title,
            description: this.scenario.issue.description,
            author: this.scenario.issue.author,
            state: "opened",
            labels: [this.scenario.issue.label],
        };
    }

    private runGetIssueComment(args: Record<string, unknown>): unknown {
        return {
            id: Number(args.commentId),
            body: this.scenario.issue.question,
            author: this.scenario.issue.author,
            createdAt: this.targetCreatedAt,
        };
    }

    private runGetIssueCommentList(args: Record<string, unknown>): unknown {
        const page = Number(args.page);
        const limit = Number(args.limit);
        const commentList =
            this.activity.type === "issue_open"
                ? []
                : [
                      {
                          id: this.getCommentId(),
                          author: this.scenario.issue.author,
                          createdAt: this.targetCreatedAt,
                          bodyPreview: this.previewBody(this.scenario.issue.question),
                      },
                  ];
        return {
            itemList: page === 1 && limit > 0 ? commentList : [],
            page,
            limit,
            total: commentList.length,
        };
    }

    private runRelatedItemList(args: Record<string, unknown>, pathPart: string): unknown {
        const query = String(args.query ?? "");
        return this.scenario.issue.relatedList.map((item) => ({
            number: item.number,
            title: item.title,
            description: "Related result for " + query + " in the demo repository.",
            state: item.state,
            author: this.scenario.issue.author,
            url: "https://example.com/demo/" + pathPart + "/" + item.number,
        }));
    }

    private runAddIssueLabel(args: Record<string, unknown>): unknown {
        const label = String(args.label ?? "");
        if (label !== this.scenario.issue.label) {
            return {
                error: "Unknown label. Use a name from the repository label list.",
                label,
                labelNameList: [this.scenario.issue.label],
            };
        }
        return { label };
    }
}

export function buildActivityLog(
    activity: ActivityResponse,
    isInlineReview: boolean,
    loadedAt: Date,
): ActivityLogEntry[] {
    if (activity.status === "queued") return [];
    // targetIid is the PR number for pr_* rows and the issue number for issue_* rows, so parity selects one scenario per item.
    const candidateList = scenarioList.filter((item) => item.repositoryPath === activity.repositoryPath);
    const scenario = candidateList[activity.targetIid % 2] ?? candidateList[0] ?? scenarioList[0];
    if (!scenario) {
        throw new Error("No demo scenario available");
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
    const startedAt = activity.startedAt ?? activity.createdAt;
    const endedAt = activity.status === "started" ? loadedAt : (activity.completedAt ?? loadedAt);
    const startedAtMs = startedAt.getTime();
    const endedAtMs = endedAt.getTime();
    const spanMs = Math.max(0, endedAtMs - startedAtMs);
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
    const isCompleted = activity.status === "completed";
    const isStarted = activity.status === "started";
    const isCanceled = activity.status === "canceled";
    const isFailed = activity.status === "failed";
    const shortHead = headSha.slice(0, 12);
    const errorMessage = activity.errorMessage ?? "Unknown error";
    const isRateLimitError = errorMessage === "Git provider API rate limit exceeded";
    const approvalReason =
        activity.approvalStatus === "approved"
            ? "Only optional suggestions remain."
            : "Blocking findings remain in the changed files.";
    const loopList: LoopDraft[] = [];
    let callSequence = 0;

    function pushToolErrorPair(
        label: string,
        toolName: string,
        args: Record<string, unknown>,
        message: string,
        callFraction: number,
        resultFraction: number,
    ): void {
        const pairKey = `pending-${callSequence}`;
        callSequence += 1;
        pushEntry(
            {
                type: "tool-call",
                level: "info",
                label,
                toolName,
                toolCallId: pairKey,
                message: JSON.stringify(args),
            },
            callFraction,
        );
        pushEntry(
            {
                type: "tool-error",
                level: "error",
                label,
                toolName,
                toolCallId: pairKey,
                message,
            },
            resultFraction,
        );
    }

    function appendLoop(
        label: string,
        startFraction: number,
        endFraction: number,
        stepList: LoopStepSpec[],
        options: { includeEnding: boolean; emitSummary: boolean; extraEmptyStep?: number },
    ): LoopDraft {
        const span = endFraction - startFraction;
        const fractionAtLocal = (local: number): number => startFraction + span * local;
        const loggedStepCount = stepList.length;
        const summaryStepCount = loggedStepCount + (options.extraEmptyStep ?? 0);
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
                fractionAtLocal((stepIndex + 0.05) / loggedStepCount),
            );
            for (const [callIndex, call] of step.callList.entries()) {
                const callLocal =
                    (stepIndex + 0.15 + (callCount > 1 ? (0.2 * callIndex) / (callCount - 1) : 0)) / loggedStepCount;
                const resultLocal =
                    (stepIndex + 0.55 + (callCount > 1 ? (0.25 * callIndex) / (callCount - 1) : 0)) / loggedStepCount;
                const pairKey = `pending-${callSequence}`;
                callSequence += 1;
                const execution = runtime.executeTool(
                    call.name,
                    call.args,
                    call.unitId,
                    timestampMsAt(fractionAtLocal(resultLocal)),
                );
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
        if (options.includeEnding) {
            pushEntry(
                {
                    type: "common",
                    level: "info",
                    label,
                    message: "every required tool has been called, ending the loop",
                },
                fractionAtLocal(1 - 0.08 / loggedStepCount),
            );
        }
        const summaryLocal = 1 - 0.02 / Math.max(1, summaryStepCount);
        const loopDraft: LoopDraft = {
            label,
            loggedStepCount,
            stepCount: summaryStepCount,
            emitSummary: options.emitSummary,
            toolCountMap,
            summaryFraction: fractionAtLocal(summaryLocal),
            elapsedSecond: durationSecond * span,
            tokenUsage: { inputToken: 0, cachedInputToken: 0, outputToken: 0 },
        };
        loopList.push(loopDraft);
        return loopDraft;
    }

    const grepArgsAt = (index: number): Record<string, unknown> => {
        const spec = scenario.grepList[index % scenario.grepList.length];
        return spec.path ? { pattern: spec.pattern, path: spec.path } : { pattern: spec.pattern };
    };

    if (activity.type === "pr_review") {
        const setupLabel = `[PR #${iid}] Setup`;
        const planLabel = `[PR #${iid}] Plan`;
        const writingLabel = `[PR #${iid}] Writing`;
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
        pushEntry(
            { type: "common", level: "info", label: setupLabel, message: "fetching pull request version" },
            0.001,
        );
        pushEntry(
            {
                type: "common",
                level: "info",
                label: setupLabel,
                message: `version ready head=${shortHead}…`,
            },
            0.004,
        );
        pushEntry({ type: "common", level: "info", label: setupLabel, message: triageMessage }, 0.01);
        if (activity.approvalStatus !== null) {
            pushEntry(
                {
                    type: "common",
                    level: "info",
                    label: setupLabel,
                    message: "loading prior Proval findings",
                },
                0.011,
            );
            pushEntry(
                {
                    type: "common",
                    level: "info",
                    label: setupLabel,
                    message: "prior findings ready (0)",
                },
                0.013,
            );
        }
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

        const changedPathList = scenario.fileList.filter((file) => file.status !== null).map((file) => file.path);
        const contextPathList = scenario.fileList.filter((file) => file.status === null).map((file) => file.path);
        const changedPathSet = new Set(changedPathList);
        const artifact = scenario.artifact;
        const artifactLabel = `[PR #${iid}] Artifact`;
        const artifactExplorationStepList: LoopStepSpec[] = [];
        if (artifact) {
            for (let index = 0; index < changedPathList.length; index += 3) {
                artifactExplorationStepList.push({
                    callList: changedPathList.slice(index, index + 3).map((filePath) => ({
                        name: "get_file_diff",
                        args: { filePath },
                    })),
                });
            }
            for (let index = 0; index < contextPathList.length; index += 3) {
                artifactExplorationStepList.push({
                    callList: contextPathList.slice(index, index + 3).map((filePath) => ({
                        name: "get_file_content",
                        args: { filePath },
                    })),
                });
            }
            if (scenario.grepList.length > 0) {
                artifactExplorationStepList.push({
                    callList: scenario.grepList.slice(0, 3).map((_, offset) => ({
                        name: "grep",
                        args: grepArgsAt(offset),
                    })),
                });
            }
        }
        const planStepList: LoopStepSpec[] = [
            {
                callList: [
                    { name: "list_directory", args: { path: "" } },
                    { name: "glob", args: { pattern: "**/*" } },
                ],
            },
        ];
        for (let index = 0; index < changedPathList.length; index += 3) {
            planStepList.push({
                callList: changedPathList.slice(index, index + 3).map((filePath) => ({
                    name: "get_file_diff",
                    args: { filePath },
                })),
            });
        }
        for (let index = 0; index < contextPathList.length; index += 3) {
            planStepList.push({
                callList: contextPathList.slice(index, index + 3).map((filePath) => ({
                    name: "get_file_content",
                    args: { filePath },
                })),
            });
        }
        for (let index = 0; index < Math.min(6, scenario.grepList.length); index += 3) {
            planStepList.push({
                callList: scenario.grepList.slice(index, Math.min(index + 3, 6)).map((_, offset) => ({
                    name: "grep",
                    args: grepArgsAt(index + offset),
                })),
            });
        }
        const primaryChangedPath = changedPathList[0] ?? scenario.fileList[0].path;
        const primarySlashIndex = primaryChangedPath.lastIndexOf("/");
        const primaryDirectory = primarySlashIndex >= 0 ? primaryChangedPath.slice(0, primarySlashIndex) : "";
        const primaryExtension = primaryChangedPath.includes(".")
            ? (primaryChangedPath.split(".").pop() ?? "ts")
            : "ts";
        const primaryGlob = (primaryDirectory ? primaryDirectory + "/" : "") + "*." + primaryExtension;
        const missingPath = primaryChangedPath.replace(/(\.[^./]+)$/, ".missing$1");
        const wrongPath = changedPathSet.has(missingPath) ? missingPath + ".missing" : missingPath;
        planStepList.push({
            callList: [{ name: "get_file_content", args: { filePath: wrongPath } }],
        });
        planStepList.push({
            callList: [{ name: "glob", args: { pattern: primaryGlob } }],
        });
        for (const unit of scenario.unitList) {
            planStepList.push({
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
            });
        }
        planStepList.push({
            callList: [{ name: "submit_summary", args: { summary: scenario.planSummary } }],
        });

        const buildSubExplorationStepList = (unitIndex: number): LoopStepSpec[] => {
            const unit = scenario.unitList[unitIndex];
            if (!unit) return [];
            const stepList: LoopStepSpec[] = [];
            const seenPathSet = new Set<string>();
            for (let index = 0; index < unit.files.length; index += 3) {
                const fileList = unit.files.slice(index, index + 3);
                for (const filePath of fileList) seenPathSet.add(filePath);
                stepList.push({
                    callList: fileList.map((filePath) => ({
                        name: "get_file_diff",
                        args: { filePath },
                    })),
                });
            }
            const relatedChangedList = unit.related
                .map((item) => item.path)
                .filter((path) => changedPathSet.has(path) && !seenPathSet.has(path));
            const relatedContextList = unit.related
                .map((item) => item.path)
                .filter((path) => !changedPathSet.has(path) && !seenPathSet.has(path));
            for (const path of [...relatedChangedList, ...relatedContextList]) seenPathSet.add(path);
            for (let index = 0; index < relatedChangedList.length; index += 3) {
                stepList.push({
                    callList: relatedChangedList.slice(index, index + 3).map((filePath) => ({
                        name: "get_file_diff",
                        args: { filePath },
                    })),
                });
            }
            for (let index = 0; index < relatedContextList.length; index += 3) {
                stepList.push({
                    callList: relatedContextList.slice(index, index + 3).map((filePath) => ({
                        name: "get_file_content",
                        args: { filePath },
                    })),
                });
            }
            stepList.push({
                callList: [0, 1, 2].map((offset) => ({
                    name: "grep",
                    args: grepArgsAt(unitIndex * 3 + offset),
                })),
            });
            const firstUnitPath = unit.files[0] ?? scenario.fileList[0].path;
            const slashIndex = firstUnitPath.lastIndexOf("/");
            const directory = slashIndex >= 0 ? firstUnitPath.slice(0, slashIndex) : "";
            const extension = firstUnitPath.includes(".") ? (firstUnitPath.split(".").pop() ?? "ts") : "ts";
            stepList.push({
                callList: [
                    {
                        name: "glob",
                        args: { pattern: (directory ? directory + "/" : "") + "*." + extension },
                    },
                    { name: "list_directory", args: { path: directory } },
                ],
            });
            stepList.push({
                callList: [
                    {
                        name: "get_file_content",
                        args: { filePath: firstUnitPath, fromLine: 1, toLine: 40 },
                    },
                ],
            });
            return stepList;
        };

        if (isFailed) {
            const partialStepList = planStepList.slice(0, Math.min(6, planStepList.length));
            appendLoop(planLabel, 0.03, 0.8, partialStepList, { includeEnding: false, emitSummary: false });
            if (isRateLimitError) {
                pushToolErrorPair(
                    planLabel,
                    "get_pull_request_comment_list",
                    { page: 2, limit: 20 },
                    errorMessage,
                    0.85,
                    0.9,
                );
            }
            pushEntry(
                {
                    type: "common",
                    level: "error",
                    label: planLabel,
                    message: `agent loop failed: ${errorMessage}`,
                },
                0.95,
            );
        } else {
            appendLoop(planLabel, 0.03, 0.295, planStepList, { includeEnding: true, emitSummary: true });
            const subPhaseStart = 0.3;
            const subPhaseEnd = 0.795;
            const subTotal = scenario.unitList.length;
            const subFractionList = scenario.unitList.map((_, unitIndex) => ({
                start: subPhaseStart + (unitIndex === 0 ? 0 : randInt(rng, 1, 3) / 100),
                end: subPhaseEnd - (unitIndex === subTotal - 1 ? 0 : randInt(rng, 1, 2) / 100),
            }));

            if (isCompleted) {
                for (const [unitIndex] of scenario.unitList.entries()) {
                    const subLabel = `[PR #${iid}] Sub ${unitIndex + 1}/${subTotal}`;
                    const subFraction = subFractionList[unitIndex];
                    const explorationStepList = buildSubExplorationStepList(unitIndex);
                    const fullStepList: LoopStepSpec[] = [
                        ...explorationStepList,
                        {
                            callList: [
                                {
                                    name: "submit_review_handoff",
                                    args: runtime.buildHandoffArgs(unitIndex),
                                    unitId: unitIndex,
                                },
                            ],
                        },
                    ];
                    appendLoop(subLabel, subFraction.start, subFraction.end, fullStepList, {
                        includeEnding: true,
                        emitSummary: true,
                    });
                }

                if (artifact) {
                    appendLoop(
                        artifactLabel,
                        0.301,
                        0.94,
                        [
                            ...artifactExplorationStepList,
                            {
                                callList: [{ name: "submit_product_artifact", args: { body: artifact.product } }],
                            },
                            {
                                callList: [{ name: "submit_code_artifact", args: { body: artifact.code } }],
                            },
                            {
                                callList: [{ name: "submit_change_artifact", args: { body: artifact.change } }],
                            },
                        ],
                        { includeEnding: true, emitSummary: true },
                    );
                }

                const writingStepList: LoopStepSpec[] = [];
                const findingIdList = runtime.getFindingIdList();
                if (findingIdList.length > 0) {
                    const chunkSize = findingIdList.length > 2 ? 2 : findingIdList.length;
                    for (let index = 0; index < findingIdList.length; index += chunkSize) {
                        writingStepList.push({
                            callList: [
                                {
                                    name: "get_review_finding",
                                    args: { idList: findingIdList.slice(index, index + chunkSize) },
                                },
                            ],
                        });
                    }
                }
                const inlineFindingList = runtime
                    .getEffectiveFindingList()
                    .filter((finding) => finding.severity === "problem");
                if (isInlineReview && inlineFindingList.length > 0) {
                    for (let index = 0; index < inlineFindingList.length; index += 3) {
                        const chunk = inlineFindingList.slice(index, index + 3);
                        writingStepList.push({
                            callList: chunk.map((finding) => {
                                const lineNumber = runtime.findAnchorLine(finding.path, finding.anchor);
                                return {
                                    name: "create_single_line_comment",
                                    args: {
                                        level: finding.severity,
                                        title: finding.title,
                                        body: [finding.problem, finding.impact, finding.fix].join("\n\n"),
                                        ...(finding.suggestedCode !== undefined
                                            ? {
                                                  codeSuggestion: {
                                                      language: "typescript",
                                                      suggestion: finding.suggestedCode,
                                                  },
                                              }
                                            : {}),
                                        position: {
                                            oldPath: finding.path,
                                            newPath: finding.path,
                                            newLine: lineNumber,
                                        },
                                    },
                                };
                            }),
                        });
                    }
                }
                if (activity.approvalStatus !== null) {
                    writingStepList.push({
                        callList: [
                            {
                                name: "request_pull_request_approval",
                                args: {
                                    isRequested: activity.approvalStatus === "approved",
                                    reason: approvalReason,
                                },
                            },
                        ],
                    });
                }
                const hasBlockingFinding = runtime
                    .getEffectiveFindingList()
                    .some((finding) => finding.severity === "problem");
                const reviewComment =
                    activity.approvalStatus === "approved"
                        ? [
                              `Hi ${scenario.author}, thanks for the update.`,
                              "",
                              "## Overview",
                              "",
                              scenario.planSummary,
                              "",
                              "No blocking issues were found in this review. The remaining notes are optional suggestions. This pull request looks good to approve.",
                          ].join("\n")
                        : scenario.reviewComment;
                writingStepList.push({
                    callList: [
                        {
                            name: "post_pull_request_comment",
                            args: { body: reviewComment, isGood: !hasBlockingFinding },
                        },
                    ],
                });
                appendLoop(writingLabel, 0.8, 0.98, writingStepList, { includeEnding: true, emitSummary: true });
            } else {
                for (const [unitIndex] of scenario.unitList.entries()) {
                    const subLabel = `[PR #${iid}] Sub ${unitIndex + 1}/${subTotal}`;
                    const subFraction = subFractionList[unitIndex];
                    const explorationStepList = buildSubExplorationStepList(unitIndex);
                    const partialCount = Math.max(2, Math.ceil(explorationStepList.length / 2));
                    const partialStepList = explorationStepList.slice(0, partialCount);
                    appendLoop(subLabel, subFraction.start, subFraction.end, partialStepList, {
                        includeEnding: false,
                        emitSummary: false,
                    });
                    if (isCanceled) {
                        pushEntry(
                            {
                                type: "common",
                                level: "info",
                                label: subLabel,
                                message: "Job canceled by user. Stopping agent loop.",
                            },
                            Math.min(0.799, subFraction.end + 0.001),
                        );
                    }
                }
                if (artifact) {
                    const partialCount = Math.max(2, Math.ceil(artifactExplorationStepList.length / 2));
                    const partialStepList = artifactExplorationStepList.slice(0, partialCount);
                    appendLoop(artifactLabel, 0.301, 0.78, partialStepList, {
                        includeEnding: false,
                        emitSummary: false,
                    });
                    if (isCanceled) {
                        pushEntry(
                            {
                                type: "common",
                                level: "info",
                                label: artifactLabel,
                                message: "Job canceled by user. Stopping agent loop.",
                            },
                            Math.min(0.799, 0.78 + 0.001),
                        );
                    }
                }
            }
        }
    } else {
        const commentId = activity.targetCommentId ?? 700000000 + activity.id;
        const threadPath = scenario.thread.path;
        const otherPathList = scenario.fileList.map((file) => file.path).filter((path) => path !== threadPath);
        const otherPathAt = (index: number): string => otherPathList[index % otherPathList.length] ?? threadPath;
        const slashIndex = threadPath.lastIndexOf("/");
        const threadDirectory = slashIndex >= 0 ? threadPath.slice(0, slashIndex) : "";
        const extension = threadPath.includes(".") ? (threadPath.split(".").pop() ?? "ts") : "ts";
        const threadGlob = (threadDirectory ? threadDirectory + "/" : "") + "*." + extension;
        const queryWordList = [
            ...new Set(
                (scenario.issue.title + " " + scenario.issue.description)
                    .toLowerCase()
                    .split(/[^a-z0-9]+/)
                    .filter((word) => word.length >= 4),
            ),
        ];
        const query0 = queryWordList[0] ?? "issue";
        const query1 = queryWordList[1] ?? "export";
        const preCommentId = commentId;
        let label: string;
        let preMessageList: string[];
        let stepList: LoopStepSpec[];
        if (activity.type === "pr_reply" && activity.targetInlineReviewId !== null) {
            label = `[PR #${iid}] Inline Review Reply`;
            preMessageList = [`fetching inline review comment ${preCommentId}`, `version ready head=${shortHead}…`];
            stepList = [
                {
                    callList: [
                        { name: "get_pull_request_inline_review_comment", args: { commentId: preCommentId } },
                        {
                            name: "get_pull_request_inline_review_list",
                            args: { page: 1, limit: 20 },
                        },
                    ],
                },
                {
                    callList: [
                        { name: "get_pull_request_comment_list", args: { page: 1, limit: 20 } },
                        { name: "get_pull_request_detail", args: {} },
                    ],
                },
                {
                    callList: [
                        { name: "get_changed_file_list", args: {} },
                        { name: "get_file_diff", args: { filePath: threadPath } },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: threadPath } },
                        { name: "grep", args: grepArgsAt(0) },
                    ],
                },
                {
                    callList: [
                        { name: "glob", args: { pattern: threadGlob } },
                        { name: "list_directory", args: { path: threadDirectory } },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: otherPathAt(0) } },
                        { name: "grep", args: grepArgsAt(1) },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: otherPathAt(3) } },
                        { name: "grep", args: grepArgsAt(2) },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(3) },
                        { name: "get_file_content", args: { filePath: otherPathAt(1) } },
                    ],
                },
                {
                    callList: [
                        {
                            name: "post_pull_request_inline_review_reply",
                            args: { body: scenario.thread.reply },
                        },
                    ],
                },
            ];
        } else if (activity.type === "pr_reply") {
            label = `[PR #${iid}] Reply`;
            preMessageList = [`fetching PR comment ${preCommentId}`, `version ready head=${shortHead}…`];
            stepList = [
                {
                    callList: [
                        { name: "get_pull_request_comment", args: { commentId: preCommentId } },
                        { name: "get_pull_request_detail", args: {} },
                    ],
                },
                {
                    callList: [
                        { name: "get_pull_request_comment_list", args: { page: 1, limit: 20 } },
                        { name: "get_changed_file_list", args: {} },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_diff", args: { filePath: threadPath } },
                        { name: "get_file_content", args: { filePath: threadPath } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(0) },
                        { name: "glob", args: { pattern: threadGlob } },
                    ],
                },
                {
                    callList: [
                        { name: "list_directory", args: { path: threadDirectory } },
                        { name: "grep", args: grepArgsAt(1) },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: otherPathAt(0) } },
                        { name: "get_file_diff", args: { filePath: otherPathAt(0) } },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: otherPathAt(3) } },
                        { name: "grep", args: grepArgsAt(2) },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(3) },
                        { name: "get_file_content", args: { filePath: otherPathAt(1) } },
                    ],
                },
                {
                    callList: [{ name: "post_reply_comment", args: { body: scenario.thread.reply } }],
                },
            ];
        } else if (activity.type === "issue_open") {
            label = `[Issue #${iid}] Open`;
            preMessageList = ["fetching repository detail"];
            stepList = [
                {
                    callList: [
                        { name: "get_issue_detail", args: {} },
                        { name: "get_issue_comment_list", args: { page: 1, limit: 20 } },
                    ],
                },
                {
                    callList: [
                        { name: "search_issue_list", args: { query: query0 } },
                        { name: "search_pull_request_list", args: { query: query0 } },
                    ],
                },
                {
                    callList: [
                        { name: "search_issue_list", args: { query: query1 } },
                        { name: "search_pull_request_list", args: { query: query1 } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(0) },
                        { name: "glob", args: { pattern: threadGlob } },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: threadPath } },
                        { name: "list_directory", args: { path: threadDirectory } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(1) },
                        { name: "get_file_content", args: { filePath: otherPathAt(0) } },
                    ],
                },
                {
                    callList: [{ name: "add_issue_label", args: { label: scenario.issue.label } }],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: otherPathAt(1) } },
                        { name: "grep", args: grepArgsAt(2) },
                    ],
                },
                {
                    callList: [{ name: "post_issue_comment", args: { body: scenario.issue.openComment } }],
                },
            ];
        } else {
            label = `[Issue #${iid}] Reply`;
            preMessageList = [`fetching issue comment ${preCommentId}`];
            stepList = [
                {
                    callList: [
                        { name: "get_issue_comment", args: { commentId: preCommentId } },
                        { name: "get_issue_detail", args: {} },
                    ],
                },
                {
                    callList: [
                        { name: "get_issue_comment_list", args: { page: 1, limit: 20 } },
                        { name: "search_issue_list", args: { query: query0 } },
                    ],
                },
                {
                    callList: [
                        { name: "search_pull_request_list", args: { query: query0 } },
                        { name: "search_issue_list", args: { query: query1 } },
                    ],
                },
                {
                    callList: [
                        { name: "search_pull_request_list", args: { query: query1 } },
                        { name: "grep", args: grepArgsAt(0) },
                    ],
                },
                {
                    callList: [
                        { name: "glob", args: { pattern: threadGlob } },
                        { name: "list_directory", args: { path: threadDirectory } },
                    ],
                },
                {
                    callList: [
                        { name: "get_file_content", args: { filePath: threadPath } },
                        { name: "get_file_content", args: { filePath: otherPathAt(0) } },
                    ],
                },
                {
                    callList: [
                        { name: "grep", args: grepArgsAt(1) },
                        { name: "get_file_content", args: { filePath: otherPathAt(1) } },
                    ],
                },
                {
                    callList: [{ name: "post_issue_reply", args: { body: scenario.issue.reply } }],
                },
            ];
        }

        preMessageList.forEach((message, index) => {
            const fraction = preMessageList.length === 1 ? 0.01 : 0.006 + (index * 0.014) / (preMessageList.length - 1);
            pushEntry({ type: "common", level: "info", label, message }, fraction);
        });
        const preCompletionStepList = stepList.slice(0, stepList.length - 1);
        if (isCompleted) {
            appendLoop(label, 0.04, 0.99, stepList, {
                includeEnding: false,
                emitSummary: true,
                extraEmptyStep: 1,
            });
        } else if (isFailed) {
            const partialStepList = preCompletionStepList.slice(0, Math.min(6, preCompletionStepList.length));
            appendLoop(label, 0.04, 0.8, partialStepList, { includeEnding: false, emitSummary: false });
            if (isRateLimitError) {
                const providerToolName =
                    activity.type === "pr_reply" ? "get_pull_request_comment_list" : "get_issue_comment_list";
                pushToolErrorPair(label, providerToolName, { page: 2, limit: 20 }, errorMessage, 0.85, 0.9);
            }
            pushEntry(
                {
                    type: "common",
                    level: "error",
                    label,
                    message: `agent loop failed: ${errorMessage}`,
                },
                0.95,
            );
        } else if (isCanceled) {
            const partialStepList = preCompletionStepList.slice(0, Math.min(6, preCompletionStepList.length));
            appendLoop(label, 0.04, 0.9, partialStepList, { includeEnding: false, emitSummary: false });
            pushEntry(
                {
                    type: "common",
                    level: "info",
                    label,
                    message: "Job canceled by user. Stopping agent loop.",
                },
                0.94,
            );
        } else {
            const partialStepList = preCompletionStepList.slice(0, Math.min(6, preCompletionStepList.length));
            appendLoop(label, 0.04, 0.96, partialStepList, { includeEnding: false, emitSummary: false });
        }
    }

    let inputToken = activity.inputToken ?? 0;
    let cachedInputToken = activity.cachedInputToken ?? 0;
    let outputToken = activity.outputToken ?? 0;
    if (isStarted && activity.inputToken === null) {
        inputToken = randInt(rng, 180000, 420000);
        cachedInputToken = activity.cachedInputToken ?? Math.floor(inputToken * (0.72 + rng() * 0.1));
        outputToken = activity.outputToken ?? randInt(rng, 28000, 72000);
    }
    const stepLoopList: LoopDraft[] = [];
    for (const loop of loopList) {
        for (let stepIndex = 0; stepIndex < loop.stepCount; stepIndex += 1) {
            stepLoopList.push(loop);
        }
    }
    const weightList = stepLoopList.map(() => randInt(rng, 60, 140));
    const inputList = allocateTokenList(inputToken, weightList);
    const cachedInputList = allocateTokenList(cachedInputToken, weightList);
    const outputList = allocateTokenList(outputToken, weightList);
    stepLoopList.forEach((loop, index) => {
        loop.tokenUsage.inputToken += inputList[index];
        loop.tokenUsage.cachedInputToken += cachedInputList[index];
        loop.tokenUsage.outputToken += outputList[index];
    });

    for (const loop of loopList) {
        if (!loop.emitSummary) continue;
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

    if (activity.type === "pr_review" && isCompleted) {
        const resultLabel = `[PR #${iid}] Result`;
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
        for (const finding of runtime.getEffectiveFindingList()) {
            findingCount[finding.severity] += 1;
        }
        const reviewedFileCount = new Set(scenario.unitList.flatMap((unit) => unit.files)).size;
        const resultMessageList = [
            `reviewed ${reviewedFileCount} files in ${scenario.unitList.length} units, skipped 0 files`,
            `found ${findingCount.critical} critical, ${findingCount.problem} problem, ${findingCount.suggestion} suggestion`,
            `tools: ${totalCallCount} calls (${sortedToolList.map(([name, count]) => `${name}×${count}`).join(", ")})`,
            `completed in ${durationSecond.toFixed(1)}s · ${totalStepCount} steps · in=${activity.inputToken ?? 0} cached=${activity.cachedInputToken ?? 0} out=${activity.outputToken ?? 0}`,
        ];
        if (activity.approvalStatus === "approved") {
            resultMessageList.push(
                `approving head=${shortHead}… · reason=${approvalReason}`,
                `approved head=${shortHead}… · reason=${approvalReason}`,
            );
        } else if (activity.approvalStatus === "held") {
            const blockingFindingIdList = runtime.getBlockingFindingIdList();
            const holdReasonList = ["blocking_finding", "approval_not_requested"];
            if (blockingFindingIdList.length === 0) holdReasonList.shift();
            const primaryReason = holdReasonList[0] ?? "approval_not_requested";
            const detailList = [
                ...holdReasonList.slice(1),
                ...blockingFindingIdList.map((findingId) => `finding=${findingId}`),
            ];
            resultMessageList.push(
                `not approved: ${primaryReason}${detailList.length > 0 ? ` (${detailList.join(", ")})` : ""}`,
            );
        }
        resultMessageList.forEach((message, index) => {
            const fraction =
                resultMessageList.length === 1
                    ? 0.985
                    : 0.981 + ((0.99 - 0.981) * index) / (resultMessageList.length - 1);
            pushEntry({ type: "common", level: "info", label: resultLabel, message }, fraction);
        });
    }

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
