import { describe, expect, it } from "bun:test";
import { formatNumberedDiff } from "./diff-position.js";

describe("formatNumberedDiff", () => {
    it("numbers each hunk line on the sides it exists on", () => {
        const text = formatNumberedDiff({
            oldPath: "a.ts",
            newPath: "a.ts",
            newFile: false,
            renamedFile: false,
            deletedFile: false,
            diff: [
                "diff --git a/a.ts b/a.ts",
                "--- a/a.ts",
                "+++ b/a.ts",
                "@@ -10,3 +10,3 @@ function f() {",
                " keep",
                "-old",
                "+new",
                " tail",
                "\\ No newline at end of file",
                "@@ -40 +40,2 @@",
                " x",
                "+y",
            ].join("\n"),
        });
        expect(text.split("\n")).toEqual([
            "a.ts (modified)",
            "  old   new",
            "           |@@ -10,3 +10,3 @@ function f() {",
            "   10    10| keep",
            "   11      |-old",
            "         11|+new",
            "   12    12| tail",
            "           |@@ -40 +40,2 @@",
            "   40    40| x",
            "         41|+y",
        ]);
    });

    it("says when there is no text diff", () => {
        const text = formatNumberedDiff({
            oldPath: "logo.png",
            newPath: "logo.png",
            newFile: true,
            renamedFile: false,
            deletedFile: false,
            diff: "diff --git a/logo.png b/logo.png\nBinary files differ",
        });
        expect(text).toBe(
            "logo.png (added)\nNo line changes to show (binary file, empty file, pure rename, or mode change only).",
        );
    });
});
