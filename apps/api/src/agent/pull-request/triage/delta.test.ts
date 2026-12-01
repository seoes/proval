import { describe, expect, test } from "bun:test";
import type { GitDiff } from "../../../git-provider/types.js";
import { compareNormalizedDiff, countDeltaLines, normalizeDiffList } from "./delta.js";

const hunkAt = (start: number, body: string) => `@@ -${start},3 +${start},4 @@ fn\n${body}`;
const header = (path: string) =>
    `diff --git a/${path} b/${path}\nindex abc..def 100644\n--- a/${path}\n+++ b/${path}\n`;

const file = (path: string, diff: string, extra: Partial<GitDiff> = {}): GitDiff => ({
    oldPath: path,
    newPath: path,
    newFile: false,
    renamedFile: false,
    deletedFile: false,
    diff,
    ...extra,
});

describe("normalizeDiffList", () => {
    test("drops the file header and hunk headers, keeps the hunk bodies", () => {
        const diffList = [file("src/a.ts", header("src/a.ts") + hunkAt(10, " a\n-b\n+c\n d"))];
        expect(normalizeDiffList(diffList)["src/a.ts"]).toBe(" a\n-b\n+c\n d");
    });

    test("keeps content lines that look like file headers", () => {
        // A deleted SQL comment `-- note` and an added `++ x` line read like --- and +++ markers.
        const body = "--- note\n+++ x\n index\n a";
        expect(normalizeDiffList([file("q.sql", header("q.sql") + hunkAt(1, body))])["q.sql"]).toBe(body);
    });

    test("keys a renamed file by its new path", () => {
        const diffList = [file("old.ts", hunkAt(1, "+x"), { newPath: "new.ts", renamedFile: true })];
        expect(Object.keys(normalizeDiffList(diffList))).toEqual(["new.ts"]);
    });

    test("binary and empty diffs are unknown, not empty", () => {
        const binary = file("img.png", "diff --git a/img.png b/img.png\nBinary files a/img.png and b/img.png differ\n");
        const normalized = normalizeDiffList([binary, file("empty.ts", "")]);
        expect(normalized["img.png"]).toBeNull();
        expect(normalized["empty.ts"]).toBeNull();
    });
});

describe("compareNormalizedDiff", () => {
    test("a rebase that moves every hunk but changes no body is unchanged", () => {
        const before = normalizeDiffList([
            file("src/a.ts", hunkAt(10, " a\n+b")),
            file("src/b.ts", hunkAt(5, "-c\n+d")),
        ]);
        const after = normalizeDiffList([
            file("src/a.ts", hunkAt(42, " a\n+b")),
            file("src/b.ts", hunkAt(77, "-c\n+d")),
        ]);
        const delta = compareNormalizedDiff(before, after);
        expect(delta.unchanged).toBe(true);
        expect(delta.touched).toEqual([]);
        expect(delta.additions + delta.deletions).toBe(0);
    });

    test("an unknown body on either side is touched, never unchanged", () => {
        const binary = file("img.png", "Binary files a/img.png and b/img.png differ\n");
        const delta = compareNormalizedDiff(normalizeDiffList([binary]), normalizeDiffList([binary]));
        expect(delta.unchanged).toBe(false);
        expect(delta.unknown).toEqual(["img.png"]);
        expect(delta.touched).toEqual(["img.png"]);
    });

    test("a deleted comment line that differs is a change", () => {
        const before = normalizeDiffList([file("q.sql", hunkAt(1, "--- old comment"))]);
        const after = normalizeDiffList([file("q.sql", hunkAt(1, "--- new comment"))]);
        expect(compareNormalizedDiff(before, after).changed).toEqual(["q.sql"]);
    });

    test("files that appear or disappear are listed by name, sorted", () => {
        const before = normalizeDiffList([file("z.ts", hunkAt(1, "+1")), file("gone.ts", hunkAt(1, "+2"))]);
        const after = normalizeDiffList([
            file("z.ts", hunkAt(1, "+1")),
            file("a.ts", hunkAt(1, "+3")),
            file("b.ts", hunkAt(1, "+4")),
        ]);
        const delta = compareNormalizedDiff(before, after);
        expect(delta.added).toEqual(["a.ts", "b.ts"]);
        expect(delta.removed).toEqual(["gone.ts"]);
        expect(delta.touched).toEqual(["a.ts", "b.ts", "gone.ts"]);
    });

    test("a path named like an object property is still a plain path", () => {
        const delta = compareNormalizedDiff(
            normalizeDiffList([]),
            normalizeDiffList([file("constructor", hunkAt(1, "+x"))]),
        );
        expect(delta.added).toEqual(["constructor"]);
        expect(delta.additions).toBe(1);
    });

    test("lines are counted only over the paths the caller counts, but every path is touched", () => {
        const after = normalizeDiffList([
            file("src/a.ts", hunkAt(1, "+a\n-b")),
            file("bun.lock", hunkAt(1, "+x\n".repeat(5000))),
        ]);
        const delta = compareNormalizedDiff({}, after, (path) => path !== "bun.lock");
        expect(delta.touched).toEqual(["bun.lock", "src/a.ts"]);
        expect({ additions: delta.additions, deletions: delta.deletions }).toEqual({ additions: 1, deletions: 1 });
    });
});

describe("countDeltaLines", () => {
    test("an in place rewrite that keeps the line count is churn, not zero", () => {
        const before = { "src/a.ts": "+const a = 1;\n+const b = 2;\n-const old = 0;" };
        const after = { "src/a.ts": "+const a = 10;\n+const b = 2;\n-const older = 0;" };
        expect(countDeltaLines(before, after, { touched: ["src/a.ts"], removed: [] })).toEqual({
            additions: 1,
            deletions: 1,
        });
    });

    test("a file removed from the pull request counts its previous change as deletions", () => {
        const before = { "src/a.ts": "+a\n+b\n-c" };
        expect(countDeltaLines(before, {}, { touched: ["src/a.ts"], removed: ["src/a.ts"] })).toEqual({
            additions: 0,
            deletions: 3,
        });
    });

    test("an added file counts its own lines", () => {
        const after = { "src/a.ts": "+a\n+b\n-c" };
        expect(countDeltaLines({}, after, { touched: ["src/a.ts"], removed: [] })).toEqual({
            additions: 2,
            deletions: 1,
        });
    });
});
