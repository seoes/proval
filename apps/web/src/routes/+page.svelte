<script lang="ts">
    import { fade } from "svelte/transition";
    import Container from "../lib/components/Container.svelte";
    import Eyebrow from "../lib/components/Eyebrow.svelte";
    import Button from "../lib/components/Button.svelte";
    import ButtonLink from "../lib/components/ButtonLink.svelte";
    import Panel from "../lib/components/Panel.svelte";
    import Anthropic from "../lib/icons/Anthropic.svelte";
    import Forgejo from "../lib/icons/Forgejo.svelte";
    import GitHub from "../lib/icons/GitHub.svelte";
    import GitLab from "../lib/icons/GitLab.svelte";
    import OpenAI from "../lib/icons/OpenAI.svelte";
    import OpenRouter from "../lib/icons/OpenRouter.svelte";
    import Proval from "../lib/icons/Proval.svelte";
    import SeoHead from "../lib/components/SeoHead.svelte";
    import { BENEFITS, GITHUB_URL, SITE_DESCRIPTION, DEMO_URL } from "../lib/constants";
    import { faqPageLd, organizationLd, softwareApplicationLd } from "../lib/seo";

    type StageKind = "context" | "policy" | "plan" | "parallel" | "output";

    type Stage = {
        title: string;
        kind: StageKind;
        items?: readonly string[];
        subtitle?: string;
    };

    const stageKindStyle: Record<
        StageKind,
        { ring: string; badge: string; badgeText: string; dot: string; itemRing: string; itemBg: string }
    > = {
        context: {
            ring: "ring-sky-200/80",
            badge: "bg-sky-50",
            badgeText: "text-sky-700",
            dot: "bg-sky-400/70",
            itemRing: "ring-sky-100/80",
            itemBg: "bg-sky-50/60",
        },
        policy: {
            ring: "ring-amber-200/80",
            badge: "bg-amber-50",
            badgeText: "text-amber-700",
            dot: "bg-amber-400/70",
            itemRing: "ring-amber-100/80",
            itemBg: "bg-amber-50/60",
        },
        plan: {
            ring: "ring-violet-200/80",
            badge: "bg-violet-50",
            badgeText: "text-violet-700",
            dot: "bg-violet-400/70",
            itemRing: "ring-violet-100/80",
            itemBg: "bg-violet-50/60",
        },
        parallel: {
            ring: "ring-primary/25",
            badge: "bg-primary/10",
            badgeText: "text-primary",
            dot: "bg-primary/45",
            itemRing: "ring-primary/10",
            itemBg: "bg-primary/5",
        },
        output: {
            ring: "ring-emerald-200/70",
            badge: "bg-emerald-50",
            badgeText: "text-emerald-700",
            dot: "bg-emerald-400/70",
            itemRing: "ring-emerald-100/80",
            itemBg: "bg-emerald-50/60",
        },
    };
    type ReviewMode = {
        id: string;
        label: string;
        tagline: string;
        stages: readonly Stage[];
    };

    const reviewModeList: readonly ReviewMode[] = [
        {
            id: "review",
            label: "Pull Request Review",
            tagline: "Each file group gets a sub-agent",
            stages: [
                {
                    title: "Load Context",
                    kind: "context",
                    items: ["PR Metadata", "Git Diff", "Existing code"],
                },
                {
                    title: "Plan Agent",
                    kind: "plan",
                    subtitle: "Group related files",
                },
                {
                    title: "Review",
                    kind: "parallel",
                    items: ["Review Agent", "Review Agent", "More..."],
                    subtitle: "Concurrent agents",
                },
                { title: "Writing Agent", kind: "output" },
            ],
        },
        {
            id: "reply",
            label: "Comment Reply",
            tagline: "Agent answers your comments",
            stages: [
                { title: "Policy check", kind: "policy" },
                {
                    title: "Load Context",
                    kind: "context",
                    items: ["Target comment", "PR discussion", "Diff & files"],
                },
                { title: "Reply", kind: "output" },
            ],
        },
    ];

    const diffLineList = [
        { n: 12, kind: " ", text: "export async function getSession(token: string) {" },
        { n: 13, kind: " ", text: "    const row = await db.session.find(token);" },
        { n: 14, kind: "-", text: "    return row;" },
        { n: 14, kind: "+", text: "    if (row.expiresAt < Date.now()) return null;" },
        { n: 15, kind: "+", text: "    return row;" },
        { n: 16, kind: " ", text: "}" },
        { n: 17, kind: " ", text: "" },
        { n: 18, kind: " ", text: "export function clearSession(token: string) {" },
        { n: 19, kind: " ", text: "    return db.session.delete(token);" },
        { n: 20, kind: " ", text: "}" },
    ] as const;

    const inlineReviewPointList = [
        {
            title: "Severity first",
            body: "Every finding starts with CRITICAL or PROBLEM, so you know what to fix before merging.",
        },
        { title: "Fixes, not opinions", body: "Small code suggestions you can copy straight into the branch." },
        { title: "One summary on top", body: "A single summary comment ties every inline finding together." },
    ] as const;

    const beyondCardList = [
        {
            id: "reply",
            title: "Pull Request Reply",
            body: "Mention Proval in any thread. It reads the diff and the discussion before it answers.",
        },
        {
            id: "issue",
            title: "Issue Comment",
            body: "New issues get a first comment pointing to related issues and pull requests, plus labels.",
        },
        {
            id: "dashboard",
            title: "Dashboard",
            body: "Every run, model and repository on one screen, with logs when something fails.",
        },
        {
            id: "setup",
            title: "Repository Policy",
            body: "Pick a model and choose how each repository is reviewed. No config files to maintain.",
        },
    ] as const;

    const activityRowList = [
        { target: "dowonseo/web-app !142", type: "PR Review", model: "anthropic/claude-opus-5.2", status: "Started" },
        { target: "dowonseo/web-auth !87", type: "PR Review", model: "Qwen/Qwen3.8-27B", status: "Started" },
        { target: "somedude/expense-tracker #12", type: "Issue Open", model: "Qwen/Qwen3.8-27B", status: "Completed" },
        { target: "dowonseo/web-app !140", type: "PR Reply", model: "anthropic/claude-opus-5.2", status: "Completed" },
    ] as const;

    const faqs = [
        {
            question: "Is Proval a replacement for Cursor, Copilot, or Claude?",
            answer: "No. Those tools are strong agents in IDEs or CLIs for individual developers. Proval is a team review layer on your Git host. Reviews and replies appear on pull requests and issues, and you can choose any model API you want.",
        },
        {
            question: "Does code leave our infrastructure?",
            answer: "Proval does not store your code. It only sends review context to the LLM endpoint you configure. Use a local model if you need to keep everything on your network.",
        },
        {
            question: "Does Proval support self-hosted GitLab?",
            answer: "Yes. Connect self-hosted GitLab with an access token and project webhooks. Proval reviews merge requests when those webhooks fire.",
        },
        {
            question: "Can I use a local model like Ollama or llama.cpp?",
            answer: "Yes. Point Proval at any OpenAI-compatible endpoint, including local or on-prem servers such as llama.cpp. See the Set LLM and llama.cpp docs for setup details.",
        },
        {
            question: "Is there a hosted SaaS?",
            answer: "Proval is built to run self-hosted on your infrastructure. A public demo is available for trying the product without installing it first.",
        },
    ] as const;

    const homeJsonLd = [organizationLd(), softwareApplicationLd(), faqPageLd(faqs)];

    const dockerCompose = `services:
    proval:
        image: ghcr.io/seoes/proval:latest
        ports:
            - "7900:7900"
            - "7901:7901"
        volumes:
            - ./data:/data
        environment:
            - ENCRYPTION_KEY=[Encryption Key]
`;

    const featureList = [
        {
            title: "Pull Request Review",
            icon: [
                "M18 15a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
                "M6 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
                "M13 6h3a2 2 0 0 1 2 2v7",
                "M6 9v12",
            ],
        },
        {
            title: "Inline Review",
            icon: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M10 8l-2 2 2 2", "M14 8l2 2-2 2"],
        },
        {
            title: "Pull Request Reply",
            icon: ["M9 17l-5-5 5-5", "M20 18v-2a4 4 0 0 0-4-4H4"],
        },
        {
            title: "Issue Reply",
            icon: ["M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20", "M12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2"],
        },
        {
            title: "Follow Up Review",
            icon: [
                "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
                "M21 3v5h-5",
                "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
                "M8 16H3v5",
            ],
        },
        {
            title: "OAuth Subscription",
            icon: [
                "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
                "M16.5 7a.5.5 0 1 0 0 1 .5.5 0 1 0 0-1",
            ],
        },
        {
            title: "Bring Your Own Model",
            icon: [
                "M6 6h12v12H6z",
                "M9 9h6v6H9z",
                "M9 2v4",
                "M15 2v4",
                "M9 18v4",
                "M15 18v4",
                "M2 9h4",
                "M2 15h4",
                "M18 9h4",
                "M18 15h4",
            ],
        },
        {
            title: "Multi Git Provider",
            icon: [
                "M6 3v12",
                "M18 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
                "M6 15a3 3 0 1 0 0 6 3 3 0 1 0 0-6",
                "M18 9a9 9 0 0 1-9 9",
            ],
        },
        {
            title: "Review Policy",
            icon: [
                "M21 4h-7",
                "M10 4H3",
                "M21 12h-9",
                "M8 12H3",
                "M21 20h-5",
                "M12 20H3",
                "M14 2v4",
                "M8 10v4",
                "M16 18v4",
            ],
        },
        { title: "Activity Log", icon: ["M22 12h-4l-3 9L9 3l-3 9H2"] },
    ] as const;

    let featureStep = $state(0);
    let featurePaused = $state(false);

    $effect(() => {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const timer = setInterval(() => {
            if (!featurePaused) featureStep += 1;
        }, 2600);
        return () => clearInterval(timer);
    });

    const keyCommand = "openssl rand -base64 32";

    let copyStatus = $state<{ text: string; label: "Copied" | "Failed" } | null>(null);

    let activeMode = $state("review");
    const currentMode = $derived(reviewModeList.find((mode) => mode.id === activeMode) ?? reviewModeList[0]);

    async function copy(text: string) {
        try {
            await navigator.clipboard.writeText(text);
            copyStatus = { text, label: "Copied" };
        } catch {
            copyStatus = { text, label: "Failed" };
        }
        setTimeout(() => (copyStatus = null), 2000);
    }
