import { describe, expect, it } from "bun:test";
import type { Workspace } from "../../../git-provider/workspace.js";
import { getFileContentTool } from "./get-file-content.js";

const fileMap: Record<string, string> = {
    "crlf.ts": "a\r\n  b\r\n",
    "long.ts": Array.from({ length: 301 }, (_, index) => `line ${index + 1}`).join("\n"),
    "empty.ts": "",
};

const tool = getFileContentTool({
    read: async (path: string) => {
        if (path in fileMap) return fileMap[path];
        throw new Error(`File not found: ${path}`);
    },
} as unknown as Workspace);

describe("getFileContentTool", () => {
    it("numbers every line and drops the trailing newline and carriage returns", async () => {
        expect(await tool.execute({ filePath: "crlf.ts" })).toBe("    1|a\n    2|  b");
    });

    it("caps a read at the line limit and says how to read the rest", async () => {
        const text = String(await tool.execute({ filePath: "long.ts" })).split("\n");
        expect(text).toHaveLength(301);
        expect(text[299]).toBe("  300|line 300");
        expect(text[300]).toBe("(Showing lines 1 to 300 of 301. Use fromLine and toLine for other lines.)");
    });

    it("reads a range with its real line numbers", async () => {
        expect(await tool.execute({ filePath: "long.ts", fromLine: 11, toLine: 10 })).toBe(
            "   10|line 10\n   11|line 11\n(Showing lines 10 to 11 of 301. Use fromLine and toLine for other lines.)",
        );
    });

    it("explains empty files, ranges past the end and missing files", async () => {
        expect(await tool.execute({ filePath: "empty.ts" })).toBe("File is empty.");
        expect(await tool.execute({ filePath: "crlf.ts", fromLine: 5 })).toBe(
            "File has 2 lines, so line 5 does not exist.",
        );
        expect(await tool.execute({ filePath: "nope.ts" })).toEqual({ error: "File not found: nope.ts" });
    });
});
