<script lang="ts">
    import type { Snippet } from "svelte";
    import type { SimpleIcon } from "simple-icons";
    import { twMerge } from "tailwind-merge";

    interface Props {
        label: string;
        description?: string;
        selected: boolean;
        onclick: () => void;
        children?: Snippet;
        icon?: SimpleIcon;
        disabled?: boolean;
        class?: string;
    }
    let {
        label,
        description,
        selected,
        onclick,
        children,
        icon,
        disabled = false,
        class: className,
    }: Props = $props();
</script>

<button
    type="button"
    {disabled}
    class={twMerge(
        `flex aspect-square cursor-pointer flex-col items-center justify-center rounded-lg border px-4 py-3 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
            selected
                ? "border-primary bg-primary/5 text-primary-text"
                : "border-border text-secondary-foreground hover:border-border-strong"
        }`,
        className,
    )}
    {onclick}>
    {#if icon}
        <div class="mx-auto mb-2 h-6 w-6">
            <svg width="100%" height="100%" viewBox="0 0 24 24" fill="currentColor">
                <path d={icon.path} />
            </svg>
        </div>
    {/if}
    {#if children}
        <div class="mb-2">
            {@render children()}
        </div>
    {/if}
    <p class="text-sm font-medium">{label}</p>
    {#if description}
        <p class="mt-1 text-xs text-muted-foreground">{description}</p>
    {/if}
</button>
