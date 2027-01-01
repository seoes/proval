import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
    ActivityLogEntry,
    ActivityLogResponse,
    ActivityResponse,
    ArtifactResponse,
    ToolCallLogEntry,
    ToolErrorLogEntry,
    ToolResultLogEntry,
} from "@proval/types";
import { buildActivityLog } from "./activity-log.js";
import { demoFetch } from "./fetch.js";
import { activityList, getActivityLogsById, getArtifactListById, repositoryList } from "./fixtures.js";
import { scenarioList, type Scenario } from "./scenario.js";

// Import the API submit tool from source so demo pages are validated with the same rules as real submissions.
const { submitArtifactTool } = (await import(
    new URL("../../../../api/src/agent/pull-request/tool/submit-artifact.ts", import.meta.url).href
)) as {
    submitArtifactTool: (
        name: "product" | "code" | "change",
        language: string,
        save: (body: string) => Promise<void>,
    ) => { execute: (args: Record<string, unknown>) => Promise<unknown> };
};

const LOADED_AT = new Date();

const artifactScenarioList: Scenario[] = scenarioList;
const artifactScenarioGroupList: { repositoryPath: string; scenarioList: Scenario[] }[] = [];
for (const scenario of scenarioList) {
    const group = artifactScenarioGroupList.find((item) => item.repositoryPath === scenario.repositoryPath);
    if (group) {
        group.scenarioList.push(scenario);
    } else {
        artifactScenarioGroupList.push({ repositoryPath: scenario.repositoryPath, scenarioList: [scenario] });
    }
}
const artifactRepositoryPathList = artifactScenarioGroupList.map((group) => group.repositoryPath);
const artifactRepositoryPathSet = new Set(artifactRepositoryPathList);
const artifactKeyList = ["product", "code", "change"] as const;

const demoActivityLogList = activityList.map((activity) => ({
    activity,
    log: getActivityLogsById(activity.id),
}));

function findActivity(description: string, predicate: (activity: ActivityResponse) => boolean): ActivityResponse {
    const activity = activityList.find(predicate);
    assert.ok(activity, `expected demo activity for ${description}`);
    return activity;
}

function findBaseActivity(type: ActivityResponse["type"]): ActivityResponse {
    const completed = activityList.find((activity) => activity.type === type && activity.status === "completed");
    if (completed) return completed;
    return findActivity(type, (activity) => activity.type === type);
}

function cloneForStatus(
    base: ActivityResponse,
    status: ActivityResponse["status"],
    overrides: Partial<ActivityResponse> = {},
): ActivityResponse {
    const startedAt = base.startedAt ?? base.createdAt;
    const completedAt = base.completedAt ?? new Date(startedAt.getTime() + 15 * 60 * 1000);
    return {
        ...base,
        status,
        startedAt: status === "queued" ? null : startedAt,
        completedAt: status === "queued" || status === "started" ? null : completedAt,
        errorMessage: status === "failed" ? (base.errorMessage ?? "LLM request timed out after 120s") : null,
        inputToken: status === "queued" ? null : base.inputToken,
        cachedInputToken: status === "queued" ? null : base.cachedInputToken,
        outputToken: status === "failed" ? 0 : status === "queued" ? null : base.outputToken,
        approvalStatus: null,
        ...overrides,
    };
}

function isToolCall(entry: ActivityLogEntry): entry is ToolCallLogEntry {
    return entry.type === "tool-call";
}

function isToolOutcome(entry: ActivityLogEntry): entry is ToolResultLogEntry | ToolErrorLogEntry {
    return entry.type === "tool-result" || entry.type === "tool-error";
}

function assertToolBindings(entries: ActivityLogEntry[], context: string): void {
    const callList = entries.filter(isToolCall);
    const outcomeList = entries.filter(isToolOutcome);
    assert.equal(callList.length, outcomeList.length, `${context} call and outcome count`);

    const outcomeMap = new Map<string, ToolResultLogEntry | ToolErrorLogEntry>();
    for (const outcome of outcomeList) {
        assert.equal(outcomeMap.has(outcome.toolCallId), false, `${context} duplicate outcome id`);
        outcomeMap.set(outcome.toolCallId, outcome);
    }

    const callIdSet = new Set<string>();
    const callKeySetByLabel = new Map<string, Set<string>>();
    for (const call of callList) {
        assert.equal(callIdSet.has(call.toolCallId), false, `${context} duplicate call id`);
        callIdSet.add(call.toolCallId);

        const outcome = outcomeMap.get(call.toolCallId);
        assert.ok(outcome, `${context} missing outcome for ${call.toolCallId}`);
        assert.equal(outcome.toolName, call.toolName, `${context} toolName mismatch`);
        assert.equal(outcome.label, call.label, `${context} label mismatch`);
        if (outcome.type === "tool-error") {
            const isMissingFileProbe =
                call.label.endsWith("] Plan") &&
                call.toolName === "get_file_content" &&
                /^\{"error":"File not found: [^"]*\.missing/.test(outcome.message);
            const isRateLimit =
                ["get_pull_request_comment_list", "get_issue_comment_list"].includes(call.toolName) &&
                outcome.message === "Git provider API rate limit exceeded";
            assert.ok(isMissingFileProbe || isRateLimit, `${context} unexpected error: ${outcome.message}`);
        }

        assert.doesNotThrow(() => JSON.parse(call.message), `${context} invalid JSON arguments for ${call.toolName}`);
        const callKey = `${call.toolName}\0${call.message}`;
        const labelKeySet = callKeySetByLabel.get(call.label) ?? new Set<string>();
        assert.equal(labelKeySet.has(callKey), false, `${context} duplicate call in ${call.label}: ${callKey}`);
        labelKeySet.add(callKey);
        callKeySetByLabel.set(call.label, labelKeySet);
    }
}

function assertLogValidity(activity: ActivityResponse, entries: ActivityLogEntry[], loadedAt: Date): void {
    const isPrActivity = activity.type === "pr_review" || activity.type === "pr_reply";
    const labelPrefix = `${isPrActivity ? "[PR" : "[Issue"} #${activity.targetIid}] `;
    const startedAt = activity.startedAt ?? activity.createdAt;
    const endAt = activity.status === "started" ? loadedAt : (activity.completedAt ?? loadedAt);
    let previousTime = -Infinity;

    for (const entry of entries) {
        const parsed = new Date(entry.timestamp);
        assert.equal(Number.isNaN(parsed.getTime()), false, `${activity.id} invalid timestamp ${entry.timestamp}`);
        assert.equal(parsed.toISOString(), entry.timestamp, `${activity.id} non ISO timestamp ${entry.timestamp}`);
        const time = parsed.getTime();
        assert.ok(time >= startedAt.getTime(), `${activity.id} before start`);
        assert.ok(time <= endAt.getTime(), `${activity.id} after end`);
        assert.ok(time >= previousTime, `${activity.id} timestamp order`);
        previousTime = time;

        assert.ok(entry.label.startsWith(labelPrefix), `${activity.id} label ${entry.label}`);
        if (!isPrActivity) {
            assert.equal(entry.label.includes("[PR #"), false, `${activity.id} issue label contains PR`);
            assert.equal(entry.message.includes("[PR #"), false, `${activity.id} issue message contains PR`);
        }
    }
    assertToolBindings(entries, String(activity.id));
}

