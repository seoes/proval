<script lang="ts">
    import type { Snippet } from "svelte";

    interface Props {
        children: Snippet;
        title: string;
        narrow?: boolean;
        actions?: Snippet;
    }
    const { children, title, narrow = false, actions }: Props = $props();

    const containerClass = $derived(narrow ? "max-w-lg" : "max-w-6xl");
</script>

<svelte:head>
    <title>{title} · Proval{import.meta.env.DEV ? " [DEV]" : ""}</title>
</svelte:head>

<div class="mx-auto {containerClass}">
    <div class="flex items-center justify-between gap-4">
        <h2 class="text-2xl font-semibold tracking-tight">{title}</h2>
        {#if actions}
            <div class="shrink-0">
                {@render actions()}
            </div>
        {/if}
    </div>
    <div class="mt-8">
        {@render children?.()}
    </div>
</div>
