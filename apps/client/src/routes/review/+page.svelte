<script lang="ts">
    import { browser } from "$app/environment";
    import { goto } from "$app/navigation";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import ActivityList from "$lib/components/organism/ActivityList.svelte";
    import Button from "$lib/components/atom/Button.svelte";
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

    <ActivityList activityList={data.reviewList} showRepository>
        {#snippet empty()}
            {#if filterActive}
                <p class="text-sm text-muted-foreground">No reviews match these filters.</p>
                <div class="mt-4">
                    <Button text size="sm" onclick={clearFilter}>Clear filters</Button>
                </div>
            {:else}
                <p class="text-sm text-muted-foreground">No reviews yet.</p>
            {/if}
        {/snippet}
    </ActivityList>

    {#if data.reviewList.length > 0}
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
