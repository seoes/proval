import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type {
    ActivityLogEntry,
    ActivityLogResponse,
    ActivityResponse,
    ToolCallLogEntry,
    ToolErrorLogEntry,
    ToolResultLogEntry,
} from "@proval/types";
import { buildActivityLog } from "./activity-log.js";
import { demoFetch } from "./fetch.js";
import { activityList, getActivityLogsById } from "./fixtures.js";
import { scenarioList, type Scenario } from "./scenario.js";

const LOADED_AT = new Date();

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

            assert.deepEqual(
                shiftedEntries.map((entry) => entry.message),
                baseEntries.map((entry) => entry.message),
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
            assert.deepEqual(
                jitteredEntries.map((entry) => entry.message),
                baseEntries.map((entry) => entry.message),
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
});
