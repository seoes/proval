import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { GitProvider } from "./types.js";
import { Workspace } from "./workspace.js";
import { SymbolGraph } from "./symbol-graph.js";

async function git(dir: string, args: string[]): Promise<string> {
    const proc = Bun.spawn(["git", ...args], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    if (code !== 0) throw new Error(`git ${args.join(" ")} failed`);
    return stdout.trim();
}

async function commit(dir: string, fileMap: Record<string, string | null>): Promise<string> {
    for (const [path, content] of Object.entries(fileMap)) {
        if (content === null) {
            await rm(join(dir, path));
            continue;
        }
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), content);
    }
    await git(dir, ["add", "-A"]);
    await git(dir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "c"]);
    return git(dir, ["rev-parse", "HEAD"]);
}

describe("SymbolGraph", () => {
    it("finds changed definitions and their usages", async () => {
        const dir = await mkdtemp(join(tmpdir(), "proval-symbol-graph-"));
        try {
            await git(dir, ["init", "-q"]);
            const startSha = await commit(dir, {
                "src/auth/session.ts": [
                    "export const SESSION_FLAG = false;",
                    "export const toKey = (id: string) => id;",
                    "export function createSession(user: string) {",
                    "    const local = 1;",
                    "    return user + local;",
                    "}",
                    "export function formatDate(date: Date) {",
                    "    return date.toISOString();",
                    "}",
                    "export class Store {",
                    "    private ttl = 1;",
                    "    load() { return 1; }",
                    "    save() { return 2; }",
                    "}",
                ].join("\n"),
                "src/api/login.ts": [
                    'import { createSession, formatDate } from "../auth/session";',
                    "// createSession is mentioned in a comment",
                    'const label = "createSession";',
                    'export const run = () => createSession("a") + formatDate(new Date());',
                    "export const enabled = SESSION_FLAG;",
                ].join("\n"),
                "src/other/unrelated.ts": [
                    "function createSession() { return 0; }",
                    "export const value = createSession();",
                ].join("\n"),
            });
            const headSha = await commit(dir, {
                "src/auth/session.ts": [
                    "export const SESSION_FLAG = true;",
                    "export const toKey = (id: string, scope: string) => id;",
                    "export function createSession(user: string, ttl: number) {",
                    "    const local = 1;",
                    "    return user + local;",
                    "}",
                    "export class Store {",
                    "    private ttl = 2;",
                    "    load() { return 1; }",
                    "    save() { return 3; }",
                    "}",
                ].join("\n"),
            });

            const workspace = new Workspace({} as GitProvider);
            await workspace.adopt(dir);
            workspace.setVersion({ headSha, startSha, baseSha: startSha });
            await workspace.checkout(headSha);
            const symbolGraph = new SymbolGraph(workspace);
            expect(() => symbolGraph.summary()).toThrow("SymbolGraph is not loaded");
            await symbolGraph.load();

            const changeMap = Object.fromEntries(
                symbolGraph.symbolList.map((symbol) => [symbol.qualifiedName, symbol.change]),
            );
            expect(changeMap).toEqual({
                createSession: "signature",
                toKey: "signature",
                formatDate: "removed",
                SESSION_FLAG: "modified",
                "Store.ttl": "modified",
                "Store.save": "modified",
            });

            const result = (await symbolGraph.query("src/auth/session.ts", "createSession")) as {
                symbolList: { usageList: { path: string; line: number; confidence: string }[] }[];
            };
            const usageList = result.symbolList[0].usageList.map(
                (usage) => `${usage.path}:${usage.line}:${usage.confidence}`,
            );
            // The comment and string on lines 2 and 3 are not usages, and the unrelated file defines its own createSession.
            expect(usageList).toEqual([
                "src/api/login.ts:1:high",
                "src/api/login.ts:4:high",
                "src/other/unrelated.ts:2:low",
            ]);

            const summary = symbolGraph.summary()!;
            expect(summary).toContain("createSession (function) signature changed at line 3");
            expect(summary).toContain(
                "SESSION_FLAG (variable) changed at line 1\n    used outside this PR at 1 place(s)\n",
            );
            expect(summary).toContain("toKey (function) signature changed at line 2");
            expect(summary).toContain("formatDate (function) removed");
            expect(summary).toContain("used outside this PR at 2 place(s), plus 1 uncertain match(es)");

            // Function local variables are not definitions.
            expect(await symbolGraph.query("src/auth/session.ts", "local")).toMatchObject({
                error: expect.stringContaining("No definition named local"),
            });
            expect(await symbolGraph.query("README.md")).toEqual({
                error: "Symbol graph is not available for .md files. Use grep instead.",
            });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
