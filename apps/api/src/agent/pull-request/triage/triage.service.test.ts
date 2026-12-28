import { afterAll, describe, expect, it } from "bun:test";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GitProvider } from "../../../git-provider/types.js";

async function git(dir: string, argList: string[]): Promise<string> {
    const proc = Bun.spawn(["git", "-c", "user.name=t", "-c", "user.email=t@t", ...argList], {
        cwd: dir,
        stdout: "pipe",
        stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
        proc.exited,
    ]);
    if (code !== 0) throw new Error(stderr || stdout);
    return stdout.trim();
}

// Workspace pulls in the logger and its database, so run against an in memory database in a child process.
if (process.env.PROVAL_TRIAGE_TEST_CHILD !== "1") {
    it("passes triage workspace integration in an isolated process", () => {
        const result = Bun.spawnSync([process.execPath, "test", import.meta.path], {
            env: { ...process.env, PROVAL_TRIAGE_TEST_CHILD: "1", DB_FILE_NAME: ":memory:" },
            stdout: "pipe",
            stderr: "pipe",
        });
        if (result.exitCode !== 0) throw new Error(result.stdout.toString() + result.stderr.toString());
        expect(result.exitCode).toBe(0);
    }, 30000);
} else {
    const { Workspace } = await import("../../../git-provider/workspace.js");
    const { triagePullRequestReview } = await import("./triage.service.js");

    async function commit(dir: string, fileMap: Record<string, string>, message: string): Promise<string> {
        for (const [path, body] of Object.entries(fileMap)) await writeFile(join(dir, path), body);
        await git(dir, ["add", "-A"]);
        await git(dir, ["commit", "-q", "-m", message]);
        return git(dir, ["rev-parse", "HEAD"]);
    }

    // main: base -> moved. feature: base + change, then rebased onto moved.
    async function createTemplate() {
        const dir = await mkdtemp(join(tmpdir(), "provaltriage"));
        await git(dir, ["init", "-q", "-b", "main"]);
        const base = await commit(
            dir,
            { "a.sql": "select 1;\n-- keep\n", "b.ts": "export const b = 1;\n" },
            "base",
        );
        await git(dir, ["checkout", "-q", "-b", "feature"]);
        const head = await commit(dir, { "a.sql": "select 1;\n", "c.ts": "export const c = 1;\n" }, "change");
        await git(dir, ["checkout", "-q", "main"]);
        const moved = await commit(dir, { "b.ts": "export const b = 2;\n" }, "moved");
        await git(dir, ["checkout", "-q", "feature"]);
        await git(dir, ["rebase", "-q", "main"]);
        const rebased = await git(dir, ["rev-parse", "HEAD"]);
        return { dir, base, head, moved, rebased };
    }

    const templatePromise = createTemplate();

    afterAll(async () => {
        const template = await templatePromise;
        await rm(template.dir, { recursive: true, force: true });
    });

    async function withRebasedBranch(
        run: (sha: {
            dir: string;
            workspace: InstanceType<typeof Workspace>;
            base: string;
            head: string;
            moved: string;
            rebased: string;
        }) => Promise<void>,
    ) {
        const template = await templatePromise;
        const dir = await mkdtemp(join(tmpdir(), "provaltriage"));
        try {
            await cp(template.dir, dir, { recursive: true });
            const workspace = new Workspace({} as GitProvider);
            await workspace.adopt(dir);
            await workspace.checkout(template.rebased);
            await run({
                dir,
                workspace,
                base: template.base,
                head: template.head,
                moved: template.moved,
                rebased: template.rebased,
            });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    }

    const input = { title: "feat: thing", author: "alice", enabled: true, reviewUnitCap: null };

    describe("triagePullRequestReview", () => {
        it("skips a rebase that changed nothing, comparing start..head on both sides", async () => {
            await withRebasedBranch(async ({ workspace, base, head, moved, rebased }) => {
                const result = await triagePullRequestReview({
                    ...input,
                    workspace,
                    startSha: moved,
                    headSha: rebased,
                    previous: { headSha: head, startSha: base },
                });
                expect(result.record.rule).toBe("rebase-only");
                expect(result.depth).toBe("skip");
            });
        });

        it("runs without a delta when the previous start SHA is missing", async () => {
            await withRebasedBranch(async ({ workspace, head, moved, rebased }) => {
                const result = await triagePullRequestReview({
                    ...input,
                    workspace,
                    startSha: moved,
                    headSha: rebased,
                    previous: { headSha: head, startSha: null },
                });
                expect(result.record.evidence.hadDelta).toBe(false);
                expect(result.depth).not.toBe("skip");
                expect(result.deltaError).not.toBeNull();
            });
        });

        it("runs without a delta when the previous commit cannot be read", async () => {
            await withRebasedBranch(async ({ workspace, base, moved, rebased }) => {
                const result = await triagePullRequestReview({
                    ...input,
                    workspace,
                    startSha: moved,
                    headSha: rebased,
                    previous: { headSha: "f".repeat(40), startSha: base },
                });
                expect(result.record.evidence.hadDelta).toBe(false);
                expect(result.depth).not.toBe("skip");
            });
        });

        it("returns a normal record when the current diff fails, and the cap still applies", async () => {
            await withRebasedBranch(async ({ workspace }) => {
                const result = await triagePullRequestReview({
                    ...input,
                    reviewUnitCap: 6,
                    workspace,
                    startSha: "0".repeat(40),
                    headSha: "1".repeat(40),
                    previous: null,
                });
                expect(result.record.depth).toBe("normal");
                expect(result.record.reason).toStartWith("triage failed");
                expect(result.unitBudget).toBe(6);
            });
        });

        it("does not apply the depth when triage is off, and no cap means no budget", async () => {
            await withRebasedBranch(async ({ workspace, base, head, moved, rebased }) => {
                const result = await triagePullRequestReview({
                    ...input,
                    enabled: false,
                    workspace,
                    startSha: moved,
                    headSha: rebased,
                    previous: { headSha: head, startSha: base },
                });
                expect(result.record.depth).toBe("skip");
                expect(result.depth).toBe("normal");
                expect(result.unitBudget).toBeNull();
            });
        });

        it("a light review gets at most two units, or the cap when lower", async () => {
            await withRebasedBranch(async ({ workspace, moved, rebased }) => {
                const common = { ...input, workspace, startSha: moved, headSha: rebased, previous: null };
                expect((await triagePullRequestReview(common)).depth).toBe("light");
                expect((await triagePullRequestReview(common)).unitBudget).toBe(2);
                expect((await triagePullRequestReview({ ...common, reviewUnitCap: 1 })).unitBudget).toBe(1);
            });
        });

        it("a small source change with a large lockfile is still small, on first review and on a delta", async () => {
            await withRebasedBranch(async ({ dir, workspace, moved }) => {
                const lock = "x\n".repeat(2000);
                const first = await commit(dir, { "bun.lock": lock, "d.ts": "export const d = 1;\n" }, "lock");
                await workspace.checkout(first);
                const initial = await triagePullRequestReview({
                    ...input,
                    workspace,
                    startSha: moved,
                    headSha: first,
                    previous: null,
                });
                expect(initial.record.rule).toBe("small-change");
                expect(initial.record.evidence.lineCount).toBe(3);

                const second = await commit(
                    dir,
                    { "bun.lock": `${lock}y\n`.repeat(2), "e.ts": "export const e = 1;\n" },
                    "more",
                );
                await workspace.checkout(second);
                const followUp = await triagePullRequestReview({
                    ...input,
                    workspace,
                    startSha: moved,
                    headSha: second,
                    previous: { headSha: first, startSha: moved },
                });
                expect(followUp.record.evidence.hadDelta).toBe(true);
                expect(followUp.record.rule).toBe("small-change");
                expect(followUp.record.evidence.lineCount).toBe(1);
                expect(followUp.record.evidence.filePathList).toContain("bun.lock");
            });
        });
    });
}
