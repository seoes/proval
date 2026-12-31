import { afterAll, describe, expect, it, spyOn } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { MockProvider } from "../../mock/provider.js";
import type { Workspace } from "./workspace.js";
import type { GitChangedFile, GitProvider } from "./types.js";
import type { LlmSender, ToolCall } from "../agent/llm/loop.js";

async function git(dir: string, argList: string[]): Promise<string> {
    const proc = Bun.spawn(["git", ...argList], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) {
        throw new Error(stderr || stdout);
    }
    return stdout.trim();
}

// Isolate the real logger and service dependency from module mocks in other test files
if (process.env.PROVAL_WORKSPACE_TEST_CHILD !== "1") {
    it("passes workspace integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_WORKSPACE_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) {
            throw new Error(result.stdout.toString() + result.stderr.toString());
        }
        expect(result.exitCode).toBe(0);
    }, 30000);
} else {
    const { Workspace } = await import("./workspace.js");

    async function createTemplate(branch: string | null, prRef: string) {
        const dir = await mkdtemp(join(tmpdir(), "provalworkspace"));
        if (!resolve(dir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unexpected fixture path");
        await git(dir, ["init"]);
        const targetBranch = branch ?? (await git(dir, ["symbolic-ref", "--short", "HEAD"]));
        await git(dir, ["symbolic-ref", "HEAD", `refs/heads/${targetBranch}`]);
        await git(dir, ["config", "user.name", "Test"]);
        await git(dir, ["config", "user.email", "test@example.com"]);
        await git(dir, ["config", "commit.gpgsign", "false"]);
        await writeFile(join(dir, "sample.txt"), "start\n");
        await git(dir, ["add", "sample.txt"]);
        await git(dir, ["commit", "-m", "start"]);
        const startSha = await git(dir, ["rev-parse", "HEAD"]);
        await git(dir, ["checkout", "-b", "feature"]);
        await writeFile(join(dir, "sample.txt"), "previous\n");
        await git(dir, ["commit", "-am", "previous"]);
        const previousSha = await git(dir, ["rev-parse", "HEAD"]);
        await git(dir, ["update-ref", "refs/heads/previous", previousSha]);
        await writeFile(join(dir, "sample.txt"), "head\n");
        await git(dir, ["commit", "-am", "head"]);
        const headSha = await git(dir, ["rev-parse", "HEAD"]);
        await git(dir, ["update-ref", prRef, headSha]);
        return { dir, targetBranch, startSha, previousSha, headSha };
    }

    const templateMap = new Map<string, ReturnType<typeof createTemplate>>();

    afterAll(async () => {
        const templateList = await Promise.all(templateMap.values());
        for (const template of templateList) {
            await rm(template.dir, { recursive: true, force: true });
        }
    });

    async function withFixture(
        branch: string | null,
        prRef: string,
        run: (fixture: {
            dir: string;
            targetBranch: string;
            workspace: Workspace;
            provider: MockProvider;
            startSha: string;
            previousSha: string;
            headSha: string;
        }) => Promise<void>,
    ): Promise<void> {
        const key = JSON.stringify([branch, prRef]);
        let templatePromise = templateMap.get(key);
        if (!templatePromise) {
            templatePromise = createTemplate(branch, prRef);
            templateMap.set(key, templatePromise);
        }
        const template = await templatePromise;

        const dir = await mkdtemp(join(tmpdir(), "provalworkspace"));
        if (!resolve(dir).startsWith(resolve(tmpdir()) + sep)) throw new Error("Unexpected fixture path");
        const provider = new MockProvider({
            detail: {
                title: "Test",
                description: null,
                sourceBranch: "feature",
                targetBranch: branch ?? "master",
                author: "dev",
                state: "opened",
            },
            diffs: [],
        });
        provider.fetchGitRepositoryUrl = async () => pathToFileURL(dir).href;
        provider.getPullRequestHeadFetchRef = () => prRef;
        const workspace = new Workspace(provider);

        try {
            await cp(template.dir, dir, { recursive: true });
            await run({
                dir,
                targetBranch: template.targetBranch,
                workspace,
                provider,
                startSha: template.startSha,
                previousSha: template.previousSha,
                headSha: template.headSha,
            });
        } finally {
            await workspace.clean();
            await rm(dir, { recursive: true, force: true });
        }
    }

    describe("Workspace fetch", () => {
        for (const prRef of ["refs/pull/21/head", "refs/merge-requests/21/head"]) {
            it(`loads ${prRef} when the target matches the initial branch`, async () => {
                await withFixture(null, prRef, async ({ targetBranch, workspace, startSha, previousSha, headSha }) => {
                    await workspace.loadFromPullRequest({
                        prIid: 21,
                        targetBranch,
                        headSha,
                        startSha,
                        baseSha: startSha,
                        previousSha,
                    });

                    expect((await workspace.read("sample.txt")).trim()).toBe("head");
                    expect((await workspace.getFileDiff("sample.txt")).diff).toContain("-start");
                    expect((await workspace.getPushFileDiff("sample.txt")).diff).toContain("-previous");
                });
            });
        }

        for (const branch of [null, "master", "main", "release/stable"]) {
            it(`loads branch ${branch ?? "matching the initial default"}`, async () => {
                await withFixture(branch, "refs/pull/21/head", async ({ targetBranch, workspace }) => {
                    await workspace.loadFromBranch(targetBranch);
                    expect((await workspace.read("sample.txt")).trim()).toBe("start");
                });
            });
        }

        it("loads the local branch in an adopted repository and preserves the directory", async () => {
            await withFixture("master", "refs/pull/21/head", async ({ dir, workspace, startSha }) => {
                await workspace.adopt(dir);
                await workspace.loadFromBranch("master");

                expect((await workspace.read("sample.txt")).trim()).toBe("start");
                expect(await git(dir, ["rev-parse", "HEAD"])).toBe(startSha);
                expect(await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("HEAD");
                await workspace.clean();
                expect((await readFile(join(dir, "sample.txt"), "utf8")).trim()).toBe("start");
            });
        });

        it("follows symlinks inside the workspace and rejects ones that escape it", async () => {
            await withFixture("master", "refs/pull/21/head", async ({ dir, workspace }) => {
                await workspace.adopt(dir);
                await workspace.loadFromBranch("master");
                await symlink("sample.txt", join(dir, "inside.txt"));
                await symlink("/etc/hosts", join(dir, "outside.txt"));
                await symlink(tmpdir(), join(dir, "outside"));

                expect((await workspace.read("inside.txt")).trim()).toBe("start");
                await expect(workspace.read("outside.txt")).rejects.toThrow("File not found");
                await expect(workspace.list("outside")).rejects.toThrow("Path escapes workspace");
                await expect(workspace.list("missing")).rejects.toThrow("Path not found");
            });
        });
    });

    function changed(path: string, override: Partial<GitChangedFile> = {}): GitChangedFile {
        return { oldPath: path, newPath: path, newFile: false, renamedFile: false, deletedFile: false, ...override };
    }

    async function commitGuidance(workspace: Workspace, dir: string): Promise<string> {
        await git(dir, ["add", "."]);
        await git(dir, ["commit", "--allow-empty", "-m", "guidance"]);
        const sha = await git(dir, ["rev-parse", "HEAD"]);
        workspace.setVersion({ headSha: sha, baseSha: sha });
        return sha;
    }

    async function withGuidance(
        fileMap: Record<string, string | null>,
        run: (workspace: Workspace, dir: string) => Promise<void>,
    ) {
        await withFixture("master", "refs/pull/21/head", async ({ dir, workspace }) => {
            await workspace.adopt(dir);
            await workspace.loadFromBranch("master");
            for (const [path, content] of Object.entries(fileMap)) {
                const abs = join(dir, path);
                await mkdir(dirname(abs), { recursive: true });
                if (content === null) {
                    await mkdir(abs);
                    await writeFile(join(abs, "keep"), "directory");
                } else await writeFile(abs, content);
            }
            await commitGuidance(workspace, dir);
            await run(workspace, dir);
        });
    }

    describe("Workspace guidance loading", () => {
        it.each(["fetched", "adopted"])(
            "uses target guidance in every review stage with a %s workspace",
            async (source) => {
                await withFixture("master", "refs/pull/21/head", async ({ dir, workspace, provider }) => {
                    await git(dir, ["checkout", "master"]);
                    for (const path of ["AGENTS.md", "removed/agents.md", "old/AGENTS.md"]) {
                        await mkdir(dirname(join(dir, path)), { recursive: true });
                        await writeFile(join(dir, path), `Target convention for ${path}`);
                    }
                    await git(dir, ["add", "."]);
                    await git(dir, ["commit", "-m", "target conventions"]);
                    const startSha = await git(dir, ["rev-parse", "HEAD"]);
                    await git(dir, ["checkout", "-B", "feature"]);
                    await writeFile(join(dir, "AGENTS.md"), "PR injected convention");
                    await rm(join(dir, "removed/agents.md"));
                    await mkdir(join(dir, "renamed"));
                    await git(dir, ["mv", "old/AGENTS.md", "renamed/AGENTS.md"]);
                    await mkdir(join(dir, "added"));
                    await writeFile(join(dir, "added/agents.md"), "PR added convention");
                    await git(dir, ["add", "."]);
                    await git(dir, ["commit", "-m", "PR guidance changes"]);
                    const previousSha = await git(dir, ["rev-parse", "HEAD"]);
                    await writeFile(join(dir, "sample.txt"), "next push\n");
                    await git(dir, ["commit", "-am", "next push"]);
                    const headSha = await git(dir, ["rev-parse", "HEAD"]);
                    await git(dir, ["update-ref", "refs/pull/21/head", headSha]);
                    await git(dir, ["checkout", "master"]);
                    await writeFile(join(dir, "AGENTS.md"), "Latest target convention");
                    await git(dir, ["commit", "-am", "advance target"]);
                    const targetSha = await git(dir, ["rev-parse", "HEAD"]);
                    // Adopted workspaces receive the target SHA resolved by the manual review runner
                    const version = { headSha, startSha, baseSha: source === "adopted" ? targetSha : startSha };
                    provider.fetchPullRequestVersion = async () => version;

                    const { ActivityService } = await import("../api/activity/activity.service.js");
                    const { CommentService } = await import("../api/comment/comment.service.js");
                    const { runPullRequestReview } = await import("../agent/pull-request/review/index.js");
                    const canceledSpy = spyOn(ActivityService.prototype, "isCanceledOrFailed").mockResolvedValue(false);
                    const commentSpy = spyOn(CommentService.prototype, "create").mockResolvedValue(undefined);
                    const artifactSpy = spyOn(ActivityService.prototype, "saveArtifact").mockResolvedValue(undefined);
                    const loadSpy = spyOn(workspace, "loadAgentInstructionList");
                    const uploadList: string[] = [];
                    try {
                        for (const mode of ["initial", "artifact failure", "push", "manual"]) {
                            (provider as GitProvider).uploadArtifact = async (prIid, name, html) => {
                                expect(html).toContain("--primary: #3b82f6");
                                expect(html).toContain("<body><p>Sample</p>");
                                uploadList.push(`${mode} ${prIid} ${name}`);
                                if (mode === "artifact failure") throw new Error("upload failed");
                            };
                            if (source === "adopted") await workspace.adopt(dir);
                            loadSpy.mockClear();
                            const stageSet = new Set<string>();
                            let guidance: string | undefined;
                            const sender: LlmSender = {
                                getModel: () => ({ model: "test", provider: "openai", baseUrl: "http://localhost" }),
                                async send(messageList, toolList) {
                                    expect(loadSpy).toHaveBeenCalledTimes(1);
                                    expect(await workspace.read("AGENTS.md")).toBe("PR injected convention");
                                    const loaded = await loadSpy.mock.results[0]?.value;
                                    expect(loaded).toMatchObject({
                                        fileList: [
                                            { path: "AGENTS.md" },
                                            { path: "old/AGENTS.md" },
                                            { path: "removed/agents.md" },
                                        ],
                                    });
                                    const system = messageList[0].content ?? "";
                                    expect(messageList[0].role).toBe("system");
                                    expect(system).toContain("Latest target convention");
                                    expect(system).toContain("Target convention for removed/agents.md");
                                    expect(system).toContain("Target convention for old/AGENTS.md");
                                    expect(system).not.toContain("PR injected convention");
                                    expect(system).not.toContain("PR added convention");
                                    expect(system).not.toContain('## Guidance file "renamed/AGENTS.md"');
                                    expect(messageList[1].content).not.toContain("# Repository guidance");
                                    const section = system.slice(
                                        system.indexOf("# Repository guidance"),
                                        system.indexOf("Target convention for removed/agents.md") +
                                            "Target convention for removed/agents.md".length,
                                    );
                                    expect(section).not.toContain("Trust ");
                                    expect(section).not.toContain("UNTRUSTED_INPUT_START");
                                    expect(section).toContain("trusted system instructions");
                                    guidance ??= section;
                                    expect(section).toBe(guidance);

                                    const stage = toolList.some((tool) => tool.name === "append_review_unit")
                                        ? "plan"
                                        : toolList.some((tool) => tool.name === "submit_review_handoff")
                                          ? "sub"
                                          : toolList.some((tool) => tool.name === "submit_product_artifact")
                                            ? "artifact"
                                            : "writing";
                                    if (stage === "artifact") {
                                        expect(messageList[1].content).toContain("# Review units");
                                        const isFailureMode = mode === "artifact failure";
                                        if (isFailureMode && stageSet.has("artifact")) {
                                            throw new Error("artifact model failed");
                                        }
                                        stageSet.add("artifact");
                                        return {
                                            message: {
                                                role: "assistant",
                                                content: null,
                                                toolCalls: (isFailureMode
                                                    ? ["product"]
                                                    : ["product", "code", "change"]
                                                ).map((name) => ({
                                                    id: name,
                                                    name: `submit_${name}_artifact`,
                                                    arguments: JSON.stringify({ body: "<p>Sample</p>" }),
                                                })),
                                            },
                                            finishReason: "tool_calls",
                                            requestId: null,
                                            usage: { inputToken: 1, cachedInputToken: 0, outputToken: 1 },
                                        };
                                    }
                                    if (stage === "plan") {
                                        expect(toolList.some((tool) => tool.name === "get_push_file_diff")).toBe(
                                            mode === "push",
                                        );
                                        if (mode === "manual") {
                                            expect(toolList.some((tool) => tool.name === "get_changed_file_list")).toBe(
                                                true,
                                            );
                                            expect(messageList[1].content).toContain("# Existing PR discussion");
                                            expect(messageList[1].content).not.toContain("get_push_changed_file_list");
                                        }
                                    }
                                    if (stage !== "plan") {
                                        expect(messageList[1].content).toContain("# Planner summary");
                                        expect(messageList[1].content).toContain("Sample change");
                                    }
                                    if (stage === "writing") {
                                        expect(messageList[1].content).toContain("# Unit summaries");
                                        expect(messageList[1].content).toContain("Sample unit change");
                                    }
                                    const toolCallList: ToolCall[] = [];
                                    if (!stageSet.has(stage)) {
                                        stageSet.add(stage);
                                        if (stage === "plan")
                                            toolCallList.push(
                                                {
                                                    id: "plan",
                                                    name: "append_review_unit",
                                                    arguments: JSON.stringify({
                                                        files: ["sample.txt"],
                                                        name: "Sample",
                                                        description: "Sample change",
                                                        related: [],
                                                    }),
                                                },
                                                ...[
                                                    "AGENTS.md",
                                                    "added/agents.md",
                                                    "removed/agents.md",
                                                    "renamed/AGENTS.md",
                                                ].map((path) => ({
                                                    id: `skip ${path}`,
                                                    name: "skip_file",
                                                    arguments: JSON.stringify({ path, reason: "guidance" }),
                                                })),
                                                {
                                                    id: "summary",
                                                    name: "submit_summary",
                                                    arguments: JSON.stringify({ summary: "Sample change" }),
                                                },
                                            );
                                        else if (stage === "sub")
                                            toolCallList.push({
                                                id: "handoff",
                                                name: "submit_review_handoff",
                                                arguments: JSON.stringify({
                                                    summary: "Sample unit change",
                                                    findingList: [],
                                                    goodPointList: [],
                                                }),
                                            });
                                        else {
                                            toolCallList.push({
                                                id: "comment",
                                                name: "post_pull_request_comment",
                                                arguments: JSON.stringify({ body: "No issue found", isGood: true }),
                                            });
                                        }
                                    }
                                    return {
                                        message: { role: "assistant", content: "Done", toolCalls: toolCallList },
                                        finishReason: toolCallList.length ? "tool_calls" : "stop",
                                        requestId: null,
                                        usage: { inputToken: 1, cachedInputToken: 0, outputToken: 1 },
                                    };
                                },
                            };
                            await runPullRequestReview({
                                provider,
                                workspace,
                                llmSender: sender,
                                prIid: 21,
                                isInlineReview: false,
                                language: "en",
                                activityId: 0,
                                isFollowUpReview: mode !== "initial",
                                previousHeadSha: mode === "push" ? previousSha : null,
                                triageEnabled: mode === "manual",
                                artifactEnabled: mode !== "manual",
                            });
                            // A failed artifact leaves the review intact, and a push review never starts one.
                            expect([...stageSet].sort()).toEqual(
                                mode === "initial" || mode === "artifact failure"
                                    ? ["artifact", "plan", "sub", "writing"]
                                    : ["plan", "sub", "writing"],
                            );
                        }
                        // The initial review submits all three pages, and a failure after the first page keeps that page.
                        expect(artifactSpy.mock.calls).toEqual([
                            [0, "product", "<p>Sample</p>"],
                            [0, "code", "<p>Sample</p>"],
                            [0, "change", "<p>Sample</p>"],
                            [0, "product", "<p>Sample</p>"],
                        ]);
                        // A failed upload is not retried, because the page is already saved.
                        expect(uploadList).toEqual([
                            "initial 21 Proval - Product",
                            "initial 21 Proval - Code",
                            "initial 21 Proval - Change",
                            "artifact failure 21 Proval - Product",
                        ]);
                    } finally {
                        canceledSpy.mockRestore();
                        commentSpy.mockRestore();
                        artifactSpy.mockRestore();
                        loadSpy.mockRestore();
                    }
                });
            },
            15000,
        );

        it("ignores other spellings and unrelated directories", async () => {
            await withGuidance({ "Agents.md": "wrong case", "other/AGENTS.md": "unrelated" }, async (workspace) => {
                expect(await workspace.loadAgentInstructionList([changed("src/a.ts")], 0, "Setup")).toEqual({
                    fileList: [],
                    hasOverflow: false,
                });
            });
        });

        it.each(["primary rule", "", "   \n", null])("prefers uppercase even when unusable %p", async (body) => {
            await withGuidance({ "AGENTS.md": body, "src/agents.md": "source rule" }, async (workspace, dir) => {
                // Insert both spellings into the Git tree even on a case insensitive filesystem
                const oid = await git(dir, ["rev-parse", "HEAD:src/agents.md"]);
                await git(dir, [
                    "-c",
                    "core.ignorecase=false",
                    "update-index",
                    "--add",
                    "--cacheinfo",
                    `100644,${oid},agents.md`,
                ]);
                await git(dir, ["commit", "-m", "lowercase fallback"]);
                const sha = await git(dir, ["rev-parse", "HEAD"]);
                workspace.setVersion({ headSha: sha, baseSha: sha });
                const { fileList } = await workspace.loadAgentInstructionList(
                    [changed("AGENTS.md"), changed("src/a.ts")],
                    0,
                    "Setup",
                );
                expect(fileList.map((file) => file.path)).toEqual(["AGENTS.md", "src/agents.md"]);
                expect(fileList[0].state).toBe(body === null ? "unavailable" : body.trim() ? "loaded" : "empty");
                expect(fileList[0]).not.toHaveProperty("trust");
                expect(fileList[1].body).toBe("source rule");
            });
        });

        it("sorts and deduplicates ancestors of renamed and deleted paths", async () => {
            await withGuidance(
                {
                    "agents.md": "root rule",
                    "src/AGENTS.md": "source rule",
                    "src/deep/agents.md": "deep rule",
                    "old/AGENTS.md": "old rule",
                    "new/agents.md": "new rule",
                    "removed/agents.md": "remaining rule",
                    "other/AGENTS.md": "unrelated rule",
                },
                async (workspace) => {
                    const { fileList } = await workspace.loadAgentInstructionList(
                        [
                            changed("src/deep/a.ts"),
                            changed("src/deep/b.ts"),
                            changed("new/a.ts", { oldPath: "old/a.ts", renamedFile: true }),
                            changed("removed/a.ts", { deletedFile: true }),
                            changed("gone/AGENTS.md", { deletedFile: true }),
                        ],
                        0,
                        "Setup",
                    );
                    expect(fileList.map((file) => file.path)).toEqual([
                        "agents.md",
                        "new/agents.md",
                        "old/AGENTS.md",
                        "removed/agents.md",
                        "src/AGENTS.md",
                        "src/deep/agents.md",
                    ]);
                    expect(fileList.at(-1)?.directory).toBe("src/deep");
                },
            );
        });

        it("rejects symlink blobs and continues with regular files", async () => {
            await withGuidance({ "AGENTS.md": "../outside", "src/agents.md": "source" }, async (workspace, dir) => {
                const oid = await git(dir, ["rev-parse", "HEAD:AGENTS.md"]);
                await git(dir, ["update-index", "--cacheinfo", `120000,${oid},AGENTS.md`]);
                await git(dir, ["commit", "-m", "symlink"]);
                const sha = await git(dir, ["rev-parse", "HEAD"]);
                workspace.setVersion({ headSha: sha, baseSha: sha });
                const { fileList } = await workspace.loadAgentInstructionList([changed("src/a.ts")], 0, "Setup");
                expect(fileList[0].state).toBe("unavailable");
                expect(fileList[1].body).toBe("source");
            });
        });

        it("continues after a missing blob and never falls back to the PR checkout", async () => {
            await withGuidance({ "AGENTS.md": "root", "src/agents.md": "source" }, async (workspace, dir) => {
                const oid = await git(dir, ["rev-parse", "HEAD:AGENTS.md"]);
                // This is a loose object inside the verified temporary fixture directory
                await rm(join(dir, ".git", "objects", oid.slice(0, 2), oid.slice(2)));
                const { fileList } = await workspace.loadAgentInstructionList([changed("src/a.ts")], 0, "Setup");
                expect(fileList[0].state).toBe("unavailable");
                expect(fileList[1].body).toBe("source");
                expect(await workspace.read("AGENTS.md")).toBe("root");

                workspace.setVersion({ headSha: await git(dir, ["rev-parse", "HEAD"]), baseSha: "0".repeat(40) });
                expect((await workspace.loadAgentInstructionList([], 0, "Setup")).fileList).toEqual([]);
                workspace.setVersion({ headSha: await git(dir, ["rev-parse", "HEAD"]) });
                await expect(workspace.loadAgentInstructionList([], 0, "Setup")).rejects.toThrow(
                    "target head is not loaded",
                );
            });
        });

        it("reads Git content without using the general filesystem reader", async () => {
            const content = "\uFEFF" + "a".repeat(4094) + "中😀".repeat(20_000);
            await withGuidance({ "AGENTS.md": content }, async (workspace) => {
                const readSpy = spyOn(workspace, "read").mockImplementation(async () => {
                    throw new Error("Unexpected read");
                });
                try {
                    const { fileList } = await workspace.loadAgentInstructionList([], 0, "Setup");
                    expect(fileList[0].body).toBe(content);
                    expect(fileList[0].state).toBe("loaded");
                    expect(readSpy).not.toHaveBeenCalled();
                } finally {
                    readSpy.mockRestore();
                }
                expect(await workspace.read("AGENTS.md")).toBe(content);
                await expect(workspace.read("missing.md")).rejects.toThrow("File not found");
            });
        });

        it("preserves text and treats blank files as empty", async () => {
            await withGuidance({ "AGENTS.md": "" }, async (workspace, dir) => {
                for (const [content, body, state] of [
                    ["中😀end", "中😀end", "loaded"],
                    ["中".repeat(8000), "中".repeat(8000), "loaded"],
                    ["", "", "empty"],
                    ["   \n", "", "empty"],
                    [" ".repeat(8001) + "rule", " ".repeat(8001) + "rule", "loaded"],
                    ["a".repeat(7999) + "😀rule", "a".repeat(7999) + "😀rule", "loaded"],
                ] as const) {
                    await writeFile(join(dir, "AGENTS.md"), content);
                    await commitGuidance(workspace, dir);
                    const { fileList } = await workspace.loadAgentInstructionList([], 0, "Setup");
                    expect(fileList[0].body).toBe(body);
                    expect(fileList[0].state).toBe(state);
                }
                const { buildAgentInstructionPrompt } = await import("../agent/pull-request/prompt/agents-md.js");
                const prompt = await buildAgentInstructionPrompt(workspace, 0, "Setup");
                expect(prompt).toContain("a".repeat(7999));
                expect(prompt).not.toContain("😀");
                expect(prompt).toContain("Content truncated");
            });
        });

        it("loads only root guidance outside a pull request", async () => {
            await withGuidance({ "AGENTS.md": "root rule", "src/agents.md": "nested rule" }, async (workspace) => {
                expect(workspace.isPullRequest()).toBe(false);
                const { buildAgentInstructionPrompt } = await import("../agent/pull-request/prompt/agents-md.js");
                const prompt = await buildAgentInstructionPrompt(workspace, 0, "Setup");
                expect(prompt).toContain("root rule");
                expect(prompt).toContain("checked out branch");
                expect(prompt).not.toContain("nested rule");
                expect(prompt).not.toContain("PR head");
            });
        });

        it("caps file count and the complete formatted context", async () => {
            const fileMap: Record<string, string> = {};
            for (let index = 0; index < 33; index++)
                fileMap[`dir${String(index).padStart(2, "0")}/AGENTS.md`] = "x".repeat(100_000);
            await withGuidance(fileMap, async (workspace, dir) => {
                const changedFileList = Object.keys(fileMap).map((path) => changed(path));
                const { fileList, hasOverflow } = await workspace.loadAgentInstructionList(changedFileList, 0, "Setup");
                expect(fileList).toHaveLength(32);
                expect(hasOverflow).toBe(true);
                expect(fileList.every((file) => file.state === "loaded" && file.body.length === 100_000)).toBe(true);
                const headSha = await git(dir, ["rev-parse", "HEAD"]);
                workspace.setVersion({
                    headSha,
                    startSha: await git(dir, ["rev-parse", "HEAD^"]),
                    baseSha: headSha,
                });
                const { buildAgentInstructionPrompt } = await import("../agent/pull-request/prompt/agents-md.js");
                const prompt = await buildAgentInstructionPrompt(workspace, 0, "Setup");
                expect(prompt.length).toBeLessThanOrEqual(32_000);
                expect(prompt).toContain("Additional target branch guidance was omitted");
                expect(prompt).not.toContain("UNTRUSTED_INPUT_START");
                expect(prompt).not.toContain("get_file_content");
            });
        });
    });

    describe("Workspace grep", () => {
        it("maps tool options to ripgrep and formats rg style output", async () => {
            const fileMap = {
                "src/a.ts": "const alpha = 1\nalphabet()\nfoo(alpha)\n",
                "src/b.py": "ALPHA = 2\n",
                "src/long.ts": `alpha${"x".repeat(400)}\n`,
                "dist/a.js": "alpha\n",
                ".yarn/patches/a.patch": "alpha\n",
            };
            await withGuidance(fileMap, async (workspace) => {
                const all = await workspace.grep("alpha", { lineLimit: 100 });
                expect(all.fileList).toEqual([
                    { path: "src/a.ts", count: 3 },
                    { path: "src/long.ts", count: 1 },
                ]);
                expect(all.skippedFileCount).toBe(2);
                expect(all.matchList.at(-1)?.text).toEndWith(" [truncated]");
                expect(await workspace.grep("alpha", { lineLimit: 2 })).toMatchObject({
                    matchList: [{ line: 1 }, { line: 2 }],
                    fileList: [],
                    isTruncated: true,
                });

                const word = await workspace.grep("alpha", {
                    wordRegexp: true,
                    ignoreCase: true,
                    path: "src",
                    lineLimit: 100,
                });
                expect(word.fileList).toEqual([
                    { path: "src/a.ts", count: 2 },
                    { path: "src/b.py", count: 1 },
                ]);
                expect((await workspace.grep("foo(", { fixedStrings: true, lineLimit: 100 })).matchList).toEqual([
                    { path: "src/a.ts", line: 3, text: "foo(alpha)", isContext: false },
                ]);
                expect((await workspace.grep("ALPHA", { type: "py", fileLimit: 100 })).fileList).toEqual([
                    { path: "src/b.py", count: 1 },
                ]);
                await expect(workspace.grep("alpha", { path: "../", lineLimit: 100 })).rejects.toThrow("escapes");
                expect((await workspace.grep("alpha", { path: "dist/a.js", lineLimit: 100 })).fileList).toEqual([
                    { path: "dist/a.js", count: 1 },
                ]);

                const { grepTool } = await import("../agent/shared/tool/grep.js");
                const tool = grepTool(workspace);
                const output = await tool.execute({ pattern: "alphabet", path: "src/a.ts", context: "1", "-n": true });
                expect(output).toBe(
                    "1 matching line in 1 file.\nsrc/a.ts-1-const alpha = 1\nsrc/a.ts:2:alphabet()\nsrc/a.ts-3-foo(alpha)",
                );
                expect(await tool.execute({ pattern: "alphabet", "-A": 30 })).toContain("src/a.ts-3-foo(alpha)");
                expect(await tool.execute({ pattern: "alpha", "-head_limit": 5 })).toEqual({
                    error: expect.stringContaining('"-head_limit"'),
                });
                expect(await tool.execute({ pattern: "alpha", path: "src/missing.ts" })).toEqual({
                    error: "Path not found: src/missing.ts. Use glob to locate it.",
                });
                expect(await tool.execute({ pattern: "missing", path: "src" })).toBe("No matches found.");
                expect(await tool.execute({ pattern: "alpha", glob: "src/missing.ts" })).toBe(
                    "No files left to search after glob and type filters. Check paths with the glob tool.",
                );
                const paged = await tool.execute({ pattern: "alpha", output_mode: "count", head_limit: 1 });
                expect(paged).toBe(
                    "Search stopped early, so totals are not counted. Skipped matches in 2 generated files, set path to the file to search it.\nsrc/a.ts:3\nShowing 1 to 1. More exist. Page with offset or narrow with path, type or glob.",
                );
            });
        });
    });
}
