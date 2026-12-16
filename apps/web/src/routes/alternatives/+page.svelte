<script lang="ts">
    import Container from "../../lib/components/Container.svelte";
    import Eyebrow from "../../lib/components/Eyebrow.svelte";
    import SeoHead from "../../lib/components/SeoHead.svelte";
    import { DEMO_URL } from "../../lib/constants";
    import Forgejo from "../../lib/icons/Forgejo.svelte";
    import GitHub from "../../lib/icons/GitHub.svelte";
    import GitLab from "../../lib/icons/GitLab.svelte";
    import ProvalMark from "../../lib/icons/Proval.svelte";
    import { breadcrumbLd, itemListLd } from "../../lib/seo";
    import type { PageData } from "./$types";

    let { data }: { data: PageData } = $props();

    type Summary = PageData["competitorList"][number]["summary"];
    type CriterionKey = Exclude<keyof Summary, "pricing" | "gitProviderList">;
    type GitProvider = Summary["gitProviderList"][number];

    const criterionList: { key: CriterionKey; label: string }[] = [
        { key: "pullRequest", label: "Pull Request" },
        { key: "issue", label: "Issue" },
        { key: "dataOwnership", label: "Full Data Ownership" },
        { key: "ownModel", label: "Your model" },
        { key: "openSource", label: "Open source" },
    ];
    // Only Proval hosts get an icon. The rest stay in the screen reader text and on mobile.
    const providerList: { key: GitProvider; label: string; icon?: typeof GitHub; color?: string }[] = [
        { key: "github", label: "GitHub", icon: GitHub, color: "text-(--brand-github)" },
        { key: "gitlab", label: "GitLab", icon: GitLab, color: "text-(--brand-gitlab)" },
        { key: "forgejo", label: "Forgejo", icon: Forgejo, color: "text-(--brand-forgejo)" },
        { key: "bitbucket", label: "Bitbucket" },
        { key: "azure-devops", label: "Azure DevOps" },
        { key: "gerrit", label: "Gerrit" },
    ];
    const PROVAL_PROVIDER_LIST: GitProvider[] = ["github", "gitlab", "forgejo"];
    const filterList: { key: CriterionKey | GitProvider; label: string }[] = [
        ...providerList.filter((provider) => provider.icon),
        ...criterionList,
    ];

    let query = $state("");
    let requiredList = $state<(CriterionKey | GitProvider)[]>([]);

    // ponytail: filters every row on the client, fine for hundreds. Paginate if this grows into thousands.
    const filteredList = $derived(
        data.competitorList.filter(
            (item) =>
                item.name.toLowerCase().includes(query.trim().toLowerCase()) &&
                requiredList.every(
                    (key) =>
                        item.summary.gitProviderList.includes(key as GitProvider) ||
                        item.summary[key as CriterionKey] === true,
                ),
        ),
    );

    const description = $derived(
        `Compare Proval with ${data.competitorList.length} code review and code quality tools, including ${data.competitorList
            .slice(0, 3)
            .map((item) => item.name)
            .join(", ")}, on price, data ownership, model choice, and Git provider support.`,
    );
    const jsonLd = $derived([
        breadcrumbLd([
            { name: "Home", path: "/" },
            { name: "Alternatives", path: "/alternatives" },
        ]),
        itemListLd({
            name: "AI code review alternatives",
            description,
            path: "/alternatives",
            itemList: data.competitorList.map((item) => ({
                name: `${item.name} alternative`,
                path: `/alternatives/${item.slug}`,
            })),
        }),
    ]);
</script>

