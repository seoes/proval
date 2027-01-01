import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const isWindows = process.platform === "win32";
const bashTest = test.skipIf(isWindows);

const installScriptPath = join(import.meta.dir, "../../web/static/cli/install.sh");
const installPs1Path = join(import.meta.dir, "../../web/static/cli/install.ps1");
const headersPath = join(import.meta.dir, "../../web/static/_headers");

interface ProcessResult {
    exitCode: number;
    stdout: string;
    stderr: string;
}

async function runProcess(
    command: string[],
    options: { env: Record<string, string>; stdin?: string },
): Promise<ProcessResult> {
    const process = Bun.spawn(command, {
        env: options.env,
        stdout: "pipe",
        stderr: "pipe",
        stdin: options.stdin === undefined ? "ignore" : "pipe",
    });
    const stdinStream = process.stdin;
    if (options.stdin !== undefined && stdinStream) {
        stdinStream.write(options.stdin);
        stdinStream.end();
    }
    const [stdout, stderr, exitCode] = await Promise.all([
        new Response(process.stdout).text(),
        new Response(process.stderr).text(),
        process.exited,
    ]);
    return { exitCode, stdout, stderr };
}

function makeEnv(overrides: Record<string, string | undefined> = {}): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) {
        if (value === undefined) continue;
        if (key.startsWith("PROVAL_") || key === "XDG_BIN_HOME") continue;
        env[key] = value;
    }
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) {
            delete env[key];
        } else {
            env[key] = value;
        }
    }
    return env;
}

interface Fixture {
    directory: string;
    homeDir: string;
    installDir: string;
    tmpDir: string;
}

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), "proval-cli-install-test-"));
    try {
        const homeDir = join(directory, "home");
        const installDir = join(directory, "bin");
        const tmpDir = join(directory, "tmp");
        await mkdir(homeDir, { recursive: true });
        await mkdir(tmpDir, { recursive: true });
        await run({ directory, homeDir, installDir, tmpDir });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}

function installEnv(fixture: Fixture, overrides: Record<string, string | undefined> = {}): Record<string, string> {
    return makeEnv({
        HOME: fixture.homeDir,
        TMPDIR: fixture.tmpDir,
        PROVAL_INSTALL_DIR: fixture.installDir,
        ...overrides,
    });
}

async function writeExecutable(path: string, content: string): Promise<void> {
    await writeFile(path, content, "utf8");
    await chmod(path, 0o755);
}

async function createFakeBin(directory: string, commandMap: Record<string, string>): Promise<string> {
    const binDir = join(directory, "fake-bin");
    await mkdir(binDir, { recursive: true });
    for (const [name, content] of Object.entries(commandMap)) {
        await writeExecutable(join(binDir, name), content);
    }
    return binDir;
}

function pathWithFakeBin(binDir: string): string {
    return `${binDir}:${process.env.PATH ?? ""}`;
}

function fakeUnameScript(osName: string, archName: string): string {
    return (
        [
            "#!/usr/bin/env bash",
            'if [ "${1:-}" = "-s" ]; then',
            `    printf '%s\\n' '${osName}'`,
            'elif [ "${1:-}" = "-m" ]; then',
            `    printf '%s\\n' '${archName}'`,
            "else",
            "    exit 1",
            "fi",
        ].join("\n") + "\n"
    );
}

function fakeValueScript(value: string): string {
    return ["#!/usr/bin/env bash", `printf '%s\\n' '${value}'`].join("\n") + "\n";
}

function fakeSudoScript(): string {
    return (
        [
            "#!/usr/bin/env bash",
            'if [ -n "${SUDO_MARKER_PATH:-}" ]; then',
            '    printf \'%s\\n\' "$*" >> "$SUDO_MARKER_PATH"',
            "fi",
            "exit 99",
        ].join("\n") + "\n"
    );
}

function fakeSleepScript(): string {
    return (
        [
            "#!/usr/bin/env bash",
            'if [ -n "${SLEEP_LOG_PATH:-}" ]; then',
            '    printf \'%s\\n\' "$*" >> "$SLEEP_LOG_PATH"',
            "fi",
            "exit 0",
        ].join("\n") + "\n"
    );
}

