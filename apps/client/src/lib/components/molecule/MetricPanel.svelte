<script lang="ts" module>
    export type MetricItem = {
        label: string;
        value: number;
        href?: string;
        error?: boolean;
        sublabel?: string;
    };
</script>

<script lang="ts">
    import { twMerge } from "tailwind-merge";

    interface Props {
        itemList: MetricItem[];
        class?: string;
    }

    const { itemList, class: className }: Props = $props();
</script>

<div class={twMerge("grid grid-cols-2 gap-1 surface lg:grid-cols-4", className)}>
    {#each itemList as item (item.label)}
        <svelte:element
            this={item.href ? "a" : "div"}
            href={item.href}
            class="block rounded-lg px-4 py-3 {item.href ? 'transition-colors hover:bg-muted' : ''}">
            <p class="text-sm text-muted-foreground">{item.label}</p>
            <p
                class="mt-1 text-3xl font-semibold tracking-tight tabular-nums {item.error
                    ? 'text-destructive'
                    : 'text-foreground'}">
                {item.value.toLocaleString()}
            </p>
            {#if item.sublabel}
                <p class="mt-1 text-xs text-muted-foreground">{item.sublabel}</p>
            {/if}
        </svelte:element>
    {/each}
</div>
