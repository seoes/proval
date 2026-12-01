import type { Workspace } from "../../../git-provider/workspace.js";
import { compareNormalizedDiff, normalizeDiffList, type VersionDelta } from "./delta.js";
import {
    DEFAULT_TRIAGE_SETTINGS,
    isGeneratedPath,
    triagePullRequest,
    type TriageDepth,
    type TriageRecord,
} from "./rules.js";

export type TriageResult = {
    record: TriageRecord;
    /** The depth to run: the record's when triage is enabled, otherwise normal. */
    depth: TriageDepth;
    /** Review units the planner may create. Null leaves it to the planner. */
    unitBudget: number | null;
    /** Why no delta was used although a previous review exists, for the Setup log. */
    deltaError: string | null;
};

/**
 * Triages a pull request from the loaded workspace. The current change is startSha..headSha,
 * the previous one is previousStartSha..previousHeadSha, so a rebase onto a moved target
 * compares equal. Works for every Git Provider because it only uses git.
 *
 * Never throws: a triage that could cancel a review would be worse than none. A failure
 * yields a normal record, and a previous version that cannot be read yields no delta.
 */
export async function triagePullRequestReview(input: {
    workspace: Workspace;
    startSha: string;
    headSha: string;
    previous: { headSha: string; startSha: string | null } | null;
    title: string;
    author: string;
    enabled: boolean;
    reviewUnitCap: number | null;
}): Promise<TriageResult> {
    const { workspace, previous, reviewUnitCap } = input;
    let record: TriageRecord;
    let deltaError: string | null = null;
    try {
        const current = normalizeDiffList(await workspace.diffBetween(input.startSha, input.headSha));
        let delta: VersionDelta | null = null;
        if (previous && !previous.startSha) {
            deltaError = "the last review has no start SHA";
        } else if (previous?.startSha) {
            try {
                const before = normalizeDiffList(await workspace.diffBetween(previous.startSha, previous.headSha));
                delta = compareNormalizedDiff(before, current, (path) => !isGeneratedPath(path));
            } catch (error) {
                deltaError = `the last reviewed version is unavailable: ${error instanceof Error ? error.message : String(error)}`;
            }
        }
        // A lockfile of thousands of lines must not push a small source change past the threshold.
        const lineCount = (sign: "+" | "-") =>
            Object.entries(current).reduce(
                (total, [path, body]) =>
                    isGeneratedPath(path)
                        ? total
                        : total + (body ?? "").split("\n").filter((line) => line.startsWith(sign)).length,
                0,
            );
        record = triagePullRequest({
            title: input.title,
            author: input.author,
            filePathList: Object.keys(current),
            additions: lineCount("+"),
            deletions: lineCount("-"),
            delta,
            settings: DEFAULT_TRIAGE_SETTINGS,
        });
    } catch (error) {
        record = {
            depth: "normal",
            rule: "default",
            reason: `triage failed: ${error instanceof Error ? error.message : String(error)}`,
            evidence: { hadDelta: false, fileCount: 0, lineCount: 0, filePathList: [] },
        };
    }
    const depth = input.enabled ? record.depth : "normal";
    const unitBudget = depth === "skip" ? 0 : depth === "light" ? Math.min(2, reviewUnitCap ?? 2) : reviewUnitCap;
    return { record, depth, unitBudget, deltaError };
}