function assertEntryCountRange(activity: ActivityResponse, entries: ActivityLogEntry[]): void {
    const context = `${activity.type}/${activity.status}/${activity.id}`;
    if (activity.status === "queued") {
        assert.equal(entries.length, 0, `${context} queued length`);
        return;
    }
    if (activity.type === "pr_review" && activity.status === "completed") {
        assert.ok(entries.length >= 150 && entries.length <= 600, `${context} length ${entries.length}`);
        return;
    }
    if (activity.type !== "pr_review" && activity.status === "completed") {
        assert.ok(entries.length >= 40 && entries.length <= 160, `${context} length ${entries.length}`);
        return;
    }
    assert.ok(entries.length >= 30 && entries.length <= 600, `${context} length ${entries.length}`);
}

function assertLoopSummaryToolCount(entries: ActivityLogEntry[]): void {
    const callList = entries.filter(isToolCall);
    for (const entry of entries) {
        if (entry.type !== "common") continue;
        const match = entry.message.match(/^completed in .* · (\d+) steps · tools: (.*) · in=(\d+) out=(\d+)$/);
        if (!match) continue;
        const countMap = new Map<string, number>();
        for (const call of callList) {
            if (call.label !== entry.label) continue;
            countMap.set(call.toolName, (countMap.get(call.toolName) ?? 0) + 1);
        }
        const expectedText =
            countMap.size === 0
                ? "none"
                : [...countMap.entries()].map(([name, count]) => `${name}×${count}`).join(", ");
        assert.equal(match[2], expectedText, `${entry.label} tool summary`);
    }
}

function offsetActivityDates(activity: ActivityResponse, deltaMs: number): ActivityResponse {
    return {
        ...activity,
        startedAt: activity.startedAt ? new Date(activity.startedAt.getTime() + deltaMs) : null,
        completedAt: activity.completedAt ? new Date(activity.completedAt.getTime() + deltaMs) : null,
        createdAt: new Date(activity.createdAt.getTime() + deltaMs),
        updatedAt: new Date(activity.updatedAt.getTime() + deltaMs),
        queuedAt: new Date(activity.queuedAt.getTime() + deltaMs),
        retryAt: activity.retryAt ? new Date(activity.retryAt.getTime() + deltaMs) : null,
    };
}

function assertScenarioAnchor(scenarioTitle: string, file: Scenario["fileList"][number], anchor: string): void {
    const rawLineList = file.body.split("\n");
    const lineEntryList: { marker: string; newLine?: number }[] = [];
    const headLineList: string[] = [];
    let newLine = 1;
    for (const rawLine of rawLineList) {
        const marker = rawLine[0];
        const text = rawLine.slice(1);
        if (marker === " ") {
            lineEntryList.push({ marker, newLine });
            headLineList.push(text);
            newLine += 1;
        } else if (marker === "+") {
            lineEntryList.push({ marker, newLine });
            headLineList.push(text);
            newLine += 1;
        } else {
            lineEntryList.push({ marker });
        }
    }
    const matchingLineList = headLineList.flatMap((line, index) => (line.includes(anchor) ? [index + 1] : []));
    assert.equal(matchingLineList.length, 1, `${scenarioTitle} ${file.path} anchor ${anchor}`);

    const hunkNewLineSet = new Set<number>();
    for (const [index, line] of lineEntryList.entries()) {
        if (line.marker === " ") continue;
        for (let offset = -3; offset <= 3; offset += 1) {
            const hunkLine = lineEntryList[index + offset];
            if (hunkLine?.newLine !== undefined) hunkNewLineSet.add(hunkLine.newLine);
        }
    }
    assert.ok(hunkNewLineSet.has(matchingLineList[0]), `${scenarioTitle} ${file.path} anchor outside hunk ${anchor}`);
}

