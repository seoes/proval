<script lang="ts">
    import { fade } from "svelte/transition";
    import Container from "../lib/components/Container.svelte";
    import Eyebrow from "../lib/components/Eyebrow.svelte";
    import Button from "../lib/components/Button.svelte";
    import ButtonLink from "../lib/components/ButtonLink.svelte";
    import Anthropic from "../lib/icons/Anthropic.svelte";
    import Forgejo from "../lib/icons/Forgejo.svelte";
    import GitHub from "../lib/icons/GitHub.svelte";
    import GitLab from "../lib/icons/GitLab.svelte";
    import OpenAI from "../lib/icons/OpenAI.svelte";
    import OpenRouter from "../lib/icons/OpenRouter.svelte";
    import Proval from "../lib/icons/Proval.svelte";
    import SeoHead from "../lib/components/SeoHead.svelte";
    import { BENEFITS, SITE_DESCRIPTION, DEMO_URL } from "../lib/constants";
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

    const reviewExampleList = [
        {
            file: "db/migrations/20261015_ticket_hold.sql",
            lineList: [
                {
                    n: 236,
                    kind: " ",
                    text: "FOR v_line IN SELECT * FROM _reserve_plan WHERE cart_id = v_cart.id LOOP",
                },
                { n: 237, kind: "+", text: "    SELECT seats INTO v_left FROM _sim_seats" },
                { n: 238, kind: "+", text: "        WHERE tier_id = v_line.tier_id;" },
                { n: 239, kind: "+", text: "    IF v_left < v_line.quantity THEN" },
                { n: 240, kind: "+", text: "        v_is_short := true;" },
                { n: 241, kind: "+", text: "    END IF;" },
                { n: 242, kind: " ", text: "END LOOP;" },
            ],
            commentAfter: 3,
            level: "🚨 [CRITICAL]",
            title: "Lines for the same ticket tier are checked one at a time",
            body: "This loop reads `_sim_seats` per line and never subtracts within the cart. When two lines point to the same `tier_id`, 4 seats left lets quantities 2 and 3 both pass. The batch insert then fails with `insufficient_seats` and aborts the whole batch, which brings back the batch wide rollback this migration was meant to remove. Carts that did fit are dropped too.",
            suggestion: `SELECT bool_or(COALESCE(ss.seats, 0) < need.total) INTO v_is_short
FROM (
    SELECT tier_id, SUM(quantity) AS total
    FROM _reserve_plan WHERE cart_id = v_cart.id
    GROUP BY tier_id
) need
LEFT JOIN _sim_seats ss USING (tier_id);`,
        },
        {
            file: "src/webhooks/billing.ts",
            lineList: [
                { n: 88, kind: " ", text: "try {" },
                { n: 89, kind: " ", text: "    await upsertSubscriptions(events);" },
                { n: 90, kind: " ", text: "} catch (error) {" },
                { n: 91, kind: " ", text: "    await releaseWebhookEventClaim(eventId);" },
                { n: 92, kind: " ", text: "    throw error;" },
                { n: 93, kind: " ", text: "}" },
                { n: 94, kind: "+", text: "await completeWebhookEventRun(eventId);" },
                { n: 95, kind: "+", text: "return json({ upserted: events.length });" },
            ],
            commentAfter: 6,
            level: "⚫️ [PROBLEM]",
            title: "A failed status update still returns 200 and stops retries",
            body: "`completeWebhookEventRun` only logs update errors and never throws. Because it runs outside the `try`, a failure still answers 200 with `{ upserted: 1 }`. The platform treats the delivery as done and never retries, the claim stays `running`, and every redelivery is skipped as a duplicate. The invoice handler in this same push updates inside the `try` and throws on error.",
            suggestion: `try {
    await upsertSubscriptions(events);
    await completeWebhookEventRun(eventId); // throw on failure
} catch (error) {
    await releaseWebhookEventClaim(eventId);
    throw error;
}`,
        },
        {
            file: "src/activity/ui/LogRow.tsx",
            lineList: [
                { n: 182, kind: " ", text: '<div className="group relative" role="group">' },
                { n: 183, kind: " ", text: "    {label}" },
                { n: 184, kind: "-", text: "    {variant === 'compact' ? overlay(actions) : actions}" },
                { n: 184, kind: "+", text: '    <div className="hidden group-hover:block group-focus-within:block">' },
                { n: 185, kind: "+", text: "        {actions}" },
                { n: 186, kind: "+", text: "    </div>" },
                { n: 187, kind: " ", text: "</div>" },
            ],
            commentAfter: 3,
            level: "⚫️ [PROBLEM]",
            title: "Row actions are now unreachable by keyboard on every row",
            body: "Raised in the last review, and this push widens it. Every sidebar row now puts its buttons inside a `display: none` overlay. Those buttons are the only focusable elements in the row, so focus never enters the group and `group-focus-within` never fires. Keyboard and screen reader users can no longer edit or delete an entry.",
            suggestion: `<div className="opacity-0 pointer-events-none group-hover:opacity-100
    group-hover:pointer-events-auto group-focus-within:opacity-100
    group-focus-within:pointer-events-auto">`,
        },
        {
            file: "src/projects/ui/TitleInput.tsx",
            lineList: [
                { n: 37, kind: " ", text: "<input" },
                { n: 38, kind: " ", text: "    value={draft}" },
                { n: 39, kind: " ", text: "    onBlur={commit}" },
                { n: 40, kind: "+", text: "    onKeyDown={(event) => {" },
                { n: 41, kind: "+", text: "        if (event.key === 'Enter') event.currentTarget.blur();" },
                { n: 42, kind: "+", text: "    }}" },
                { n: 43, kind: " ", text: "/>" },
            ],
            commentAfter: 4,
            level: "⚫️ [PROBLEM]",
            title: "Enter commits text while an IME is still composing",
            body: "Korean, Japanese and Chinese input uses Enter to confirm a composition. Without an `isComposing` check, that Enter blurs the field and saves half typed text. The other Enter handlers in this repository already guard against it, and the app ships ko, ja and zh locales.",
            suggestion: "if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur();",
        },
    ] as const;

    const replyExampleList = [
        {
            question:
                "Monthly totals are off at month boundaries. `created_at >= thisMonthStart` compares strings, and `+00:00` and `.000Z` sort differently for the same instant. @proval can you confirm?",
            before: [
                "Confirmed. `toISOString()` always produces `.000Z`, while Postgres serializes `timestamptz` as `+00:00`. For a row exactly at the boundary the comparison sees `+` (0x2B) before `.` (0x2E), so the row lands in last month.",
                "`monthlyTotals` a few lines below already compares parsed dates. Doing the same here also matches the Reports filter:",
            ],
            code: `const createdAt = new Date(row.created_at);
const isThisMonth = createdAt >= monthStart;`,
            after: "This comparison predates the PR, so the line in the description saying month filters are unchanged needs this exception.",
        },
        {
            question:
                "Closing this group update for now. @proval can Dependabot skip this minor version until #318 lands?",
            before: [
                "`@dependabot ignore` will not apply here. This is a grouped PR from the cargo section of `.github/dependabot.yml`, so Dependabot cannot register a per version ignore.",
                "Next Monday's cargo run will open the same group again, and with `open-pull-requests-limit: 1` it also blocks the other updates. Add the ignore to the config instead:",
            ],
            code: `ignore:
  - dependency-name: "axum"
    versions: [">=0.8.5, <0.9"]
  - dependency-name: "tower-http"
    versions: [">=0.6.3, <0.7"]`,
            after: "Remove both entries once #318 is merged, or later minor updates stay hidden.",
        },
    ] as const;

    let activeReplyIndex = $state(0);

    $effect(() => {
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const timer = setInterval(() => (activeReplyIndex = (activeReplyIndex + 1) % replyExampleList.length), 10000);
        return () => clearInterval(timer);
    });
    const currentReply = $derived(replyExampleList[activeReplyIndex]);

    const summaryPartList = [
        { title: "Overview", body: "explains what the change does in plain words.", dot: "bg-neutral-400" },
        {
            title: "Good points",
            body: "name specific strengths with file and line, so good decisions get noticed too.",
            dot: "bg-(--diff-add-foreground)",
        },
        {
            title: "Main Issues",
            body: "keep only what needs action before merge.",
            dot: "bg-(--diff-remove-foreground)",
        },
    ] as const;

    const summaryOverview =
        "Checkout used to abort the entire batch when a ticket tier sold out. Now only the short carts land in `reservation_holds` and the rest keep confirming. The RPC returns `held` and `heldReservations`, and the admin tab adds a retry button to open holds. One gap: if the prefilter does not sum lines that share a `tier_id`, the batch wide rollback this PR set out to remove comes back.";

    const summaryGoodPointList = [
        "Open holds are guarded by a unique `cart_id` and SELECT only RLS, and writes go through `retry_reservation` and `resolve_reservation_hold` only (`ticket_hold.sql`, line 15). Clients cannot stamp `resolved_at` and a rerun cannot insert a hold twice.",
        "The batch test pins holds versus confirmations, FIFO races, idempotent reruns, retry after seats free up and authenticated hold release in one contract (`reservation_batch.sql`, line 228).",
        "Retry shows only for open, unpaid holds, so it never appears next to Confirm (`HoldsTab.tsx`, line 358).",
    ] as const;

    const summaryMainIssue =
        "Lines for the same ticket tier are checked one at a time (`ticket_hold.sql`, line 239). A shared tier can exceed the seats left and still pass the prefilter, so `insert_reservations_batch` aborts the whole batch.";

    const summaryAdditionalNote =
        "`canRetryHold` in `holdFlags.test.ts` copies the condition from `HoldsTab`. Importing the production helper would let the test catch Retry and Confirm showing at the same time.";

    let activeReviewIndex = $state(0);
    const currentReview = $derived(reviewExampleList[activeReviewIndex]);

    // Trusted page constants only: escapes HTML, then turns `code` spans into <code>.
    const inlineCode = (text: string) =>
        text
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replace(
                /`([^`]+)`/g,
                '<code class="rounded bg-neutral-100 px-1 py-0.5 font-mono text-[0.85em] text-neutral-900">$1</code>',
            );

    const beyondCardList = [
        {
            id: "reply",
            title: "Pull Request Reply",
            body: "Mention Proval in any thread. It checks claims against the code, finds the root cause and pushes back when a plan will not work.",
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
            title: "Issue Reply",
            icon: ["M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z", "M10 8l-2 2 2 2", "M14 8l2 2-2 2"],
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
            title: "Pull Request Reply",
            icon: ["M9 17l-5-5 5-5", "M20 18v-2a4 4 0 0 0-4-4H4"],
        },
        {
            title: "GitLab Integration",
            logo: GitLab,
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
            title: "OpenAI/Grok Subscription",
            icon: [
                "M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",
                "M16.5 7a.5.5 0 1 0 0 1 .5.5 0 1 0 0-1",
            ],
        },

        {
            title: "Forgejo/Gitea Integration",
            logo: Forgejo,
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
    class="relative -mt-15 overflow-hidden bg-linear-to-br from-(--primary) to-(--primary-text) text-white md:bg-[image:radial-gradient(circle_at_calc(100%_-_12rem)_calc(100%_-_10rem),rgb(255_255_255/0.25)_16rem,transparent_27rem),linear-gradient(to_bottom_right_in_oklab,var(--primary),var(--primary-text))]">
    <Container
        wide
        class="grid items-center gap-14 pt-32 pb-20 md:pt-40 md:pb-28 lg:min-h-[46rem] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-10">
        <div>
            <Eyebrow class="text-white/70">Bring your llm you trust</Eyebrow>
            <h1 class="mt-5 text-4xl leading-[1.05] font-semibold tracking-[-0.05em] md:text-6xl">
                Code Review Agent
                <span class="text-white/60">with any Model</span>
            </h1>
            <p class="mt-6 max-w-xl text-base leading-7 text-white/80 md:text-lg md:leading-8">
                Proval reviews pull requests on GitHub, GitLab and Forgejo, replies in threads and comments on issues.
                Bring any local model or API and keep your code on your network.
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
            </div>

            <p
                class="mt-12 flex flex-wrap items-center gap-x-2 gap-y-2 text-sm font-semibold tracking-tight text-white/90">
                Works with
                <span class="inline-flex items-center gap-1"><GitHub class="size-4" />GitHub</span>
                <span class="inline-flex items-center gap-1"><GitLab class="size-4" />GitLab</span>
                <span class="inline-flex items-center gap-1"><Forgejo class="size-4" />Forgejo</span>
            </p>
        </div>

        <ul
            class="relative mx-auto h-[23rem] w-full max-w-md overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_10%,black_90%,transparent)] md:h-[30rem]"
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
                        {#if "logo" in feature}
                            <feature.logo class="size-[1.125rem]" />
                        {:else}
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
                        {/if}
                    </span>
                    <span class="font-display text-lg font-semibold tracking-tight">{feature.title}</span>
                </li>
            {/each}
        </ul>
    </Container>
</section>

<section class="pt-20 pb-24 md:pt-24 md:pb-32">
    <Container wide class="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-center lg:gap-16">
        <div>
            <h2 class="text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-[2.75rem]">
                From a single server to your cluster.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                One image, two ports, a data volume and one secret. Start with Docker Compose and carry the same
                settings to Kubernetes.
            </p>
            <div
                class="mt-8 flex h-11 items-center gap-3 rounded-lg bg-neutral-50 pr-1.5 pl-4 font-mono text-[13px] ring-1 ring-neutral-200">
                <span class="text-neutral-400" aria-hidden="true">$</span>
                <code class="min-w-0 flex-1 truncate text-neutral-800">{keyCommand}</code>
                <Button
                    variant="ghost"
                    class="h-8 rounded-md px-2.5 font-mono text-xs text-neutral-500 hover:bg-white hover:text-neutral-900 hover:shadow-sm"
                    onclick={() => copy(keyCommand)}>
                    {copyStatus?.text === keyCommand ? copyStatus.label : "Copy"}
                </Button>
            </div>
            <p class="mt-2 text-xs text-neutral-500">
                Generates your <code class="font-mono">ENCRYPTION_KEY</code>
                value
            </p>
            <div class="mt-10 flex flex-wrap gap-x-6 gap-y-2">
                <ButtonLink href="/docs/quick-start" variant="primary">Read the quick start guide</ButtonLink>
                <ButtonLink href="/docs/kubernetes" variant="primary">Deploy on Kubernetes</ButtonLink>
            </div>
        </div>

        <div
            class="overflow-hidden rounded-xl bg-white font-mono text-[13px] leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_24px_60px_rgba(0,0,0,0.10)] ring-1 ring-neutral-200/80">
            <div class="flex items-center gap-3 border-b border-neutral-200/80 bg-white py-2 pr-2 pl-4">
                <span class="text-neutral-700">docker-compose.yml</span>
                <Button
                    variant="ghost"
                    class="ml-auto h-8 rounded-md px-2.5 font-mono text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
                    onclick={() => copy(dockerCompose)}>
                    {copyStatus?.text === dockerCompose ? copyStatus.label : "Copy"}
                </Button>
            </div>
            <div class="overflow-x-auto bg-neutral-50 py-4">
                {#each dockerCompose.trimEnd().split("\n") as line, i (i)}
                    <div class="flex">
                        <span class="w-12 shrink-0 pr-4 text-right text-neutral-400 select-none">{i + 1}</span>
                        <span class="pr-5 whitespace-pre text-neutral-800">
                            {@html line.replace(/^(\s*)(\w+:)/, '$1<span class="text-(--primary-text)">$2</span>')}
                        </span>
                    </div>
                {/each}
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div class="max-w-2xl">
                <Eyebrow>Integration</Eyebrow>
                <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                    Connect GitLab, Forgejo, or GitHub you already run.
                </h2>
            </div>
            <p class="max-w-sm text-base leading-7 text-neutral-600 md:text-right">
                Webhooks and host APIs connect your Git host to Proval. Review context goes to the model you run.
            </p>
        </div>

        <div class="mt-12 rounded-3xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-8">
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
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div class="max-w-2xl">
                <Eyebrow>Review</Eyebrow>
                <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                    Findings land on the exact line.
                </h2>
            </div>
            <p class="max-w-sm text-base leading-7 text-neutral-600 md:text-right">
                No wall of text. Each problem sits next to the code that causes it, with a fix you can apply.
            </p>
        </div>

        <div class="relative mt-10 overflow-hidden px-4 pt-2 pb-16 md:px-12">
            <div class="relative mx-auto max-w-4xl">
                <button
                    type="button"
                    aria-label="Previous example"
                    onclick={() =>
                        (activeReviewIndex =
                            (activeReviewIndex + reviewExampleList.length - 1) % reviewExampleList.length)}
                    class="absolute top-1/2 left-2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-500 shadow-md ring-1 ring-neutral-200 transition-colors hover:text-neutral-950 lg:-left-16">
                    <svg class="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                            d="M10 3L5 8l5 5"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round" />
                    </svg>
                </button>
                <button
                    type="button"
                    aria-label="Next example"
                    onclick={() => (activeReviewIndex = (activeReviewIndex + 1) % reviewExampleList.length)}
                    class="absolute top-1/2 right-2 z-10 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-500 shadow-md ring-1 ring-neutral-200 transition-colors hover:text-neutral-950 lg:-right-16">
                    <svg class="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path
                            d="M6 3l5 5-5 5"
                            stroke="currentColor"
                            stroke-width="1.5"
                            stroke-linecap="round"
                            stroke-linejoin="round" />
                    </svg>
                </button>
                {#key activeReviewIndex}
                    <div
                        class="relative mx-auto flex h-[46rem] max-w-4xl flex-col overflow-hidden rounded-xl bg-white font-mono text-[12px] leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_24px_60px_rgba(0,0,0,0.10)] ring-1 ring-neutral-200/80 md:h-[40rem] md:text-[13px]"
                        in:fade={{ duration: 200 }}>
                        <div
                            class="flex items-center gap-3 border-b border-neutral-200/80 bg-neutral-50/80 px-4 py-2.5">
                            <span class="truncate text-neutral-700">{currentReview.file}</span>
                            <span class="ml-auto shrink-0 text-(--diff-add-foreground)">
                                +{currentReview.lineList.filter((line) => line.kind === "+").length}
                            </span>
                            <span class="shrink-0 text-(--diff-remove-foreground)">
                                −{currentReview.lineList.filter((line) => line.kind === "-").length}
                            </span>
                        </div>
                        <div
                            class="min-h-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_bottom,black_85%,transparent)]">
                            {#each currentReview.lineList as line, i (i)}
                                <div
                                    class={[
                                        "flex",
                                        line.kind === "+" && "bg-(--diff-add)",
                                        line.kind === "-" && "bg-(--diff-remove)",
                                    ]}>
                                    <span class="w-12 shrink-0 pr-3 text-right text-neutral-400 select-none">
                                        {line.n}
                                    </span>
                                    <span
                                        class={[
                                            "w-5 shrink-0 select-none",
                                            line.kind === "+" && "text-(--diff-add-foreground)",
                                            line.kind === "-" && "text-(--diff-remove-foreground)",
                                        ]}>
                                        {line.kind}
                                    </span>
                                    <span class="min-w-0 truncate pr-4 whitespace-pre text-neutral-800">
                                        {line.text}
                                    </span>
                                </div>
                                {#if i === currentReview.commentAfter}
                                    <div
                                        class="border-y border-neutral-200/80 bg-neutral-50/60 px-3 py-4 font-sans md:pl-17">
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
                                                {currentReview.level}
                                                {currentReview.title}
                                            </p>
                                            <p class="mt-1.5 text-sm leading-6 text-neutral-600">
                                                {@html inlineCode(currentReview.body)}
                                            </p>
                                            <pre
                                                class="mt-3 overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-[12px] leading-5 text-neutral-100 md:text-[13px]"><code>{currentReview.suggestion}</code></pre>
                                        </div>
                                    </div>
                                {/if}
                            {/each}
                        </div>
                    </div>
                {/key}
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide class="grid gap-12 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-16">
        <div class="lg:order-last">
            <Eyebrow>Summary</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-[2.75rem]">
                Not just what is wrong.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Every push gets one summary comment. What changed, what was done well, and only the issues worth fixing
                now. Smaller details go to Additional Notes instead of piling up as comments.
            </p>
            <ul class="mt-8 space-y-4">
                {#each summaryPartList as part (part.title)}
                    <li class="flex gap-3">
                        <span class={["mt-2 size-2 shrink-0 rounded-full", part.dot]}></span>
                        <p class="text-sm leading-6 text-neutral-600">
                            <span class="font-semibold text-neutral-900">{part.title}</span>
                            {part.body}
                        </p>
                    </li>
                {/each}
            </ul>
        </div>

        <div class="rounded-2xl bg-neutral-100/80 p-1.5 ring-1 ring-neutral-200/80 md:p-2" aria-hidden="true">
            <div class="overflow-hidden rounded-xl bg-white shadow-sm">
                <div class="flex items-center gap-2 border-b border-neutral-200/80 bg-neutral-50/80 px-4 py-3 text-sm">
                    <Proval class="size-6 rounded-md" />
                    <span class="font-semibold text-neutral-900">Proval</span>
                    <span class="rounded-md bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-500">bot</span>
                    <span class="truncate text-neutral-400">commented on !212</span>
                    <span class="ml-auto shrink-0 text-neutral-400">just now</span>
                </div>
                <div
                    class="max-h-[57rem] space-y-4 overflow-hidden [mask-image:linear-gradient(to_bottom,black_88%,transparent)] px-5 py-5 text-sm leading-6 text-neutral-700 md:px-7 md:py-6">
                    <p>
                        The direction is clear. When a tier sells out, the cart is held instead of rolling back the
                        whole batch, and table permissions and the retry UI move together in one flow.
                    </p>
                    <h3 class="border-b border-neutral-200 pb-1.5 text-base font-semibold text-neutral-950">
                        Overview
                    </h3>
                    <h4 class="font-semibold text-neutral-950">Summary</h4>
                    <p>{@html inlineCode(summaryOverview)}</p>
                    <h4 class="font-semibold text-neutral-950">Good points</h4>
                    <ul class="space-y-2.5">
                        {#each summaryGoodPointList as point (point)}
                            <li class="flex gap-2">
                                <span class="shrink-0">🟢</span>
                                <span>{@html inlineCode(point)}</span>
                            </li>
                        {/each}
                    </ul>
                    <h3 class="border-b border-neutral-200 pt-2 pb-1.5 text-base font-semibold text-neutral-950">
                        Main Issues
                    </h3>
                    <p class="flex gap-2">
                        <span class="shrink-0">🚨</span>
                        <span>{@html inlineCode(summaryMainIssue)}</span>
                    </p>
                    <h3 class="border-b border-neutral-200 pt-2 pb-1.5 text-base font-semibold text-neutral-950">
                        Additional Notes
                    </h3>
                    <p>{@html inlineCode(summaryAdditionalNote)}</p>
                </div>
            </div>
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="max-w-2xl">
            <Eyebrow>Beyond Review</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                Set it once. It keeps working.
            </h2>
            <p class="mt-5 text-base leading-7 text-neutral-600 md:text-lg md:leading-8">
                Replies, issues and a small dashboard. All driven by repository webhooks.
            </p>
        </div>

        <div class="mt-12 grid gap-4 md:gap-6 lg:grid-cols-3">
            {#each beyondCardList as card (card.id)}
                <div
                    class={[
                        "flex flex-col overflow-hidden rounded-3xl bg-neutral-50 ring-1 ring-neutral-200/80",
                        card.id === "reply" && "lg:col-span-3 lg:flex-row-reverse",
                    ]}>
                    <div
                        class={[
                            "relative overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)] px-6 pt-8",
                            card.id === "reply" ? "h-[32rem] md:px-12 md:pt-10 lg:flex-1 lg:pl-0" : "h-72",
                        ]}>
                        <div
                            class="pointer-events-none absolute -top-24 left-1/2 size-80 -translate-x-1/2 rounded-full bg-primary/15 blur-3xl"
                            aria-hidden="true">
                        </div>
                        <div
                            class={[
                                "relative rounded-xl bg-white text-sm shadow-[0_1px_3px_rgba(0,0,0,0.06),0_16px_40px_rgba(0,0,0,0.08)] ring-1 ring-neutral-200/80",
                                card.id === "reply" && "mx-auto max-w-3xl lg:mx-0",
                            ]}
                            aria-hidden="true">
                            {#if card.id === "reply"}
                                <div class="grid grid-cols-1">
                                    {#key activeReplyIndex}
                                        <div
                                            class="space-y-5 p-5 [grid-area:1/1] md:p-6"
                                            in:fade={{ duration: 700 }}
                                            out:fade={{ duration: 700 }}>
                                            <div class="flex gap-3">
                                                <span
                                                    class="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-700">
                                                    M
                                                </span>
                                                <div class="min-w-0">
                                                    <p class="text-xs text-neutral-400">
                                                        <span class="font-semibold text-neutral-800">mina</span>
                                                        commented
                                                    </p>
                                                    <p class="mt-1 leading-6 text-neutral-700">
                                                        {@html inlineCode(currentReply.question).replace(
                                                            "@proval",
                                                            '<span class="font-medium text-primary">@proval</span>',
                                                        )}
                                                    </p>
                                                </div>
                                            </div>
                                            <div class="flex gap-3 border-t border-neutral-100 pt-5">
                                                <Proval class="size-8 shrink-0 rounded-md" />
                                                <div class="min-w-0 space-y-3 leading-6 text-neutral-700">
                                                    <p class="text-xs text-neutral-400">
                                                        <span class="font-semibold text-neutral-800">Proval</span>
                                                        replied
                                                    </p>
                                                    {#each currentReply.before as paragraph (paragraph)}
                                                        <p>{@html inlineCode(paragraph)}</p>
                                                    {/each}
                                                    <pre
                                                        class="overflow-x-auto rounded-lg bg-neutral-950 px-4 py-3 font-mono text-[12px] leading-5 text-neutral-100 md:text-[13px]"><code>{currentReply.code}</code></pre>
                                                    <p>{@html inlineCode(currentReply.after)}</p>
                                                </div>
                                            </div>
                                        </div>
                                    {/key}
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
                                                <p class="truncate text-xs text-neutral-400">
                                                    {row.type} · {row.model}
                                                </p>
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
                    <div
                        class={[
                            "px-6 pt-2 pb-7",
                            card.id === "reply" && "md:px-12 md:pb-9 lg:w-96 lg:shrink-0 lg:self-end",
                        ]}>
                        <h3 class="text-lg font-semibold tracking-tight text-neutral-950">{card.title}</h3>
                        <p class="mt-1.5 text-sm leading-6 text-neutral-500">{card.body}</p>
                        {#if card.id === "reply"}{/if}
                    </div>
                </div>
            {/each}
        </div>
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
            active ? "bg-white shadow-sm ring-neutral-200" : "ring-transparent hover:bg-white/70",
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

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide>
        <div class="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
            <div class="max-w-2xl">
                <Eyebrow>How agent works</Eyebrow>
                <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                    How the self-hosted code review agent works.
                </h2>
            </div>
            <p class="max-w-sm text-base leading-7 text-neutral-600 md:text-right">
                The same flow on every repository event. See how it runs.
            </p>
        </div>

        <div class="mt-12 rounded-3xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 md:p-6">
            <div class="relative grid gap-5 lg:h-96 lg:grid-cols-[auto_1fr] lg:items-stretch">
                <div class="flex w-full flex-col justify-center gap-2 lg:h-full lg:w-64 lg:shrink-0">
                    {#each reviewModeList as mode (mode.id)}
                        {@render modeOption(mode, activeMode === mode.id)}
                    {/each}
                </div>

                <div
                    class="relative flex min-h-72 items-center justify-center rounded-xl bg-white p-6 ring-1 ring-neutral-200/80 md:min-h-80 md:overflow-x-auto md:p-8 lg:h-full lg:min-h-0">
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
        </div>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32">
    <Container wide class="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-center lg:gap-16">
        <div>
            <Eyebrow>See it in action</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-[2.75rem]">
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
            <Eyebrow>Why Proval</Eyebrow>
            <h2 class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
                Privacy-first AI code review your team controls.
            </h2>
        </div>
        <ul class="mt-12 grid gap-4 sm:grid-cols-2 md:gap-6">
            {#each BENEFITS as benefit (benefit.title)}
                <li class="rounded-3xl bg-neutral-50 px-6 py-6 ring-1 ring-neutral-200/80 md:px-8 md:py-7">
                    <h3 class="text-lg font-semibold tracking-tight text-neutral-950">{benefit.title}</h3>
                    <p class="mt-1.5 text-sm leading-6 text-neutral-500">{benefit.body}</p>
                </li>
            {/each}
        </ul>
        <p class="mt-8 text-sm leading-6 text-neutral-500">
            See how Proval compares with
            <a href="/alternatives/coderabbit" class="underline underline-offset-2 hover:text-neutral-900">
                CodeRabbit
            </a>
            ,
            <a href="/alternatives/github-copilot" class="underline underline-offset-2 hover:text-neutral-900">
                GitHub Copilot
            </a>
            , and
            <a href="/alternatives/greptile" class="underline underline-offset-2 hover:text-neutral-900">Greptile</a>
            , or
            <a href="/alternatives" class="underline underline-offset-2 hover:text-neutral-900">
                browse every comparison
            </a>
            .
        </p>
    </Container>
</section>

<section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="faq-heading">
    <Container>
        <Eyebrow>FAQ</Eyebrow>
        <h2
            id="faq-heading"
            class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
            A few practical answers.
        </h2>

        <div class="mt-10 rounded-3xl bg-neutral-50 ring-1 ring-neutral-200/80">
            <div class="divide-y divide-neutral-200/80">
                {#each faqs as faq (faq.question)}
                    <div class="px-6 py-6 md:px-8">
                        <h3 class="font-semibold tracking-tight text-neutral-950">{faq.question}</h3>
                        <p class="mt-1.5 text-sm leading-6 text-neutral-500">{faq.answer}</p>
                    </div>
                {/each}
            </div>
        </div>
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
