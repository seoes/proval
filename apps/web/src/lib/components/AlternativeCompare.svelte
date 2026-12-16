<script lang="ts">
    import type { Competitor } from "../alternative/competitorList";
    import { DEMO_URL } from "../constants";
    import Anthropic from "../icons/Anthropic.svelte";
    import Ollama from "../icons/Ollama.svelte";
    import OpenAI from "../icons/OpenAI.svelte";
    import OpenRouter from "../icons/OpenRouter.svelte";
    import ProvalMark from "../icons/Proval.svelte";
    import Container from "./Container.svelte";
    import Eyebrow from "./Eyebrow.svelte";

    let {
        competitor,
        relatedList,
        relatedTitle,
    }: {
        competitor: Competitor;
        relatedList: { slug: string; name: string; pricing: string }[];
        relatedTitle: string;
    } = $props();

    // Median of 146 benchmark reviews (apps/api/benchmark, batch full-790) on real open source pull requests.
    const reviewToken = { input: 89_000, cachedInput: 541_000, output: 51_000 };
    const modelTierList = [
        { name: "Frontier API", hint: "$3 in, $0.30 cached, $15 out per 1M tokens", price: [3, 0.3, 15] },
        { name: "Efficient API", hint: "$0.30 in, $0.03 cached, $1.20 out per 1M tokens", price: [0.3, 0.03, 1.2] },
        { name: "Local model", hint: "Runs on your GPU. No API fees", price: [0, 0, 0] },
    ];
    const migrationStepList = [
        { label: "Run Proval with Docker Compose", href: "/docs/quick-start" },
        { label: "Add your model provider", href: "/docs/set-llm" },
        { label: "Connect GitHub, GitLab, or Forgejo", href: "/docs" },
    ];

    let prCount = $state(200);
    let tierIndex = $state(1);

    const heroDiffList = [
        { number: "41", sign: " ", code: "  const session = await store.find(req);" },
        { number: "42", sign: "-", code: "  if (!session) return null;" },
        { number: "42", sign: "+", code: '  const token = readCookie(req, "sid");' },
        { number: "43", sign: "+", code: "  if (token == session.token) {" },
    ];
    const costList = $derived.by(() => {
        const [input, cached, output] = modelTierList[tierIndex].price;
        const provalPerReview =
            (reviewToken.input * input + reviewToken.cachedInput * cached + reviewToken.output * output) / 1e6;
        return [
            ...(competitor.pricePlanList ?? []).map((plan) => ({ ...plan, proval: false })),
            { name: `Proval with ${modelTierList[tierIndex].name}`, perReview: provalPerReview, proval: true },
        ].map((item) => ({ ...item, monthly: item.perReview * prCount }));
    });
    const maxMonthly = $derived(Math.max(...costList.map((item) => item.monthly), 1));

    function usd(value: number): string {
        return value.toLocaleString("en-US", {
            style: "currency",
            currency: "USD",
            maximumFractionDigits: value < 10 ? 2 : 0,
        });
    }
</script>

