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
                "src/legacy/old.ts": "export function legacyHelper(a: number) {\n    return a;\n}",
                "src/api/report.ts":
                    'import { legacyHelper } from "../legacy/old";\nexport const report = legacyHelper(1);',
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
                "src/legacy/old.ts": null,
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
                legacyHelper: "removed",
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
            // A deleted file is judged from its base content, so its importers still count.
            expect(summary).toContain(
                "legacyHelper (function) removed at line 1\n    used outside this PR at 2 place(s)",
            );
            expect(symbolGraph.referenceOf(["src/legacy/old.ts"])).toEqual([
                {
                    path: "src/api/report.ts",
                    inPullRequest: false,
                    usageList: [
                        { line: 1, symbol: "legacyHelper", change: "removed", enclosing: null },
                        { line: 2, symbol: "legacyHelper", change: "removed", enclosing: "report" },
                    ],
                    omittedUsageCount: 0,
                },
            ]);

            // The unrelated file defines its own createSession, so only the high confidence caller is a reference.
            expect(symbolGraph.referenceOf(["src/auth/session.ts"])).toEqual([
                {
                    path: "src/api/login.ts",
                    inPullRequest: false,
                    usageList: [
                        { line: 1, symbol: "createSession", change: "signature", enclosing: null },
                        { line: 4, symbol: "createSession", change: "signature", enclosing: "run" },
                        { line: 1, symbol: "formatDate", change: "removed", enclosing: null },
                        { line: 4, symbol: "formatDate", change: "removed", enclosing: "run" },
                        { line: 5, symbol: "SESSION_FLAG", change: "modified", enclosing: "enabled" },
                    ],
                    omittedUsageCount: 0,
                },
            ]);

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

    it("rates a usage high only when the caller imports the defining module, per language", async () => {
        const dir = await mkdtemp(join(tmpdir(), "proval-symbol-graph-import-"));
        try {
            await git(dir, ["init", "-q"]);
            const startSha = await commit(dir, {
                "routers/a/list.handler.ts": "export const listHandler = (input: number) => input;",
                "routers/b/_router.ts":
                    'import { listHandler } from "./list.handler";\nexport const b = listHandler(1);',
                "web/router.ts":
                    'import { listHandler } from "@app/routers/a/list.handler";\nexport const c = listHandler(1);',
                "routers/c/cjs.js": "var listHandler = require('../a/list.handler').listHandler;\nlistHandler(1);",
                "routers/d/huge.ts": `import { listHandler } from "../a/list.handler";\nlistHandler(1);\n${"// padding\n".repeat(60_000)}`,
                "pkg/auth/session.go": "package auth\n\nfunc CreateSession(a int) int { return a }",
                "pkg/auth/helper.go": "package auth\n\nfunc helper() int { return CreateSession(1) }",
                "pkg/auth/disk.go":
                    "package auth\n\ntype Disk struct{}\n\nfunc (d Disk) CreateSession(a int) int { return a }\n\nfunc use(d Disk) int { return d.CreateSession(1) }",
                "root.go": "package app\n\nfunc RootHelper(a int) int { return a }",
                "cmd/run/main.go": 'package main\n\nimport "example.com/app/v2"\n\nfunc main() { app.RootHelper(1) }',
                "cmd/other/main.go": "package main\n\nfunc main() { RootHelper(1) }",
                "pkg/api/login.go":
                    'package api\n\nimport (\n\t"example.com/app/pkg/auth"\n)\n\nfunc Run() int { return auth.CreateSession(1) }',
                "pkg/other/use.go": "package other\n\nfunc Use() int { return CreateSession(1) }",
                "api/v2/store.go": "package store\n\nfunc OpenStore(a int) int { return a }",
                "app/main.go": 'package main\n\nimport "example.com/mod/api/v2"\n\nfunc main() { store.OpenStore(1) }',
                "app/auth/session.py": "def create_session(a):\n    return a",
                "app/api/login.py": "from app.auth.session import create_session\n\ncreate_session(1)",
                "scripts/run.py": "create_session(1)",
                "scripts/util.py": "def make_thing(a):\n    return a",
                "scripts/main.py": "import util\n\nutil.make_thing(1)",
                "tools/main.py": "make_thing(1)",
                "src/main/java/com/x/auth/SessionService.java":
                    "package com.x.auth;\nclass SessionService { int createSession(int a) { return a; } }",
                "src/main/java/com/x/api/Login.java":
                    "package com.x.api;\nimport com.x.auth.SessionService;\nclass Login { int run(SessionService s) { return s.createSession(1); } }",
                "src/main/java/com/y/Other.java":
                    "package com.y;\nclass Other { int run(Object s) { return s.createSession(1); } }",
                "src/test/java/com/x/auth/SessionServiceTest.java":
                    "package com.x.auth;\nclass SessionServiceTest { int run(SessionService s) { return s.createSession(1); } }",
                "src/main/java/com/x/auth/TokenService.java":
                    "package com.x.auth;\nclass TokenService { int createSession(int a) { return a; } int run() { return createSession(1); } }",
                "app/services/session_service.rb":
                    "class SessionService\n  def self.start_session(a)\n    a\n  end\nend",
                "app/controllers/login_controller.rb":
                    "class LoginController\n  def create\n    SessionService.start_session(1)\n  end\nend",
                "lib/tasks/run.rb": "start_session(1)",
                "lib/shop/base.rb":
                    "module Shop\n  class Base\n    def self.ship_order(a)\n      a\n    end\n  end\nend",
                "lib/shop/order.rb":
                    "module Shop\n  class Order < Base\n    def x\n      ship_order(1)\n    end\n  end\nend",
                "lib/rack/guard.rb":
                    "# Shop Base is unrelated\nmodule Rack\n  class Guard < Base\n    def x\n      ship_order(1)\n    end\n  end\nend",
            });
            const headSha = await commit(dir, {
                "routers/a/list.handler.ts": "export const listHandler = (input: number, scope: string) => input;",
                "pkg/auth/session.go": "package auth\n\nfunc CreateSession(a int, b int) int { return a }",
                "app/auth/session.py": "def create_session(a, b):\n    return a",
                "src/main/java/com/x/auth/SessionService.java":
                    "package com.x.auth;\nclass SessionService { int createSession(int a, int b) { return a; } }",
                "app/services/session_service.rb":
                    "class SessionService\n  def self.start_session(a, b)\n    a\n  end\nend",
                "root.go": "package app\n\nfunc RootHelper(a int, b int) int { return a }",
                "api/v2/store.go": "package store\n\nfunc OpenStore(a int, b int) int { return a }",
                "scripts/util.py": "def make_thing(a, b):\n    return a",
                "lib/shop/base.rb":
                    "module Shop\n  class Base\n    def self.ship_order(a, b)\n      a\n    end\n  end\nend",
            });

            const workspace = new Workspace({} as GitProvider);
            await workspace.adopt(dir);
            workspace.setVersion({ headSha, startSha, baseSha: startSha });
            await workspace.checkout(headSha);
            const symbolGraph = new SymbolGraph(workspace);
            await symbolGraph.load();

            const confidenceOf = async (path: string, symbol: string) => {
                const result = (await symbolGraph.query(path, symbol)) as {
                    symbolList: { usageList: { path: string; confidence: string }[] }[];
                };
                return Object.fromEntries(
                    result.symbolList[0].usageList.map((usage) => [usage.path, usage.confidence]),
                );
            };
            // A same named file in another directory is not the imported module, while an alias import is.
            // A CommonJS binding of the import is not a definition of its own, and a file too large to parse stays uncertain.
            expect(await confidenceOf("routers/a/list.handler.ts", "listHandler")).toEqual({
                "routers/b/_router.ts": "low",
                "routers/c/cjs.js": "high",
                "routers/d/huge.ts": "low",
                "web/router.ts": "high",
            });
            // The same package shares scope, unless the caller has its own method of that name.
            expect(await confidenceOf("pkg/auth/session.go", "CreateSession")).toEqual({
                "pkg/api/login.go": "high",
                "pkg/auth/disk.go": "low",
                "pkg/auth/helper.go": "high",
                "pkg/other/use.go": "low",
            });
            // A root package is imported by its module path, here with a major version suffix.
            expect(await confidenceOf("root.go", "RootHelper")).toEqual({
                "cmd/other/main.go": "low",
                "cmd/run/main.go": "high",
            });
            // Outside the root, a version like directory is part of the import path.
            expect(await confidenceOf("api/v2/store.go", "OpenStore")).toEqual({ "app/main.go": "high" });
            expect(await confidenceOf("app/auth/session.py", "create_session")).toEqual({
                "app/api/login.py": "high",
                "scripts/run.py": "low",
            });
            expect(await confidenceOf("scripts/util.py", "make_thing")).toEqual({
                "scripts/main.py": "high",
                "tools/main.py": "low",
            });
            // A Java package spans source roots, and a same package caller with its own method uses that one.
            expect(await confidenceOf("src/main/java/com/x/auth/SessionService.java", "createSession")).toEqual({
                "src/main/java/com/x/api/Login.java": "high",
                "src/main/java/com/x/auth/TokenService.java": "low",
                "src/main/java/com/y/Other.java": "low",
                "src/test/java/com/x/auth/SessionServiceTest.java": "high",
            });
            expect(await confidenceOf("app/services/session_service.rb", "start_session")).toEqual({
                "app/controllers/login_controller.rb": "high",
                "lib/tasks/run.rb": "low",
            });
            // Ruby needs the whole constant path, and a comment naming it does not count.
            expect(await confidenceOf("lib/shop/base.rb", "ship_order")).toEqual({
                "lib/rack/guard.rb": "low",
                "lib/shop/order.rb": "high",
            });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });

    it("tracks Go and Java members, but not fields of a function local struct", async () => {
        const dir = await mkdtemp(join(tmpdir(), "proval-symbol-graph-member-"));
        try {
            await git(dir, ["init", "-q"]);
            const goSource = (field: string, read: string, input: string) =>
                [
                    "package store",
                    `type Store struct {\n\tLabel ${field}\n}`,
                    `type Reader interface {\n\tRead(${read}) int\n}`,
                    `func TestParse(t int) {\n\tcaseList := []struct {\n\t\tinput ${input}\n\t}{}\n\t_ = caseList\n}`,
                ].join("\n\n");
            const javaSource = (size: number, param: string, level: number) =>
                `package com.x;\nclass Pool {\n    int size = ${size};\n    Pool(${param}) {}\n}\nenum Mode {\n    FAST(${level});\n    Mode(int a) {}\n}`;
            const startSha = await commit(dir, {
                "store/store.go": goSource("string", "p []byte", "string"),
                "src/com/x/Pool.java": javaSource(1, "int a", 1),
            });
            const headSha = await commit(dir, {
                "store/store.go": goSource("int", "p []byte, n int", "int"),
                "src/com/x/Pool.java": javaSource(2, "int a, int b", 2),
            });

            const workspace = new Workspace({} as GitProvider);
            await workspace.adopt(dir);
            workspace.setVersion({ headSha, startSha, baseSha: startSha });
            await workspace.checkout(headSha);
            const symbolGraph = new SymbolGraph(workspace);
            await symbolGraph.load();

            expect(
                Object.fromEntries(
                    symbolGraph.symbolList.map((symbol) => [`${symbol.qualifiedName} ${symbol.kind}`, symbol.change]),
                ),
            ).toEqual({
                "Reader.Read method": "signature",
                "Pool.Pool method": "signature",
                "Store.Label variable": "modified",
                "TestParse function": "modified",
                "Pool.size variable": "modified",
                "Mode.FAST constant": "modified",
            });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
