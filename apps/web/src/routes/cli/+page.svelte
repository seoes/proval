<script lang="ts">
    import { onDestroy, onMount, tick } from "svelte";
    import Breadcrumb from "../../lib/components/Breadcrumb.svelte";
    import Button from "../../lib/components/Button.svelte";
    import ButtonLink from "../../lib/components/ButtonLink.svelte";
    import Container from "../../lib/components/Container.svelte";
    import Eyebrow from "../../lib/components/Eyebrow.svelte";
    import SeoHead from "../../lib/components/SeoHead.svelte";
    import {
        CLI_DOCS_PATH,
        CLI_INSTALL_COMMAND_UNIX,
        CLI_INSTALL_COMMAND_WINDOWS,
        CLI_INSTALL_PS1_URL,
        CLI_INSTALL_SH_URL,
        CLI_PINNED_INSTALL_COMMAND_UNIX,
        CLI_PINNED_INSTALL_COMMAND_WINDOWS,
        CLI_RELEASES_URL,
        CLI_VERSION_EXAMPLE,
    } from "../../lib/constants";
    import { breadcrumbLd } from "../../lib/seo";

    type PlatformId = "linux" | "macos" | "windows";

    type Platform = {
        id: PlatformId;
        label: string;
        prompt: string;
        command: string;
        architecture: string;
        installPath: string;
        note: string;
    };

    const platformList: readonly Platform[] = [
        {
            id: "linux",
            label: "Linux",
            prompt: "$",
            command: CLI_INSTALL_COMMAND_UNIX,
            architecture: "x64 and arm64",
            installPath: "~/.local/bin/proval",
            note: "Requires glibc. musl is not supported.",
        },
        {
            id: "macos",
            label: "macOS",
            prompt: "$",
            command: CLI_INSTALL_COMMAND_UNIX,
            architecture: "Apple Silicon",
            installPath: "~/.local/bin/proval",
            note: "Intel Macs are not supported.",
        },
        {
            id: "windows",
            label: "Windows",
            prompt: "PS>",
            command: CLI_INSTALL_COMMAND_WINDOWS,
            architecture: "x64",
            installPath: "%LOCALAPPDATA%\\Programs\\proval\\proval.exe",
            note: "No administrator rights needed.",
        },
    ];

    const commandAreaList = [
        {
            title: "Repositories",
            body: "List, add, update, or remove repositories and webhook credentials.",
            commandList: ["proval repo list", "proval repo add", "proval repo set", "proval repo delete --yes"],
        },
        {
            title: "Activity",
            body: "Inspect runs, stream logs, read artifacts, retry, or cancel.",
            commandList: [
                "proval activity list",
                "proval activity summary",
                "proval activity log --follow",
                "proval activity retry",
                "proval activity cancel",
            ],
        },
        {
            title: "Models",
            body: "Connect model providers, test models, and manage limits.",
            commandList: [
                "proval model list",
                "proval model add",
                "proval model check",
                "proval model reset-limit",
                "proval model delete --yes",
            ],
        },
        {
            title: "Access",
            body: "Manage GitLab and Forgejo connections, tokens, and automatic repository creation.",
            commandList: [
                "proval access list",
                "proval access add",
                "proval access token",
                "proval access auto-create enable",
            ],
        },
        {
            title: "Settings",
            body: "Read instance settings and manage the instance prompt.",
            commandList: [
                "proval auth whoami",
                "proval settings get",
                "proval settings prompt set --file prompt.txt",
                "proval settings prompt clear --yes",
            ],
        },
        {
            title: "Secrets and output",
            body: "Read secrets from stdin or a file. Choose table, JSON, or NDJSON output for agents.",
            commandList: [
                "proval repo add --secret-file secret.txt",
                "proval model api-key --secret-stdin",
                "proval activity list --json",
                "proval activity log 7 --follow",
            ],
        },
    ];

    const description =
        "Install the Proval CLI on Linux, macOS, or Windows. Manage repositories, model providers, access, activity, and settings from your terminal.";

    const jsonLd = breadcrumbLd([
        { name: "Home", path: "/" },
        { name: "CLI", path: "/cli" },
    ]);

    let activePlatform = $state<PlatformId>("linux");
    let userPickedPlatform = $state(false);
    let copyStatus = $state<{ platformId: PlatformId; label: "Copied" | "Failed" } | null>(null);
    let copyTimer: ReturnType<typeof setTimeout> | undefined;

    function detectPlatform(): PlatformId | null {
        if (typeof navigator === "undefined") return null;
        const source = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`.toLowerCase();
        if (source.includes("win")) return "windows";
        if (source.includes("mac")) return "macos";
        if (source.includes("linux") || source.includes("x11")) return "linux";
        return null;
    }

    function selectPlatform(id: PlatformId) {
        userPickedPlatform = true;
        activePlatform = id;
    }

    function handleTabKeydown(event: KeyboardEvent) {
        const currentIndex = platformList.findIndex((platform) => platform.id === activePlatform);
        if (currentIndex < 0) return;

        let nextIndex = currentIndex;
        if (event.key === "ArrowRight") {
            nextIndex = (currentIndex + 1) % platformList.length;
        } else if (event.key === "ArrowLeft") {
            nextIndex = (currentIndex - 1 + platformList.length) % platformList.length;
        } else if (event.key === "Home") {
            nextIndex = 0;
        } else if (event.key === "End") {
            nextIndex = platformList.length - 1;
        } else {
            return;
        }

        event.preventDefault();
        const nextPlatform = platformList[nextIndex];
        selectPlatform(nextPlatform.id);
        void tick().then(() => document.getElementById(`cli-tab-${nextPlatform.id}`)?.focus());
    }

    async function copyCommand(platformId: PlatformId, command: string) {
        try {
            await navigator.clipboard.writeText(command);
            copyStatus = { platformId, label: "Copied" };
        } catch {
            copyStatus = { platformId, label: "Failed" };
        }
        if (copyTimer) clearTimeout(copyTimer);
        copyTimer = setTimeout(() => (copyStatus = null), 2000);
    }

    onMount(() => {
        if (userPickedPlatform) return;
        const detected = detectPlatform();
        if (detected) activePlatform = detected;
    });

    onDestroy(() => {
        if (copyTimer) clearTimeout(copyTimer);
    });
</script>

<SeoHead
    title="Proval CLI for Linux, macOS, and Windows | Proval"
    {description}
    path="/cli"
    ogImagePath="/og-cli.png"
    ogImageAlt="Proval CLI install commands for Linux, macOS, and Windows"
    {jsonLd} />

<section
    class="relative -mt-15 overflow-hidden bg-linear-to-br from-(--primary) to-(--primary-text) text-white"
    aria-labelledby="cli-hero-heading">
    <div
        class="pointer-events-none absolute -top-40 -left-40 size-[36rem] rounded-full bg-white/15 blur-3xl"
        aria-hidden="true">
    </div>
    <Container
        wide
        class="relative grid items-center gap-14 pt-32 pb-20 md:pt-40 md:pb-28 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-12">
        <div>
            <Eyebrow class="text-white/70">Command line</Eyebrow>
            <h1 id="cli-hero-heading" class="mt-5 text-4xl leading-[1.05] font-semibold tracking-[-0.05em] md:text-6xl">
                Proval from your terminal
            </h1>
            <p class="mt-6 max-w-xl text-base leading-7 text-white/80 md:text-lg md:leading-8">
                Install one binary and manage repositories, model providers, access, activity, and settings from your
                shell.
            </p>
            <div class="mt-10 flex flex-wrap items-center gap-3">
                <a
                    href="#install"
                    class="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 font-display text-[15px] font-semibold text-(--primary-text) shadow-lg shadow-black/10 transition-colors hover:bg-(--primary-muted)">
                    Install the CLI
                    <span aria-hidden="true">↓</span>
                </a>
                <a
                    href={CLI_DOCS_PATH}
                    class="inline-flex h-12 items-center rounded-full border border-white/30 px-6 font-display text-[15px] font-medium text-white transition-colors hover:bg-white/10">
                    Read the CLI docs
                </a>
            </div>
            <p class="mt-8 text-sm font-medium text-white/70">Linux, macOS, and Windows</p>
        </div>

        <div class="relative" aria-hidden="true">
            <div class="pointer-events-none absolute -top-12 -right-8 size-52 rounded-full bg-white/10 blur-3xl"></div>
            <div class="relative overflow-hidden rounded-2xl bg-neutral-950/45 shadow-2xl ring-1 ring-white/20">
                <div class="flex items-center gap-2 border-b border-white/10 px-4 py-3">
                    <span class="size-2.5 rounded-full bg-white/20"></span>
                    <span class="size-2.5 rounded-full bg-white/20"></span>
                    <span class="size-2.5 rounded-full bg-white/20"></span>
                    <span class="ml-2 font-mono text-xs text-white/50">Terminal</span>
                </div>
                <div class="space-y-2 px-4 py-5 font-mono text-[12px] leading-6 text-white/85 sm:text-[13px]">
                    <p class="break-all">
                        <span class="text-white/40">$</span>
                        {CLI_INSTALL_COMMAND_UNIX}
                    </p>
                    <p class="text-white/55">
                        Installed proval {CLI_VERSION_EXAMPLE} to ~/.local/bin/proval
                    </p>
                    <p>
                        <span class="text-white/40">$</span>
                        proval --version
                    </p>
                    <p class="text-white/55">proval {CLI_VERSION_EXAMPLE}</p>
                    <p>
                        <span class="text-white/40">$</span>
                        proval repo list
                    </p>
                </div>
            </div>
        </div>
    </Container>
</section>

<section id="install" class="scroll-mt-24 py-20 md:py-28" aria-labelledby="install-heading">
    <Container wide>
        <Breadcrumb items={[{ name: "Home", href: "/" }, { name: "CLI" }]} />

        <div class="mt-8 max-w-2xl">
            <Eyebrow>Install</Eyebrow>
            <h2
                id="install-heading"
                class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                One command for your platform.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                The installer downloads the release archive, verifies SHA256SUMS, and writes proval to your user
                executable directory. It never calls sudo or edits your shell profile.
            </p>
        </div>

        <div class="mt-10 rounded-3xl bg-neutral-50 p-2 ring-1 ring-neutral-200/80 md:p-3">
            <div class="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-neutral-200/60 md:p-6">
                <div class="flex flex-wrap items-center justify-between gap-4">
                    <div
                        role="tablist"
                        aria-label="Choose your platform"
                        aria-orientation="horizontal"
                        tabindex="-1"
                        class="inline-flex rounded-full bg-neutral-100 p-1"
                        onkeydown={handleTabKeydown}>
                        {#each platformList as platform (platform.id)}
                            <Button
                                variant="segment"
                                role="tab"
                                id={`cli-tab-${platform.id}`}
                                aria-controls={`cli-panel-${platform.id}`}
                                aria-selected={activePlatform === platform.id}
                                pressed={activePlatform === platform.id}
                                tabindex={activePlatform === platform.id ? 0 : -1}
                                class="rounded-full"
                                onclick={() => selectPlatform(platform.id)}>
                                {platform.label}
                            </Button>
                        {/each}
                    </div>
                    <p class="text-sm text-neutral-500">Single binary. No runtime required.</p>
                </div>

                {#each platformList as platform (platform.id)}
                    <div
                        id={`cli-panel-${platform.id}`}
                        role="tabpanel"
                        aria-labelledby={`cli-tab-${platform.id}`}
                        hidden={activePlatform !== platform.id}
                        tabindex="0"
                        class="mt-6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
                        <div class="flex flex-wrap items-center justify-between gap-2">
                            <p class="font-display text-sm font-semibold text-neutral-900">{platform.label}</p>
                            <p class="font-mono text-xs text-neutral-500">Supports {platform.architecture}</p>
                        </div>
                        <div
                            class="mt-3 flex items-start gap-3 rounded-xl bg-neutral-50 p-4 font-mono text-[13px] leading-6 ring-1 ring-neutral-200/80">
                            <span class="shrink-0 text-neutral-400 select-none" aria-hidden="true">
                                {platform.prompt}
                            </span>
                            <code class="min-w-0 flex-1 break-all text-neutral-800">{platform.command}</code>
                            <Button
                                variant="ghost"
                                class="h-8 shrink-0 rounded-md px-2.5 font-mono text-xs text-neutral-500 hover:bg-white hover:text-neutral-900 hover:shadow-sm"
                                onclick={() => copyCommand(platform.id, platform.command)}>
                                {copyStatus?.platformId === platform.id ? copyStatus.label : "Copy"}
                                <span class="sr-only">install command for {platform.label}</span>
                            </Button>
                        </div>
                        <p class="mt-3 text-sm leading-6 text-neutral-500">
                            Installs to <code class="font-mono text-neutral-700">{platform.installPath}</code>
                            by default.
                            {platform.note} Set PROVAL_INSTALL_DIR to choose another directory.
                        </p>
                    </div>
                {/each}
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-20 md:py-28" aria-labelledby="commands-heading">
    <Container wide>
        <div class="max-w-2xl">
            <Eyebrow>Login</Eyebrow>
            <h2
                id="commands-heading"
                class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                Log in with an API token.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Create a token in the Proval dashboard under Settings. Then run auth login once or set PROVAL_API_URL
                and PROVAL_API_TOKEN for scripts and CI.
            </p>
        </div>

        <div class="mt-8 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
            <div class="rounded-2xl bg-neutral-950 p-5 shadow-sm ring-1 ring-neutral-900 md:p-6">
                <p class="font-mono text-xs text-neutral-400">Login example</p>
                <code
                    class="mt-3 block overflow-x-auto font-mono text-[13px] leading-6 whitespace-pre text-neutral-100">
                    proval auth login --url https://proval.example --token &lt;token&gt;
                </code>
            </div>
            <div class="rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-6">
                <p class="font-display text-sm font-semibold text-neutral-900">Environment variables</p>
                <p class="mt-2 text-sm leading-6 text-neutral-500">
                    Set both values to skip the config file in CI or in a container.
                </p>
                <div class="mt-4 space-y-1 font-mono text-[12px] leading-6 text-neutral-700">
                    <p>PROVAL_API_URL=https://proval.example</p>
                    <p>PROVAL_API_TOKEN=&lt;token&gt;</p>
                </div>
            </div>
        </div>

        <div class="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {#each commandAreaList as area (area.title)}
                <div class="flex flex-col rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80">
                    <h3 class="font-display text-base font-semibold text-neutral-900">{area.title}</h3>
                    <p class="mt-2 text-sm leading-6 text-neutral-500">{area.body}</p>
                    <ul class="mt-4 space-y-1.5 font-mono text-[12px] leading-5 text-neutral-700">
                        {#each area.commandList as command (command)}
                            <li class="break-all">{command}</li>
                        {/each}
                    </ul>
                </div>
            {/each}
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-20 md:py-28" aria-labelledby="verify-heading">
    <Container wide>
        <div class="max-w-2xl">
            <Eyebrow>Verify</Eyebrow>
            <h2
                id="verify-heading"
                class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                Pin a version and check the checksum.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Set PROVAL_CLI_VERSION to install a specific release. Every release publishes SHA256SUMS alongside the
                four archives.
            </p>
        </div>

        <div class="mt-10 grid gap-4 lg:grid-cols-2">
            <div class="rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-6">
                <p class="font-display text-sm font-semibold text-neutral-900">Linux and macOS</p>
                <pre
                    class="mt-3 overflow-x-auto rounded-xl bg-neutral-950 p-4 font-mono text-[12px] leading-6 text-neutral-100"><code>{CLI_PINNED_INSTALL_COMMAND_UNIX}</code></pre>
            </div>
            <div class="rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-6">
                <p class="font-display text-sm font-semibold text-neutral-900">Windows</p>
                <pre
                    class="mt-3 overflow-x-auto rounded-xl bg-neutral-950 p-4 font-mono text-[12px] leading-6 text-neutral-100"><code>{CLI_PINNED_INSTALL_COMMAND_WINDOWS}</code></pre>
            </div>
        </div>

        <div class="mt-4 rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-6">
            <p class="font-display text-sm font-semibold text-neutral-900">Verify a downloaded archive</p>
            <pre
                class="mt-3 overflow-x-auto rounded-xl bg-neutral-950 p-4 font-mono text-[12px] leading-6 text-neutral-100"><code>sha256sum proval-cli-{CLI_VERSION_EXAMPLE}-linux-x64.tar.gz
shasum -a 256 proval-cli-{CLI_VERSION_EXAMPLE}-linux-x64.tar.gz</code></pre>
            <p class="mt-4 max-w-3xl text-sm leading-6 text-neutral-500">
                Replace the file name with the archive you downloaded. Compare the printed hash with the matching line
                in SHA256SUMS. Run <code class="font-mono">sha256sum --check SHA256SUMS</code>
                or
                <code class="font-mono">shasum -a 256 -c SHA256SUMS</code>
                only when you downloaded all four archives and SHA256SUMS into one folder. The installer already verifies
                the checksum before it replaces your binary. The checksum catches a truncated download or a mismatched asset.
                It does not protect you if the GitHub account or the release itself is compromised.
            </p>
            <div class="mt-5 flex flex-wrap gap-x-5 gap-y-2">
                <ButtonLink href={CLI_INSTALL_SH_URL} external variant="primary">Read install.sh</ButtonLink>
                <ButtonLink href={CLI_INSTALL_PS1_URL} external variant="primary">Read install.ps1</ButtonLink>
                <ButtonLink href={CLI_RELEASES_URL} external variant="secondary">GitHub Releases</ButtonLink>
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-20 md:py-28" aria-labelledby="maintenance-heading">
    <Container wide>
        <div class="max-w-2xl">
            <Eyebrow>Maintenance</Eyebrow>
            <h2
                id="maintenance-heading"
                class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                Upgrade or remove the CLI.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Upgrades reuse the installer. Removal only deletes the binary unless you also choose to delete saved
                settings.
            </p>
        </div>

        <div class="mt-10 grid gap-4 md:grid-cols-2">
            <div class="rounded-2xl bg-neutral-50 p-6 ring-1 ring-neutral-200/80">
                <h3 class="font-display text-lg font-semibold text-neutral-900">Upgrade</h3>
                <p class="mt-3 text-sm leading-6 text-neutral-600">
                    Run the install command again. It downloads the latest release and replaces the binary in place. If
                    an install fails, the existing binary stays in place.
                </p>
                <p class="mt-3 text-sm leading-6 text-neutral-600">
                    Keep a fixed version by setting PROVAL_CLI_VERSION before you run the installer.
                </p>
            </div>
            <div class="rounded-2xl bg-neutral-50 p-6 ring-1 ring-neutral-200/80">
                <h3 class="font-display text-lg font-semibold text-neutral-900">Remove</h3>
                <p class="mt-3 text-sm leading-6 text-neutral-600">
                    Delete the proval binary. The usual locations are
                    <code class="font-mono text-neutral-800">~/.local/bin/proval</code>
                    on Linux and macOS and
                    <code class="font-mono text-neutral-800">%LOCALAPPDATA%\Programs\proval\proval.exe</code>
                    on Windows. If you chose another directory, delete proval from PROVAL_INSTALL_DIR.
                </p>
                <p class="mt-3 text-sm leading-6 text-neutral-600">
                    Settings and credentials live in <code class="font-mono text-neutral-800">~/.config/proval</code>
                    on every platform, including Windows. When XDG_CONFIG_HOME is set, Proval uses
                    <code class="font-mono text-neutral-800">$XDG_CONFIG_HOME/proval</code>
                    instead. Delete that folder only if you also want to remove saved credentials.
                </p>
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-20 md:py-28">
    <Container wide>
        <div
            class="flex flex-col gap-6 rounded-3xl bg-neutral-50 px-6 py-10 ring-1 ring-neutral-200/80 md:flex-row md:items-center md:justify-between md:px-10 md:py-12">
            <div class="max-w-xl">
                <Eyebrow>Reference</Eyebrow>
                <h2 class="mt-4 text-2xl leading-[1.15] font-semibold tracking-[-0.04em] text-neutral-800 md:text-3xl">
                    Every command, flag, and scope.
                </h2>
                <p class="mt-4 text-base leading-7 text-neutral-600">
                    The CLI guide covers installation, version pinning, token scopes, output modes, exit codes, and
                    troubleshooting. Release archives and checksums are on GitHub Releases.
                </p>
            </div>
            <div class="flex flex-wrap gap-x-5 gap-y-3 md:flex-col md:items-start">
                <ButtonLink href={CLI_DOCS_PATH} variant="primary">Read the CLI docs</ButtonLink>
                <ButtonLink href={CLI_RELEASES_URL} external variant="secondary">GitHub Releases</ButtonLink>
            </div>
        </div>
    </Container>
</section>