{#snippet heading(eyebrow: string, title: string, id: string)}
    <Eyebrow>{eyebrow}</Eyebrow>
    <h2 {id} class="mt-4 text-3xl leading-[1.1] font-semibold tracking-[-0.04em] text-neutral-700 md:text-5xl">
        {title}
    </h2>
{/snippet}

{#snippet mark(value: string | boolean)}
    {#if typeof value === "string"}
        {value}
    {:else if value}
        <svg class="mx-auto size-5 text-(--primary-text)" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path
                fill-rule="evenodd"
                d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
                clip-rule="evenodd" />
        </svg>
        <span class="sr-only">Yes</span>
    {:else}
        <span class="mx-auto block h-0.5 w-3 rounded-full bg-neutral-300" aria-hidden="true"></span>
        <span class="sr-only">No</span>
    {/if}
{/snippet}

<section
    class="relative -mt-15 overflow-hidden bg-linear-to-br from-(--primary) to-(--primary-text) text-white"
    aria-labelledby="alternative-hero">
    <div
        class="pointer-events-none absolute -top-40 -left-40 size-[36rem] rounded-full bg-white/15 blur-3xl"
        aria-hidden="true">
    </div>
    <Container
        wide
        class="relative grid items-center gap-14 pt-32 pb-20 md:pt-40 md:pb-28 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:gap-12">
        <div>
            <Eyebrow class="text-white/70">Proval vs {competitor.name}</Eyebrow>
            <h1 id="alternative-hero" class="mt-5 text-4xl leading-[1.05] font-semibold tracking-[-0.05em] md:text-6xl">
                {competitor.heroLead}
            </h1>
            <p class="mt-6 max-w-xl text-base leading-7 text-white/80 md:text-lg md:leading-8">{competitor.intro}</p>
            <div class="mt-10 flex flex-wrap items-center gap-3">
                <a
                    href="/docs/quick-start"
                    class="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 font-display text-[15px] font-semibold text-(--primary-text) shadow-lg shadow-black/10 transition-colors hover:bg-(--primary-muted)">
                    Get started
                    <span aria-hidden="true">→</span>
                </a>
                <a
                    href={DEMO_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex h-12 items-center rounded-full border border-white/30 px-6 font-display text-[15px] font-medium text-white transition-colors hover:bg-white/10">
                    Try the demo
                    <span class="sr-only">(opens in new tab)</span>
                </a>
            </div>
        </div>

        <div class="relative lg:pl-6">
            <figure
                class="overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-2xl ring-1 shadow-black/25 ring-black/5"
                aria-label="Proval inline review comment on a pull request diff">
                <div class="flex items-center justify-between border-b border-neutral-200/80 px-4 py-3">
                    <div class="flex items-center gap-1.5">
                        {#each [0, 1, 2] as dot (dot)}
                            <span class="size-2.5 rounded-full bg-neutral-200"></span>
                        {/each}
                        <span class="ml-3 font-mono text-xs text-neutral-700">src/auth/session.ts</span>
                    </div>
                    <span class="font-mono text-xs">
                        <span class="text-(--diff-add-foreground)">+2</span>
                        <span class="ml-1 text-(--diff-remove-foreground)">-1</span>
                    </span>
                </div>
                <div class="overflow-hidden py-2 font-mono text-[12px] leading-7 sm:text-[13px]">
                    {#each heroDiffList as line, index (index)}
                        <div
                            class={[
                                "flex border-l-[3px] whitespace-pre",
                                line.sign === "+" && "border-(--diff-add-foreground) bg-(--diff-add)",
                                line.sign === "-" && "border-(--diff-remove-foreground) bg-(--diff-remove)",
                                line.sign === " " && "border-transparent",
                            ]}>
                            <span class="w-9 shrink-0 pr-2 text-right text-neutral-400 select-none">{line.number}</span>
                            <span
                                class={[
                                    "w-6 shrink-0 text-center select-none",
                                    line.sign === "+" && "text-(--diff-add-foreground)",
                                    line.sign === "-" && "text-(--diff-remove-foreground)",
                                ]}>
                                {line.sign}
                            </span>
                            <span>{line.code}</span>
                        </div>
                    {/each}
                </div>
                <div class="mx-3 mb-3 rounded-xl ring-1 ring-neutral-200/80 sm:mx-4 sm:mb-4">
                    <div class="flex items-center gap-2 border-b border-neutral-200/80 px-4 py-2.5 text-[13px]">
                        <ProvalMark class="size-5 rounded-md" />
                        <span class="font-semibold">Proval</span>
                        <span class="truncate text-neutral-500">commented on lines +42 to +43</span>
                    </div>
                    <div class="px-4 py-3.5">
                        <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span class="size-2 rounded-full bg-(--diff-remove-foreground)"></span>
                            <span class="font-mono text-[11px] text-(--diff-remove-foreground)">[CRITICAL]</span>
                            <span class="text-sm font-semibold">Token compared in non constant time</span>
                        </p>
                        <p class="mt-1.5 text-[13px] leading-5 text-neutral-500">
                            == returns on the first mismatched character, so response timing leaks how much of a guessed
                            token is right.
                        </p>
                        <pre
                            class="mt-3 overflow-hidden rounded-lg bg-(--diff-add) px-3 py-2 font-mono text-[11px] leading-5 text-(--diff-add-foreground)">const a = Buffer.from(token);
const b = Buffer.from(session.token);
if (a.length === b.length && timingSafeEqual(a, b)) {"{"}</pre>
                    </div>
                </div>
            </figure>

            <div
                class="absolute -top-6 right-4 hidden items-center gap-3 rounded-2xl bg-white px-4 py-3 text-neutral-900 shadow-xl ring-1 shadow-black/15 ring-black/5 sm:flex">
                <span class="text-xs font-semibold">Your model</span>
                <span class="flex items-center gap-2 text-neutral-700">
                    <Ollama class="size-4" />
                    <OpenAI class="size-4" />
                    <Anthropic class="size-4" />
                    <OpenRouter class="size-4" />
                </span>
            </div>
            <div
                class="absolute -bottom-6 left-0 hidden items-center gap-3 rounded-2xl bg-white px-4 py-3 text-neutral-900 shadow-xl ring-1 shadow-black/15 ring-black/5 sm:flex">
                <span
                    class="flex size-8 items-center justify-center rounded-lg bg-(--primary-muted) text-(--primary-text)">
                    <svg
                        class="size-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.75"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        aria-hidden="true">
                        <rect x="3" y="4" width="18" height="7" rx="2" />
                        <rect x="3" y="13" width="18" height="7" rx="2" />
                        <path d="M7 7.5h.01M7 16.5h.01" />
                    </svg>
                </span>
                <span>
                    <span class="block text-xs font-semibold">Runs on your server</span>
                    <span class="block text-[11px] text-neutral-500">Code never touches a review SaaS</span>
                </span>
            </div>
        </div>
    </Container>
</section>

<section class="py-24 md:py-32" aria-labelledby="preview-heading">
    <Container wide class="grid gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-center lg:gap-16">
        <div>
            {@render heading("Review", "The review you expect, on your own server.", "preview-heading")}
            <p class="mt-5 text-base leading-7 text-neutral-600">
                Every push gets a summary and inline comments with a severity, a clear reason, and a code suggestion.
                Reply in the thread and Proval answers with the full pull request in context.
            </p>
        </div>
        <div class="rounded-2xl bg-neutral-100/80 p-1.5 ring-1 ring-neutral-200/80 md:p-2">
            <picture>
                <source srcset="/inline-review.webp" type="image/webp" />
                <img
                    src="/inline-review.png"
                    width="3134"
                    height="1644"
                    loading="lazy"
                    alt="Proval inline review comment with severity, explanation, and a code suggestion"
                    class="h-auto w-full rounded-xl shadow-sm" />
            </picture>
        </div>
    </Container>
</section>

{#if competitor.dataFlowList}
    <section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="flow-heading">
        <Container wide>
            {@render heading("Privacy", "Where your code goes.", "flow-heading")}
            <div class="mt-12 space-y-4">
                {#each [{ name: competitor.name, nodeList: competitor.dataFlowList, proval: false }, { name: "Proval", nodeList: ["Your Git provider", "Proval on your server", "The model you choose"], proval: true }] as lane (lane.name)}
                    <div
                        class={[
                            "grid items-center gap-4 rounded-3xl p-4 md:grid-cols-[8rem_minmax(0,1fr)] md:p-6",
                            lane.proval ? "bg-(--primary-muted)/60 ring-1 ring-(--primary)/20" : "bg-neutral-50",
                        ]}>
                        <p
                            class={[
                                "font-display text-lg font-semibold tracking-tight",
                                lane.proval ? "text-(--primary-text)" : "text-neutral-500",
                            ]}>
                            {lane.name}
                        </p>
                        <ol class="flex flex-col gap-2 sm:flex-row sm:items-center">
                            {#each lane.nodeList as node, index (node)}
                                {#if index > 0}
                                    <li class="hidden text-neutral-300 sm:block" aria-hidden="true">→</li>
                                {/if}
                                <li
                                    class={[
                                        "flex-1 rounded-xl border px-4 py-3 text-sm font-medium",
                                        lane.proval || index === 0
                                            ? "border-neutral-200 bg-white text-neutral-900"
                                            : "border-dashed border-neutral-300 bg-white/60 text-neutral-500",
                                    ]}>
                                    {node}
                                    <span class="mt-0.5 block text-xs font-normal text-neutral-400">
                                        {lane.proval || index === 0 ? "Your infrastructure" : "Third party"}
                                    </span>
                                </li>
                            {/each}
                        </ol>
                    </div>
                {/each}
            </div>
            <p class="mt-6 max-w-3xl text-sm leading-6 text-neutral-500">
                Proval stores reviews and activity in SQLite inside your container and encrypts access tokens and API
                keys with your own key. Point it at Ollama or llama.cpp and nothing leaves your network.
            </p>
        </Container>
    </section>
{/if}

<section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="compare-heading">
    <Container wide>
        {@render heading("Compare", `Proval and ${competitor.name}, side by side.`, "compare-heading")}
        <div class="mt-12 overflow-x-auto rounded-3xl ring-1 ring-neutral-200/80">
            <table class="w-full min-w-[40rem] border-collapse text-left text-sm">
                <colgroup>
                    <col class="w-[34%]" />
                    <col class="w-[33%]" />
                    <col class="w-[33%] bg-(--primary-muted)/40" />
                </colgroup>
                <thead>
                    <tr class="border-b border-neutral-200/80">
                        <th class="px-6 py-5"><span class="sr-only">Feature</span></th>
                        <th class="px-6 py-5 font-display text-base font-semibold text-neutral-500">
                            {competitor.name}
                        </th>
                        <th class="px-6 py-5 font-display text-base font-semibold text-(--primary-text)">
                            <span class="inline-flex items-center gap-1.5"><ProvalMark class="size-5" />Proval</span>
                        </th>
                    </tr>
                </thead>
                {#each competitor.compareGroupList as group (group.title)}
                    <tbody>
                        <tr>
                            <th
                                colspan="3"
                                scope="colgroup"
                                class="bg-neutral-50/80 px-6 pt-6 pb-2 font-mono text-[11px] font-medium tracking-widest text-neutral-400 uppercase">
                                {group.title}
                            </th>
                        </tr>
                        {#each group.rowList as row (row.label)}
                            <tr class="border-t border-neutral-100">
                                <th scope="row" class="px-6 py-4 font-medium text-neutral-900">{row.label}</th>
                                <td
                                    class={[
                                        "px-6 py-4 text-neutral-500",
                                        typeof row.competitor === "boolean" && "text-center",
                                    ]}>
                                    {@render mark(row.competitor)}
                                </td>
                                <td
                                    class={[
                                        "px-6 py-4 font-medium text-neutral-900",
                                        typeof row.proval === "boolean" && "text-center",
                                    ]}>
                                    {@render mark(row.proval)}
                                </td>
                            </tr>
                        {/each}
                    </tbody>
                {/each}
            </table>
        </div>
        {#if competitor.sourceList}
            <p class="mt-5 text-xs leading-6 text-neutral-400">
                Sources for {competitor.name}
                {#each competitor.sourceList as source, index (source.url)}
                    {index > 0 ? " · " : " "}
                    <a
                        href={source.url}
                        target="_blank"
                        rel="noopener nofollow"
                        class="underline decoration-neutral-300 underline-offset-2 hover:text-neutral-900">
                        {source.label}
                    </a>
                {/each}
                {#if competitor.verifiedAt}
                    · Verified on <time datetime={competitor.verifiedAt}>{competitor.verifiedAt}</time>
                {/if}
            </p>
        {/if}
    </Container>
</section>

{#if competitor.shortfallList}
    <section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="shortfall-heading">
        <Container wide>
            {@render heading("Honest take", `Where ${competitor.name} is ahead.`, "shortfall-heading")}
            <p class="mt-5 max-w-2xl text-base leading-7 text-neutral-600">
                {competitor.shortfallLead ??
                    `${competitor.name} is the more complete product today. If any of these matter to you, it is the safer choice.`}
            </p>
            <ul class="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {#each competitor.shortfallList as item (item.title)}
                    <li class="rounded-2xl bg-neutral-50 p-6 ring-1 ring-neutral-200/80">
                        <h3 class="font-semibold tracking-tight text-neutral-900">{item.title}</h3>
                        <p class="mt-2 text-sm leading-6 text-neutral-500">{item.body}</p>
                    </li>
                {/each}
            </ul>
        </Container>
    </section>
{/if}

{#if competitor.pricePlanList}
    <section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="cost-heading">
        <Container wide>
            {@render heading("Cost", "What a month of reviews costs.", "cost-heading")}
            <div class="mt-12 grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <div class="space-y-8 rounded-3xl bg-neutral-50 p-6 ring-1 ring-neutral-200/80 md:p-8">
                    <label class="block">
                        <span class="flex items-baseline justify-between text-sm font-medium text-neutral-900">
                            Pull requests per month
                            <span class="font-mono text-2xl font-semibold tracking-tight">{prCount}</span>
                        </span>
                        <input
                            type="range"
                            min="20"
                            max="2000"
                            step="20"
                            bind:value={prCount}
                            class="mt-4 w-full accent-(--primary)" />
                    </label>
                    <fieldset>
                        <legend class="text-sm font-medium text-neutral-900">Model for Proval</legend>
                        <div class="mt-3 space-y-2">
                            {#each modelTierList as tier, index (tier.name)}
                                <label
                                    class={[
                                        "flex cursor-pointer flex-col rounded-xl px-4 py-3 ring-1 transition-colors",
                                        tierIndex === index
                                            ? "bg-white ring-(--primary)"
                                            : "ring-neutral-200 hover:bg-white",
                                    ]}>
                                    <input
                                        type="radio"
                                        name="tier"
                                        value={index}
                                        bind:group={tierIndex}
                                        class="sr-only" />
                                    <span class="text-sm font-semibold text-neutral-900">{tier.name}</span>
                                    <span class="text-xs text-neutral-500">{tier.hint}</span>
                                </label>
                            {/each}
                        </div>
                    </fieldset>
                </div>

                <div class="flex flex-col rounded-3xl p-6 ring-1 ring-neutral-200/80 md:p-8">
                    <ul class="space-y-6" aria-live="polite">
                        {#each costList as item (item.name)}
                            <li>
                                <div class="flex items-baseline justify-between gap-4">
                                    <span
                                        class={[
                                            "text-sm font-medium",
                                            item.proval ? "text-(--primary-text)" : "text-neutral-600",
                                        ]}>
                                        {item.name}
                                    </span>
                                    <span class="font-mono text-xl font-semibold tracking-tight text-neutral-900">
                                        {usd(item.monthly)}
                                    </span>
                                </div>
                                <div class="mt-2 h-2.5 overflow-hidden rounded-full bg-neutral-100">
                                    <div
                                        class={[
                                            "h-full rounded-full transition-[width] duration-500",
                                            item.proval ? "bg-(--primary)" : "bg-neutral-300",
                                        ]}
                                        style:width="{(item.monthly / maxMonthly) * 100}%">
                                    </div>
                                </div>
                                <p class="mt-1 text-xs text-neutral-400">{usd(item.perReview)} per review</p>
                            </li>
                        {/each}
                    </ul>
                    <div class="mt-auto space-y-2 border-t border-neutral-100 pt-6 text-xs leading-5 text-neutral-500">
                        <p>
                            Proval tokens per review are the median of 146 benchmark reviews on real open source pull
                            requests, about 630k input (541k cached) and 51k output. Your numbers will differ, and the
                            dashboard shows actual usage per model and repository.
                        </p>
                        {#if competitor.pricingNote}
                            <p>{competitor.pricingNote}</p>
                        {/if}
                        <p>
                            With a frontier model Proval can cost as much as {competitor.name}. Choose it there for
                            control, not price.
                        </p>
                    </div>
                </div>
            </div>
        </Container>
    </section>
{/if}

{#if competitor.migration}
    <section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="migration-heading">
        <Container wide>
            {@render heading("Migration", `Moving from ${competitor.name}.`, "migration-heading")}
            <p class="mt-5 max-w-2xl text-base leading-7 text-neutral-600">
                Proval keeps settings per repository in the dashboard instead of a file in the repository. Most keys
                have a direct match.
            </p>
            <div class="mt-12 grid gap-4 lg:grid-cols-2">
                <div
                    class="overflow-hidden rounded-xl bg-white font-mono text-[13px] leading-6 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_24px_60px_rgba(0,0,0,0.10)] ring-1 ring-neutral-200/80">
                    <p class="border-b border-neutral-200/80 px-4 py-2.5 text-neutral-700">
                        {competitor.migration.file}
                    </p>
                    <div class="overflow-x-auto bg-neutral-50 py-4">
                        {#each competitor.migration.code.split("\n") as line, index (index)}
                            <div class="flex">
                                <span class="w-12 shrink-0 pr-4 text-right text-neutral-400 select-none">
                                    {index + 1}
                                </span>
                                <span class="pr-5 whitespace-pre text-neutral-800">
                                    {@html line
                                        .replace(/&/g, "&amp;")
                                        .replace(/</g, "&lt;")
                                        .replace(
                                            /^(\s*(?:- )?)([\w.]+:)/,
                                            '$1<span class="text-(--primary-text)">$2</span>',
                                        )}
                                </span>
                            </div>
                        {/each}
                    </div>
                </div>
                <ul class="divide-y divide-neutral-100 rounded-xl ring-1 ring-neutral-200/80">
                    {#each competitor.migration.mapList as item (item.from)}
                        <li
                            class="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 px-5 py-3.5 text-sm">
                            <code class="truncate font-mono text-[13px] text-neutral-500">{item.from}</code>
                            <span class="text-neutral-300" aria-hidden="true">→</span>
                            <span class="font-medium text-neutral-900">{item.to}</span>
                        </li>
                    {/each}
                </ul>
            </div>
            <ol class="mt-10 grid gap-3 sm:grid-cols-3">
                {#each migrationStepList as step, index (step.label)}
                    <li>
                        <a
                            href={step.href}
                            class="group flex h-full gap-3 rounded-2xl bg-neutral-50 p-5 ring-1 ring-neutral-200/80 transition-colors hover:bg-white">
                            <span class="font-mono text-sm font-semibold text-(--primary-text)">{index + 1}</span>
                            <span class="text-sm font-medium text-neutral-900 group-hover:underline">{step.label}</span>
                        </a>
                    </li>
                {/each}
            </ol>
            <p class="mt-6 text-sm text-neutral-500">
                You can run both bots on one repository while you compare. Turn on <strong>Mentioned only</strong>
                for Proval replies so they do not answer the same comment.
            </p>
        </Container>
    </section>
{/if}

<section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="decision-heading">
    <Container wide>
        {@render heading("Decision", "Which one fits your team.", "decision-heading")}
        <p class="mt-5 max-w-3xl text-base leading-7 text-neutral-600">{competitor.verdict}</p>
        {#if competitor.pickProvalList && competitor.pickCompetitorList}
            <div class="mt-12 grid gap-4 md:grid-cols-2">
                {#each [{ name: "Proval", itemList: competitor.pickProvalList, proval: true }, { name: competitor.name, itemList: competitor.pickCompetitorList, proval: false }] as pick (pick.name)}
                    <div
                        class={[
                            "rounded-3xl p-6 md:p-8",
                            pick.proval
                                ? "bg-(--primary-muted)/60 ring-1 ring-(--primary)/20"
                                : "bg-neutral-50 ring-1 ring-neutral-200/80",
                        ]}>
                        <h3 class="font-display text-xl font-semibold tracking-tight text-neutral-900">
                            Choose {pick.name} if
                        </h3>
                        <ul class="mt-5 space-y-3 text-sm leading-6 text-neutral-600">
                            {#each pick.itemList as item (item)}
                                <li class="flex gap-3">
                                    <span
                                        class={pick.proval ? "text-(--primary-text)" : "text-neutral-400"}
                                        aria-hidden="true">
                                        ✓
                                    </span>
                                    {item}
                                </li>
                            {/each}
                        </ul>
                    </div>
                {/each}
            </div>
        {/if}
    </Container>
</section>

{#if competitor.faqList}
    <section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="faq-heading">
        <Container>
            {@render heading("FAQ", "Common questions.", "faq-heading")}
            <div class="mt-10 rounded-3xl bg-neutral-50 ring-1 ring-neutral-200/80">
                <div class="divide-y divide-neutral-200/80">
                    {#each competitor.faqList as faq (faq.question)}
                        <div class="px-6 py-6 md:px-8">
                            <h3 class="font-semibold tracking-tight text-neutral-950">{faq.question}</h3>
                            <p class="mt-1.5 text-sm leading-6 text-neutral-500">{faq.answer}</p>
                        </div>
                    {/each}
                </div>
            </div>
        </Container>
    </section>
{/if}

<section class="border-t border-neutral-100 py-24 md:py-32" aria-labelledby="related-heading">
    <Container wide>
        {@render heading("More comparisons", relatedTitle, "related-heading")}
        <ul class="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {#each relatedList as item (item.slug)}
                <li>
                    <a
                        href={`/alternatives/${item.slug}`}
                        class="group flex h-full flex-col rounded-2xl bg-neutral-50 p-6 ring-1 ring-neutral-200/80 transition-colors hover:bg-white">
                        <span class="font-semibold tracking-tight text-neutral-900 group-hover:underline">
                            Proval vs {item.name}
                        </span>
                        <span class="mt-2 text-sm text-neutral-500">{item.pricing}</span>
                    </a>
                </li>
            {/each}
        </ul>
    </Container>
</section>

<section
    class="bg-linear-to-br from-(--primary) to-(--primary-text) py-24 text-white md:py-32"
    aria-labelledby="cta-heading">
    <Container wide class="flex flex-col items-start justify-between gap-10 md:flex-row md:items-end">
        <div>
            <h2 id="cta-heading" class="text-3xl leading-[1.1] font-semibold tracking-[-0.04em] md:text-5xl">
                Review your next pull request with Proval.
            </h2>
            <p class="mt-5 max-w-xl text-base leading-7 text-white/80">
                {competitor.ctaLead ??
                    `One container, your model, your Git provider. Run it next to ${competitor.name} and compare.`}
            </p>
        </div>
        <div class="flex shrink-0 flex-wrap gap-3">
            <a
                href="/docs/quick-start"
                class="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 font-display text-[15px] font-semibold text-(--primary-text) shadow-lg shadow-black/10 transition-colors hover:bg-(--primary-muted)">
                Get started
                <span aria-hidden="true">→</span>
            </a>
            <a
                href="/alternatives"
                class="inline-flex h-12 items-center rounded-full border border-white/30 px-6 font-display text-[15px] font-medium text-white transition-colors hover:bg-white/10">
                Other comparisons
            </a>
        </div>
    </Container>
</section>
