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
    <Button href="/repository/create" size="sm" class="gap-1.5 text-foreground hover:text-foreground/70">
        <PlusIcon class="size-4" />
        Add Repository
    </Button>
{/snippet}

<DefaultLayout title="Repository" actions={addRepositoryAction}>
    {#if data.repositoryList.length === 0}
        <div class="rounded-lg border border-border bg-card px-6 py-14 text-center">
            <p class="text-sm text-muted-foreground">No repositories connected yet.</p>
            <Button primary href="/repository/create" size="sm" class="mt-4 gap-1.5">
                <PlusIcon class="size-4" />
                Add your first repository
            </Button>
        </div>
    {:else}
        <div class="space-y-3">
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
                {@const subtitle = [repository.modelName.trim(), description].filter(Boolean).join(" · ")}
                {#snippet header()}
                    <div class="flex items-center justify-between">
                        <div class="ml-1.5 flex min-w-0 flex-col gap-0.5">
                            <span class="truncate text-sm text-foreground">{repository.path}</span>
                            {#if subtitle}
                                <span class="truncate text-xs text-muted-foreground">{subtitle}</span>
                            {/if}
                        </div>
                        {#if repository.lastUsedAt}
                            <span class="text-sm text-muted-foreground">
                                Last activity: {formatTimeAgo(repository.lastUsedAt)}
                            </span>
                        {:else}
                            <span class="text-sm text-muted-foreground">Not used</span>
                        {/if}
                    </div>
                {/snippet}
                {#snippet badge()}
                    <div class="flex w-full flex-col gap-2">
                        <div class="flex flex-wrap gap-1.5">
                            {#if repository.prEnabled && (repository.prReviewOnPush !== "off" || repository.prReviewOnTrigger)}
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
                        </div>
                        <div class="flex flex-wrap gap-1.5">
                            {#if repository.prEnabled && (repository.prReviewOnPush !== "off" || repository.prReviewOnTrigger) && repository.prInlineReview}
                                <Badge variant="warning">Inline Review</Badge>
                            {/if}
                            <Badge variant="neutral">{repository.language}</Badge>
                        </div>
                    </div>
                {/snippet}
                <ResourceCard href="/repository/{repository.id}" provider={repository.provider} {header} {badge} />
            {/each}
        </div>
    {/if}
</DefaultLayout>
