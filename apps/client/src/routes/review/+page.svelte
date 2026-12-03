<script lang="ts">
    import { browser } from "$app/environment";
    import { goto } from "$app/navigation";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import ResourceCard from "$lib/components/molecule/ResourceCard.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import { activityStatusBadge, activityTargetLabel, activityTypeLabel } from "$lib/utils/label";
    import { formatTimeAgo } from "$lib/utils";
    import type { PageProps } from "./$types";
    import ReviewFilterBar from "./ReviewFilterBar.svelte";
    import { buildReviewHref, hasReviewFilter, persistReviewListSearch, type ReviewFilter } from "./filterQuery.js";

    const { data }: PageProps = $props();

    const hasNext = $derived(data.page * data.limit < data.total);
    const hasPrev = $derived(data.page > 1);
    const showPagination = $derived(data.total > data.limit);
    const filterActive = $derived(
        hasReviewFilter({
            page: data.page,
            statusList: data.statusList,
            typeList: data.typeList,
            repositoryIdList: data.repositoryIdList,
            from: data.from,
            to: data.to,
        }),
    );

    const currentFilter = $derived.by(
        (): ReviewFilter => ({
            page: data.page,
            statusList: data.statusList,
            typeList: data.typeList,
            repositoryIdList: data.repositoryIdList,
            from: data.from,
            to: data.to,
        }),
    );

    function navigateFilter(filter: ReviewFilter) {
        void goto(buildReviewHref(filter), { keepFocus: true, noScroll: true });
    }

    function clearFilter() {
        void goto("/review", { keepFocus: true, noScroll: true });
    }

    function paginationHref(page: number): string {
        return buildReviewHref({ ...currentFilter, page });
    }

    $effect(() => {
        if (!browser) return;
        persistReviewListSearch(currentFilter);
    });
</script>

<DefaultLayout title="Review">
    <ReviewFilterBar
        filter={currentFilter}
        repositoryList={data.repositoryList}
        showClear={filterActive}
        onFilterChange={navigateFilter}
        onClear={clearFilter} />

    {#if data.reviewList.length === 0}
        <div class="rounded-lg border border-border bg-card px-6 py-14 text-center">
            {#if filterActive}
                <p class="text-sm text-muted-foreground">No reviews match these filters.</p>
                <div class="mt-4">
                    <Button text size="sm" onclick={clearFilter}>Clear filters</Button>
                </div>
            {:else}
                <p class="text-sm text-muted-foreground">No reviews yet.</p>
            {/if}
        </div>
    {:else}
        <div class="overflow-hidden rounded-lg border border-border bg-card">
            {#each data.reviewList as review (review.id)}
                {@const status = activityStatusBadge(review.status)}
                {@const target = activityTargetLabel(review.type, review.targetIid)}
                {@const typeLabel = activityTypeLabel(review.type)}
                {@const timeLabel = formatTimeAgo(review.createdAt)}
                {#snippet header()}
                    <div class="min-w-0">
                        <p class="truncate text-sm font-medium text-foreground">
                            {review.repositoryPath}
                            <span class="font-normal text-muted-foreground">
                                · {target} · {typeLabel}{#if review.headSha}
                                    · <span class="font-mono">{review.headSha.slice(0, 7)}</span>{/if}
                            </span>
                        </p>
                        {#if review.status === "failed" && review.errorMessage}
                            <p class="mt-0.5 line-clamp-2 text-xs text-destructive lg:line-clamp-1">
                                {review.errorMessage}
                            </p>
                        {/if}
                    </div>
                {/snippet}
                {#snippet badge()}
                    <Badge variant={status.variant}>{status.label}</Badge>
                    <span class="text-xs text-muted-foreground lg:hidden">{review.modelName}</span>
                    <span class="text-sm text-muted-foreground lg:hidden">{timeLabel}</span>
                    <Badge variant="neutral" class="hidden lg:inline-flex">{review.modelName}</Badge>
                    <span class="hidden text-sm text-muted-foreground lg:inline">{timeLabel}</span>
                {/snippet}
                <ResourceCard
                    compact
                    embedded
                    href="/review/{review.id}"
                    provider={review.provider}
                    class={review.status === "failed" ? "bg-destructive-muted/40 lg:bg-destructive-muted/30" : ""}
                    {header}
                    {badge} />
            {/each}
        </div>

        {#if showPagination}
            <div class="mt-4 flex items-center justify-between text-sm text-secondary-foreground">
                <span>Page {data.page}</span>
                <div class="flex gap-2">
                    {#if hasPrev}
                        <Button secondary href={paginationHref(data.page - 1)} size="sm">Previous</Button>
                    {:else}
                        <Button secondary disabled size="sm">Previous</Button>
                    {/if}
                    {#if hasNext}
                        <Button secondary href={paginationHref(data.page + 1)} size="sm">Next</Button>
                    {:else}
                        <Button secondary disabled size="sm">Next</Button>
                    {/if}
                </div>
            </div>
        {/if}
    {/if}
</DefaultLayout>
