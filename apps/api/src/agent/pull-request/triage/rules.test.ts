import { describe, expect, test } from "bun:test";
import type { VersionDelta } from "./delta.js";
import {
    DEFAULT_TRIAGE_SETTINGS,
    isDocPath,
    isGeneratedPath,
    isTestPath,
    triagePullRequest,
    type TriageInput,
} from "./rules.js";

const base: TriageInput = {
    title: "feat: add the thing",
    author: "alice",
    filePathList: ["src/thing.ts", "src/thing.test.ts"],
    additions: 120,
    deletions: 10,
    delta: null,
    settings: { smallDeltaLineCount: 60, allowSkip: true, mechanicalAuthorList: ["renovate-bot"] },
};

const delta = (over: Partial<VersionDelta>): VersionDelta => ({
    unchanged: false,
    added: [],
    removed: [],
    changed: [],
    unknown: [],
    touched: [],
    additions: 0,
    deletions: 0,
    ...over,
});

describe("triagePullRequest", () => {
    test("with no prior review and ordinary code, depth is normal", () => {
        const record = triagePullRequest(base);
        expect(record.depth).toBe("normal");
        expect(record.rule).toBe("default");
    });

    test("a delta that changed nothing since the last review is a skip", () => {
        const record = triagePullRequest({ ...base, delta: delta({ unchanged: true }) });
        expect(record.depth).toBe("skip");
        expect(record.rule).toBe("rebase-only");
    });

    test("skip is downgraded to light when skipping is not allowed", () => {
        const record = triagePullRequest({
            ...base,
            delta: delta({ unchanged: true }),
            settings: { ...base.settings, allowSkip: false },
        });
        expect(record.depth).toBe("light");
        expect(record.rule).toBe("rebase-only");
    });

    test("a delta with a file that could not be compared is normal, never a skip", () => {
        const record = triagePullRequest({
            ...base,
            delta: delta({ unknown: ["logo.png"], changed: ["logo.png"], touched: ["logo.png"] }),
        });
        expect(record.depth).toBe("normal");
        expect(record.rule).toBe("unknown-delta");
    });

    test("when a delta exists, rules classify the delta's files, not the whole pull request", () => {
        const record = triagePullRequest({
            ...base,
            delta: delta({ changed: ["README.md"], touched: ["README.md"], additions: 300 }),
        });
        expect(record.rule).toBe("docs-only");
    });

    test("tests-only is light", () => {
        expect(
            triagePullRequest({ ...base, filePathList: ["tests/a.ts", "src/__tests__/b.ts", "c_test.go"] }).rule,
        ).toBe("tests-only");
    });

    test("a small change is light, measured on the delta when there is one", () => {
        expect(triagePullRequest({ ...base, additions: 20, deletions: 5 }).rule).toBe("small-change");
        const record = triagePullRequest({
            ...base,
            additions: 2000,
            delta: delta({ changed: ["src/thing.ts"], touched: ["src/thing.ts"], additions: 8, deletions: 2 }),
        });
        expect(record.rule).toBe("small-change");
        expect(record.evidence.lineCount).toBe(10);
    });

    test("a removed file in the delta is not zero churn", () => {
        const record = triagePullRequest({
            ...base,
            delta: delta({ removed: ["src/old.ts"], touched: ["src/old.ts"], deletions: 500 }),
        });
        expect(record.depth).toBe("normal");
    });

    test("a mechanical author is light", () => {
        expect(triagePullRequest({ ...base, author: "renovate-bot" }).rule).toBe("mechanical-author");
    });

    test("a mechanical title is light, matched on whole words", () => {
        expect(triagePullRequest({ ...base, title: "chore(deps): bump vite" }).rule).toBe("mechanical-title");
        expect(triagePullRequest({ ...base, title: "Bump vite from 5.0.1 to 5.0.2" }).rule).toBe("mechanical-title");
        expect(triagePullRequest({ ...base, title: "Bumpy road handling in parser" }).rule).toBe("default");
    });

    test("an empty file list is normal", () => {
        expect(triagePullRequest({ ...base, filePathList: [], additions: 0, deletions: 0 }).depth).toBe("normal");
    });

    test("generated files do not hide real code, and do not stop docs-only", () => {
        expect(triagePullRequest({ ...base, filePathList: ["src/thing.ts", "pnpm-lock.yaml"] }).depth).toBe("normal");
        expect(triagePullRequest({ ...base, filePathList: ["README.md", "CHANGELOG.md", "bun.lock"] }).rule).toBe(
            "docs-only",
        );
        expect(triagePullRequest({ ...base, filePathList: ["pnpm-lock.yaml", ".changeset/a.md"] }).rule).toBe(
            "generated-only",
        );
    });

    test("default settings allow skip and use a 150 line threshold", () => {
        expect(DEFAULT_TRIAGE_SETTINGS.allowSkip).toBe(true);
        expect(DEFAULT_TRIAGE_SETTINGS.smallDeltaLineCount).toBe(150);
    });
});

describe("path classification", () => {
    test("test paths use segments and file name patterns", () => {
        for (const path of [
            "test/a.ts",
            "pkg/tests/a.py",
            "src/a.test.ts",
            "src/a.spec.tsx",
            "a_test.go",
            "test_a.py",
        ]) {
            expect(isTestPath(path)).toBe(true);
        }
        for (const path of ["src/inspect.ts", "src/latest.ts", "contest/a.ts", "src/respect.ts", "spectrum/a.ts"]) {
            expect(isTestPath(path)).toBe(false);
        }
    });

    test("text files are not documentation", () => {
        expect(isDocPath("CMakeLists.txt")).toBe(false);
        expect(isDocPath("requirements.txt")).toBe(false);
        expect(isDocPath("README.md")).toBe(true);
        expect(isDocPath("docs/conf.py")).toBe(true);
    });

    test("lockfiles, changelogs, assets and build output are generated", () => {
        for (const path of [
            "package-lock.json",
            "packages/core/CHANGELOG.md",
            "dist/index.js",
            "a/__snapshots__/x.snap",
        ]) {
            expect(isGeneratedPath(path)).toBe(true);
        }
        for (const path of ["src/module.ts", "package.json", "README.md", "src/distance.ts"]) {
            expect(isGeneratedPath(path)).toBe(false);
        }
    });
});
