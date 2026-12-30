<script lang="ts">
    import { invalidateAll } from "$app/navigation";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import ResourceCard from "$lib/components/molecule/ResourceCard.svelte";
    import { canManageRepository } from "$lib/permission";
    import { formatTimeAgo } from "$lib/utils";
    import { replyOptionBadge } from "$lib/utils/label";
    import { PlusIcon } from "phosphor-svelte";
    import RepositoryBulkEditModal from "./RepositoryBulkEditModal.svelte";
    import type { PageProps } from "./$types";

    const { data }: PageProps = $props();
    const canManage = $derived(canManageRepository(data.auth));

    let selectMode = $state(false);
    let selectedIdList = $state<number[]>([]);
    let bulkModalOpen = $state(false);

    const selectedRepositoryList = $derived(
        data.repositoryList.filter((repository) => selectedIdList.includes(repository.id)),
    );

    const allSelected = $derived(
        data.repositoryList.length > 0 && selectedIdList.length === data.repositoryList.length,
    );

    function toggleSelectMode() {
        selectMode = !selectMode;
        if (!selectMode) {
            selectedIdList = [];
            bulkModalOpen = false;
        }
    }

    function toggleRepository(id: number) {
        if (selectedIdList.includes(id)) {
            selectedIdList = selectedIdList.filter((item) => item !== id);
        } else {
            selectedIdList = [...selectedIdList, id];
        }
    }

    function selectAll() {
        selectedIdList = data.repositoryList.map((repository) => repository.id);
    }

    function clearSelection() {
        selectedIdList = [];
    }

    async function handleBulkApplied() {
        bulkModalOpen = false;
        selectMode = false;
        selectedIdList = [];
        await invalidateAll();
    }
</script>