</script>

<SeoHead
    title="Proval - Self-hosted AI code review infrastructure"
    description={SITE_DESCRIPTION}
    path="/"
    jsonLd={homeJsonLd} />

<section
    class="relative isolate -mt-15 overflow-hidden bg-linear-to-br from-(--primary) to-(--primary-text) text-white">
    <div
        class="pointer-events-none absolute -top-48 -right-40 -z-10 size-[44rem] rounded-full bg-white/25 blur-3xl"
        aria-hidden="true">
    </div>
    <Container
        wide
        class="grid items-center gap-14 pt-32 pb-20 md:pt-40 md:pb-28 lg:min-h-[46rem] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-10">
        <div>
            <Eyebrow class="text-white/70">Your Code, Your Model</Eyebrow>
            <h1 class="mt-5 text-4xl leading-[1.05] font-semibold tracking-[-0.05em] md:text-6xl">
                Self-hosted Code Review Agent <span class="text-white/60">on your infrastructure</span>
            </h1>
            <p class="mt-6 max-w-xl text-base leading-7 text-white/80 md:text-lg md:leading-8">
                Proval reviews pull requests, replies in threads and comments on issues. Bring any local model or API
                and keep your code on your network.
            </p>

            <div class="mt-10 flex flex-wrap items-center gap-3">
                <a
                    href={DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 font-display text-[15px] font-semibold text-(--primary-text) shadow-lg shadow-black/10 transition-colors hover:bg-(--primary-muted)">
                    Try the demo
                    <span aria-hidden="true">→</span>
                    <span class="sr-only">(opens in new tab)</span>
                </a>
                <a
                    href="/docs/quick-start"
                    class="inline-flex h-12 items-center rounded-full border border-white/30 px-6 font-display text-[15px] font-medium text-white transition-colors hover:bg-white/10">
                    Read the docs
                </a>
                <a
                    href={GITHUB_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-12 items-center gap-2 px-3 font-display text-[15px] font-medium text-white/80 transition-colors hover:text-white">
                    <GitHub class="size-4" />
                    GitHub
                    <span class="sr-only">(opens in new tab)</span>
                </a>
            </div>

            <div class="mt-14 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-white/15 pt-6 text-sm">
                <span class="text-white/60">Works with</span>
                <span class="inline-flex items-center gap-2 font-medium"><GitHub class="size-4" />GitHub</span>
                <span class="inline-flex items-center gap-2 font-medium"><GitLab class="size-4" />GitLab</span>
                <span class="inline-flex items-center gap-2 font-medium"><Forgejo class="size-4" />Forgejo</span>
            </div>
        </div>

        <ul
            class="relative mx-auto h-[23rem] w-full max-w-md [mask-image:linear-gradient(to_bottom,transparent,black_10%,black_90%,transparent)] md:h-[30rem]"
            aria-label="Proval features"
            onmouseenter={() => (featurePaused = true)}
            onmouseleave={() => (featurePaused = false)}>
            {#each featureList as feature, i (feature.title)}
                {@const raw = (((i - featureStep) % featureList.length) + featureList.length) % featureList.length}
                {@const rel = raw > featureList.length / 2 ? raw - featureList.length : raw}
                {@const distance = Math.abs(rel)}
                <li
                    class={[
                        "absolute inset-x-0 top-1/2 -mt-7 flex h-14 items-center gap-3.5 rounded-xl px-4 transition-[transform,opacity,background-color,color,box-shadow] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]",
                        rel === 0
                            ? "bg-white text-(--primary-text) shadow-2xl shadow-black/15"
                            : "bg-white/10 text-white ring-1 ring-white/15",
                    ]}
                    style:transform={`translateY(${rel * 4}rem) scale(${1 - distance * 0.04})`}
                    style:opacity={distance > 3 ? 0 : 1 - distance * 0.2}>
                    <span
                        class={[
                            "flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors duration-700",
                            rel === 0 ? "bg-(--primary-muted) text-(--primary-text)" : "bg-white/15 text-white",
                        ]}>
                        <svg
                            class="size-[1.125rem]"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.75"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            aria-hidden="true">
                            {#each feature.icon as d (d)}
                                <path {d} />
                            {/each}
                        </svg>
                    </span>
                    <span class="font-display text-lg font-semibold tracking-tight">{feature.title}</span>
                </li>
            {/each}
        </ul>
    </Container>
</section>

<section class="pt-16 pb-24 md:pt-20 md:pb-32">
    <Container wide>
        <p class="mx-auto max-w-2xl text-center text-base leading-7 text-neutral-600 md:text-lg md:leading-8">
            One compose file and a single command. That is the whole install.
        </p>

        <div
            class="mx-auto mt-8 max-w-3xl overflow-hidden rounded-2xl bg-neutral-950 text-left shadow-[0_1px_3px_rgba(0,0,0,0.08),0_24px_60px_rgba(0,0,0,0.18)] ring-1 ring-neutral-800">
            <div class="flex items-center gap-2 border-b border-neutral-800 px-4 py-3">
                <span class="size-2.5 rounded-full bg-neutral-700"></span>
                <span class="size-2.5 rounded-full bg-neutral-700"></span>
                <span class="size-2.5 rounded-full bg-neutral-700"></span>
                <span class="ml-3 font-mono text-xs text-neutral-400">docker-compose.yml</span>
                <Button
                    variant="ghost"
                    class="ml-auto h-auto px-2 py-1 font-mono text-xs text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                    onclick={() => copy(dockerCompose)}>
                    {copyStatus?.text === dockerCompose ? copyStatus.label : "Copy"}
                </Button>
            </div>
            <pre
                class="overflow-x-auto px-5 py-5 font-mono text-[13px] leading-6 text-neutral-100 md:text-sm"><code>{@html dockerCompose
                        .trimEnd()
                        .replace(/^(\s*)(\w+:)/gm, '$1<span class="text-sky-300">$2</span>')}</code></pre>
            <div class="space-y-1.5 border-t border-neutral-800 bg-neutral-900/60 px-5 py-4 font-mono text-[13px]">
                <p>
                    <span class="text-neutral-500">$</span>
                    <span class="text-neutral-100">docker compose up -d</span>
                </p>
                <p class="text-emerald-400">✓ Dashboard ready on http://localhost:7900</p>
            </div>
        </div>

        <div class="mx-auto mt-6 max-w-3xl">
            <p class="text-sm text-neutral-500">
                Generate a value for <code class="font-mono text-neutral-800">ENCRYPTION_KEY</code>
            </p>
            <div
                class="mt-2 flex h-12 items-center gap-3 rounded-xl bg-neutral-950 pr-2 pl-5 font-mono text-[13px] shadow-[0_1px_3px_rgba(0,0,0,0.08),0_12px_32px_rgba(0,0,0,0.14)] ring-1 ring-neutral-800 md:text-sm">
                <span class="text-neutral-500" aria-hidden="true">$</span>
                <code class="min-w-0 flex-1 truncate text-neutral-100">{keyCommand}</code>
                <Button
                    variant="ghost"
                    class="h-auto px-2 py-1 font-mono text-xs text-neutral-400 hover:bg-neutral-800 hover:text-neutral-100"
                    onclick={() => copy(keyCommand)}>
                    {copyStatus?.text === keyCommand ? copyStatus.label : "Copy"}
                </Button>
            </div>
        </div>

        <div class="mt-10 flex justify-center">
            <ButtonLink href="/docs/quick-start" variant="primary">Read the quick start guide</ButtonLink>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div class="max-w-2xl">
                <Eyebrow>Review</Eyebrow>
                <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-950 md:text-5xl">
                    Findings land on the exact line.
                </h2>
            </div>
            <p class="max-w-sm text-base leading-7 text-neutral-600 md:text-right">
                No wall of text. Each problem sits next to the code that causes it, with a fix you can apply.
            </p>
        </div>

        <div class="mt-12 overflow-hidden rounded-3xl bg-neutral-50 ring-1 ring-neutral-200/80">
            <div class="relative px-4 pt-8 md:px-12 md:pt-12">
                <div
                    class="pointer-events-none absolute -top-32 left-1/2 size-[36rem] -translate-x-1/2 rounded-full bg-primary/15 blur-3xl"
                    aria-hidden="true">
                </div>
                <div
                    class="relative mx-auto max-w-4xl overflow-hidden rounded-t-xl bg-white font-mono text-[12px] leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_24px_60px_rgba(0,0,0,0.10)] ring-1 ring-neutral-200/80 md:text-[13px]">
                    <div class="flex items-center gap-3 border-b border-neutral-200/80 bg-neutral-50/80 px-4 py-2.5">
                        <span class="truncate text-neutral-700">src/server/session.ts</span>
                        <span class="ml-auto shrink-0 text-(--diff-add-foreground)">+2</span>
                        <span class="shrink-0 text-(--diff-remove-foreground)">−1</span>
                    </div>
                    {#each diffLineList as line, i (i)}
                        <div
                            class={[
                                "flex",
                                line.kind === "+" && "bg-(--diff-add)",
                                line.kind === "-" && "bg-(--diff-remove)",
                            ]}>
                            <span class="w-12 shrink-0 pr-3 text-right text-neutral-400 select-none">{line.n}</span>
                            <span
                                class={[
                                    "w-5 shrink-0 select-none",
                                    line.kind === "+" && "text-(--diff-add-foreground)",
                                    line.kind === "-" && "text-(--diff-remove-foreground)",
                                ]}>
                                {line.kind}
                            </span>
                            <span class="min-w-0 truncate pr-4 whitespace-pre text-neutral-800">{line.text}</span>
                        </div>
                        {#if i === 3}
                            <div class="border-y border-neutral-200/80 bg-neutral-50/60 px-3 py-4 font-sans md:pl-17">
                                <div class="rounded-xl bg-white p-4 ring-1 ring-neutral-200/80 md:p-5">
                                    <div class="flex items-center gap-2 text-sm">
                                        <Proval class="size-6 rounded-md" />
                                        <span class="font-semibold text-neutral-900">Proval</span>
                                        <span
                                            class="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-500">
                                            bot
                                        </span>
                                        <span class="text-neutral-400">just now</span>
                                    </div>
                                    <p class="mt-3 text-[15px] font-semibold text-neutral-950">
                                        ⚫️ [PROBLEM] Unknown tokens crash the request
                                    </p>
                                    <p class="mt-1.5 text-sm leading-6 text-neutral-600">
                                        <code class="font-mono text-[13px] text-neutral-800">db.session.find</code>
                                        returns
                                        <code class="font-mono text-[13px] text-neutral-800">undefined</code>
                                        for a stale cookie, so reading
                                        <code class="font-mono text-[13px] text-neutral-800">row.expiresAt</code>
                                        throws before the expiry check runs. Those requests now fail with 500 instead of 401.
                                    </p>
                                    <pre
                                        class="mt-3 overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-[12px] leading-5 text-neutral-100 md:text-[13px]"><code>if (!row || row.expiresAt &lt; Date.now()) return null;</code></pre>
                                </div>
                            </div>
                        {/if}
                    {/each}
                </div>
            </div>
            <div class="grid border-t border-neutral-200/80 md:grid-cols-3 md:divide-x md:divide-neutral-200/80">
                {#each inlineReviewPointList as point (point.title)}
                    <div class="border-b border-neutral-200/80 px-6 py-6 last:border-b-0 md:border-b-0 md:px-8 md:py-7">
                        <p class="font-display text-[15px] font-semibold tracking-tight text-neutral-950">
                            {point.title}
                        </p>
                        <p class="mt-1.5 text-sm leading-6 text-neutral-500">{point.body}</p>
                    </div>
                {/each}
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide class="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-center lg:gap-16">
        <div>
            <Eyebrow>See it in action</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-950 md:text-[2.75rem]">
                From push to review, right on your Git host.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Open a merge request and Proval does the rest. No new tab to check, no bot dashboard to babysit.
            </p>
            <ol class="mt-8 space-y-4">
                {#each ["A plan agent groups the changed files", "Specialist agents review each group in parallel", "A writing agent posts one summary with inline comments"] as step, i (step)}
                    <li class="flex gap-4">
                        <span
                            class="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 font-mono text-xs font-semibold text-primary">
                            {i + 1}
                        </span>
                        <span class="pt-0.5 text-sm leading-6 text-neutral-700">{step}</span>
                    </li>
                {/each}
            </ol>
        </div>
        <div class="rounded-2xl bg-neutral-100/80 p-1.5 ring-1 ring-neutral-200/80 md:p-2">
            <video
                src="/demo.mp4"
                poster="/inline-review.png"
                autoplay
                muted
                loop
                playsinline
                preload="metadata"
                class="aspect-video w-full rounded-xl object-cover shadow-sm"
                aria-label="Proval product demo: reviewing a merge request end to end">
            </video>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="max-w-2xl">
            <Eyebrow>Beyond Review</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-950 md:text-5xl">
                Set it once. It keeps working.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600 md:text-lg md:leading-8">
                Replies, issues and a small dashboard. All driven by repository webhooks.
            </p>
        </div>

        <div class="mt-12 grid gap-4 md:grid-cols-2 md:gap-6">
            {#each beyondCardList as card (card.id)}
                <div class="flex flex-col overflow-hidden rounded-3xl bg-neutral-50 ring-1 ring-neutral-200/80">
                    <div
                        class="relative h-72 overflow-hidden [mask-image:linear-gradient(to_bottom,black_65%,transparent)] px-6 pt-8 md:px-10 md:pt-10">
                        <div
                            class="pointer-events-none absolute -top-24 left-1/2 size-80 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl"
                            aria-hidden="true">
                        </div>
                        <div
                            class="relative rounded-xl bg-white text-sm shadow-[0_1px_3px_rgba(0,0,0,0.06),0_16px_40px_rgba(0,0,0,0.08)] ring-1 ring-neutral-200/80"
                            aria-hidden="true">
                            {#if card.id === "reply"}
                                <div class="space-y-4 p-4">
                                    <div class="flex gap-3">
                                        <span
                                            class="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-700">
                                            M
                                        </span>
                                        <div class="min-w-0">
                                            <p class="text-xs text-neutral-400">
                                                <span class="font-semibold text-neutral-800">mina</span>
                                                commented
                                            </p>
                                            <p class="mt-1 leading-6 text-neutral-700">
                                                <span class="font-medium text-primary">@proval</span>
                                                does this retry loop stop if the API keeps failing?
                                            </p>
                                        </div>
                                    </div>
                                    <div class="flex gap-3 border-t border-neutral-100 pt-4">
                                        <Proval class="size-7 shrink-0 rounded-md" />
                                        <div class="min-w-0">
                                            <p class="text-xs text-neutral-400">
                                                <span class="font-semibold text-neutral-800">Proval</span>
                                                replied
                                            </p>
                                            <p class="mt-1 leading-6 text-neutral-700">
                                                No.
                                                <code class="font-mono text-[13px] text-neutral-900">attempt</code>
                                                is reset inside the loop on line 42, so it never reaches the limit. Move the
                                                reset above the loop.
                                            </p>
                                        </div>
                                    </div>
                                    <div class="flex gap-3 border-t border-neutral-100 pt-4">
                                        <span
                                            class="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-700">
                                            M
                                        </span>
                                        <p class="leading-6 text-neutral-700">Good catch, fixed in the next push.</p>
                                    </div>
                                </div>
                            {:else if card.id === "issue"}
                                <div class="p-4">
                                    <p class="font-semibold text-neutral-900">
                                        Login fails after password reset <span class="font-normal text-neutral-400">
                                            #128
                                        </span>
                                    </p>
                                    <div class="mt-2 flex items-center gap-1.5 text-xs">
                                        <span
                                            class="rounded-full bg-(--diff-remove) px-2 py-0.5 font-medium text-(--diff-remove-foreground)">
                                            bug
                                        </span>
                                        <span
                                            class="rounded-full bg-(--primary-muted) px-2 py-0.5 font-medium text-(--primary-text)">
                                            auth
                                        </span>
                                        <span class="text-neutral-400">added by Proval</span>
                                    </div>
                                    <div class="mt-4 flex gap-3 border-t border-neutral-100 pt-4">
                                        <Proval class="size-7 shrink-0 rounded-md" />
                                        <p class="leading-6 text-neutral-700">
                                            Pull request !96 changed how reset tokens are hashed, and the login check
                                            still uses the old format.
                                        </p>
                                    </div>
                                    <div class="mt-3 space-y-1.5 pl-10 text-xs">
                                        <p class="truncate text-neutral-500">
                                            <span class="font-medium text-primary">!96</span>
                                            Hash reset tokens before saving
                                        </p>
                                        <p class="truncate text-neutral-500">
                                            <span class="font-medium text-primary">#121</span>
                                            Reset link works only once
                                        </p>
                                    </div>
                                </div>
                            {:else if card.id === "dashboard"}
                                <div class="divide-y divide-neutral-100">
                                    <p class="px-4 py-3 text-xs font-semibold text-neutral-500">Recent activity</p>
                                    {#each activityRowList as row (row.target)}
                                        <div class="flex items-center gap-3 px-4 py-3">
                                            <div class="min-w-0 flex-1">
                                                <p class="truncate font-medium text-neutral-900">{row.target}</p>
                                                <p class="text-xs text-neutral-400">{row.type} · {row.model}</p>
                                            </div>
                                            <span
                                                class={[
                                                    "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
                                                    row.status === "Completed" &&
                                                        "bg-(--diff-add) text-(--diff-add-foreground)",
                                                    row.status === "Started" &&
                                                        "bg-(--primary-muted) text-(--primary-text)",
                                                ]}>
                                                {row.status}
                                            </span>
                                        </div>
                                    {/each}
                                </div>
                            {:else}
                                <div class="space-y-4 p-4">
                                    <div class="grid grid-cols-2 gap-3">
                                        <div>
                                            <p class="text-xs text-neutral-400">Model provider</p>
                                            <p
                                                class="mt-1 rounded-lg px-3 py-2 font-medium text-neutral-800 ring-1 ring-neutral-200">
                                                Local llama.cpp
                                            </p>
                                        </div>
                                        <div>
                                            <p class="text-xs text-neutral-400">Model</p>
                                            <p
                                                class="mt-1 truncate rounded-lg px-3 py-2 font-mono text-[13px] text-neutral-800 ring-1 ring-neutral-200">
                                                Qwen/Qwen3.8-27B
                                            </p>
                                        </div>
                                    </div>
                                    <div class="flex items-center justify-between gap-3">
                                        <span class="text-neutral-700">Review on push</span>
                                        <span class="flex rounded-lg bg-neutral-100 p-0.5 text-xs">
                                            <span class="px-2.5 py-1 text-neutral-500">First push</span>
                                            <span
                                                class="rounded-md bg-white px-2.5 py-1 font-medium text-neutral-900 shadow-sm">
                                                Every push
                                            </span>
                                        </span>
                                    </div>
                                    {#each ["Inline review", "Ignore draft pull requests", "Comment on new issues"] as label (label)}
                                        <div class="flex items-center justify-between gap-3">
                                            <span class="text-neutral-700">{label}</span>
                                            <span
                                                class="flex h-5 w-9 items-center justify-end rounded-full bg-primary p-0.5">
                                                <span class="size-4 rounded-full bg-white shadow-sm"></span>
                                            </span>
                                        </div>
                                    {/each}
                                </div>
                            {/if}
                        </div>
                    </div>
                    <div class="px-6 pt-2 pb-7 md:px-10 md:pb-9">
                        <h3 class="text-lg font-semibold tracking-tight text-neutral-950">{card.title}</h3>
                        <p class="mt-1.5 text-sm leading-6 text-neutral-500">{card.body}</p>
                    </div>
                </div>
            {/each}
        </div>
    </Container>
</section>

<section class="py-20 md:py-28">
    <Container wide>
        <Eyebrow>Integration</Eyebrow>
        <div class="mt-3 grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-12">
            <h2
                class="bg-linear-to-r from-neutral-800 to-neutral-950 bg-clip-text pb-[0.15em] text-4xl leading-[1.15] font-semibold tracking-[-0.035em] text-transparent md:text-5xl">
                Connect GitLab, Forgejo, or GitHub you already run.
            </h2>
            <p
                class="bg-linear-to-r from-neutral-500 to-neutral-800 bg-clip-text text-2xl leading-9 font-medium tracking-tight text-transparent lg:text-right">
                Webhooks and host APIs connect your Git host to Proval. Review context goes to the model you run.
            </p>
        </div>

        <Panel class="mt-12 bg-neutral-50/80 md:p-8">
            <div class="flex flex-col gap-6 xl:flex-row xl:items-stretch xl:gap-4">
                <div class="flex w-full flex-col xl:w-48 2xl:w-52">
                    <p class="mb-3 font-mono text-[10px] font-semibold tracking-widest text-neutral-400 uppercase">
                        Git provider
                    </p>
                    <div
                        class="flex flex-1 flex-col rounded-xl border border-neutral-200 bg-white p-4 shadow-sm xl:min-h-0">
                        <ul class="space-y-2">
                            <li>
                                <a
                                    href="/docs/github"
                                    class="flex items-center gap-3 rounded-lg border border-neutral-100 bg-neutral-50/80 px-3 py-2.5 transition-colors hover:border-neutral-200 hover:bg-neutral-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-900 text-white">
                                        <GitHub class="size-4" />
                                    </span>
                                    <div class="min-w-0">
                                        <p class="text-sm font-medium text-neutral-900">GitHub</p>
                                        <p class="text-[11px] text-neutral-500">GitHub App</p>
                                    </div>
                                </a>
                            </li>
                            <li>
                                <a
                                    href="/docs/gitlab"
                                    class="flex items-center gap-3 rounded-lg border border-neutral-100 bg-neutral-50/80 px-3 py-2.5 transition-colors hover:border-neutral-200 hover:bg-neutral-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-[#FC6D26] text-white">
                                        <GitLab class="size-4" />
                                    </span>
                                    <div class="min-w-0">
                                        <p class="text-sm font-medium text-neutral-900">GitLab</p>
                                        <p class="text-[11px] text-neutral-500">Access Token</p>
                                    </div>
                                </a>
                            </li>
                            <li>
                                <a
                                    href="/docs/forgejo"
                                    class="flex items-center gap-3 rounded-lg border border-neutral-100 bg-neutral-50/80 px-3 py-2.5 transition-colors hover:border-neutral-200 hover:bg-neutral-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-orange-700 text-white">
                                        <Forgejo class="size-4" />
                                    </span>
                                    <div class="min-w-0">
                                        <p class="text-sm font-medium text-neutral-900">Forgejo</p>
                                        <p class="text-[11px] text-neutral-500">Access Token</p>
                                    </div>
                                </a>
                            </li>
                        </ul>
                    </div>
                </div>

                <div class="grid min-w-0 flex-1 grid-cols-2 gap-3 xl:hidden" aria-hidden="true">
                    <div class="flex flex-col items-center">
                        <div class="integration-line-v-blue h-5" aria-hidden="true"></div>
                        <div class="w-full px-1 py-1 text-center">
                            <p class="font-mono text-[10px] font-semibold tracking-widest text-sky-600 uppercase">
                                Webhook
                            </p>
                            <div class="mt-2 flex flex-col items-center gap-1.5">
                                <span
                                    class="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 font-mono text-[10px] text-sky-700">
                                    merge_request.opened
                                </span>
                                <span
                                    class="rounded-md border border-sky-200 bg-sky-50 px-2 py-1 font-mono text-[10px] text-sky-700">
                                    note.created
                                </span>
                            </div>
                        </div>
                        <div class="integration-line-v-blue h-5" aria-hidden="true"></div>
                    </div>
                    <div class="flex flex-col items-center">
                        <div class="integration-line-v-green h-5" aria-hidden="true"></div>
                        <div class="w-full px-1 py-1 text-center">
                            <p class="font-mono text-[10px] font-semibold tracking-widest text-emerald-600 uppercase">
                                HTTP API
                            </p>
                            <div class="mt-2 flex flex-col items-center gap-1.5">
                                <span
                                    class="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-mono text-[10px] text-emerald-700">
                                    GET /repository
                                </span>
                                <span
                                    class="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-mono text-[10px] text-emerald-700">
                                    POST /comment
                                </span>
                            </div>
                        </div>
                        <div class="integration-line-v-green h-5" aria-hidden="true"></div>
                    </div>
                </div>

                <div class="hidden min-w-0 flex-1 flex-col justify-center gap-8 xl:flex 2xl:gap-10" aria-hidden="true">
                    <div class="flex w-full items-center">
                        <div class="integration-line-h-blue min-w-4 flex-1" aria-hidden="true"></div>
                        <div class="mx-auto w-max shrink-0 px-1 py-1 text-center">
                            <p class="font-mono text-[10px] font-semibold tracking-widest text-sky-600 uppercase">
                                Webhook
                            </p>
                            <div class="mt-2 flex flex-col items-center gap-1">
                                <span
                                    class="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-sky-700 xl:text-[10px]">
                                    merge_request.opened
                                </span>
                                <span
                                    class="rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-sky-700 xl:text-[10px]">
                                    note.created
                                </span>
                            </div>
                        </div>
                        <div class="integration-line-h-blue min-w-4 flex-1" aria-hidden="true"></div>
                    </div>
                    <div class="flex w-full items-center">
                        <div class="integration-line-h-green min-w-4 flex-1" aria-hidden="true"></div>
                        <div class="mx-auto w-max shrink-0 px-1 py-1 text-center">
                            <p class="font-mono text-[10px] font-semibold tracking-widest text-emerald-600 uppercase">
                                HTTP API
                            </p>
                            <div class="mt-2 flex flex-col items-center gap-1">
                                <span
                                    class="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-emerald-700 xl:text-[10px]">
                                    GET /repository
                                </span>
                                <span
                                    class="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-emerald-700 xl:text-[10px]">
                                    POST /comment
                                </span>
                            </div>
                        </div>
                        <div class="integration-line-h-green min-w-4 flex-1" aria-hidden="true"></div>
                    </div>
                </div>

                <div class="flex w-full flex-col xl:w-48 2xl:w-52">
                    <p class="mb-3 font-mono text-[10px] font-semibold tracking-widest text-neutral-400 uppercase">
                        Proval
                    </p>
                    <div
                        class="flex flex-1 flex-col rounded-xl border border-primary/20 bg-white p-4 shadow-sm ring-1 ring-primary/10 xl:min-h-0">
                        <div class="flex items-start gap-3">
                            <Proval class="size-10 shrink-0 rounded-lg" />
                            <div class="min-w-0">
                                <p class="text-sm font-semibold text-neutral-900">Review Agent</p>
                                <p class="mt-1 text-[11px] leading-relaxed text-neutral-500">Runs Agent loop</p>
                            </div>
                        </div>
                        <ul class="mt-3 space-y-1.5 border-t border-neutral-100 pt-3">
                            <li
                                class="flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-2.5 py-1.5 text-xs text-neutral-600">
                                <span>Dashboard</span>
                                <span class="font-mono text-neutral-700">:7900</span>
                            </li>
                            <li
                                class="flex items-center justify-between gap-2 rounded-md bg-neutral-50 px-2.5 py-1.5 text-xs text-neutral-600">
                                <span>Webhook</span>
                                <span class="font-mono text-sky-600">:7901</span>
                            </li>
                        </ul>
                    </div>
                </div>

                <div class="flex min-w-0 flex-1 flex-col items-center xl:hidden" aria-hidden="true">
                    <div class="integration-line-v-violet h-5" aria-hidden="true"></div>
                    <div class="w-full px-2 py-1 text-center">
                        <p class="font-mono text-[10px] font-semibold tracking-widest text-violet-600 uppercase">
                            LLM API
                        </p>
                        <div class="mt-2 flex flex-col items-center gap-1.5">
                            <span
                                class="rounded-md border border-violet-200 bg-violet-50 px-2 py-1 font-mono text-[10px] text-violet-700">
                                Chat Completions API
                            </span>
                            <span
                                class="rounded-md border border-violet-200 bg-violet-50 px-2 py-1 font-mono text-[10px] text-violet-700">
                                Messages API
                            </span>
                        </div>
                    </div>
                    <div class="integration-line-v-violet h-5" aria-hidden="true"></div>
                </div>

                <div class="hidden min-w-0 flex-1 items-center xl:flex" aria-hidden="true">
                    <div class="integration-line-h-violet min-w-4 flex-1" aria-hidden="true"></div>
                    <div class="mx-auto w-max shrink-0 px-1 py-1 text-center">
                        <p class="font-mono text-[10px] font-semibold tracking-widest text-violet-600 uppercase">
                            LLM API
                        </p>
                        <div class="mt-2 flex flex-col items-center gap-1">
                            <span
                                class="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-violet-700 xl:text-[10px]">
                                Chat Completions API
                            </span>
                            <span
                                class="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 font-mono text-[9px] leading-4 text-violet-700 xl:text-[10px]">
                                Messages API
                            </span>
                        </div>
                    </div>
                    <div class="integration-line-h-violet min-w-4 flex-1" aria-hidden="true"></div>
                </div>

                <div class="flex w-full flex-col xl:w-48 2xl:w-52">
                    <p class="mb-3 font-mono text-[10px] font-semibold tracking-widest text-neutral-400 uppercase">
                        LLM
                    </p>
                    <div
                        class="flex flex-1 flex-col rounded-xl border border-violet-200/80 bg-white p-4 shadow-sm ring-1 ring-violet-100 xl:min-h-0">
                        <ul class="space-y-2">
                            <li>
                                <a
                                    href="/docs/llama-cpp"
                                    class="flex items-center gap-3 rounded-lg border border-violet-100 bg-violet-50/60 px-3 py-2.5 transition-colors hover:border-violet-200 hover:bg-violet-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-teal-600 text-white">
                                        <svg
                                            class="size-4"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            stroke-width="2"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                            aria-hidden="true">
                                            <path
                                                d="M6 6h12v12H6zM9 9h6v6H9zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
                                        </svg>
                                    </span>
                                    <span class="text-sm font-medium text-neutral-900">Llama.cpp</span>
                                </a>
                            </li>
                            <li>
                                <a
                                    href="/docs/openrouter"
                                    class="flex items-center gap-3 rounded-lg border border-violet-100 bg-violet-50/60 px-3 py-2.5 transition-colors hover:border-violet-200 hover:bg-violet-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-indigo-600 text-white">
                                        <OpenRouter class="size-4" />
                                    </span>
                                    <span class="text-sm font-medium text-neutral-900">OpenRouter</span>
                                </a>
                            </li>
                            <li>
                                <a
                                    href="/docs/set-llm"
                                    class="flex items-center gap-3 rounded-lg border border-violet-100 bg-violet-50/60 px-3 py-2.5 transition-colors hover:border-violet-200 hover:bg-violet-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-[#CC785C] text-white">
                                        <Anthropic class="size-4" />
                                    </span>
                                    <span class="text-sm font-medium text-neutral-900">Anthropic</span>
                                </a>
                            </li>
                            <li>
                                <a
                                    href="/docs/set-llm"
                                    class="flex items-center gap-3 rounded-lg border border-violet-100 bg-violet-50/60 px-3 py-2.5 transition-colors hover:border-violet-200 hover:bg-violet-50">
                                    <span
                                        class="flex size-8 shrink-0 items-center justify-center rounded-md bg-neutral-900 text-white">
                                        <OpenAI class="size-4" />
                                    </span>
                                    <span class="text-sm font-medium text-neutral-900">OpenAI</span>
                                </a>
                            </li>
                        </ul>
                    </div>
                </div>
            </div>

            <div class="mt-6 space-y-1.5 px-1 text-xs leading-5 text-neutral-500">
                <p>
                    <span class="font-semibold text-neutral-950">Gitea</span>
                    and
                    <span class="font-semibold text-neutral-950">Codeberg</span>
                    use the same Forgejo-compatible webhook and API path.
                </p>
                <p>
                    Public webhooks may need nginx or Caddy in front of Proval for
                    <span class="font-semibold text-neutral-950">HTTPS</span>
                    (TLS).
                </p>
            </div>
        </Panel>
    </Container>
</section>

{#snippet stageNode(stage: Stage, step: number)}
    {@const style = stageKindStyle[stage.kind]}
    {#if stage.items?.length || stage.subtitle}
        <div
            class={[
                "relative w-full shrink-0 rounded-xl bg-white p-3 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 md:w-auto",
                style.ring,
            ]}>
            <div class="flex items-center gap-2.5 border-neutral-100">
                <div
                    class={[
                        "flex size-8 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-semibold tabular-nums",
                        style.badge,
                        style.badgeText,
                    ]}>
                    {String(step).padStart(2, "0")}
                </div>
                <div>
                    <p class="text-sm font-semibold tracking-tight text-neutral-900">{stage.title}</p>
                    {#if stage.subtitle}
                        <p class="text-[11px] text-neutral-400">{stage.subtitle}</p>
                    {/if}
                </div>
            </div>
            {#if stage.items?.length}
                <div class="mt-2.5 flex flex-col gap-1.5 border-t border-neutral-100 pt-2.5">
                    {#each stage.items as label, j (j)}
                        <div
                            class={[
                                "flex items-center gap-2.5 rounded-lg px-3 py-2 ring-1",
                                style.itemBg,
                                style.itemRing,
                            ]}>
                            <span class={["size-1.5 shrink-0 rounded-full", style.dot]}></span>
                            <span class="font-mono text-[11px] font-medium text-neutral-600">{label}</span>
                        </div>
                    {/each}
                </div>
            {/if}
        </div>
    {:else}
        <div
            class={[
                "relative flex w-full shrink-0 items-center gap-3 rounded-xl bg-white py-2 pr-4 pl-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 md:w-auto",
                style.ring,
            ]}>
            <div
                class={[
                    "flex size-8 shrink-0 items-center justify-center rounded-lg font-mono text-[11px] font-semibold tabular-nums",
                    style.badge,
                    style.badgeText,
                ]}>
                {String(step).padStart(2, "0")}
            </div>
            <span class="text-sm font-semibold tracking-tight whitespace-nowrap text-neutral-900">{stage.title}</span>
        </div>
    {/if}
{/snippet}

{#snippet modeOption(mode: ReviewMode, active: boolean)}
    <button
        type="button"
        onclick={() => (activeMode = mode.id)}
        aria-pressed={active}
        class={[
            "flex w-full shrink-0 items-start gap-2.5 rounded-xl p-3 text-left ring-1 transition-all duration-200",
            active
                ? "bg-neutral-50 ring-neutral-200/90"
                : "bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-neutral-200/90 hover:ring-neutral-300",
        ]}>
        <span
            class={["mt-1.5 size-2 shrink-0 rounded-full transition-colors", active ? "bg-primary" : "bg-neutral-300"]}
            aria-hidden="true">
        </span>
        <div class="min-w-0">
            <p class="text-sm font-semibold tracking-tight text-neutral-900">{mode.label}</p>
            <p class="mt-0.5 text-xs leading-relaxed text-neutral-500">{mode.tagline}</p>
        </div>
    </button>
{/snippet}

{#snippet flowEdge()}
    <div class="hidden shrink-0 items-center px-0.5 md:flex" aria-hidden="true">
        <div class="h-px w-4 bg-neutral-200"></div>
        <div class="size-1.5 shrink-0 rounded-full bg-primary/40"></div>
        <div class="h-px w-4 bg-linear-to-r from-neutral-200 to-primary/25"></div>
        <svg class="size-3.5 shrink-0 text-primary/60" viewBox="0 0 16 16" fill="none">
            <path
                d="M6 3l5 5-5 5"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round" />
        </svg>
    </div>
    <div class="flex shrink-0 flex-col items-center py-0.5 md:hidden" aria-hidden="true">
        <div class="h-3 w-px bg-neutral-200"></div>
        <div class="size-1.5 shrink-0 rounded-full bg-primary/40"></div>
        <div class="h-3 w-px bg-linear-to-b from-neutral-200 to-primary/25"></div>
        <svg class="size-3.5 shrink-0 text-primary/60" viewBox="0 0 16 16" fill="none">
            <path
                d="M3 6l5 5 5-5"
                stroke="currentColor"
                stroke-width="1.5"
                stroke-linecap="round"
                stroke-linejoin="round" />
        </svg>
    </div>
{/snippet}

<section class="py-20 md:py-28">
    <Container wide>
        <Eyebrow>How agent works</Eyebrow>
        <div class="mt-3 grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-12">
            <h2
                class="bg-linear-to-r from-neutral-800 to-neutral-950 bg-clip-text pb-[0.15em] text-4xl leading-[1.15] font-semibold tracking-[-0.035em] text-transparent md:text-5xl">
                How the self-hosted code review agent works.
            </h2>
            <p
                class="bg-linear-to-r from-neutral-500 to-neutral-800 bg-clip-text text-2xl leading-9 font-medium tracking-tight text-transparent lg:text-right">
                The same flow on every repository event. See how it runs.
            </p>
        </div>

        <Panel class="mt-12">
            <div class="relative grid gap-5 lg:h-96 lg:grid-cols-[auto_1fr] lg:items-stretch">
                <div class="flex w-full flex-col justify-center gap-2 lg:h-full lg:w-64 lg:shrink-0">
                    {#each reviewModeList as mode (mode.id)}
                        {@render modeOption(mode, activeMode === mode.id)}
                    {/each}
                </div>

                <div
                    class="relative flex min-h-72 items-center justify-center rounded-xl bg-neutral-50/80 p-6 ring-1 ring-neutral-100 md:min-h-80 md:overflow-x-auto md:p-8 lg:h-full lg:min-h-0">
                    <div
                        class="pointer-events-none absolute inset-0 rounded-xl opacity-60"
                        style="background-image: radial-gradient(circle at 1px 1px, rgb(0 0 0 / 0.04) 1px, transparent 0); background-size: 20px 20px;"
                        aria-hidden="true">
                    </div>

                    {#key currentMode.id}
                        <div
                            class="relative mx-auto flex w-full max-w-sm flex-col items-stretch md:max-w-none md:min-w-max md:flex-row md:items-center md:justify-center"
                            in:fade={{ duration: 200 }}>
                            {#each currentMode.stages as stage, i (i)}
                                {#if i > 0}
                                    {@render flowEdge()}
                                {/if}

                                {@const step = i + 1}

                                {@render stageNode(stage, step)}
                            {/each}
                        </div>
                    {/key}
                </div>
            </div>
        </Panel>
    </Container>
</section>

<section class="py-20 md:py-28">
    <Container wide>
        <Eyebrow>Why Proval</Eyebrow>
        <h2
            class="mt-3 max-w-3xl bg-linear-to-r from-neutral-800 to-neutral-950 bg-clip-text pb-[0.15em] text-4xl leading-[1.15] font-semibold tracking-[-0.035em] text-transparent md:text-5xl">
            Privacy-first AI code review your team controls.
        </h2>
        <ul class="mt-12 grid gap-6 sm:grid-cols-2">
            {#each BENEFITS as benefit (benefit.title)}
                <li class="rounded-2xl border border-neutral-200/80 bg-neutral-50/60 px-6 py-6">
                    <h3 class="text-lg font-semibold tracking-tight text-neutral-950">{benefit.title}</h3>
                    <p class="mt-2 text-sm leading-6 text-neutral-600">{benefit.body}</p>
                </li>
            {/each}
        </ul>
    </Container>
</section>

<section class="py-20 md:py-28" aria-labelledby="faq-heading">
    <Container>
        <Eyebrow>FAQ</Eyebrow>
        <h2
            id="faq-heading"
            class="mt-3 bg-linear-to-r from-neutral-800 to-neutral-950 bg-clip-text pb-[0.15em] text-4xl leading-[1.15] font-semibold tracking-[-0.035em] text-transparent md:text-5xl">
            A few practical answers.
        </h2>

        <Panel class="mt-10 !p-0">
            <div class="divide-y divide-neutral-200/80">
                {#each faqs as faq (faq.question)}
                    <div class="px-5 py-6 md:px-6">
                        <h3 class="font-semibold tracking-tight text-neutral-950">{faq.question}</h3>
                        <p class="mt-2 text-sm leading-6 font-medium text-neutral-500">{faq.answer}</p>
                    </div>
                {/each}
            </div>
        </Panel>
    </Container>
</section>

<style>
    @keyframes integration-dash-h {
        to {
            background-position: 12px 0;
        }
    }

    @keyframes integration-dash-v-down {
        to {
            background-position: 0 12px;
        }
    }

    @keyframes integration-dash-v-up {
        to {
            background-position: 0 -12px;
        }
    }

    .integration-line-h-blue {
        height: 2px;
        min-height: 2px;
        background-image: repeating-linear-gradient(to right, rgb(14 165 233) 0 6px, transparent 6px 12px);
        background-size: 12px 2px;
        animation: integration-dash-h 0.9s linear infinite;
    }

    .integration-line-h-green {
        height: 2px;
        min-height: 2px;
        background-image: repeating-linear-gradient(to right, rgb(16 185 129) 0 6px, transparent 6px 12px);
        background-size: 12px 2px;
        animation: integration-dash-h 0.9s linear infinite reverse;
    }

    .integration-line-v-blue {
        width: 2px;
        min-width: 2px;
        background-image: repeating-linear-gradient(to bottom, rgb(14 165 233) 0 6px, transparent 6px 12px);
        background-size: 2px 12px;
        animation: integration-dash-v-down 0.9s linear infinite;
    }

    .integration-line-v-green {
        width: 2px;
        min-width: 2px;
        background-image: repeating-linear-gradient(to bottom, rgb(16 185 129) 0 6px, transparent 6px 12px);
        background-size: 2px 12px;
        animation: integration-dash-v-up 0.9s linear infinite;
    }

    .integration-line-h-violet {
        height: 2px;
        min-height: 2px;
        background-image: repeating-linear-gradient(to right, rgb(139 92 246) 0 6px, transparent 6px 12px);
        background-size: 12px 2px;
        animation: integration-dash-h 0.9s linear infinite;
    }

    .integration-line-v-violet {
        width: 2px;
        min-width: 2px;
        background-image: repeating-linear-gradient(to bottom, rgb(139 92 246) 0 6px, transparent 6px 12px);
        background-size: 2px 12px;
        animation: integration-dash-v-down 0.9s linear infinite;
    }
</style>
