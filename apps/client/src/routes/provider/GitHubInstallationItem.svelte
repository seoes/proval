<script lang="ts">
    import GitProviderIcon from "$lib/components/atom/GitProviderIcon.svelte";
    import { TrashIcon } from "phosphor-svelte";
    import type { GitHubInstallationResponse } from "@proval/types";

    let {
        installation,
        canManage = true,
        onDelete,
    }: {
        installation: GitHubInstallationResponse;
        canManage?: boolean;
        onDelete: () => void;
    } = $props();
</script>

<div class="flex items-center justify-between gap-3 rounded-lg px-3 py-2.5">
    <div class="flex min-w-0 items-center gap-2">
        <GitProviderIcon provider="github" boxed />
        <div class="ml-1.5 min-w-0">
            <p class="truncate text-sm font-medium text-foreground">
                {installation.accountName || `Account #${installation.installationId}`}
            </p>
            <p class="truncate text-xs text-muted-foreground">
                {installation.accountType}
            </p>
        </div>
    </div>
    {#if canManage}
        <button
            type="button"
            class="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive-muted hover:text-destructive"
            aria-label="Remove connected account"
            onclick={onDelete}>
            <TrashIcon class="size-4" />
        </button>
    {/if}
</div>