{#snippet addRepositoryAction()}
    {#if canManage}
        <div class="flex items-center gap-2">
            {#if data.repositoryList.length > 0}
                <Button size="sm" secondary={!selectMode} primary={selectMode} onclick={toggleSelectMode}>
                    {selectMode ? "Done" : "Select"}
                </Button>
            {/if}
            <Button href="/repository/create" size="sm" class="gap-1.5 text-foreground hover:text-foreground/70">
                <PlusIcon class="size-4" />
                Add Repository
            </Button>
        </div>
    {/if}
{/snippet}

<DefaultLayout title="Repository" actions={addRepositoryAction}>
    {#if data.repositoryList.length === 0}
        <div class="rounded-xl bg-card px-6 py-14 text-center elevated">
            <p class="text-sm text-muted-foreground">No repositories connected yet.</p>
            {#if canManage}
                <Button primary href="/repository/create" size="sm" class="mt-4 gap-1.5">
                    <PlusIcon class="size-4" />
                    Add your first repository
                </Button>
            {/if}
        </div>
    {:else}
        <div class={selectMode && selectedIdList.length > 0 ? "pb-20" : ""}>
            {#if selectMode}
                <div class="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5">
                    <span class="text-sm text-muted-foreground">
                        <span class="font-medium text-foreground">{selectedIdList.length}</span>
                        of {data.repositoryList.length} selected
                    </span>
                    <div class="flex items-center gap-2">
                        <Button size="sm" secondary disabled={allSelected} onclick={selectAll}>Select all</Button>
                        <Button size="sm" text disabled={selectedIdList.length === 0} onclick={clearSelection}>
                            Clear
                        </Button>
                    </div>
                </div>
            {/if}

            <div class="space-y-1 surface">
                {#each data.repositoryList as repository (repository.id)}
                    {@const pullRequestReply = replyOptionBadge(
                        "Pull Request Reply",
                        repository.prEnabled && repository.prReplyEnabled,
                        repository.prMentionOnly,
                    )}
                    {@const issueReply = replyOptionBadge(
                        "Issue Reply",
                        repository.issueEnabled && repository.issueReplyEnabled,
                        repository.issueMentionOnly,
                    )}
                    {@const description = repository.description?.trim()}
                    {@const isSelected = selectedIdList.includes(repository.id)}
                    {#snippet header()}
                        <div class="flex items-center justify-between gap-3">
                            <div class="ml-1.5 flex min-w-0 flex-col gap-0.5">
                                <span class="truncate text-sm text-foreground">{repository.path}</span>
                                <p class="truncate text-xs text-muted-foreground">
                                    {repository.modelName}
                                    {#if description}· {description}{/if}
                                </p>
                            </div>
                            {#if repository.lastUsedAt}
                                <span class="shrink-0 text-sm text-muted-foreground">
                                    Last activity: {formatTimeAgo(repository.lastUsedAt)}
                                </span>
                            {:else}
                                <span class="shrink-0 text-sm text-muted-foreground">Not used</span>
                            {/if}
                        </div>
                    {/snippet}
                    {#snippet badge()}
                        {#if repository.prEnabled && (repository.prReviewOnPush !== "off" || repository.prReviewOnTrigger || Boolean(repository.prReviewOnReviewer))}
                            <Badge variant="success">Pull Request Review</Badge>
                        {/if}
                        {#if pullRequestReply}
                            <Badge variant={pullRequestReply.variant}>{pullRequestReply.label}</Badge>
                        {/if}
                        {#if repository.issueEnabled && repository.issueCommentOnOpenEnabled}
                            <Badge variant="success">Issue Review</Badge>
                        {/if}
                        {#if issueReply}
                            <Badge variant={issueReply.variant}>{issueReply.label}</Badge>
                        {/if}
                        {#if repository.prEnabled && (repository.prReviewOnPush !== "off" || repository.prReviewOnTrigger || Boolean(repository.prReviewOnReviewer)) && repository.prInlineReview}
                            <Badge variant="warning">Inline Review</Badge>
                        {/if}
                        <Badge variant="neutral">{repository.language || "Global default"}</Badge>
                    {/snippet}
                    {#if selectMode}
                        <label
                            class="flex cursor-pointer items-center gap-3 rounded-lg px-3 transition-colors {isSelected
                                ? 'bg-primary/5 ring-1 ring-primary/30'
                                : 'hover:bg-muted'}">
                            <input
                                type="checkbox"
                                checked={isSelected}
                                onchange={() => toggleRepository(repository.id)}
                                class="size-4 shrink-0 accent-primary" />
                            <div class="min-w-0 flex-1">
                                <ResourceCard
                                    embedded
                                    provider={repository.provider}
                                    class="border-b-0 bg-transparent px-1"
                                    {header}
                                    {badge} />
                            </div>
                        </label>
                    {:else}
                        <ResourceCard
                            embedded
                            href="/repository/{repository.id}"
                            provider={repository.provider}
                            class="rounded-lg border-b-0 bg-transparent hover:bg-muted"
                            {header}
                            {badge} />
                    {/if}
                {/each}
            </div>
        </div>

        {#if canManage && selectMode && selectedIdList.length > 0}
            <div
                class="fixed bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-4 rounded-xl border border-border bg-popover px-4 py-2.5 text-popover-foreground shadow-lg">
                <span class="whitespace-nowrap text-sm font-medium text-foreground">
                    {selectedIdList.length} selected
                </span>
                <div class="h-4 w-px bg-border"></div>
                <Button size="sm" text onclick={clearSelection}>Clear</Button>
                <Button size="sm" primary onclick={() => (bulkModalOpen = true)}>Edit selected</Button>
            </div>
        {/if}

        {#if canManage}
            <RepositoryBulkEditModal
                bind:open={bulkModalOpen}
                {selectedRepositoryList}
                modelList={data.modelList}
                knowledgeSourceList={data.knowledgeSourceList}
                onApplied={handleBulkApplied} />
        {/if}
    {/if}
</DefaultLayout>
