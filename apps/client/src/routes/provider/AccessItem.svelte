<script lang="ts">
    import Button from "$lib/components/atom/Button.svelte";
    import GitProviderIcon from "$lib/components/atom/GitProviderIcon.svelte";
    import { TrashIcon } from "phosphor-svelte";
    import type { AccessResponse } from "@proval/types";

    type TestResult = { id: number; success: boolean; message: string };

    const iconButtonClass =
        "inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors";

    let {
        item,
        canManage = true,
        testResult,
        isTesting,
        onTest,
        onUpdateToken,
        onDelete,
    }: {
        item: AccessResponse;
        canManage?: boolean;
        testResult: TestResult | null;
        isTesting: boolean;
        onTest: () => void;
        onUpdateToken: () => void;
        onDelete: () => void;
    } = $props();
</script>

<div>
    <div
        class="relative flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg px-3 py-2.5 transition-colors hover:bg-muted">
        <div class="flex min-w-0 flex-1 items-center gap-2">
            <GitProviderIcon provider={item.provider} boxed />
            <div class="ml-1.5 min-w-0">
                {#if canManage}
                    <!-- Link covers the whole row so the action buttons can stay outside the anchor -->
                    <a
                        href="/provider/{item.id}/edit"
                        class="block truncate text-sm font-medium text-foreground after:absolute after:inset-0">
                        {item.name}
                    </a>
                {:else}
                    <p class="truncate text-sm font-medium text-foreground">{item.name}</p>
                {/if}
                <p class="truncate text-xs text-muted-foreground">{item.baseUrl}</p>
            </div>
        </div>
        {#if canManage}
            <div class="relative z-10 ml-auto flex shrink-0 items-center gap-3">
                <Button text size="sm" onclick={onTest} disabled={isTesting}>
                    {isTesting ? "Testing..." : "Test Connection"}
                </Button>
                <Button text size="sm" onclick={onUpdateToken}>Update Access Token</Button>
                <button
                    type="button"
                    class="{iconButtonClass} hover:bg-destructive-muted hover:text-destructive"
                    aria-label="Delete connection"
                    onclick={onDelete}>
                    <TrashIcon class="size-4" />
                </button>
            </div>
        {/if}
    </div>
    {#if testResult?.id === item.id}
        <div
            class="mx-3 mt-1 mb-2 flex items-center gap-2 rounded-lg px-3 py-2 text-sm {testResult.success
                ? 'bg-success-muted text-success'
                : 'bg-destructive-muted text-destructive'}">
            <span class="font-medium">{testResult.success ? "Connected" : "Failed"}:</span>
            {testResult.message}
        </div>
    {/if}
</div>