describe("demo activity logs", () => {
    test("every activity in activityList produces a valid log in its size range", () => {
        assert.ok(activityList.length > 0);
        for (const { activity, log } of demoActivityLogList) {
            assert.ok(log, `missing log for ${activity.id}`);
            assert.equal(log.status, activity.status);
            assert.equal(log.logVersion, "1");
            assertEntryCountRange(activity, log.entryList);
            assertLogValidity(activity, log.entryList, LOADED_AT);
            assertLoopSummaryToolCount(log.entryList);
        }
        assert.equal(getActivityLogsById(-1), undefined);
    });

    test("same activity data generates identical logs", () => {
        const representativeList = [
            findBaseActivity("pr_review"),
            findBaseActivity("pr_reply"),
            findBaseActivity("issue_open"),
            findBaseActivity("issue_reply"),
            findActivity(
                "started review",
                (activity) => activity.type === "pr_review" && activity.status === "started",
            ),
            cloneForStatus(findBaseActivity("pr_review"), "canceled"),
        ];
        for (const activity of representativeList) {
            assert.deepEqual(
                buildActivityLog(activity, true, LOADED_AT),
                buildActivityLog(activity, true, LOADED_AT),
                `deterministic ${activity.type}/${activity.status}`,
            );
        }
        const started = findActivity(
            "started fixture",
            (activity) => activity.status === "started" && activity.type === "pr_review",
        );
        assert.deepEqual(getActivityLogsById(started.id), getActivityLogsById(started.id));
    });

    test("shifting all activity times keeps messages and shifts timestamps", () => {
        const fixedStart = new Date("2026-04-01T10:00:00.000Z");
        const fixedEnd = new Date("2026-04-01T10:15:00.000Z");
        const caseList: { activity: ActivityResponse; loadedAt: Date }[] = [
            {
                activity: {
                    ...cloneForStatus(findBaseActivity("pr_review"), "completed", { approvalStatus: null }),
                    startedAt: fixedStart,
                    completedAt: fixedEnd,
                    createdAt: fixedStart,
                    updatedAt: fixedEnd,
                    queuedAt: fixedStart,
                    retryAt: null,
                },
                loadedAt: fixedEnd,
            },
            {
                activity: {
                    ...cloneForStatus(findBaseActivity("pr_reply"), "completed", { targetInlineReviewId: null }),
                    startedAt: fixedStart,
                    completedAt: fixedEnd,
                    createdAt: fixedStart,
                    updatedAt: fixedEnd,
                    queuedAt: fixedStart,
                    retryAt: null,
                },
                loadedAt: fixedEnd,
            },
            {
                activity: {
                    ...cloneForStatus(findBaseActivity("pr_review"), "started"),
                    startedAt: fixedStart,
                    completedAt: null,
                    createdAt: fixedStart,
                    updatedAt: fixedStart,
                    queuedAt: fixedStart,
                    retryAt: null,
                },
                loadedAt: new Date("2026-04-01T10:05:00.000Z"),
            },
            {
                activity: {
                    ...cloneForStatus(findBaseActivity("issue_reply"), "failed", {
                        errorMessage: "LLM request timed out after 120s",
                    }),
                    startedAt: fixedStart,
                    completedAt: fixedEnd,
                    createdAt: fixedStart,
                    updatedAt: fixedEnd,
                    queuedAt: fixedStart,
                    retryAt: null,
                },
                loadedAt: fixedEnd,
            },
        ];

        const deltaMs = 3 * 60 * 60 * 1000;
        for (const { activity, loadedAt } of caseList) {
            const baseEntries = buildActivityLog(activity, true, loadedAt);
            const shiftedActivity = offsetActivityDates(activity, deltaMs);
            const shiftedLoadedAt = new Date(loadedAt.getTime() + deltaMs);
            const shiftedEntries = buildActivityLog(shiftedActivity, true, shiftedLoadedAt);

            const expectedShiftedMessageList = baseEntries.map((entry) =>
                entry.message.replace(/"createdAt":"([^"]+)"/g, (_match, value: string) => {
                    return `"createdAt":"${new Date(Date.parse(value) + deltaMs).toISOString()}"`;
                }),
            );
            assert.deepEqual(
                shiftedEntries.map((entry) => entry.message),
                expectedShiftedMessageList,
                `${activity.type}/${activity.status} shifted messages`,
            );
            for (const [index, entry] of shiftedEntries.entries()) {
                const baseEntry = baseEntries[index];
                assert.ok(baseEntry);
                assert.equal(
                    Date.parse(entry.timestamp) - Date.parse(baseEntry.timestamp),
                    deltaMs,
                    `${activity.type}/${activity.status} shifted timestamp`,
                );
            }

            const jitteredActivity: ActivityResponse = {
                ...activity,
                startedAt: activity.startedAt ? new Date(activity.startedAt.getTime() + 2) : null,
                completedAt: activity.completedAt ? new Date(activity.completedAt.getTime() + 4) : null,
                createdAt: new Date(activity.createdAt.getTime() + 2),
                updatedAt: new Date(activity.updatedAt.getTime() + 4),
                queuedAt: new Date(activity.queuedAt.getTime() + 2),
            };
            const jitteredEntries = buildActivityLog(jitteredActivity, true, new Date(loadedAt.getTime() + 4));
            const normalizeCreatedAt = (message: string): string =>
                message.replace(/"createdAt":"[^"]+"/g, '"createdAt":"<timestamp>"');
            assert.deepEqual(
                jitteredEntries.map((entry) => normalizeCreatedAt(entry.message)),
                baseEntries.map((entry) => normalizeCreatedAt(entry.message)),
                `${activity.type}/${activity.status} jitter messages`,
            );
        }
    });

    test("all four types and five statuses generate valid logs", () => {
        const typeList: ActivityResponse["type"][] = ["pr_review", "pr_reply", "issue_open", "issue_reply"];
        const statusList: ActivityResponse["status"][] = ["completed", "started", "failed", "canceled", "queued"];
        for (const type of typeList) {
            const base = findBaseActivity(type);
            for (const status of statusList) {
                const overrides: Partial<ActivityResponse> = type === "pr_reply" ? { targetInlineReviewId: null } : {};
                const activity = cloneForStatus(base, status, overrides);
                const entries = buildActivityLog(activity, true, LOADED_AT);
                assertEntryCountRange(activity, entries);
                if (status === "queued") {
                    assert.deepEqual(entries, []);
                    continue;
                }
                assertLogValidity(activity, entries, LOADED_AT);
                if (status === "failed") {
                    const lastEntry = entries.at(-1);
                    assert.ok(lastEntry);
                    assert.equal(lastEntry.type, "common");
                    assert.equal(lastEntry.level, "error");
                    assert.equal(lastEntry.message, `agent loop failed: ${activity.errorMessage}`);
                }
                if (status === "started") {
                    assert.equal(
                        entries.some((entry) => entry.label.endsWith("] Result")),
                        false,
                    );
                }
            }
        }
    });

    test("completed pr_review includes every stage and exact Result tokens", () => {
        const completedReviewList = demoActivityLogList.filter(
            ({ activity }) => activity.type === "pr_review" && activity.status === "completed",
        );
        assert.ok(completedReviewList.length > 0);
        for (const { activity, log } of completedReviewList) {
            assert.ok(log);
            const entries = log.entryList;
            assert.ok(entries.some((entry) => entry.label === `[PR #${activity.targetIid}] Setup`));
            assert.ok(entries.some((entry) => entry.label === `[PR #${activity.targetIid}] Plan`));
            assert.ok(entries.some((entry) => entry.label.includes("] Sub ")));
            assert.ok(entries.some((entry) => entry.label === `[PR #${activity.targetIid}] Writing`));
            const resultLabel = `[PR #${activity.targetIid}] Result`;
            const resultEntry = entries.find(
                (entry) => entry.label === resultLabel && entry.message.startsWith("completed in "),
            );
            assert.ok(resultEntry, `${activity.id} missing Result completion line`);
            assert.ok(resultEntry.message.includes(`in=${activity.inputToken ?? 0}`));
            assert.ok(resultEntry.message.includes(`cached=${activity.cachedInputToken ?? 0}`));
            assert.ok(resultEntry.message.includes(`out=${activity.outputToken ?? 0}`));
            const toolErrorList = entries.filter((entry) => entry.type === "tool-error");
            assert.equal(toolErrorList.length, 1, `${activity.id} tool error count`);
            assert.equal(toolErrorList[0]?.toolName, "get_file_content");
        }
    });

    test("failed logs end with errorMessage and rate limit keeps provider tool error", () => {
        const failedList = demoActivityLogList.filter(({ activity }) => activity.status === "failed");
        assert.ok(failedList.length > 0);
        for (const { activity, log } of failedList) {
            assert.ok(log);
            const entries = log.entryList;
            const lastEntry = entries.at(-1);
            assert.ok(lastEntry);
            assert.equal(lastEntry.type, "common");
            assert.equal(lastEntry.level, "error");
            assert.equal(lastEntry.message, `agent loop failed: ${activity.errorMessage}`);
            if (activity.errorMessage === "Git provider API rate limit exceeded") {
                const previousEntry = entries.at(-2);
                assert.ok(previousEntry);
                assert.equal(previousEntry.type, "tool-error");
                assert.equal(previousEntry.message, activity.errorMessage);
                const expectedToolName =
                    activity.type === "pr_review" || activity.type === "pr_reply"
                        ? "get_pull_request_comment_list"
                        : "get_issue_comment_list";
                assert.equal(previousEntry.toolName, expectedToolName);
            }
        }
        for (const type of ["pr_review", "pr_reply", "issue_open", "issue_reply"] as const) {
            const activity = cloneForStatus(findBaseActivity(type), "failed", {
                errorMessage: "Git provider API rate limit exceeded",
            });
            const entries = buildActivityLog(activity, true, LOADED_AT);
            const lastEntry = entries.at(-1);
            const previousEntry = entries.at(-2);
            assert.ok(lastEntry);
            assert.ok(previousEntry);
            assert.equal(lastEntry.message, "agent loop failed: Git provider API rate limit exceeded");
            assert.equal(previousEntry.type, "tool-error");
            assert.equal(previousEntry.message, "Git provider API rate limit exceeded");
            const expectedToolName =
                type === "pr_review" || type === "pr_reply"
                    ? "get_pull_request_comment_list"
                    : "get_issue_comment_list";
            assert.equal(previousEntry.toolName, expectedToolName);
        }
    });

    test("started logs do not contain Result entries", () => {
        const startedList = demoActivityLogList.filter(({ activity }) => activity.status === "started");
        assert.ok(startedList.length > 0);
        for (const { log } of startedList) {
            assert.ok(log);
            assert.equal(
                log.entryList.some((entry) => entry.label.endsWith("] Result")),
                false,
            );
        }
        for (const type of ["pr_review", "pr_reply", "issue_open", "issue_reply"] as const) {
            const activity = cloneForStatus(findBaseActivity(type), "started");
            const entries = buildActivityLog(activity, true, LOADED_AT);
            assert.equal(
                entries.some((entry) => entry.label.endsWith("] Result")),
                false,
            );
        }
    });

    test("reply labels and last tools follow the comment target kind", () => {
        const baseReply = findBaseActivity("pr_reply");
        const normalReply = { ...baseReply, targetInlineReviewId: null };
        const inlineReply = { ...baseReply, targetInlineReviewId: "discussion-demo" };

        const normalEntries = buildActivityLog(normalReply, true, LOADED_AT);
        assert.ok(normalEntries.every((entry) => entry.label === `[PR #${baseReply.targetIid}] Reply`));
        const normalCallList = normalEntries.filter(isToolCall);
        assert.equal(normalCallList.at(-1)?.toolName, "post_reply_comment");
        assert.equal(normalEntries[0]?.message, `fetching PR comment ${normalReply.targetCommentId ?? 0}`);

        const inlineEntries = buildActivityLog(inlineReply, true, LOADED_AT);
        assert.ok(inlineEntries.every((entry) => entry.label === `[PR #${baseReply.targetIid}] Inline Review Reply`));
        const inlineCallList = inlineEntries.filter(isToolCall);
        assert.equal(inlineCallList.at(-1)?.toolName, "post_pull_request_inline_review_reply");
        assert.equal(inlineEntries[0]?.message, `fetching inline review comment ${inlineReply.targetCommentId ?? 0}`);
    });

    test("inline review setting controls inline comment tools", () => {
        const activity = cloneForStatus(findBaseActivity("pr_review"), "completed", { approvalStatus: null });
        const inlineEntries = buildActivityLog(activity, true, LOADED_AT);
        const noInlineEntries = buildActivityLog(activity, false, LOADED_AT);
        assert.ok(inlineEntries.some((entry) => isToolCall(entry) && entry.toolName === "create_single_line_comment"));
        assert.equal(
            noInlineEntries.some((entry) => isToolCall(entry) && entry.toolName === "create_single_line_comment"),
            false,
        );
    });

    test("approval status controls prior findings, request approval and verdict", () => {
        const baseReview = findBaseActivity("pr_review");
        const approvedEntries = buildActivityLog({ ...baseReview, approvalStatus: "approved" }, true, LOADED_AT);
        const heldEntries = buildActivityLog({ ...baseReview, approvalStatus: "held" }, true, LOADED_AT);
        const nullEntries = buildActivityLog({ ...baseReview, approvalStatus: null }, true, LOADED_AT);

        for (const entries of [approvedEntries, heldEntries]) {
            assert.ok(entries.some((entry) => entry.message === "loading prior Proval findings"));
            assert.ok(entries.some((entry) => entry.message === "prior findings ready (0)"));
            const requestCall = entries.find(
                (entry): entry is ToolCallLogEntry =>
                    isToolCall(entry) && entry.toolName === "request_pull_request_approval",
            );
            assert.ok(requestCall);
            const requestOutcome = entries.find(
                (entry) => isToolOutcome(entry) && entry.toolCallId === requestCall.toolCallId,
            );
            assert.ok(requestOutcome);
            assert.equal(requestOutcome.type, "tool-result");
            assert.equal(requestOutcome.message, '{"ok":true}');
        }

        assert.ok(approvedEntries.some((entry) => entry.message.startsWith("approving head=")));
        assert.ok(approvedEntries.some((entry) => entry.message.startsWith("approved head=")));
        assert.equal(
            approvedEntries.some((entry) => isToolCall(entry) && entry.toolName === "create_single_line_comment"),
            false,
        );
        const approvedResultLine = approvedEntries.find(
            (entry) => entry.label.endsWith("] Result") && entry.message.startsWith("found "),
        );
        assert.ok(approvedResultLine);
        assert.match(approvedResultLine.message, /^found 0 critical, 0 problem, \d+ suggestion$/);
        const approvedRequestCall = approvedEntries.find(
            (entry) => isToolCall(entry) && entry.toolName === "request_pull_request_approval",
        );
        assert.ok(approvedRequestCall);
        assert.equal(JSON.parse(approvedRequestCall.message).isRequested, true);
        const approvedCommentCall = approvedEntries.find(
            (entry) => isToolCall(entry) && entry.toolName === "post_pull_request_comment",
        );
        assert.ok(approvedCommentCall);
        assert.equal(JSON.parse(approvedCommentCall.message).isGood, true);

        assert.ok(heldEntries.some((entry) => entry.message.startsWith("not approved: blocking_finding")));
        const heldResultLine = heldEntries.find(
            (entry) => entry.label.endsWith("] Result") && entry.message.startsWith("found "),
        );
        assert.ok(heldResultLine);
        assert.match(heldResultLine.message, /^found 0 critical, [1-9]\d* problem, \d+ suggestion$/);
        const heldRequestCall = heldEntries.find(
            (entry) => isToolCall(entry) && entry.toolName === "request_pull_request_approval",
        );
        assert.ok(heldRequestCall);
        assert.equal(JSON.parse(heldRequestCall.message).isRequested, false);
        const heldCommentCall = heldEntries.find(
            (entry) => isToolCall(entry) && entry.toolName === "post_pull_request_comment",
        );
        assert.ok(heldCommentCall);
        assert.equal(JSON.parse(heldCommentCall.message).isGood, false);
        assert.ok(heldEntries.some((entry) => isToolCall(entry) && entry.toolName === "create_single_line_comment"));

        assert.equal(
            nullEntries.some((entry) => entry.message === "loading prior Proval findings"),
            false,
        );
        assert.equal(
            nullEntries.some((entry) => isToolCall(entry) && entry.toolName === "request_pull_request_approval"),
            false,
        );
        assert.equal(
            nullEntries.some((entry) => entry.message.startsWith("approving head=")),
            false,
        );
        assert.equal(
            nullEntries.some((entry) => entry.message.startsWith("not approved:")),
            false,
        );
    });

    test("Proval comments do not promise code changes", () => {
        for (const { title, thread, issue } of scenarioList) {
            for (const body of [thread.reply, issue.openComment, issue.reply]) {
                assert.doesNotMatch(body, /\bwill\b/i, title);
            }
        }
    });

    test("completed reply and issue comments match speaker direction and timestamps", () => {
        const postedToolNameSet = new Set([
            "post_reply_comment",
            "post_pull_request_inline_review_reply",
            "post_issue_comment",
            "post_issue_reply",
        ]);
        const fetchedToolNameSet = new Set([
            "get_pull_request_comment",
            "get_pull_request_comment_list",
            "get_pull_request_inline_review_list",
            "get_pull_request_inline_review_comment",
            "get_issue_comment",
            "get_issue_comment_list",
        ]);
        const replyOrIssueList = demoActivityLogList.filter(
            ({ activity }) =>
                activity.status === "completed" &&
                (activity.type === "pr_reply" || activity.type === "issue_open" || activity.type === "issue_reply"),
        );
        assert.ok(replyOrIssueList.length > 0);

        for (const { activity, log } of replyOrIssueList) {
            assert.ok(log);
            const entries = log.entryList;
            const firstTimestamp = entries[0]?.timestamp;
            assert.ok(firstTimestamp);
            const candidateList = scenarioList.filter(
                (scenario) => scenario.repositoryPath === activity.repositoryPath,
            );
            const scenario = candidateList[activity.targetIid % 2] ?? candidateList[0] ?? scenarioList[0];
            assert.ok(scenario);
            const humanAuthor = activity.type === "pr_reply" ? scenario.thread.author : scenario.issue.author;
            const mention = humanAuthor.toLowerCase().replace(/[^a-z0-9]/g, "") || "user";
            const expectedPostedBody =
                activity.type === "pr_reply"
                    ? "@" + mention + "\n\n" + scenario.thread.reply
                    : activity.type === "issue_open"
                      ? scenario.issue.openComment
                      : "@" + mention + "\n\n" + scenario.issue.reply;

            const callList = entries.filter(isToolCall);
            const outcomeMap = new Map(entries.filter(isToolOutcome).map((outcome) => [outcome.toolCallId, outcome]));
            let postedCount = 0;
            let fetchedCount = 0;
            for (const call of callList) {
                const outcome = outcomeMap.get(call.toolCallId);
                assert.ok(outcome, `${activity.id} missing outcome for ${call.toolName}`);
                if (postedToolNameSet.has(call.toolName)) {
                    assert.equal(outcome.type, "tool-result");
                    const posted = JSON.parse(outcome.message) as {
                        author?: unknown;
                        body?: unknown;
                        createdAt?: unknown;
                    };
                    assert.equal(posted.author, "proval-demo", `${activity.id} posted author`);
                    assert.equal(posted.createdAt, outcome.timestamp, `${activity.id} posted timestamp`);
                    assert.equal(posted.body, expectedPostedBody, `${activity.id} posted body`);
                    if (activity.type !== "issue_open") {
                        assert.ok(
                            typeof posted.body === "string" && posted.body.startsWith("@" + mention + "\n\n"),
                            `${activity.id} posted mention`,
                        );
                    }
                    postedCount += 1;
                }
                if (fetchedToolNameSet.has(call.toolName)) {
                    assert.equal(outcome.type, "tool-result");
                    const parsed = JSON.parse(outcome.message) as unknown;
                    const commentRecordList: { author: string; createdAt: string }[] = [];
                    const collectCommentRecordList = (value: unknown): void => {
                        if (!value || typeof value !== "object") return;
                        if (Array.isArray(value)) {
                            for (const item of value) collectCommentRecordList(item);
                            return;
                        }
                        const record = value as {
                            author?: unknown;
                            createdAt?: unknown;
                            itemList?: unknown;
                            commentList?: unknown;
                        };
                        if (typeof record.author === "string" && typeof record.createdAt === "string") {
                            commentRecordList.push({ author: record.author, createdAt: record.createdAt });
                        }
                        if (record.itemList !== undefined) collectCommentRecordList(record.itemList);
                        if (record.commentList !== undefined) collectCommentRecordList(record.commentList);
                    };
                    collectCommentRecordList(parsed);
                    for (const comment of commentRecordList) {
                        assert.equal(comment.author, humanAuthor, `${activity.id} fetched author`);
                        assert.ok(
                            Date.parse(comment.createdAt) < Date.parse(firstTimestamp),
                            `${activity.id} fetched comment before first log`,
                        );
                        fetchedCount += 1;
                    }
                    if (
                        call.toolName === "get_pull_request_comment" ||
                        call.toolName === "get_pull_request_inline_review_comment"
                    ) {
                        const comment = JSON.parse(outcome.message) as { body?: unknown; author?: unknown };
                        assert.equal(comment.body, scenario.thread.question, `${activity.id} PR question`);
                        assert.equal(comment.author, scenario.thread.author, `${activity.id} PR question author`);
                    }
                    if (call.toolName === "get_issue_comment") {
                        const comment = JSON.parse(outcome.message) as { body?: unknown; author?: unknown };
                        assert.equal(comment.body, scenario.issue.question, `${activity.id} issue question`);
                        assert.equal(comment.author, scenario.issue.author, `${activity.id} issue question author`);
                    }
                }
                if (call.toolName === "get_issue_detail") {
                    const detail = JSON.parse(outcome.message) as {
                        title?: unknown;
                        description?: unknown;
                        author?: unknown;
                    };
                    assert.equal(detail.title, scenario.issue.title, `${activity.id} issue title`);
                    assert.equal(detail.description, scenario.issue.description, `${activity.id} issue description`);
                    assert.equal(detail.author, scenario.issue.author, `${activity.id} issue author`);
                }
            }
            assert.ok(postedCount > 0, `${activity.id} posted comment count`);
            if (activity.type !== "issue_open") {
                assert.ok(fetchedCount > 0, `${activity.id} fetched comment count`);
            }
        }
    });

    test("all scenario anchors match exactly one head line inside a diff hunk", () => {
        assert.ok(scenarioList.length >= 6);
        for (const scenario of scenarioList) {
            for (const unit of scenario.unitList) {
                for (const finding of unit.findingList) {
                    const file = scenario.fileList.find((item) => item.path === finding.path);
                    assert.ok(file, `${scenario.title} missing finding file ${finding.path}`);
                    assertScenarioAnchor(scenario.title, file, finding.anchor);
                }
            }
            const threadFile = scenario.fileList.find((item) => item.path === scenario.thread.path);
            assert.ok(threadFile, `${scenario.title} missing thread file ${scenario.thread.path}`);
            assertScenarioAnchor(scenario.title, threadFile, scenario.thread.anchor);
        }
    });

    test("logs contain no disallowed URLs, IPv4 addresses, emails or token prefixes", () => {
        const urlPattern = /https?:\/\/[^\s"'`<>\\]+/g;
        const ipPattern = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
        const emailPattern = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
        const tokenPattern = /ghp_|glpat-|sk-/;
        for (const { activity, log } of demoActivityLogList) {
            assert.ok(log);
            for (const entry of log.entryList) {
                const urlList = entry.message.match(urlPattern) ?? [];
                for (const url of urlList) {
                    assert.ok(
                        url.startsWith("https://example.com") || url.startsWith("http://example.com"),
                        `${activity.id} disallowed URL ${url}`,
                    );
                }
                assert.equal(ipPattern.test(entry.message), false, `${activity.id} IPv4 address`);
                assert.equal(emailPattern.test(entry.message), false, `${activity.id} email address`);
                assert.equal(tokenPattern.test(entry.message), false, `${activity.id} token prefix`);
            }
        }
    });

    test("demoFetch slices logs by from and rejects invalid from values", async () => {
        const activity = findActivity(
            "completed review for fetch",
            (item) => item.type === "pr_review" && item.status === "completed",
        );
        const fullResponse = await demoFetch(`/activity/${activity.id}/log`);
        assert.equal(fullResponse.status, 200);
        const fullLog = (await fullResponse.json()) as ActivityLogResponse;
        assert.ok(fullLog.entryList.length > 10);

        const from = Math.floor(fullLog.entryList.length / 2);
        const sliceResponse = await demoFetch(`/activity/${activity.id}/log?from=${from}`);
        assert.equal(sliceResponse.status, 200);
        const sliceLog = (await sliceResponse.json()) as ActivityLogResponse;
        assert.equal(sliceLog.from, from);
        assert.deepEqual(sliceLog.entryList, fullLog.entryList.slice(from));

        const endResponse = await demoFetch(`/activity/${activity.id}/log?from=${fullLog.entryList.length}`);
        assert.equal(endResponse.status, 200);
        const endLog = (await endResponse.json()) as ActivityLogResponse;
        assert.equal(endLog.from, fullLog.entryList.length);
        assert.deepEqual(endLog.entryList, []);

        for (const invalidFrom of ["abc", "-1", "1.5", "NaN"]) {
            const response = await demoFetch(`/activity/${activity.id}/log?from=${invalidFrom}`);
            assert.equal(response.status, 400, `invalid from ${invalidFrom}`);
        }
    });

    test("completed artifact reviews submit artifact pages in order and expose them", async () => {
        const completedArtifactIdSet = new Set<number>();
        for (const group of artifactScenarioGroupList) {
            const completedList = demoActivityLogList.filter(
                ({ activity }) =>
                    activity.type === "pr_review" &&
                    activity.status === "completed" &&
                    activity.repositoryPath === group.repositoryPath,
            );
            for (const { activity, log } of completedList) {
                assert.ok(log);
                const scenario = group.scenarioList[activity.targetIid % 2];
                assert.ok(scenario?.artifact, `${group.repositoryPath} scenario for ${activity.targetIid}`);
                completedArtifactIdSet.add(activity.id);
                const entries = log.entryList;
                const artifactLabel = `[PR #${activity.targetIid}] Artifact`;
                const submitCallList = entries.filter(
                    (entry): entry is ToolCallLogEntry =>
                        isToolCall(entry) && /^submit_(product|code|change)_artifact$/.test(entry.toolName),
                );
                assert.deepEqual(
                    submitCallList.map((entry) => entry.toolName),
                    ["submit_product_artifact", "submit_code_artifact", "submit_change_artifact"],
                );
                assert.ok(submitCallList.every((entry) => entry.label === artifactLabel));
                const submitResultList = entries.filter(
                    (entry): entry is ToolResultLogEntry =>
                        entry.type === "tool-result" && /^submit_(product|code|change)_artifact$/.test(entry.toolName),
                );
                assert.deepEqual(
                    submitResultList.map((entry) => entry.toolName),
                    ["submit_product_artifact", "submit_code_artifact", "submit_change_artifact"],
                );
                assert.ok(submitResultList.every((entry) => entry.message === '{"ok":true}'));
                for (const call of submitCallList) {
                    const result = submitResultList.find((entry) => entry.toolCallId === call.toolCallId);
                    assert.ok(result);
                }
                const resultLabel = `[PR #${activity.targetIid}] Result`;
                const firstResult = entries.find((entry) => entry.label === resultLabel);
                assert.ok(firstResult);
                const lastSubmit = submitResultList.at(-1);
                assert.ok(lastSubmit);
                assert.ok(Date.parse(lastSubmit.timestamp) < Date.parse(firstResult.timestamp));
                const toolsLine = entries.find(
                    (entry) => entry.label === resultLabel && entry.message.startsWith("tools: "),
                );
                assert.ok(toolsLine);
                for (const name of ["submit_product_artifact", "submit_code_artifact", "submit_change_artifact"]) {
                    assert.ok(toolsLine.message.includes(`${name}×1`));
                }
                const artifactSummary = entries.find(
                    (entry) =>
                        entry.type === "common" &&
                        entry.label === artifactLabel &&
                        entry.message.startsWith("completed in "),
                );
                assert.ok(artifactSummary);
                assert.ok(artifactSummary.message.includes("submit_product_artifact×1"));

                const artifactList = getArtifactListById(activity.id);
                assert.ok(artifactList);
                assert.deepEqual(
                    artifactList.map((artifact) => artifact.name),
                    ["product", "code", "change"],
                );
                assert.deepEqual(
                    artifactList.map((artifact) => artifact.id),
                    [activity.id * 10 + 1, activity.id * 10 + 2, activity.id * 10 + 3],
                );
                for (const [index, key] of artifactKeyList.entries()) {
                    const artifact: ArtifactResponse | undefined = artifactList[index];
                    const call = submitCallList[index];
                    assert.ok(artifact);
                    assert.ok(call);
                    assert.equal(artifact.body, scenario.artifact[key]);
                    assert.equal(new Date(artifact.createdAt).toISOString(), call.timestamp);
                }
                const response = await demoFetch(`/activity/${activity.id}/artifact`);
                assert.equal(response.status, 200);
                const fetchedList = (await response.json()) as { id: number; createdAt: string }[];
                assert.deepEqual(
                    fetchedList,
                    artifactList.map((artifact) => ({
                        ...artifact,
                        createdAt: new Date(artifact.createdAt).toISOString(),
                    })),
                );
            }
        }
        for (const { activity } of demoActivityLogList) {
            const artifactList = getArtifactListById(activity.id);
            assert.ok(artifactList, `missing artifact list for ${activity.id}`);
            if (!completedArtifactIdSet.has(activity.id)) {
                assert.deepEqual(artifactList, [], `${activity.id} non-artifact list`);
            }
        }

        assert.equal(getArtifactListById(999999), undefined);
        const unknownResponse = await demoFetch("/activity/999999/artifact");
        assert.equal(unknownResponse.status, 404);
        const startedArtifactList = demoActivityLogList.filter(
            ({ activity }) =>
                activity.type === "pr_review" &&
                activity.status === "started" &&
                artifactRepositoryPathSet.has(activity.repositoryPath),
        );
        assert.ok(startedArtifactList.length > 0);
        for (const { activity } of startedArtifactList) {
            const response = await demoFetch(`/activity/${activity.id}/artifact`);
            assert.equal(response.status, 200);
            assert.deepEqual((await response.json()) as ArtifactResponse[], []);
        }
        const recentSampleActivityList = [
            findActivity(
                "recent failed web-app review",
                (item) =>
                    item.repositoryPath === "dowonseo/web-app" && item.type === "pr_review" && item.status === "failed",
            ),
            findActivity("recent PR reply", (item) => item.type === "pr_reply"),
            findActivity("recent issue open", (item) => item.type === "issue_open"),
            findActivity("recent issue reply", (item) => item.type === "issue_reply"),
        ];
        for (const activity of recentSampleActivityList) {
            const response = await demoFetch(`/activity/${activity.id}/artifact`);
            assert.equal(response.status, 200);
            assert.deepEqual((await response.json()) as ArtifactResponse[], []);
        }
    });

    test("only completed artifact reviews have submit calls and results", () => {
        const submitPattern = /^submit_(product|code|change)_artifact$/;
        for (const { activity, log } of demoActivityLogList) {
            assert.ok(log);
            const hasSubmit = log.entryList.some(
                (entry) => entry.type !== "common" && submitPattern.test(entry.toolName),
            );
            const shouldHave =
                activity.type === "pr_review" &&
                activity.status === "completed" &&
                artifactRepositoryPathSet.has(activity.repositoryPath);
            assert.equal(hasSubmit, shouldHave, `${activity.id} submit presence`);
        }
        const baseReview = findActivity(
            "completed review",
            (activity) => activity.type === "pr_review" && activity.status === "completed",
        );
        const expectedToolNameList = ["submit_product_artifact", "submit_code_artifact", "submit_change_artifact"];
        for (const group of artifactScenarioGroupList) {
            const repository = repositoryList.find((item) => item.path === group.repositoryPath);
            assert.ok(repository, `${group.repositoryPath} repository`);
            assert.equal(repository.prArtifactEnabled, true, `${group.repositoryPath} artifact setting`);
            for (const [parity, scenario] of group.scenarioList.entries()) {
                const completed = cloneForStatus(baseReview, "completed", {
                    repositoryId: repository.id,
                    repositoryPath: group.repositoryPath,
                    targetIid: 100 + parity,
                });
                const entries = buildActivityLog(completed, true, LOADED_AT);
                const submitCallList = entries.filter(
                    (entry): entry is ToolCallLogEntry => isToolCall(entry) && submitPattern.test(entry.toolName),
                );
                const submitResultList = entries.filter(
                    (entry): entry is ToolResultLogEntry =>
                        entry.type === "tool-result" && submitPattern.test(entry.toolName),
                );
                assert.deepEqual(
                    submitCallList.map((entry) => entry.toolName),
                    expectedToolNameList,
                    `${group.repositoryPath} ${scenario.title} submit calls`,
                );
                assert.deepEqual(
                    submitResultList.map((entry) => entry.toolName),
                    expectedToolNameList,
                    `${group.repositoryPath} ${scenario.title} submit results`,
                );
                for (const [index, key] of artifactKeyList.entries()) {
                    const call = submitCallList[index];
                    assert.ok(call);
                    const argument = JSON.parse(call.message) as { body?: unknown };
                    assert.equal(
                        argument.body,
                        scenario.artifact[key],
                        `${group.repositoryPath} ${scenario.title} ${key} body`,
                    );
                }
                const artifactLabel = `[PR #${completed.targetIid}] Artifact`;
                for (const status of ["started", "failed", "canceled"] as const) {
                    const statusEntries = buildActivityLog(cloneForStatus(completed, status), true, LOADED_AT);
                    assert.equal(
                        statusEntries.some((entry) => entry.type !== "common" && submitPattern.test(entry.toolName)),
                        false,
                        `${group.repositoryPath} ${scenario.title} ${status} submit entries`,
                    );
                    const hasArtifactLoop = statusEntries.some((entry) => entry.label === artifactLabel);
                    assert.equal(
                        hasArtifactLoop,
                        status !== "failed",
                        `${group.repositoryPath} ${scenario.title} ${status} artifact loop`,
                    );
                    if (status === "canceled") {
                        assert.ok(
                            statusEntries.some(
                                (entry) =>
                                    entry.type === "common" &&
                                    entry.label === artifactLabel &&
                                    entry.message === "Job canceled by user. Stopping agent loop.",
                            ),
                            `${group.repositoryPath} ${scenario.title} canceled artifact message`,
                        );
                    }
                }
            }
            for (const type of ["pr_reply", "issue_open", "issue_reply"] as const) {
                for (const [parity, scenario] of group.scenarioList.entries()) {
                    for (const status of ["completed", "started", "failed", "canceled"] as const) {
                        const activity = cloneForStatus(baseReview, status, {
                            type,
                            repositoryId: repository.id,
                            repositoryPath: group.repositoryPath,
                            targetIid: 100 + parity,
                        });
                        const entries = buildActivityLog(activity, true, LOADED_AT);
                        assert.equal(
                            entries.some((entry) => entry.type !== "common" && submitPattern.test(entry.toolName)),
                            false,
                            `${group.repositoryPath} ${scenario.title} ${type} ${status} submit entries`,
                        );
                    }
                }
            }
        }
    });
});

