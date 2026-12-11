<script lang="ts">
    import Button from "$lib/components/atom/Button.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import { KeyIcon, OpenAiLogoIcon, PlusIcon } from "phosphor-svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import { truncateUrl } from "$lib/utils/label";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import fetchApi from "$lib/utils";
    import { formatLocalDateTime } from "$lib/utils/date.js";
    import type { ModelProviderResponse } from "@proval/types";
    import type { PageProps } from "./$types";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";

    const { data }: PageProps = $props();

    let addModelProviderModalOpen = $state(false);
    let modelProviderList = $derived(data.modelProviderList);

    async function onResetRateLimit(modelProvider: ModelProviderResponse) {
        const confirmed = await openConfirm(
            "Are you sure? This only clears the hold inside Proval. Check the actual LLM API usage before you continue.",
            { title: "Reset rate limit", confirmText: "Reset" },
        );
        if (!confirmed) return;

        const response = await fetchApi(`/model-provider/${modelProvider.id}/rate-limit/reset`, {
            method: "POST",
        });
        if (!response.ok) {
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            await openAlert(body.error ?? "Failed to reset rate limit");
            return;
        }

        await openAlert("The hold was cleared.");
        modelProviderList = modelProviderList.map((item) =>
            item.id === modelProvider.id ? { ...item, rateLimitResetAt: null, rateLimitDescription: null } : item,
        );
    }
</script>

