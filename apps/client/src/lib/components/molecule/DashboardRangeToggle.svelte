<script lang="ts">
    import type { DashboardRange } from "@proval/types";
    import { twMerge } from "tailwind-merge";

    interface Props {
        value: DashboardRange;
        onchange: (range: DashboardRange) => void;
        class?: string;
    }

    const { value, onchange, class: className }: Props = $props();

    const options: { value: DashboardRange; label: string }[] = [
        { value: "24h", label: "24h" },
        { value: "7d", label: "7d" },
        { value: "30d", label: "30d" },
        { value: "mtd", label: "MTD" },
        { value: "year", label: "Year" },
    ];

    const buttonList: HTMLButtonElement[] = $state([]);
    const active = $derived(buttonList[options.findIndex((option) => option.value === value)]);
</script>

<div
    class={twMerge("relative inline-flex gap-0.5 rounded-lg bg-card p-1 elevated", className)}
    role="group"
    aria-label="Dashboard time range">
    {#if active}
        <span
            aria-hidden="true"
            class="absolute top-1 bottom-1 rounded-md bg-primary shadow-[0_1px_2px_rgb(0_0_0/0.08)] transition-[left,width] duration-200 ease-out motion-reduce:transition-none dark:shadow-none"
            style:left="{active.offsetLeft}px"
            style:width="{active.offsetWidth}px">
        </span>
    {/if}
    {#each options as option, i (option.value)}
        <button
            bind:this={buttonList[i]}
            type="button"
            class={twMerge(
                "relative cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-200",
                value === option.value ? "text-primary-foreground" : "text-muted-foreground hover:text-foreground",
            )}
            aria-pressed={value === option.value}
            onclick={() => onchange(option.value)}>
            {option.label}
        </button>
    {/each}
</div>
