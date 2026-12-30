<script lang="ts">
    import { onMount } from "svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import MetricPanel, { type MetricItem } from "$lib/components/molecule/MetricPanel.svelte";
    import ActivityList from "$lib/components/organism/ActivityList.svelte";
    import TokenUsagePanel from "$lib/components/molecule/TokenUsagePanel.svelte";
    import DashboardRangeToggle from "$lib/components/molecule/DashboardRangeToggle.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import GitProviderIcon from "$lib/components/atom/GitProviderIcon.svelte";
    import { GearIcon } from "phosphor-svelte";
    import { canManageRepository } from "$lib/permission";
    import { replyOptionBadge } from "$lib/utils/label";
    import fetchApi from "$lib/utils";
    import { openAlert } from "$lib/store/modal";
    import type { PageProps } from "./$types";
    import type { ActivitySummaryResponse, DashboardRange } from "@proval/types";

    const OPEN_IN_GIT_LABEL = {
        github: "Open in GitHub",
        gitlab: "Open in GitLab",
        forgejo: "Open in Forgejo",
    } as const;

    const { data }: PageProps = $props();
    const canManage = $derived(canManageRepository(data.auth));

    const VALID_RANGES: DashboardRange[] = ["24h", "7d", "30d", "mtd", "year"];
    const rangeStorageKey = $derived(`proval.repository.${data.repositoryId}.range`);

    let activitySummary = $state<ActivitySummaryResponse>(data.activitySummary);
    let selectedRange = $state<DashboardRange>(data.activitySummary.range);
    let summaryLoading = $state(false);
    let summaryRequestId = 0;
    let headerBlockHeight = $state(0);
    let innerWidth = $state(0);

    // Text wraps on narrow screens and stretches the block, so keep the icon fixed below sm
    const headerIconBoxSize = $derived(innerWidth < 640 ? 56 : Math.max(headerBlockHeight, 56));
    const headerIconSize = $derived(Math.round(headerIconBoxSize * 0.52));

    const gitWebUrl = $derived.by(() => {
        const path = data.repository.path.replace(/^\//, "");
        if (!path) return null;
        if (data.repository.provider === "github") {
            return `https://github.com/${path}`;
        }
        if (!data.provider || data.provider.type === "github") {
            return null;
        }
        const base = data.provider.baseUrl.replace(/\/$/, "");
        return `${base}/${path}`;
    });

    const openInGitText = $derived(OPEN_IN_GIT_LABEL[data.repository.provider]);
    const headerSubtitle = $derived.by(() => {
        const modelName = data.repository.modelName.trim();
        const modelLabel = modelName ? `${modelName} (${data.repository.reasoningEffort ?? "default"})` : "";
        const description = data.repository.description?.trim();
        return [modelLabel, description].filter(Boolean).join(" · ");
    });

    const pullRequestReply = $derived(
        replyOptionBadge(
            "Pull Request Reply",
            data.repository.prEnabled && data.repository.prReplyEnabled,
            data.repository.prMentionOnly,
        ),
    );
    const issueReply = $derived(
        replyOptionBadge(
            "Issue Reply",
            data.repository.issueEnabled && data.repository.issueReplyEnabled,
            data.repository.issueMentionOnly,
        ),
    );

    const stats = $derived(activitySummary.stats);
    const statsItemList = $derived<MetricItem[]>([
        {
            label: "Total activity",
            value: stats.totalActivity,
            href: `/review?repository=${data.repositoryId}`,
        },
        {
            label: "Errors",
            value: stats.errors,
            error: stats.errors > 0,
            href: `/review?status=failed&repository=${data.repositoryId}`,
        },
        {
            label: "Pull Request Reviews",
            value: stats.prReviews,
            href: `/review?type=pr_review&repository=${data.repositoryId}`,
        },
        {
            label: "Pull Request Replies",
            value: stats.prReplies,
            href: `/review?type=pr_reply&repository=${data.repositoryId}`,
        },
        {
            label: "Issue Replies",
            value: stats.issueReplies,
            href: `/review?type=issue_reply&repository=${data.repositoryId}`,
        },
    ]);
    const recentList = $derived(activitySummary.recent);
    const tokenSeries = $derived(activitySummary.tokenSeries);
    const tokensByModel = $derived(activitySummary.tokensByModel);

    function parseStoredRange(value: string | null): DashboardRange | null {
        if (value && (VALID_RANGES as string[]).includes(value)) {
            return value as DashboardRange;
        }
        return null;
    }

    async function loadSummary(range: DashboardRange) {
        const requestId = ++summaryRequestId;
        summaryLoading = true;
        try {
            const response = await fetchApi(`/activity/summary?range=${range}&repository=${data.repositoryId}`);
            if (!response.ok) {
                throw new Error("Failed to load summary");
            }
            const next: ActivitySummaryResponse = await response.json();
            if (requestId !== summaryRequestId) return;
            activitySummary = next;
            selectedRange = activitySummary.range;
            try {
                localStorage.setItem(rangeStorageKey, activitySummary.range);
            } catch {
                // ignore
            }
        } catch {
            if (requestId !== summaryRequestId) return;
            selectedRange = activitySummary.range;
            await openAlert("Failed to load summary");
        } finally {
            if (requestId === summaryRequestId) {
                summaryLoading = false;
            }
        }
    }

    async function onRangeChange(range: DashboardRange) {
        if (range === selectedRange) return;
        selectedRange = range;
        await loadSummary(range);
    }

    onMount(() => {
        let stored: DashboardRange | null = null;
        try {
            stored = parseStoredRange(localStorage.getItem(rangeStorageKey));
        } catch {
            stored = null;
        }
        if (stored && stored !== selectedRange) {
            void onRangeChange(stored);
        }
    });
</script>

<svelte:window bind:innerWidth />

{#snippet rangeActions()}
    <DashboardRangeToggle value={selectedRange} onchange={onRangeChange} />
{/snippet}

<DefaultLayout title="Repository" actions={rangeActions}>
    <div class="space-y-8 {summaryLoading ? 'opacity-70 transition-opacity' : ''}">
        <div>
            <div class="flex flex-wrap items-start justify-between gap-4">
                <div class="flex min-w-0 items-start gap-3.5">
                    <div
                        class="flex shrink-0 items-center justify-center rounded-xl bg-muted"
                        style:width="{headerIconBoxSize}px"
                        style:height="{headerIconBoxSize}px">
                        <GitProviderIcon
                            provider={data.repository.provider}
                            class="shrink-0"
                            style="width: {headerIconSize}px; height: {headerIconSize}px;" />
                    </div>
                    <div class="min-w-0" bind:clientHeight={headerBlockHeight}>
                        <h1 class="pl-1 text-2xl font-semibold tracking-tight text-foreground">
                            {data.repository.path}
                        </h1>
                        {#if headerSubtitle}
                            <p class="mt-1 pl-1 text-sm text-muted-foreground">{headerSubtitle}</p>
                        {/if}
                        <div class="mt-2 flex flex-col gap-2">
                            <div class="flex flex-wrap gap-1.5">
                                {#if data.repository.prEnabled && (data.repository.prReviewOnPush !== "off" || data.repository.prReviewOnTrigger || Boolean(data.repository.prReviewOnReviewer))}
                                    <Badge variant="success">Pull Request Review</Badge>
                                {/if}
                                {#if pullRequestReply}
                                    <Badge variant={pullRequestReply.variant}>{pullRequestReply.label}</Badge>
                                {/if}
                                {#if data.repository.issueEnabled && data.repository.issueCommentOnOpenEnabled}
                                    <Badge variant="success">Issue Review</Badge>
                                {/if}
                                {#if issueReply}
                                    <Badge variant={issueReply.variant}>{issueReply.label}</Badge>
                                {/if}
                            </div>
                            <div class="flex flex-wrap gap-1.5">
                                {#if data.repository.prEnabled && (data.repository.prReviewOnPush !== "off" || data.repository.prReviewOnTrigger || Boolean(data.repository.prReviewOnReviewer)) && data.repository.prInlineReview}
                                    <Badge variant="warning">Inline Review</Badge>
                                {/if}
                                {#if data.repository.knowledgeEnabled}
                                    <Badge variant="neutral">
                                        {data.repository.knowledgeSelectionMode === "selected"
                                            ? `Knowledge (${data.repository.knowledgeSourceIdList.length})`
                                            : "Knowledge (Global)"}
                                    </Badge>
                                {/if}
                                <Badge variant="neutral">{data.repository.language || "Global default"}</Badge>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                    {#if gitWebUrl}
                        <a
                            href={gitWebUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="inline-flex h-8 items-center rounded-lg bg-card px-3 text-sm text-foreground elevated transition-colors hover:bg-accent">
                            {openInGitText}
                        </a>
                    {/if}
                    {#if canManage}
                        <a
                            href="/repository/{data.repository.id}/edit"
                            class="inline-flex size-8 items-center justify-center rounded-lg bg-card text-secondary-foreground elevated transition-colors hover:bg-accent"
                            aria-label="Repository settings">
                            <GearIcon class="size-4" />
                        </a>
                    {/if}
                </div>
            </div>
        </div>

        <div class="space-y-3">
            <TokenUsagePanel series={tokenSeries} range={selectedRange} byModel={tokensByModel} />
            <MetricPanel class="lg:grid-cols-5" itemList={statsItemList} />
        </div>

        <ActivityList activityList={recentList} viewAllHref={`/review?repository=${data.repositoryId}`} />
    </div>
</DefaultLayout>