describe("demo artifact pages", () => {
    test("all artifact pages pass submitArtifactTool validation", async () => {
        for (const scenario of artifactScenarioList) {
            const artifact = scenario.artifact;
            assert.ok(artifact, scenario.title);
            for (const key of artifactKeyList) {
                const body: string = artifact[key];
                const savedList: string[] = [];
                const tool = submitArtifactTool(key, "English", async (saved) => {
                    savedList.push(saved);
                });
                const result = await tool.execute({ body });
                assert.deepEqual(result, { ok: true });
                assert.deepEqual(savedList, [body]);
            }
        }
    });

    test("pages use allowed classes, no inline styles, no slots, and no xmlns", () => {
        const allowedClassSet = new Set([
            "statement",
            "points",
            "night",
            "steps",
            "diagram",
            "node",
            "edge",
            "zone",
            "label",
            "note",
            "old",
            "new",
            "grid",
            "box",
            "add",
            "remove",
            "muted",
        ]);
        for (const scenario of artifactScenarioList) {
            assert.ok(scenario.artifact, scenario.title);
            for (const key of artifactKeyList) {
                const body = scenario.artifact[key];
                for (const match of body.matchAll(/class="([^"]*)"/g)) {
                    for (const className of (match[1] ?? "").split(/\s+/)) {
                        assert.ok(allowedClassSet.has(className), `${scenario.title} ${key} class ${className}`);
                    }
                }
                assert.doesNotMatch(body, /\sstyle=/, `${scenario.title} ${key} inline style`);
                assert.doesNotMatch(body, /xmlns/, `${scenario.title} ${key} xmlns`);
                assert.doesNotMatch(body, /https?:\/\//, `${scenario.title} ${key} external URL`);
                const prose = body.replace(/<pre>[\s\S]*?<\/pre>/g, "");
                assert.doesNotMatch(prose, /\{[^{}]*\}/, `${scenario.title} ${key} slot`);
            }
        }
    });

    test("code excerpts use head lines and stay within fifteen lines", () => {
        for (const scenario of artifactScenarioList) {
            const code = scenario.artifact?.code;
            assert.ok(code, scenario.title);
            const headLineSet = new Set<string>();
            for (const file of scenario.fileList) {
                for (const rawLine of file.body.split("\n")) {
                    if (rawLine.startsWith("-")) continue;
                    headLineSet.add(rawLine.slice(1));
                }
            }
            const blockList = [...code.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)];
            assert.ok(blockList.length > 0, scenario.title);
            for (const match of blockList) {
                const decoded = (match[1] ?? "")
                    .replaceAll("&lt;", "<")
                    .replaceAll("&gt;", ">")
                    .replaceAll("&amp;", "&")
                    .replaceAll("&quot;", '"')
                    .replaceAll("&#39;", "'");
                const lineList = decoded.split("\n");
                assert.ok(lineList.length <= 15, `${scenario.title} excerpt length ${lineList.length}`);
                for (const line of lineList) {
                    if (line.trim() === "...") continue;
                    assert.ok(
                        headLineSet.has(line),
                        `${scenario.title} excerpt line not in head: ${JSON.stringify(line)}`,
                    );
                }
            }
        }
    });

    test("changed file paths appear on code and change pages but not product", () => {
        for (const scenario of artifactScenarioList) {
            assert.ok(scenario.artifact, scenario.title);
            const changedPathList = scenario.fileList.filter((file) => file.status !== null).map((file) => file.path);
            assert.ok(changedPathList.length > 0);
            for (const path of changedPathList) {
                assert.ok(scenario.artifact.code.includes(path), `${scenario.title} code path ${path}`);
                assert.ok(scenario.artifact.change.includes(path), `${scenario.title} change path ${path}`);
                assert.equal(scenario.artifact.product.includes(path), false, `${scenario.title} product path ${path}`);
            }
            assert.doesNotMatch(scenario.artifact.product, /src\/[\w./-]+/);
        }
    });

    test("change page summary counts match list item counts", () => {
        for (const scenario of artifactScenarioList) {
            const change = scenario.artifact?.change;
            assert.ok(change, scenario.title);
            assert.equal([...change.matchAll(/<section>/g)].length, 1);
            const detailList = [...change.matchAll(/<details>([\s\S]*?)<\/details>/g)];
            assert.ok(detailList.length > 0, scenario.title);
            for (const match of detailList) {
                const detail = match[1] ?? "";
                const summary = detail.match(/<summary>([^<]+)<\/summary>/)?.[1];
                assert.ok(summary);
                const count = summary.match(/(\d+)$/)?.[1];
                assert.ok(count, `${scenario.title} summary ${summary}`);
                const liCount = [...detail.matchAll(/<li>/g)].length;
                assert.equal(liCount, Number(count), `${scenario.title} ${summary}`);
            }
        }
    });

    test("artifact pages do not include review finding titles", () => {
        for (const scenario of artifactScenarioList) {
            const artifact = scenario.artifact;
            assert.ok(artifact, scenario.title);
            for (const key of artifactKeyList) {
                const body: string = artifact[key];
                for (const unit of scenario.unitList) {
                    for (const finding of unit.findingList) {
                        assert.equal(
                            body.includes(finding.title),
                            false,
                            `${scenario.title} ${key} finding ${finding.title}`,
                        );
                    }
                }
            }
        }
    });
});