{#snippet xaiLogo(className: string)}
    <svg class={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
            d="M6.469 8.776L16.512 23h-4.464L2.005 8.776H6.47zm-.004 7.9l2.233 3.164L6.467 23H2l4.465-6.324zM22 2.582V23h-3.659V7.764L22 2.582zM22 1l-9.952 14.095-2.233-3.163L17.533 1H22z" />
    </svg>
{/snippet}

{#snippet providerIcon(modelProvider: ModelProviderResponse, className: string)}
    {#if modelProvider.authMethod === "xai_oauth"}
        {@render xaiLogo(className)}
    {:else if modelProvider.provider === "anthropic"}
        <svg class={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path
                d="M17.304 3.541h-3.672l6.696 16.918H24Zm-10.608 0L0 20.459h3.744l1.37-3.553h7.005l1.37 3.553h3.744L10.536 3.541Zm-.371 10.223 2.291-5.946 2.292 5.946Z" />
        </svg>
    {:else}
        <OpenAiLogoIcon class={className} aria-hidden="true" />
    {/if}
{/snippet}

{#snippet providerBadgeList(modelProvider: ModelProviderResponse)}
    {@const earlyLimitList = [
        ["5h", modelProvider.earlyLimitFiveHourPercent],
        ["Week", modelProvider.earlyLimitWeeklyPercent],
        ["Month", modelProvider.earlyLimitMonthlyPercent],
    ].filter(([, percent]) => percent !== null)}
    <Badge variant="primary">
        {modelProvider.authMethod === "xai_oauth"
            ? "xAI OAuth"
            : modelProvider.authMethod === "openai_oauth"
              ? "OpenAI OAuth"
              : {
                    openai: "Chat Completions API",
                    openai_responses: "Responses API",
                    anthropic: "Anthropic API",
                }[modelProvider.provider]}
    </Badge>
    {#if modelProvider.oauthStatus === "reauthorization_required"}
        <Badge variant="warning">Reconnect required</Badge>
    {/if}
    {#if modelProvider.rateLimitResetAt}
        <Badge variant="danger">Rate limited</Badge>
    {/if}
    {#if earlyLimitList.length}
        <Badge variant="neutral">
            Early stop {earlyLimitList.map(([label, percent]) => `${label} ${percent}%`).join(" · ")}
        </Badge>
    {/if}
{/snippet}

{#snippet addModelProviderAction()}
    <Button
        onclick={() => (addModelProviderModalOpen = true)}
        size="sm"
        class="gap-1.5 text-foreground hover:text-foreground/70">
        <PlusIcon class="size-4" />
        Add Model Provider
    </Button>
{/snippet}

<DefaultLayout title="Model Provider" actions={addModelProviderAction}>
    {#if modelProviderList.length === 0}
        <div class="rounded-xl bg-card px-6 py-14 text-center elevated">
            <p class="text-sm text-muted-foreground">No model providers connected yet.</p>
            <Button primary onclick={() => (addModelProviderModalOpen = true)} size="sm" class="mt-4 gap-1.5">
                <PlusIcon class="size-4" />
                Add your first model provider
            </Button>
        </div>
    {:else}
        <div class="space-y-6">
            <div class="space-y-0.5 surface">
                {#each modelProviderList as modelProvider (modelProvider.id)}
                    <div
                        class="relative flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors {modelProvider.rateLimitResetAt
                            ? 'bg-destructive-muted/60 hover:bg-destructive-muted'
                            : 'hover:bg-muted'}">
                        <div
                            class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                            {@render providerIcon(modelProvider, "size-5")}
                        </div>
                        <div class="min-w-0 flex-1">
                            <a
                                href="/model-provider/{modelProvider.id}"
                                class="block truncate text-sm font-medium text-foreground after:absolute after:inset-0">
                                {modelProvider.label}
                            </a>
                            <p
                                class="truncate font-mono text-[11px] text-muted-foreground"
                                title={modelProvider.baseUrl}>
                                {truncateUrl(modelProvider.baseUrl)}
                            </p>
                        </div>
                        <div class="hidden shrink-0 flex-wrap justify-end gap-1.5 sm:flex">
                            {@render providerBadgeList(modelProvider)}
                        </div>
                        {#if modelProvider.rateLimitResetAt}
                            <div class="relative z-10 shrink-0">
                                <Button size="sm" secondary onclick={() => onResetRateLimit(modelProvider)}>
                                    Reset
                                </Button>
                            </div>
                        {/if}
                    </div>
                {/each}
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {#each modelProviderList as modelProvider (modelProvider.id)}
                    {@const limited = modelProvider.rateLimitResetAt !== null}
                    <div class="relative">
                        <a
                            href="/model-provider/{modelProvider.id}"
                            class="flex aspect-[8/5] flex-col rounded-2xl p-5 text-card-foreground elevated transition-transform hover:-translate-y-0.5 {limited
                                ? 'bg-destructive-muted'
                                : 'bg-card'}">
                            <div class="flex size-11 items-center justify-center rounded-xl bg-muted text-foreground">
                                {@render providerIcon(modelProvider, "size-6")}
                            </div>

                            <div class="mt-auto min-w-0 pt-4">
                                <p class="truncate text-base font-semibold tracking-tight text-foreground">
                                    {modelProvider.label}
                                </p>
                                <p
                                    class="mt-1 truncate font-mono text-[11px] text-muted-foreground"
                                    title={modelProvider.baseUrl}>
                                    {truncateUrl(modelProvider.baseUrl)}
                                </p>
                                <div class="mt-3 flex flex-wrap gap-1.5">
                                    {@render providerBadgeList(modelProvider)}
                                </div>
                            </div>

                            {#if modelProvider.rateLimitResetAt}
                                <p class="mt-3 line-clamp-3 text-xs text-destructive">
                                    {modelProvider.rateLimitDescription ?? "Quota is exhausted"}. Resets at {formatLocalDateTime(
                                        new Date(modelProvider.rateLimitResetAt),
                                    )}
                                </p>
                            {/if}
                        </a>
                        {#if limited}
                            <div class="absolute top-4 right-4 z-10">
                                <Button size="sm" secondary onclick={() => onResetRateLimit(modelProvider)}>
                                    Reset
                                </Button>
                            </div>
                        {/if}
                    </div>
                {/each}
            </div>
        </div>
    {/if}
</DefaultLayout>

<Modal bind:open={addModelProviderModalOpen}>
    <div class="space-y-4">
        <h2 class="text-lg font-semibold">Add Model Provider</h2>
        <p class="text-sm text-muted-foreground">Choose how to connect your model provider.</p>
        <div class="space-y-2">
            <Button
                secondary
                href="/model-provider/create/api-key"
                class="w-full justify-start gap-2 focus-visible:outline-none">
                <KeyIcon class="size-4 shrink-0" aria-hidden="true" />
                API Key
            </Button>
            <Button
                secondary
                href="/model-provider/create/openai"
                class="w-full justify-start gap-2 focus-visible:outline-none">
                <OpenAiLogoIcon class="size-4 shrink-0" aria-hidden="true" />
                OpenAI OAuth
            </Button>
            <Button
                secondary
                href="/model-provider/create/xai"
                class="w-full justify-start gap-2 focus-visible:outline-none">
                {@render xaiLogo("size-4 shrink-0")}
                xAI OAuth
            </Button>
        </div>
        <div class="flex justify-end">
            <Button text class="focus-visible:outline-none" onclick={() => (addModelProviderModalOpen = false)}>
                Cancel
            </Button>
        </div>
    </div>
</Modal>
