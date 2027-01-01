import { describe, expect, test } from "bun:test";
import { flagBoolean, flagString, parseCommandLine, UsageError } from "./args.js";

describe("parseCommandLine", () => {
    test("separates the command path from the flags", () => {
        const parsed = parseCommandLine(["repo", "list", "--json"]);
        expect(parsed.pathList).toEqual(["repo", "list"]);
        expect(parsed.mode).toBe("json");
    });

    test("reads a flag value given with a space or an equals sign", () => {
        expect(flagString(parseCommandLine(["--url", "https://x"]).flagMap, "url")).toBe("https://x");
        expect(flagString(parseCommandLine(["--url=https://x"]).flagMap, "url")).toBe("https://x");
    });

    test("treats a flag with no value as a switch", () => {
        const parsed = parseCommandLine(["activity", "cancel", "7", "--yes"]);
        expect(flagBoolean(parsed.flagMap, "yes")).toBe(true);
        expect(parsed.pathList).toEqual(["activity", "cancel", "7"]);
    });

    test("does not swallow a command after a boolean flag", () => {
        const parsed = parseCommandLine(["--json", "repo", "list"]);
        expect(parsed.mode).toBe("json");
        expect(parsed.pathList).toEqual(["repo", "list"]);
    });

    test("does not swallow an id after --yes", () => {
        const parsed = parseCommandLine(["activity", "cancel", "--yes", "7"]);
        expect(flagBoolean(parsed.flagMap, "yes")).toBe(true);
        expect(parsed.pathList).toEqual(["activity", "cancel", "7"]);
    });

    test("does not swallow the next flag as a value", () => {
        const parsed = parseCommandLine(["--force", "--json"]);
        expect(flagBoolean(parsed.flagMap, "force")).toBe(true);
        expect(parsed.mode).toBe("json");
    });

    test("agent mode wins over json, since it is the more specific request", () => {
        expect(parseCommandLine(["--json", "--agent"]).mode).toBe("agent");
    });

    test("defaults to the human readable table", () => {
        expect(parseCommandLine(["repo", "list"]).mode).toBe("table");
    });

    test("stops parsing flags after a bare --, so a value may look like a flag", () => {
        const parsed = parseCommandLine(["repo", "set", "1", "--", "--weird-value"]);
        expect(parsed.pathList).toEqual(["repo", "set", "1", "--weird-value"]);
        expect(parsed.flagMap["weird-value"]).toBeUndefined();
    });

    test("recognises help as a flag or as a word", () => {
        expect(parseCommandLine(["--help"]).help).toBe(true);
        expect(parseCommandLine(["-h"]).help).toBe(true);
        expect(parseCommandLine(["help"]).help).toBe(true);
    });

    test("returns an empty path for no arguments, which the caller shows help for", () => {
        expect(parseCommandLine([]).pathList).toEqual([]);
    });

    test.each([
        "access",
        "repository",
        "model-provider",
        "model-name",
        "secret-file",
        "type",
        "repo",
        "from",
        "to",
        "page",
        "range",
        "name",
        "reasoning-effort",
        "provider",
        "label",
        "base-url",
        "config",
        "config-file",
        "file",
    ])("takes a value for --%s instead of treating it as a switch", (flag) => {
        const parsed = parseCommandLine([`--${flag}`, "value"]);
        expect(flagString(parsed.flagMap, flag)).toBe("value");
        expect(parsed.pathList).toEqual([]);
    });

    test.each([
        [["--repo"]],
        [["--repo", "--json"]],
        [["--repo", ""]],
        [["--repo", " "]],
        [["--repo="]],
        [["--reasoning-effort"]],
    ])("rejects a missing value in %j", (argvList) => {
        expect(() => parseCommandLine(argvList)).toThrow(UsageError);
    });

    test("accepts an empty reasoning effort and a value that starts with a hyphen", () => {
        expect(parseCommandLine(["--reasoning-effort", ""]).flagMap["reasoning-effort"]).toBe("");
        expect(parseCommandLine(["--label=-local"]).flagMap.label).toBe("-local");
    });
});
