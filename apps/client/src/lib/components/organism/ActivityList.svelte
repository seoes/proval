<script lang="ts">
    import ResourceCard from "$lib/components/molecule/ResourceCard.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import { activityStatusBadge, activityTargetLabel, activityTypeLabel, approvalStatusBadge } from "$lib/utils/label";
    import { formatTimeAgo } from "$lib/utils";
    import type { Snippet } from "svelte";
    import type { ActivityResponse } from "@proval/types";

    interface Props {
        activityList: ActivityResponse[];
        viewAllHref?: string;
        showRepository?: boolean;
        empty?: Snippet;
    }

    const { activityList, viewAllHref, showRepository = false, empty }: Props = $props();
</script>

<div>
    {#if viewAllHref}
        <div class="mb-3 flex items-baseline justify-between gap-4 px-1">
            <h3 class="text-base font-semibold text-foreground">Recent activity</h3>
            <a href={viewAllHref} class="text-sm text-muted-foreground transition-colors hover:text-foreground">
                View all →
            </a>
        </div>
    {/if}
    {#if activityList.length === 0}
        <div class="surface px-4 py-8 text-center">
            {#if empty}
                {@render empty()}
            {:else}
                <p class="text-sm text-muted-foreground">No activity in this period.</p>
            {/if}
        </div>
    {:else}
        <div class="space-y-1 surface">
            {#each activityList as activity (activity.id)}
                {@const status = activityStatusBadge(activity.status)}
                {@const approvalBadge = approvalStatusBadge(activity)}
                {@const target = activityTargetLabel(activity.type, activity.targetIid)}
                {@const timeLabel = formatTimeAgo(activity.completedAt ?? activity.createdAt)}
                {@const isFailed = activity.status === "failed"}
                {@const isCanceled = activity.status === "canceled"}
                {#snippet header()}
                    <div class="min-w-0">
                        <p class="truncate text-sm font-medium {isFailed ? 'text-destructive' : 'text-foreground'}">
                            {showRepository ? activity.repositoryPath : target}
                            <span class="font-normal {isFailed ? 'text-destructive' : 'text-muted-foreground'}">
                                {#if showRepository}· {target}{/if}
                                · {activityTypeLabel(activity.type)}{#if activity.headSha}
                                    · {activity.headSha.slice(0, 7)}{/if}
                            </span>
                        </p>
                        {#if (isFailed || isCanceled) && activity.errorMessage}
                            <p
                                class="mt-0.5 truncate text-xs {isFailed
                                    ? 'text-destructive'
                                    : 'text-secondary-foreground'}">
                                {activity.errorMessage}
                            </p>
                        {/if}
                    </div>
                {/snippet}
                {#snippet badge()}
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {#if approvalBadge}
                        <Badge variant={approvalBadge.variant}>{approvalBadge.label}</Badge>
                    {/if}
                    <span class="text-xs text-muted-foreground lg:hidden">{activity.modelName}</span>
                    <span class="text-sm text-muted-foreground lg:hidden">{timeLabel}</span>
                    <Badge variant="neutral" class="hidden lg:inline-flex">{activity.modelName}</Badge>
                    <span class="hidden text-sm text-muted-foreground lg:inline">{timeLabel}</span>
                {/snippet}
                <ResourceCard
                    compact
                    embedded
                    href="/review/{activity.id}"
                    provider={activity.provider}
                    class="rounded-lg border-b-0 {isFailed
                        ? 'bg-destructive-muted/60 hover:bg-destructive-muted'
                        : 'bg-muted/50 hover:bg-muted'}"
                    {header}
                    {badge} />
            {/each}
        </div>
    {/if}
</div>