{#snippet mark(value: boolean, label: string, proval = false)}
    {#if value}
        <svg
            class={["size-5", proval ? "text-(--primary-text)" : "text-neutral-700"]}
            viewBox="0 0 20 20"
            fill="currentColor"
            aria-hidden="true">
            <path
                fill-rule="evenodd"
                d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
                clip-rule="evenodd" />
        </svg>
    {:else}
        <span class="block h-0.5 w-3 rounded-full bg-neutral-300" aria-hidden="true"></span>
    {/if}
    <span class="sr-only">{label} {value ? "yes" : "no"}</span>
{/snippet}

{#snippet providers(list: GitProvider[])}
    <span class="flex flex-wrap items-center justify-center gap-2" aria-hidden="true">
        {#each providerList.filter((provider) => list.includes(provider.key)) as provider (provider.key)}
            {#if provider.icon}
                <provider.icon class="size-4 {provider.color}" />
            {:else}
                <span class="text-xs text-neutral-500">{provider.label}</span>
            {/if}
        {/each}
    </span>
    <span class="sr-only">
        Git providers {providerList
            .filter((provider) => list.includes(provider.key))
            .map((provider) => provider.label)
            .join(", ")}
    </span>
{/snippet}

<SeoHead
    title="Self-Hosted AI Code Review Alternatives | Proval"
    {description}
    path="/alternatives"
    ogImagePath="/og-alternatives.png"
    ogImageAlt="Proval AI code review alternatives"
    {jsonLd} />

<section
    class="relative -mt-15 overflow-hidden bg-linear-to-br from-(--primary) to-(--primary-text) text-white"
    aria-labelledby="alternatives-hub-heading">
    <div
        class="pointer-events-none absolute -top-40 -left-40 size-[36rem] rounded-full bg-white/15 blur-3xl"
        aria-hidden="true">
    </div>
    <Container wide class="relative pt-32 pb-40 md:pt-40 md:pb-48">
        <Eyebrow class="text-white/70">Alternatives</Eyebrow>
        <h1
            id="alternatives-hub-heading"
            class="mt-5 max-w-3xl text-4xl leading-[1.05] font-semibold tracking-[-0.05em] md:text-6xl">
            AI code review that runs on your server
        </h1>
        <p class="mt-6 max-w-2xl text-base leading-7 text-white/80 md:text-lg md:leading-8">
            Most review and code quality tools are SaaS that pick the model and bill per seat or per review. Proval is
            open source, self-hosted in one container, and uses the model you choose, so your code never leaves your
            control. See how it compares with
            {data.competitorList.length} tools.
        </p>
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
    </Container>
</section>

<section class="relative -mt-28 pb-24 md:-mt-36 md:pb-32" aria-labelledby="list-heading">
    <Container wide>
        <div class="rounded-3xl bg-white shadow-2xl ring-1 shadow-black/10 ring-neutral-200/80">
            <h2 id="list-heading" class="sr-only">All comparisons</h2>

            <div class="flex flex-col gap-4 border-b border-neutral-200/80 p-4 md:flex-row md:items-center md:p-5">
                <label class="relative block md:w-72">
                    <span class="sr-only">Search tools</span>
                    <svg
                        class="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-neutral-400"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        aria-hidden="true">
                        <circle cx="11" cy="11" r="7" />
                        <path d="m20 20-3.5-3.5" />
                    </svg>
                    <input
                        type="search"
                        bind:value={query}
                        placeholder="Search tools"
                        class="h-10 w-full rounded-full bg-neutral-50 pr-4 pl-10 text-sm ring-1 ring-neutral-200 outline-none placeholder:text-neutral-400 focus:bg-white focus:ring-(--primary)" />
                </label>
                <div class="flex flex-wrap gap-2" role="group" aria-label="Only show tools with">
                    {#each filterList as criterion (criterion.key)}
                        {@const active = requiredList.includes(criterion.key)}
                        <button
                            type="button"
                            aria-pressed={active}
                            onclick={() =>
                                (requiredList = active
                                    ? requiredList.filter((key) => key !== criterion.key)
                                    : [...requiredList, criterion.key])}
                            class={[
                                "h-8 rounded-full px-3.5 text-[13px] font-medium ring-1 transition-colors",
                                active
                                    ? "bg-(--primary-muted) text-(--primary-text) ring-(--primary)/40"
                                    : "text-neutral-600 ring-neutral-200 hover:bg-neutral-50",
                            ]}>
                            {criterion.label}
                        </button>
                    {/each}
                </div>
                <p class="text-xs text-neutral-400 md:ml-auto" aria-live="polite">
                    {filteredList.length} of {data.competitorList.length} tools
                </p>
            </div>

            <div
                class="hidden grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_repeat(5,minmax(0,0.75fr))_1.5rem] gap-4 border-b border-neutral-100 px-5 py-3 font-mono text-[11px] font-medium tracking-widest text-neutral-400 uppercase md:grid"
                aria-hidden="true">
                <span>Tool</span>
                <span>Pricing</span>
                <span class="text-center">Git provider</span>
                {#each criterionList as criterion (criterion.key)}
                    <span class="text-center">{criterion.label}</span>
                {/each}
            </div>

            <div
                class="grid gap-3 border-b border-neutral-100 bg-(--primary-muted)/40 px-5 py-4 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_repeat(5,minmax(0,0.75fr))_1.5rem] md:items-center md:gap-4">
                <p class="inline-flex items-center gap-2 font-display font-semibold text-(--primary-text)">
                    <ProvalMark class="size-5" />Proval
                </p>
                <p class="text-sm font-medium text-neutral-900">Free + your model tokens</p>
                <span class="hidden md:block">{@render providers(PROVAL_PROVIDER_LIST)}</span>
                {#each criterionList as criterion (criterion.key)}
                    <span class="hidden justify-center md:flex">{@render mark(true, criterion.label, true)}</span>
                {/each}
            </div>

            <ul>
                {#each filteredList as item (item.slug)}
                    <li
                        class="group relative grid gap-2 border-b border-neutral-100 px-5 py-4 transition-colors last:border-b-0 hover:bg-neutral-50 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_repeat(5,minmax(0,0.75fr))_1.5rem] md:items-center md:gap-4">
                        <a
                            href="/alternatives/{item.slug}"
                            class="font-display font-semibold text-neutral-900 group-hover:text-(--primary-text) after:absolute after:inset-0">
                            {item.name}
                            <span class="sr-only">alternative</span>
                        </a>
                        <p class="text-sm text-neutral-500">{item.summary.pricing}</p>
                        <span class="hidden md:block">{@render providers(item.summary.gitProviderList)}</span>
                        {#each criterionList as criterion (criterion.key)}
                            <span class="hidden justify-center md:flex">
                                {@render mark(item.summary[criterion.key], criterion.label)}
                            </span>
                        {/each}
                        <span
                            class="hidden text-neutral-300 transition-transform group-hover:translate-x-0.5 group-hover:text-(--primary-text) md:block"
                            aria-hidden="true">
                            →
                        </span>
                        <p class="flex flex-wrap gap-1.5 md:hidden">
                            {#each providerList.filter( (provider) => item.summary.gitProviderList.includes(provider.key), ) as provider (provider.key)}
                                <span class="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-600">
                                    {provider.label}
                                </span>
                            {/each}
                            {#each criterionList.filter((criterion) => item.summary[criterion.key]) as criterion (criterion.key)}
                                <span class="rounded-full bg-neutral-100 px-2.5 py-0.5 text-xs text-neutral-600">
                                    {criterion.label}
                                </span>
                            {/each}
                        </p>
                    </li>
                {:else}
                    <li class="px-5 py-16 text-center text-sm text-neutral-500">
                        No tool matches.
                        <button
                            type="button"
                            onclick={() => {
                                query = "";
                                requiredList = [];
                            }}
                            class="ml-1 font-medium text-(--primary-text) underline underline-offset-4">
                            Clear filters
                        </button>
                    </li>
                {/each}
            </ul>
        </div>
        <p class="mt-5 text-xs leading-6 text-neutral-400">Details and sources are on each comparison page.</p>
    </Container>
</section>

<section
    class="bg-linear-to-br from-(--primary) to-(--primary-text) py-24 text-white md:py-32"
    aria-labelledby="cta-heading">
    <Container wide class="flex flex-col items-start justify-between gap-10 md:flex-row md:items-end">
        <div>
            <h2 id="cta-heading" class="text-3xl leading-[1.1] font-semibold tracking-[-0.04em] md:text-5xl">
                Try it on your next pull request.
            </h2>
            <p class="mt-5 max-w-xl text-base leading-7 text-white/80">
                One container, your model, your Git provider. Run it next to the bot you use today and compare.
            </p>
        </div>
        <a
            href="/docs/quick-start"
            class="inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-white px-6 font-display text-[15px] font-semibold text-(--primary-text) shadow-lg shadow-black/10 transition-colors hover:bg-(--primary-muted)">
            Get started
            <span aria-hidden="true">→</span>
        </a>
    </Container>
</section>
