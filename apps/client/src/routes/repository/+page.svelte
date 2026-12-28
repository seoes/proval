<script lang="ts">
    import ResourceCard from "$lib/components/molecule/ResourceCard.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import { PlusIcon } from "phosphor-svelte";
    import { replyOptionBadge } from "$lib/utils/label";
    import type { PageProps } from "./$types";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import { formatTimeAgo } from "$lib/utils";

    const { data }: PageProps = $props();
</script>

{#snippet addRepositoryAction()}
    <div class="flex items-center gap-2">
        {#if data.repositoryList.length > 0}
            <Button href="/repository/bulk-edit" size="sm" secondary>Bulk Edit</Button>
        {/if}
        <Button href="/repository/create" size="sm" class="gap-1.5 text-foreground hover:text-foreground/70">
            <PlusIcon class="size-4" />
            Add Repository
        </Button>
    </div>
{/snippet}

<DefaultLayout title="Repository" actions={addRepositoryAction}>
    {#if data.repositoryList.length === 0}
        <div class="rounded-xl bg-card px-6 py-14 text-center elevated">
            <p class="text-sm text-muted-foreground">No repositories connected yet.</p>
            <Button primary href="/repository/create" size="sm" class="mt-4 gap-1.5">
                <PlusIcon class="size-4" />
                Add your first repository
            </Button>
        </div>
    {:else}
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
                <ResourceCard
                    embedded
                    href="/repository/{repository.id}"
                    provider={repository.provider}
                    class="rounded-lg border-b-0 bg-transparent hover:bg-muted"
                    {header}
                    {badge} />
            {/each}
        </div>
    {/if}
</DefaultLayout>
