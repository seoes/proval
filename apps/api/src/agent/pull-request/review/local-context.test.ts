import { describe, expect, it } from "bun:test";
import type { Workspace } from "../../../git-provider/workspace.js";
import { buildLocalContextPrompt, discoverLocalReviewContext } from "./local-context.js";

function createMockWorkspace(fileMap: Record<string, string>, rootFileNameList: string[]): Workspace {
    return {
        read: async (filePath: string) => {
            if (filePath in fileMap) return fileMap[filePath];
            throw new Error(`File not found: ${filePath}`);
        },
        list: async () => rootFileNameList.map((name) => ({ name, path: name, type: "file" as const })),
    } as unknown as Workspace;
}

describe("discoverLocalReviewContext", () => {
    it("resolves PHP __DIR__ requires and deduplicates explicit doc paths", async () => {
        const workspace = createMockWorkspace(
            {
                "flexonline/flex/online/cademail.php":
                    "<?php\nrequire_once __DIR__ . '/../../../config/request_env.php';\n",
                "README.Docker.md": "Shared helper lives at config/request_env.php and config/missing.php.\n",
                "config/request_env.php": "<?php\nfunction qa_curl_exec_post() {}\n",
            },
            ["README.Docker.md", ".env.example"],
        );

        const result = await discoverLocalReviewContext(
            workspace,
            ["flexonline/flex/online/cademail.php", "README.Docker.md"],
            ["+ $x = 1;", "+ See config/request_env.php"],
        );

        expect(result.relatedList.map((item) => item.path)).toEqual(["config/request_env.php"]);
        expect(result.relatedBySourceMap.get("flexonline/flex/online/cademail.php")?.[0]?.path).toBe(
            "config/request_env.php",
        );
        expect(result.relatedBySourceMap.get("README.Docker.md")?.[0]?.path).toBe("config/request_env.php");
    });

    it("resolves JS/TS relative imports and excludes changed or missing paths", async () => {
        const workspace = createMockWorkspace(
            {
                "src/entry.ts":
                    'import { help } from "./helper";\nimport { changed } from "./changed";\nimport { nope } from "./missing";\n',
                "src/helper.ts": "export const help = () => 1;\n",
                "src/changed.ts": "export const changed = () => 2;\n",
            },
            ["package.json"],
        );

        const result = await discoverLocalReviewContext(workspace, ["src/entry.ts", "src/changed.ts"], ["+help()"]);

        expect(result.relatedList.map((item) => item.path)).toEqual(["src/helper.ts"]);
        expect(result.relatedBySourceMap.get("src/entry.ts")?.map((item) => item.path)).toEqual(["src/helper.ts"]);
    });

    it("reports missing .gitignore and tracked .env files on env or token diffs", async () => {
        const workspace = createMockWorkspace(
            {
                ".env.example": "SERVICES_INTEGRATION_TOKEN=\n",
                ".env": "SERVICES_INTEGRATION_TOKEN=secret\n",
            },
            [".env", ".env.example", "README.md"],
        );

        const result = await discoverLocalReviewContext(
            workspace,
            [".env.example"],
            ["+SERVICES_INTEGRATION_TOKEN=\n"],
        );

        expect(result.hygieneNoteList).toContain("Repository root has no .gitignore file.");
        expect(result.hygieneNoteList.some((note) => note.includes("File .env is present"))).toBe(true);
        const prompt = buildLocalContextPrompt(result);
        expect(prompt).toContain("# Local dependency and config context");
        expect(prompt).toContain("Repository root has no .gitignore file.");
    });

    it("adds .gitignore to global related list when present", async () => {
        const workspace = createMockWorkspace(
            {
                ".env.example": "API_TOKEN=\n",
                ".gitignore": ".env\n",
            },
            [".env.example", ".gitignore"],
        );

        const result = await discoverLocalReviewContext(workspace, [".env.example"], ["+API_TOKEN=\n"]);

        expect(result.hygieneNoteList).toEqual([]);
        expect(result.relatedBySourceMap.get("*")?.map((item) => item.path)).toEqual([".gitignore"]);
    });

    it("returns empty prompt when nothing is discovered", () => {
        expect(
            buildLocalContextPrompt({
                relatedList: [],
                relatedBySourceMap: new Map(),
                hygieneNoteList: [],
            }),
        ).toBe("");
    });
});
