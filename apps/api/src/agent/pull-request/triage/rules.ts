import type { VersionDelta } from "./delta.js";

/**
 * Decides how deep a review should be before any model token is spent.
 *
 * Rules run in a fixed order and the first that matches wins. Every outcome, including
 * "nothing matched", produces a record with the rule that fired and the evidence it
 * rested on, so an operator can read in the Setup log why a review ran at the depth it
 * did. An input the rules do not understand is "normal".
 *
 * When a delta since the last reviewed version is supplied, the rules classify the
 * delta rather than the whole pull request. That is what makes them right on a stacked
 * or rebased branch, where the pull request is large and the change since the last
 * review is often nothing.
 */

export type TriageDepth = "skip" | "light" | "normal";

export type TriageRule =
    | "rebase-only"
    | "unknown-delta"
    | "docs-only"
    | "tests-only"
    | "generated-only"
    | "small-change"
    | "mechanical-author"
    | "mechanical-title"
    | "default";

export interface TriageSettings {
    /** A change with no more lines than this is a light review. */
    smallDeltaLineCount: number;
    /**
     * Whether a rule may skip a review outright, otherwise skip is downgraded to light.
     * Only rebase-only skips, and only for a delta whose every hunk body was known and
     * identical, so it is on by default.
     */
    allowSkip: boolean;
    /** Author usernames whose changes are mechanical: bots and release tooling. */
    mechanicalAuthorList: string[];
}

export interface TriageInput {
    title: string;
    author: string;
    /** Every path the pull request changes. */
    filePathList: string[];
    /** Lines over non generated paths only. */
    additions: number;
    deletions: number;
    /** Change since the last reviewed version, or null when there is no usable baseline. */
    delta: VersionDelta | null;
    settings: TriageSettings;
}

export interface TriageRecord {
    depth: TriageDepth;
    rule: TriageRule;
    reason: string;
    evidence: {
        hadDelta: boolean;
        fileCount: number;
        lineCount: number;
        /** The files the rules looked at: the delta's when there was one, else all. */
        filePathList: string[];
    };
}

export const DEFAULT_TRIAGE_SETTINGS: TriageSettings = {
    smallDeltaLineCount: 150,
    allowSkip: true,
    mechanicalAuthorList: ["renovate", "renovate-bot", "dependabot", "dependabot[bot]", "github-actions[bot]"],
};

const DOC_EXTENSION_LIST = [".md", ".mdx", ".rst", ".adoc"];
const DOC_DIRECTORY_LIST = ["docs", "doc", "documentation"];
const TEST_DIRECTORY_LIST = [
    "test",
    "tests",
    "__tests__",
    "__snapshots__",
    "spec",
    "specs",
    "fixtures",
    "testdata",
    "e2e",
];
const TEST_FILE_PATTERN = /[._-](test|spec)\.[a-z0-9]+$|^test_.+\.py$|_test\.go$/;
const MECHANICAL_TITLE_PATTERN =
    /^(chore|build|ci)\((deps|dependencies|release|vendor)\)|^(bump|re-?vendor)\b|^update dependenc|^release v?\d/i;

/**
 * Files a reviewer reads past: lockfiles, changelogs and changesets written by release
 * tooling, images and fonts, build output and snapshots. They are left out when the
 * rules classify a change, so a pull request whose real change is one module is not
 * treated as wide because it also moved a lockfile and a changelog.
 */
const GENERATED_BASENAME_LIST = [
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "composer.lock",
    "gemfile.lock",
    "cargo.lock",
    "poetry.lock",
    "uv.lock",
    "go.sum",
];
const GENERATED_EXTENSION_LIST = [
    ".svg",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".map",
    ".min.js",
    ".min.css",
    ".snap",
];
const GENERATED_DIRECTORY_LIST = [".changeset", "dist", "vendor", "node_modules", "__snapshots__"];

const directoryList = (lowerPath: string) => lowerPath.split("/").slice(0, -1);
const basename = (lowerPath: string) => lowerPath.slice(lowerPath.lastIndexOf("/") + 1);

export function isGeneratedPath(path: string): boolean {
    const lower = path.toLowerCase();
    return (
        GENERATED_BASENAME_LIST.includes(basename(lower)) ||
        /^changelog(\.[a-z]+)?$/.test(basename(lower)) ||
        GENERATED_EXTENSION_LIST.some((ext) => lower.endsWith(ext)) ||
        directoryList(lower).some((dir) => GENERATED_DIRECTORY_LIST.includes(dir))
    );
}

export function isDocPath(path: string): boolean {
    const lower = path.toLowerCase();
    return (
        DOC_EXTENSION_LIST.some((ext) => lower.endsWith(ext)) ||
        directoryList(lower).some((dir) => DOC_DIRECTORY_LIST.includes(dir))
    );
}

export function isTestPath(path: string): boolean {
    const lower = path.toLowerCase();
    return (
        directoryList(lower).some((dir) => TEST_DIRECTORY_LIST.includes(dir)) || TEST_FILE_PATTERN.test(basename(lower))
    );
}

export function triagePullRequest(input: TriageInput): TriageRecord {
    const { settings, delta } = input;
    const filePathList = delta ? delta.touched : input.filePathList;
    const lineCount = delta ? delta.additions + delta.deletions : input.additions + input.deletions;
    const evidence = { hadDelta: delta !== null, fileCount: filePathList.length, lineCount, filePathList };
    const since = delta ? " since the last review" : "";

    const decide = (depth: TriageDepth, rule: TriageRule, reason: string): TriageRecord => ({
        // A skip the settings do not allow becomes light, keeping the rule so the record still says what was found.
        depth: depth === "skip" && !settings.allowSkip ? "light" : depth,
        rule,
        reason,
        evidence,
    });

    if (delta?.unchanged && delta.unknown.length === 0) {
        return decide("skip", "rebase-only", "no hunk changed since the last reviewed version");
    }
    // A binary, mode only, or empty diff cannot be compared, so no lighter depth is safe.
    if (delta && delta.unknown.length > 0) {
        return decide("normal", "unknown-delta", `could not compare ${delta.unknown.length} file(s)${since}`);
    }

    // An empty file list usually means the provider gave nothing, which is never a confident decision.
    if (filePathList.length > 0) {
        const authoredPathList = filePathList.filter((path) => !isGeneratedPath(path));
        if (authoredPathList.length === 0) {
            return decide("light", "generated-only", `every file changed${since} is generated`);
        }
        if (authoredPathList.every(isDocPath)) {
            return decide("light", "docs-only", `every file changed${since} is documentation`);
        }
        if (authoredPathList.every(isTestPath)) {
            return decide("light", "tests-only", `every file changed${since} is a test`);
        }
        if (lineCount > 0 && lineCount <= settings.smallDeltaLineCount) {
            return decide(
                "light",
                "small-change",
                `${lineCount} changed lines${since} is within the ${settings.smallDeltaLineCount} line threshold`,
            );
        }
    }

    if (settings.mechanicalAuthorList.some((name) => name.toLowerCase() === input.author.toLowerCase())) {
        return decide("light", "mechanical-author", `author ${input.author} is listed as mechanical`);
    }
    if (MECHANICAL_TITLE_PATTERN.test(input.title.trim())) {
        return decide("light", "mechanical-title", "the title describes a dependency bump, release or vendoring");
    }
    return decide("normal", "default", "no triage rule matched");
}