interface BuiltArchive {
    bytes: Uint8Array;
    sha256: string;
}

async function buildArchive(workDirectory: string, version: string): Promise<BuiltArchive> {
    const sourceDir = await mkdtemp(join(workDirectory, "archive-"));
    const binaryPath = join(sourceDir, "proval");
    await writeExecutable(
        binaryPath,
        [
            "#!/usr/bin/env bash",
            'if [ "${1:-}" = "--version" ]; then',
            `    printf 'proval ${version}\\n'`,
            "    exit 0",
            "fi",
            "exit 1",
        ].join("\n") + "\n",
    );
    await writeFile(join(sourceDir, "LICENSE"), "test license\n", "utf8");
    const archivePath = join(sourceDir, "archive.tar.gz");
    const tarResult = Bun.spawnSync(["tar", "-czf", archivePath, "-C", sourceDir, "proval", "LICENSE"]);
    if (tarResult.exitCode !== 0) {
        throw new Error(`tar failed: ${new TextDecoder().decode(tarResult.stderr)}`);
    }
    const bytes = new Uint8Array(await Bun.file(archivePath).arrayBuffer());
    return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function hostTarget(): string {
    if (process.platform === "linux") {
        return process.arch === "arm64" ? "linux-arm64" : "linux-x64";
    }
    return "darwin-arm64";
}

function assetNameFor(version: string, target = hostTarget()): string {
    return `proval-cli-${version}-${target}.tar.gz`;
}

function releaseRouteMap(
    version: string,
    archive: BuiltArchive,
    target = hostTarget(),
): Record<string, ReleaseResponse> {
    const assetName = assetNameFor(version, target);
    return {
        [`/cli-${version}/${assetName}`]: { body: archive.bytes },
        [`/cli-${version}/SHA256SUMS`]: {
            body: `${archive.sha256}  ${assetName}\n0000000000000000000000000000000000000000000000000000000000000000  proval-cli-${version}-other.tar.gz\n`,
        },
    };
}

interface ReleaseResponse {
    status?: number;
    body?: string | Uint8Array;
    location?: string;
}

interface ReleaseServer {
    baseUrl: string;
    requestPathList: string[];
    stop: () => void;
}

function startServer(handler: (path: string, search: string) => ReleaseResponse): ReleaseServer {
    const requestPathList: string[] = [];
    const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch(request) {
            const url = new URL(request.url);
            requestPathList.push(url.pathname);
            const result = handler(url.pathname, url.search);
            if (result.location !== undefined) {
                return Response.redirect(result.location, 302);
            }
            if (result.body === undefined) {
                return new Response("not found", { status: result.status ?? 404 });
            }
            return new Response(result.body as unknown as BodyInit, { status: result.status ?? 200 });
        },
    });
    return {
        baseUrl: `http://127.0.0.1:${server.port}`,
        requestPathList,
        stop: () => {
            void server.stop(true);
        },
    };
}

async function withReleaseServer<T>(
    handler: (path: string, search: string) => ReleaseResponse,
    run: (server: ReleaseServer) => Promise<T>,
): Promise<T> {
    const server = startServer(handler);
    try {
        return await run(server);
    } finally {
        server.stop();
    }
}

async function runInstall(args: string[], env: Record<string, string>): Promise<ProcessResult> {
    return runProcess(["bash", installScriptPath, ...args], { env });
}

async function readInstalledVersion(installPath: string): Promise<string> {
    const result = await runProcess([installPath, "--version"], { env: makeEnv() });
    if (result.exitCode !== 0) {
        throw new Error(`installed binary failed: ${result.stderr}`);
    }
    return result.stdout.trim();
}

