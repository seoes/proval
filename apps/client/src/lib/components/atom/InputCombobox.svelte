<script lang="ts">
    import InputText from "./InputText.svelte";
    import { twMerge } from "tailwind-merge";

    interface Props {
        value?: string;
        suggestionList: readonly string[];
        placeholder?: string;
        disabled?: boolean;
        class?: string;
        id?: string;
    }

    let {
        value = $bindable(""),
        suggestionList,
        placeholder,
        disabled = false,
        class: className,
        id,
    }: Props = $props();

    let open = $state(false);
    let isFiltering = $state(false);
    let containerRef: HTMLDivElement | undefined = $state();
    let menuStyle = $state("");

    function updateMenuStyle() {
        if (!containerRef) return;
        const rect = containerRef.getBoundingClientRect();
        const gap = 4;
        const edgePadding = 12;
        const spaceBelow = window.innerHeight - rect.bottom - gap - edgePadding;
        const spaceAbove = rect.top - gap - edgePadding;
        const openAbove = spaceBelow < 180 && spaceAbove > spaceBelow;
        const availableSpace = Math.max(0, openAbove ? spaceAbove : spaceBelow);
        const maxHeight = availableSpace >= 120 ? Math.min(240, availableSpace) : Math.max(80, availableSpace);
        const vertical = openAbove
            ? `bottom: ${window.innerHeight - rect.top + gap}px;`
            : `top: ${rect.bottom + gap}px;`;
        menuStyle = `${vertical} left: ${rect.left}px; width: ${rect.width}px; max-height: ${maxHeight}px;`;
    }

    const filteredList = $derived.by(() => {
        const query = (value ?? "").trim().toLowerCase();
        if (!isFiltering || !query) {
            return suggestionList;
        }
        return suggestionList.filter((item) => item.toLowerCase().includes(query));
    });

    function select(item: string) {
        value = item;
        open = false;
        isFiltering = false;
    }

    function handleClickOutside(event: MouseEvent) {
        if (containerRef && !containerRef.contains(event.target as Node)) {
            open = false;
            isFiltering = false;
        }
    }

    $effect(() => {
        if (!open) return;
        updateMenuStyle();
        const handleReposition = () => updateMenuStyle();
        document.addEventListener("click", handleClickOutside);
        window.addEventListener("resize", handleReposition);
        window.addEventListener("scroll", handleReposition, { capture: true, passive: true });
        return () => {
            document.removeEventListener("click", handleClickOutside);
            window.removeEventListener("resize", handleReposition);
            window.removeEventListener("scroll", handleReposition, { capture: true });
        };
    });
</script>

<div
    bind:this={containerRef}
    class={twMerge("relative", className)}
    onfocusin={() => {
        if (!disabled) {
            open = true;
            isFiltering = false;
            updateMenuStyle();
        }
    }}
    oninput={() => {
        if (!disabled) {
            open = true;
            isFiltering = true;
            updateMenuStyle();
        }
    }}>
    <InputText {id} {placeholder} {disabled} bind:value />
    {#if open && filteredList.length > 0}
        <ul
            style={menuStyle}
            class="fixed z-50 overflow-x-hidden overflow-y-auto rounded-lg border border-border bg-popover text-popover-foreground shadow-lg"
            role="listbox">
            {#each filteredList as item (item)}
                <li>
                    <button
                        type="button"
                        role="option"
                        aria-selected={item === value}
                        class={twMerge(
                            "flex w-full cursor-pointer px-4 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent",
                            item === value && "bg-primary/10",
                        )}
                        onmousedown={(event) => event.preventDefault()}
                        onclick={() => select(item)}>
                        {item}
                    </button>
                </li>
            {/each}
        </ul>
    {/if}
</div>
