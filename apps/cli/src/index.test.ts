import { describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import packageJson from "../package.json";
import { parsePositiveInteger, readSecret, requireConfirmation, UsageError } from "./commands/shared.js";
import { HELP_TEXT } from "./help.js";
import { main } from "./index.js";

async function runCli(argvList: string[], env: NodeJS.ProcessEnv = {}) {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const stdoutSpy = spyOn(process.stdout, "write").mockImplementation((chunk) => {
        stdout.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
        return true;
    });
    const stderrSpy = spyOn(process.stderr, "write").mockImplementation((chunk) => {
        stderr.push(typeof chunk === "string" ? chunk : Buffer.from(chunk).toString());
        return true;
    });
    try {
        const status = await main(argvList, env);
        return { status, stdout: stdout.join(""), stderr: stderr.join("") };
    } finally {
        stdoutSpy.mockRestore();
        stderrSpy.mockRestore();
    }
}

describe("version", () => {
    test("uses a stable X.Y.Z version in package.json", () => {
        expect(packageJson.version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    });

    test.each(["--version", "-v", "version"])("prints the version for %s without credentials", async (form) => {
        const result = await runCli([form], {});
        expect(result.status).toBe(0);
        expect(result.stdout).toBe(`proval ${packageJson.version}\n`);
        expect(result.stderr).toBe("");
    });

    test.each(["--json", "--agent"])("prints a version object in %s mode for every version form", async (mode) => {
        for (const form of ["--version", "-v", "version"]) {
            const result = await runCli([form, mode], {});
            expect(result.status).toBe(0);
            expect(JSON.parse(result.stdout)).toEqual({ name: "proval", version: packageJson.version });
            expect(result.stdout.trim()).toBe(JSON.stringify({ name: "proval", version: packageJson.version }));
            expect(result.stderr).toBe("");
        }
    });

    test("wins over help and missing credentials", async () => {
        const result = await runCli(["--help", "--version"], { XDG_CONFIG_HOME: "/nonexistent/proval-config" });
        expect(result.status).toBe(0);
        expect(result.stdout).toBe(`proval ${packageJson.version}\n`);
        expect(result.stderr).toBe("");
    });
});

describe("usage error", () => {
    test("exits 2 on stderr when a flag is missing its value", async () => {
        const result = await runCli(["activity", "list", "--repo", "--json"]);
        expect(result.status).toBe(2);
        expect(result.stdout).toBe("");
        expect(result.stderr).toContain("--repo needs a value");
    });
});

describe("shared helpers", () => {
    test.each(["7", "42"])("accepts positive integer id %p", (raw) => {
        expect(parsePositiveInteger(raw)).toBe(Number(raw));
    });

    test.each(["7abc", "0", "-1", "1.5", "", "abc"])("rejects invalid id %p", (raw) => {
        expect(() => parsePositiveInteger(raw)).toThrow(UsageError);
    });

    test("requires --yes for confirmation", () => {
        expect(() => requireConfirmation({})).toThrow(UsageError);
        expect(() => requireConfirmation({ yes: true })).not.toThrow();
    });

    test("shows the custom confirmation message", () => {
        expect(() => requireConfirmation({}, "delete repository 7")).toThrow("delete repository 7");
    });

    test("rejects conflicting or missing secret sources", async () => {
        await expect(readSecret({ "secret-stdin": true, "secret-file": "/tmp/secret" })).rejects.toThrow(UsageError);
        await expect(readSecret({})).rejects.toThrow(UsageError);
        await expect(readSecret({ "secret-file": true })).rejects.toThrow(UsageError);
    });

    test("reports an unreadable secret file as a usage error", async () => {
        const error = await readSecret({ "secret-file": "/nonexistent/proval-secret" }).catch(
            (cause: unknown) => cause,
        );
        expect(error).toBeInstanceOf(UsageError);
        expect((error as Error).message).toContain("ENOENT");
    });

    test("reads a secret from a file and strips one trailing newline", async () => {
        const directory = await mkdtemp(join(tmpdir(), "proval-cli-secret-"));
        try {
            const path = join(directory, "secret.txt");
            await writeFile(path, "pvl_secret_value\n", "utf8");
            expect(await readSecret({ "secret-file": path })).toBe("pvl_secret_value");

            await writeFile(path, "", "utf8");
            await expect(readSecret({ "secret-file": path })).rejects.toThrow(UsageError);

            await writeFile(path, "\n", "utf8");
            await expect(readSecret({ "secret-file": path })).rejects.toThrow(UsageError);
        } finally {
            await rm(directory, { recursive: true, force: true });
        }
    });
});

describe("help text", () => {
    function lineFor(command: string): string {
        return HELP_TEXT.split("\n").find((line) => line.includes(command)) ?? "";
    }

    test.each([
        ["proval repo set", "repository:read", "repository:write"],
        ["proval activity cancel", "activity:read", "activity:write"],
        ["proval access set", "access:read", "access:write"],
        ["proval access auto-create enable", "access:read", "access:write"],
        ["proval access auto-create disable", "access:read", "access:write"],
    ] as const)("%s lists both required scopes", (command, readScope, writeScope) => {
        const line = lineFor(command);
        expect(line).toContain(readScope);
        expect(line).toContain(writeScope);
    });

    test("documents --config-file for access auto-create", () => {
        expect(lineFor("proval access auto-create enable")).toContain("--config-file");
    });
});