describe("install.sh", () => {
    bashTest("installs the latest version from the pointer and cleans up temporary files", async () => {
        await withFixture(async (fixture) => {
            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.1.0", archive, target);
            await withReleaseServer(
                (path) => {
                    if (path === "/cli-latest/latest.txt") return { body: "0.1.0\n" };
                    return routeMap[path] ?? {};
                },
                async (server) => {
                    const result = await runInstall([], installEnv(fixture, { PROVAL_CLI_BASE_URL: server.baseUrl }));
                    expect(result.exitCode).toBe(0);
                    expect(result.stdout).toContain("Installed proval 0.1.0");
                    expect(result.stdout).toContain("export PATH=");
                    expect(server.requestPathList).toEqual([
                        "/cli-latest/latest.txt",
                        `/cli-0.1.0/${assetNameFor("0.1.0", target)}`,
                        "/cli-0.1.0/SHA256SUMS",
                    ]);
                },
            );
            const installPath = join(fixture.installDir, "proval");
            expect(await readInstalledVersion(installPath)).toBe("proval 0.1.0");
            expect(await readdir(fixture.tmpDir)).toEqual([]);
        });
    });

    bashTest("installs a pinned version without consulting the latest pointer", async () => {
        await withFixture(async (fixture) => {
            const archive = await buildArchive(fixture.directory, "0.2.0");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.2.0", archive, target);
            await withReleaseServer(
                (path) => routeMap[path] ?? {},
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.2.0",
                        }),
                    );
                    expect(result.exitCode).toBe(0);
                    expect(server.requestPathList).not.toContain("/cli-latest/latest.txt");
                },
            );
            expect(await readInstalledVersion(join(fixture.installDir, "proval"))).toBe("proval 0.2.0");
        });
    });

    bashTest("installs into a path with spaces and replaces an older binary", async () => {
        await withFixture(async (fixture) => {
            const installDir = join(fixture.directory, "install dir with spaces");
            const tmpDir = join(fixture.directory, "tmp dir with spaces");
            await mkdir(installDir, { recursive: true });
            await mkdir(tmpDir, { recursive: true });
            const installPath = join(installDir, "proval");
            await writeExecutable(installPath, '#!/usr/bin/env bash\nprintf "proval 0.0.1\\n"\n');

            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.1.0", archive, target);
            await withReleaseServer(
                (path) => routeMap[path] ?? {},
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.1.0",
                            PROVAL_INSTALL_DIR: installDir,
                            TMPDIR: tmpDir,
                        }),
                    );
                    expect(result.exitCode).toBe(0);
                },
            );
            expect(await readInstalledVersion(installPath)).toBe("proval 0.1.0");
            expect(await readdir(installDir)).toEqual(["proval"]);
            expect(await readdir(tmpDir)).toEqual([]);
        });
    });

    bashTest("uses the XDG_BIN_HOME and HOME fallback install locations", async () => {
        await withFixture(async (fixture) => {
            const xdgBin = join(fixture.directory, "xdg-bin");
            const xdgResult = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PROVAL_CLI_VERSION: "0.1.0",
                    PROVAL_INSTALL_DIR: undefined,
                    XDG_BIN_HOME: xdgBin,
                }),
            );
            expect(xdgResult.exitCode).toBe(0);
            expect(xdgResult.stdout).toContain(join(xdgBin, "proval"));

            const homeResult = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PROVAL_CLI_VERSION: "0.1.0",
                    PROVAL_INSTALL_DIR: undefined,
                    XDG_BIN_HOME: undefined,
                }),
            );
            expect(homeResult.exitCode).toBe(0);
            expect(homeResult.stdout).toContain(join(fixture.homeDir, ".local", "bin", "proval"));
        });
    });

    bashTest("preserves the existing binary on a checksum mismatch", async () => {
        await withFixture(async (fixture) => {
            await mkdir(fixture.installDir, { recursive: true });
            const installPath = join(fixture.installDir, "proval");
            await writeFile(installPath, "old-binary", "utf8");

            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const assetName = assetNameFor("0.1.0", target);
            await withReleaseServer(
                (path) => {
                    if (path === `/cli-0.1.0/${assetName}`) return { body: archive.bytes };
                    if (path === "/cli-0.1.0/SHA256SUMS") {
                        return { body: `${"0".repeat(64)}  ${assetName}\n` };
                    }
                    return {};
                },
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.1.0",
                        }),
                    );
                    expect(result.exitCode).not.toBe(0);
                    expect(result.stderr).toContain("checksum mismatch");
                },
            );
            expect(await readFile(installPath, "utf8")).toBe("old-binary");
            expect(await readdir(fixture.installDir)).toEqual(["proval"]);
            expect(await readdir(fixture.tmpDir)).toEqual([]);
        });
    });

    bashTest("fails when SHA256SUMS has a missing or duplicate asset entry", async () => {
        await withFixture(async (fixture) => {
            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const assetName = assetNameFor("0.1.0", target);
            const assetPath = `/cli-0.1.0/${assetName}`;
            const sumsPath = "/cli-0.1.0/SHA256SUMS";

            for (const [sumsBody, expectedError] of [
                [`${archive.sha256}  another-file.tar.gz\n`, "no entry"],
                [`${archive.sha256}  ${assetName}\n${archive.sha256}  ${assetName}\n`, "more than one entry"],
            ] as const) {
                await mkdir(fixture.installDir, { recursive: true });
                const installPath = join(fixture.installDir, "proval");
                await writeFile(installPath, "old-binary", "utf8");
                await withReleaseServer(
                    (path) => {
                        if (path === assetPath) return { body: archive.bytes };
                        if (path === sumsPath) return { body: sumsBody };
                        return {};
                    },
                    async (server) => {
                        const result = await runInstall(
                            [],
                            installEnv(fixture, {
                                PROVAL_CLI_BASE_URL: server.baseUrl,
                                PROVAL_CLI_VERSION: "0.1.0",
                            }),
                        );
                        expect(result.exitCode).not.toBe(0);
                        expect(result.stderr).toContain(expectedError);
                    },
                );
                expect(await readFile(installPath, "utf8")).toBe("old-binary");
            }
        });
    });

    bashTest("preserves the existing binary when the asset download returns 404", async () => {
        await withFixture(async (fixture) => {
            await mkdir(fixture.installDir, { recursive: true });
            const installPath = join(fixture.installDir, "proval");
            await writeFile(installPath, "old-binary", "utf8");
            await withReleaseServer(
                () => ({ status: 404 }),
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.1.0",
                        }),
                    );
                    expect(result.exitCode).not.toBe(0);
                },
            );
            expect(await readFile(installPath, "utf8")).toBe("old-binary");
        });
    });

    bashTest("refuses a redirect to plain HTTP", async () => {
        await withFixture(async (fixture) => {
            const routeMap = releaseRouteMap("0.1.0", await buildArchive(fixture.directory, "0.1.0"));
            await withReleaseServer(
                (path) => routeMap[path] ?? {},
                async (target) => {
                    await withReleaseServer(
                        (path) => ({ location: `${target.baseUrl}${path}` }),
                        async (server) => {
                            const result = await runInstall(
                                [],
                                installEnv(fixture, {
                                    PROVAL_CLI_BASE_URL: server.baseUrl,
                                    PROVAL_CLI_VERSION: "0.1.0",
                                }),
                            );
                            expect(result.exitCode).not.toBe(0);
                            expect(result.stderr).toContain("failed to download");
                            expect(target.requestPathList).toEqual([]);
                        },
                    );
                },
            );
        });
    });

    bashTest("rejects invalid versions and retries the latest pointer up to three times", async () => {
        await withFixture(async (fixture) => {
            const sleepLogPath = join(fixture.directory, "sleep.log");
            const fakeBin = await createFakeBin(fixture.directory, { sleep: fakeSleepScript() });
            const retryEnv = {
                PATH: pathWithFakeBin(fakeBin),
                SLEEP_LOG_PATH: sleepLogPath,
            };
            const readSleepCallList = async () => {
                const raw = await readFile(sleepLogPath, "utf8");
                return raw.trim().length === 0 ? [] : raw.trim().split("\n");
            };

            const invalidPinned = await runInstall(
                ["--dry-run"],
                installEnv(fixture, { PROVAL_CLI_VERSION: "v0.1.0" }),
            );
            expect(invalidPinned.exitCode).not.toBe(0);
            expect(invalidPinned.stderr).toContain("X.Y.Z");
            expect(await Bun.file(join(fixture.installDir, "proval")).exists()).toBe(false);

            let attemptCount = 0;
            await withReleaseServer(
                (path) => {
                    if (path !== "/cli-latest/latest.txt") return {};
                    attemptCount++;
                    if (attemptCount < 3) return { body: "not-a-version\n" };
                    return { body: "0.1.0\n" };
                },
                async (server) => {
                    await writeFile(sleepLogPath, "", "utf8");
                    const result = await runInstall(
                        ["--dry-run"],
                        installEnv(fixture, { PROVAL_CLI_BASE_URL: server.baseUrl, ...retryEnv }),
                    );
                    expect(result.exitCode).toBe(0);
                    expect(attemptCount).toBe(3);
                    expect(result.stdout).toContain("version: 0.1.0");
                    expect(await readSleepCallList()).toEqual(["2", "2"]);
                },
            );

            let failingCount = 0;
            await withReleaseServer(
                (path) => {
                    if (path === "/cli-latest/latest.txt") {
                        failingCount++;
                        return { status: 404 };
                    }
                    return {};
                },
                async (server) => {
                    await writeFile(sleepLogPath, "", "utf8");
                    const result = await runInstall(
                        ["--dry-run"],
                        installEnv(fixture, { PROVAL_CLI_BASE_URL: server.baseUrl, ...retryEnv }),
                    );
                    expect(result.exitCode).not.toBe(0);
                    expect(failingCount).toBe(3);
                    expect(result.stderr).toContain("could not read a valid latest version");
                    expect(await readSleepCallList()).toEqual(["2", "2"]);
                },
            );
        });
    });

    bashTest("preserves the existing binary when the binary version does not match", async () => {
        await withFixture(async (fixture) => {
            await mkdir(fixture.installDir, { recursive: true });
            const installPath = join(fixture.installDir, "proval");
            await writeFile(installPath, "old-binary", "utf8");
            const archive = await buildArchive(fixture.directory, "9.9.9");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.1.0", archive, target);
            await withReleaseServer(
                (path) => routeMap[path] ?? {},
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.1.0",
                        }),
                    );
                    expect(result.exitCode).not.toBe(0);
                    expect(result.stderr).toContain("proval 9.9.9");
                },
            );
            expect(await readFile(installPath, "utf8")).toBe("old-binary");
            expect(await readdir(fixture.installDir)).toEqual(["proval"]);
        });
    });

    bashTest("accepts Rosetta as Apple Silicon and rejects Intel Macs", async () => {
        await withFixture(async (fixture) => {
            const rosettaBin = await createFakeBin(fixture.directory, {
                uname: fakeUnameScript("Darwin", "x86_64"),
                sysctl: fakeValueScript("1"),
            });
            const rosetta = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(rosettaBin),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(rosetta.exitCode).toBe(0);
            expect(rosetta.stdout).toContain("proval-cli-0.1.0-darwin-arm64.tar.gz");

            const intelDirectory = join(fixture.directory, "intel");
            await mkdir(intelDirectory, { recursive: true });
            const intelBin = await createFakeBin(intelDirectory, {
                uname: fakeUnameScript("Darwin", "x86_64"),
                sysctl: fakeValueScript("0"),
            });
            const intel = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(intelBin),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(intel.exitCode).not.toBe(0);
            expect(intel.stderr).toContain("Intel");
        });
    });

    bashTest("rejects Linux musl, Git Bash, and unsupported CPUs", async () => {
        await withFixture(async (fixture) => {
            const muslBin = await createFakeBin(fixture.directory, {
                uname: fakeUnameScript("Linux", "x86_64"),
                // The real musl ldd prints its banner and exits 1. ls fails so only the ldd check can reject.
                ldd: `${fakeValueScript("musl libc (x86_64)")}exit 1\n`,
                ls: "#!/usr/bin/env bash\nexit 1\n",
            });
            const musl = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(muslBin),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(musl.exitCode).not.toBe(0);
            expect(musl.stderr).toContain("musl");

            const gitBashDir = join(fixture.directory, "git-bash");
            await mkdir(gitBashDir, { recursive: true });
            const gitBashBin = await createFakeBin(gitBashDir, {
                uname: fakeUnameScript("MINGW64_NT-10.0", "x86_64"),
            });
            const gitBash = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(gitBashBin),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(gitBash.exitCode).not.toBe(0);
            expect(`${gitBash.stdout}${gitBash.stderr}`).toContain("irm https://proval.app/cli/install.ps1 | iex");

            const unsupportedDir = join(fixture.directory, "unsupported");
            await mkdir(unsupportedDir, { recursive: true });
            const unsupportedBin = await createFakeBin(unsupportedDir, {
                uname: fakeUnameScript("Linux", "riscv64"),
            });
            const unsupported = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(unsupportedBin),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(unsupported.exitCode).not.toBe(0);
            expect(unsupported.stderr).toContain("unsupported Linux CPU");
        });
    });

    bashTest("accepts glibc Linux that also has the musl loader installed", async () => {
        await withFixture(async (fixture) => {
            const binDir = await createFakeBin(fixture.directory, {
                uname: fakeUnameScript("Linux", "x86_64"),
                ldd: fakeValueScript("ldd (GNU libc) 2.41"),
                ls: fakeValueScript("/lib/ld-musl-x86_64.so.1"),
            });
            const result = await runInstall(
                ["--dry-run"],
                installEnv(fixture, {
                    PATH: pathWithFakeBin(binDir),
                    PROVAL_CLI_VERSION: "0.1.0",
                }),
            );
            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain("linux-x64");
        });
    });

    bashTest("dry-run prints version, asset URL, and install path without creating files", async () => {
        await withFixture(async (fixture) => {
            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.1.0", archive, target);
            await withReleaseServer(
                (path) => {
                    if (path === "/cli-latest/latest.txt") return { body: "0.1.0\n" };
                    return routeMap[path] ?? {};
                },
                async (server) => {
                    const scriptContent = await readFile(installScriptPath, "utf8");
                    const result = await runProcess(["bash", "-s", "--", "--dry-run"], {
                        env: installEnv(fixture, { PROVAL_CLI_BASE_URL: server.baseUrl }),
                        stdin: scriptContent,
                    });
                    expect(result.exitCode).toBe(0);
                    expect(result.stdout).toContain("version: 0.1.0");
                    expect(result.stdout).toContain(`${server.baseUrl}/cli-0.1.0/${assetNameFor("0.1.0", target)}`);
                    expect(result.stdout).toContain(join(fixture.installDir, "proval"));
                    expect(server.requestPathList).toEqual(["/cli-latest/latest.txt"]);
                },
            );
            expect(await Bun.file(join(fixture.installDir, "proval")).exists()).toBe(false);
            expect(await Bun.file(fixture.installDir).exists()).toBe(false);
            expect(await readdir(fixture.tmpDir)).toEqual([]);
        });
    });

    bashTest("prints PATH guidance without touching shell rc files or calling sudo", async () => {
        await withFixture(async (fixture) => {
            const bashrcPath = join(fixture.homeDir, ".bashrc");
            const zshrcPath = join(fixture.homeDir, ".zshrc");
            const profilePath = join(fixture.homeDir, ".profile");
            await writeFile(bashrcPath, "# sentinel bashrc\n", "utf8");
            await writeFile(zshrcPath, "# sentinel zshrc\n", "utf8");
            await writeFile(profilePath, "# sentinel profile\n", "utf8");
            const markerPath = join(fixture.directory, "sudo-called.txt");
            const fakeBin = await createFakeBin(fixture.directory, { sudo: fakeSudoScript() });
            const archive = await buildArchive(fixture.directory, "0.1.0");
            const target = hostTarget();
            const routeMap = releaseRouteMap("0.1.0", archive, target);
            await withReleaseServer(
                (path) => routeMap[path] ?? {},
                async (server) => {
                    const result = await runInstall(
                        [],
                        installEnv(fixture, {
                            PATH: pathWithFakeBin(fakeBin),
                            PROVAL_CLI_BASE_URL: server.baseUrl,
                            PROVAL_CLI_VERSION: "0.1.0",
                            SUDO_MARKER_PATH: markerPath,
                        }),
                    );
                    expect(result.exitCode).toBe(0);
                    expect(result.stdout).toContain("export PATH=");
                },
            );
            expect(await readFile(bashrcPath, "utf8")).toBe("# sentinel bashrc\n");
            expect(await readFile(zshrcPath, "utf8")).toBe("# sentinel zshrc\n");
            expect(await readFile(profilePath, "utf8")).toBe("# sentinel profile\n");
            expect(await Bun.file(markerPath).exists()).toBe(false);
            expect(await readInstalledVersion(join(fixture.installDir, "proval"))).toBe("proval 0.1.0");
        });
    });

    bashTest("a truncated script installs nothing", async () => {
        await withFixture(async (fixture) => {
            const scriptContent = await readFile(installScriptPath, "utf8");
            const lineList = scriptContent.trimEnd().split("\n");
            expect(lineList[lineList.length - 1]).toBe('main "$@"');

            const truncatedPath = join(fixture.directory, "truncated-install.sh");
            await writeFile(truncatedPath, lineList.slice(0, -1).join("\n") + "\n", "utf8");
            const withoutMain = await runProcess(["bash", truncatedPath], {
                env: installEnv(fixture, { PROVAL_CLI_VERSION: "0.1.0" }),
            });
            expect(withoutMain.exitCode).toBe(0);
            expect(await Bun.file(join(fixture.installDir, "proval")).exists()).toBe(false);

            const cutPath = join(fixture.directory, "cut-install.sh");
            await writeFile(cutPath, scriptContent.slice(0, Math.floor(scriptContent.length / 2)), "utf8");
            await runProcess(["bash", cutPath], {
                env: installEnv(fixture, { PROVAL_CLI_VERSION: "0.1.0" }),
            });
            expect(await Bun.file(join(fixture.installDir, "proval")).exists()).toBe(false);
        });
    });

    bashTest("prints help without installing", async () => {
        await withFixture(async (fixture) => {
            const result = await runInstall(["--help"], installEnv(fixture));
            expect(result.exitCode).toBe(0);
            expect(result.stdout).toContain("--dry-run");
            expect(await Bun.file(join(fixture.installDir, "proval")).exists()).toBe(false);
        });
    });
});

