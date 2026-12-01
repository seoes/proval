import type { GitDiff } from "../../../git-provider/types.js";

/**
 * What changed in a pull request since the version Proval last reviewed.
 *
 * A rebase moves every hunk to a new line number and gives the diff a new base, but
 * leaves the hunk bodies untouched. New code does not. So the comparison is made on
 * hunk bodies only, keyed by path, after dropping the file header and the @@ lines that
 * a rebase rewrites. Content lines are never dropped, even when they look like a header:
 * a deleted `-- comment` line reads `--- comment` and is real content.
 */

/** Hunk bodies by path. Null means the body is unknown: binary, mode only, pure rename or empty. */
export type NormalizedDiff = Record<string, string | null>;

export interface VersionDelta {
    /** True when no hunk body differs and every body was known: a rebase, or no push at all. */
    unchanged: boolean;
    added: string[];
    removed: string[];
    changed: string[];
    /** Paths whose body was unknown on either side. They are also in touched, never treated as unchanged. */
    unknown: string[];
    /** added + changed + removed, sorted: the files a later rule should classify. */
    touched: string[];
    /** Lines counted only over the paths the caller chose to count, so generated files do not inflate them. */
    additions: number;
    deletions: number;
}

export function normalizeDiffList(diffList: GitDiff[]): NormalizedDiff {
    const out: NormalizedDiff = Object.create(null);
    for (const entry of diffList) {
        const path = entry.newPath || entry.oldPath;
        if (!path) continue;
        const lineList = entry.diff.split("\n");
        const firstHunk = lineList.findIndex((line) => line.startsWith("@@"));
        out[path] =
            firstHunk < 0
                ? null
                : lineList
                      .slice(firstHunk)
                      .filter((line) => !line.startsWith("@@"))
                      .join("\n");
    }
    return out;
}

export function compareNormalizedDiff(
    before: NormalizedDiff,
    after: NormalizedDiff,
    isCounted: (path: string) => boolean = () => true,
): VersionDelta {
    const beforePathList = Object.keys(before);
    const afterPathList = Object.keys(after);
    const added = afterPathList.filter((path) => !Object.hasOwn(before, path)).sort();
    const removed = beforePathList.filter((path) => !Object.hasOwn(after, path)).sort();
    const unknown = [...new Set([...beforePathList, ...afterPathList])]
        .filter((path) => before[path] === null || after[path] === null)
        .sort();
    const changed = afterPathList
        .filter((path) => Object.hasOwn(before, path) && (before[path] !== after[path] || unknown.includes(path)))
        .sort();
    const touched = [...new Set([...added, ...removed, ...changed])].sort();
    const delta = { unchanged: touched.length === 0, added, removed, changed, unknown, touched };
    return { ...delta, ...countDeltaLines(before, after, { removed, touched: touched.filter(isCounted) }) };
}

/**
 * Counts the lines a delta adds and deletes, from the hunk bodies of the files it
 * touched. Lines are matched as a multiset per sign, so an in place rewrite that keeps
 * the line count still reads as churn. A file removed from the pull request drops its
 * whole previous change, so every changed line of its previous body counts as a deletion.
 */
export function countDeltaLines(
    before: NormalizedDiff,
    after: NormalizedDiff,
    delta: Pick<VersionDelta, "touched" | "removed">,
): { additions: number; deletions: number } {
    const lineList = (body: string | null | undefined, sign: "+" | "-") =>
        (body ?? "").split("\n").filter((line) => line.startsWith(sign));
    const freshCount = (afterList: string[], beforeList: string[]) => {
        const seen = new Map<string, number>();
        for (const line of beforeList) seen.set(line, (seen.get(line) ?? 0) + 1);
        let fresh = 0;
        for (const line of afterList) {
            const left = seen.get(line) ?? 0;
            if (left > 0) seen.set(line, left - 1);
            else fresh++;
        }
        return fresh;
    };
    let additions = 0;
    let deletions = 0;
    for (const path of delta.touched) {
        if (delta.removed.includes(path)) {
            deletions += lineList(before[path], "+").length + lineList(before[path], "-").length;
            continue;
        }
        additions += freshCount(lineList(after[path], "+"), lineList(before[path], "+"));
        deletions += freshCount(lineList(after[path], "-"), lineList(before[path], "-"));
    }
    return { additions, deletions };
}
