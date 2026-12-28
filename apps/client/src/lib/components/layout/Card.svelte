<script lang="ts">
    import type { Snippet } from "svelte";

    interface Props {
        children: Snippet;
        shadow?: boolean;
        title?: string;
        spaceY?: boolean;
        compact?: boolean;
    }
    let { children, shadow = false, title, spaceY = false, compact = false }: Props = $props();
</script>

<div>
    {#if title}
        <div class="mb-3 pl-1">
            <h3 class="text-base font-medium text-foreground">{title}</h3>
        </div>
    {/if}
    <div
        class="rounded-xl {spaceY ? (compact ? 'space-y-4' : 'space-y-6') : ''} {shadow
            ? 'elevated'
            : ''} bg-card {compact ? 'px-5 py-3.5' : 'px-6 py-5'} text-card-foreground">
        {@render children()}
    </div>
</div>