describe("install assets", () => {
    test("install.ps1 is ASCII, wrapped in a function, and uses throw for errors", async () => {
        const content = await readFile(installPs1Path, "utf8");
        expect(Array.from(content).every((character) => character.charCodeAt(0) <= 0x7f)).toBe(true);
        expect(content).toContain("function Install-Proval");
        const lineList = content.trimEnd().split(/\r?\n/);
        expect(lineList[lineList.length - 1]).toBe("Install-Proval");
        expect(content).not.toMatch(/\bexit\b/);
        expect(content).toContain("throw ");
        expect(content).toContain("PROCESSOR_ARCHITEW6432");
        expect(content).toContain("ARM64");
        expect(content).toContain("Get-FileHash");
        expect(content).toContain("PROVAL_CLI_DRY_RUN");
        expect(content).toContain("Tls12");
        expect(content).toContain("LOCALAPPDATA");
        expect(content).toContain("PROVAL_CLI_VERSION");
        expect(content).toContain("PROVAL_CLI_BASE_URL");
        expect(content).toContain("PROVAL_INSTALL_DIR");
        expect(content).toContain('[Environment]::GetEnvironmentVariable("Path", "User")');
    });

    test("install.sh keeps its main call last and does not call sudo", async () => {
        const content = await readFile(installScriptPath, "utf8");
        const lineList = content.trimEnd().split("\n");
        expect(lineList[lineList.length - 1]).toBe('main "$@"');
        expect(content).not.toMatch(/\bsudo\b/);
    });

    test("_headers serves both scripts as UTF-8 text with cache and nosniff headers", async () => {
        const content = await readFile(headersPath, "utf8");
        for (const path of ["/cli/install.sh", "/cli/install.ps1"]) {
            expect(content).toContain(path);
        }
        expect(content.match(/Content-Type: text\/plain; charset=utf-8/g)?.length).toBe(2);
        expect(content.match(/Cache-Control: public, max-age=300/g)?.length).toBe(2);
        expect(content.match(/X-Content-Type-Options: nosniff/g)?.length).toBe(2);
    });
});
