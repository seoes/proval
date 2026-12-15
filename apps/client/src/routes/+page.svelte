<script lang="ts">
    import { onMount } from "svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import SetupCheckList, {
        type SetupStep,
        type SetupStepStatus,
    } from "$lib/components/organism/SetupCheckList.svelte";
    import TokenUsagePanel from "$lib/components/molecule/TokenUsagePanel.svelte";
    import DashboardRangeToggle from "$lib/components/molecule/DashboardRangeToggle.svelte";
    import MetricPanel from "$lib/components/molecule/MetricPanel.svelte";
    import ResourceCard from "$lib/components/molecule/ResourceCard.svelte";
    import ActivityList from "$lib/components/organism/ActivityList.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import GitProviderIcon from "$lib/components/atom/GitProviderIcon.svelte";
    import { activityStatusBadge, activityTargetLabel, activityTypeLabel } from "$lib/utils/label";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import { openAlert } from "$lib/store/modal";
    import type { PageProps } from "./$types";
    import type { ActivityResponse, ActivitySummaryResponse, DashboardRange } from "@proval/types";

    const { data }: PageProps = $props();

    const SETUP_TOTAL = 3;
    const RANGE_STORAGE_KEY = "proval.dashboard.range";
    const VALID_RANGES: DashboardRange[] = ["24h", "7d", "30d", "mtd", "year"];

    const modelCount = $derived(data.modelList.length);
    const providerCount = $derived(data.accessList.length + data.installationList.length);
    // Expired holds are cleared lazily by the queue, so hide them here.
    const rateLimitedList = $derived(
        data.modelList.filter(
            (modelProvider) => modelProvider.rateLimitResetAt && new Date(modelProvider.rateLimitResetAt) > new Date(),
        ),
    );
    const repositoryCount = $derived(data.repositoryList.length);

    let activitySummary = $state<ActivitySummaryResponse>(data.activitySummary);
    let selectedRange = $state<DashboardRange>(data.activitySummary.range);
    let summaryLoading = $state(false);
    let summaryRequestId = 0;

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
            const response = await fetchApi(`/activity/summary?range=${range}`);
            if (!response.ok) {
                throw new Error("Failed to load summary");
            }
            const next: ActivitySummaryResponse = await response.json();
            if (requestId !== summaryRequestId) return;
            activitySummary = next;
            selectedRange = activitySummary.range;
            try {
                localStorage.setItem(RANGE_STORAGE_KEY, activitySummary.range);
            } catch {
                // ignore quota / private mode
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
            stored = parseStoredRange(localStorage.getItem(RANGE_STORAGE_KEY));
        } catch {
            stored = null;
        }
        if (stored && stored !== selectedRange) {
            void onRangeChange(stored);
        }
    });

    function resolveStepStatus(complete: boolean, blocked: boolean, isCurrent: boolean): SetupStepStatus {
        if (complete) return "complete";
        if (blocked) return "blocked";
        if (isCurrent) return "current";
        return "pending";
    }

    const setupSteps = $derived.by((): SetupStep[] => {
        const hasModel = modelCount > 0;
        const hasProvider = providerCount > 0;
        const hasRepository = repositoryCount > 0;

        const modelCurrent = !hasModel;
        const providerCurrent = !hasProvider;
        const repositoryBlocked = !hasProvider;
        const repositoryCurrent = hasProvider && !hasRepository;

        return [
            {
                id: "model-provider",
                title: "Connect a model provider",
                description: "Add a model provider for reviews and replies.",
                href: "/model-provider/create/api-key",
                ctaLabel: "Add model provider",
                manageLabel: "Manage →",
                complete: hasModel,
                status: resolveStepStatus(hasModel, false, modelCurrent),
            },
            {
                id: "provider",
                title: "Connect a Git provider",
                description: "Link GitLab, Forgejo, or GitHub.",
                href: "/provider",
                ctaLabel: "Set up provider",
                manageLabel: "Manage →",
                complete: hasProvider,
                status: resolveStepStatus(hasProvider, false, providerCurrent),
            },
            {
                id: "repository",
                title: "Add a repository",
                description: "Choose a repo and configure review policies.",
                href: "/repository/create",
                ctaLabel: "Add repository",
                manageLabel: "Manage →",
                complete: hasRepository,
                blocked: repositoryBlocked,
                blockedReason: repositoryBlocked ? "Connect a Git provider first." : undefined,
                status: resolveStepStatus(hasRepository, repositoryBlocked, repositoryCurrent),
            },
        ];
    });

    const completedSetupCount = $derived(setupSteps.filter((step) => step.complete).length);
    const isSetupComplete = $derived(completedSetupCount === SETUP_TOTAL);

    const activeReviewCount = $derived(
        data.repositoryList.filter(
            (repository) =>
                repository.prEnabled &&
                (repository.prReviewOnPush !== "off" ||
                    repository.prReviewOnTrigger ||
                    Boolean(repository.prReviewOnReviewer)),
        ).length,
    );

    const stats = $derived(activitySummary.stats);
    const recentList = $derived(activitySummary.recent);
    const tokenSeries = $derived(activitySummary.tokenSeries);
    const tokensByModel = $derived(activitySummary.tokensByModel);
    const tokensByRepository = $derived(activitySummary.tokensByRepository);
    const inProgressList = $derived(activitySummary.inProgress);

    function activityTimeLabel(activity: ActivityResponse): string {
        return formatTimeAgo(activity.completedAt ?? activity.createdAt);
    }
</script>

{#snippet rangeActions()}
    <DashboardRangeToggle value={selectedRange} onchange={onRangeChange} />
{/snippet}

<DefaultLayout title="Dashboard" actions={rangeActions}>
    <div class="space-y-10 {summaryLoading ? 'opacity-70 transition-opacity' : ''}">
        {#if !isSetupComplete}
            <SetupCheckList steps={setupSteps} completedCount={completedSetupCount} totalCount={SETUP_TOTAL} />
        {/if}

        <div class="space-y-3">
            {#if rateLimitedList.length > 0}
                <div class="space-y-1 surface">
                    {#each rateLimitedList as modelProvider (modelProvider.id)}
                        {#snippet header()}
                            <div class="flex min-w-0 items-center gap-3">
                                <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-red-500">
                                    <svg
                                        class="size-6 text-white"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke="currentColor"
                                        stroke-width="3"
                                        stroke-linecap="round"
                                        aria-hidden="true">
                                        <circle cx="12" cy="12" r="9" />
                                        <path d="M5.6 5.6l12.8 12.8" />
                                    </svg>
                                </div>
                                <div class="min-w-0">
                                    <p class="truncate text-sm font-medium text-foreground">{modelProvider.label}</p>
                                    <p class="truncate text-xs text-destructive">
                                        {modelProvider.rateLimitDescription}, resumes {new Date(
                                            modelProvider.rateLimitResetAt!,
                                        ).toLocaleString(undefined, {
                                            month: "short",
                                            day: "numeric",
                                            hour: "2-digit",
                                            minute: "2-digit",
                                        })}
                                    </p>
                                </div>
                            </div>
                        {/snippet}
                        {#snippet badge()}
                            <Badge variant="danger">Rate limited</Badge>
                        {/snippet}
                        <ResourceCard
                            href="/model-provider"
                            compact
                            embedded
                            class="rounded-lg border-b-0 bg-transparent hover:bg-destructive-muted"
                            {header}
                            {badge} />
                    {/each}
                </div>
            {/if}

            {#if inProgressList.length > 0}
                <div class="grid grid-cols-2 gap-2 surface sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                    {#each inProgressList as activity (activity.id)}
                        {@const status = activityStatusBadge(activity.status)}
                        {@const pathPartList = activity.repositoryPath.split("/")}
                        {@const isStarted = activity.status === "started"}
                        <a
                            href="/review/{activity.id}"
                            class="flex aspect-4/3 min-w-0 flex-col justify-between rounded-lg bg-muted/60 p-4 transition-colors hover:bg-muted">
                            <div class="flex items-start justify-between gap-2">
                                <GitProviderIcon provider={activity.provider} boxed class="bg-card" />
                                <Badge variant={status.variant}>{status.label}</Badge>
                            </div>
                            <div class="min-w-0">
                                <p class="truncate text-xs text-muted-foreground">
                                    {pathPartList.slice(0, -1).join("/")}
                                </p>
                                <p class="truncate text-base font-semibold text-foreground">{pathPartList.at(-1)}</p>
                                <p class="mt-0.5 truncate text-sm text-secondary-foreground">
                                    {activityTargetLabel(activity.type, activity.targetIid)} · {activityTypeLabel(
                                        activity.type,
                                    )}
                                </p>
                                <div class="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                                    <span class="relative flex size-2">
                                        {#if isStarted}
                                            <span
                                                class="absolute inline-flex size-full animate-ping rounded-full bg-primary opacity-60">
                                            </span>
                                        {/if}
                                        <span
                                            class="relative inline-flex size-2 rounded-full {isStarted
                                                ? 'bg-primary'
                                                : 'bg-border-strong'}">
                                        </span>
                                    </span>
                                    <span class="truncate">{activityTimeLabel(activity)} · {activity.modelName}</span>
                                </div>
                            </div>
                        </a>
                    {/each}
                </div>
            {/if}
            <TokenUsagePanel
                series={tokenSeries}
                range={selectedRange}
                byModel={tokensByModel}
                byRepository={tokensByRepository} />
            <MetricPanel
                class="lg:grid-cols-5"
                itemList={[
                    { label: "Total activity", value: stats.totalActivity, href: "/review" },
                    { label: "Errors", value: stats.errors, href: "/review?status=failed", error: stats.errors > 0 },
                    { label: "Pull Request Reviews", value: stats.prReviews, href: "/review?type=pr_review" },
                    { label: "Pull Request Replies", value: stats.prReplies, href: "/review?type=pr_reply" },
                    { label: "Issue Replies", value: stats.issueReplies, href: "/review?type=issue_reply" },
                ]} />
        </div>

        <ActivityList activityList={recentList} viewAllHref="/review" showRepository />

        <div class="hidden sm:block">
            <h3 class="mb-3 px-1 text-base font-semibold text-foreground">Connection</h3>
            <MetricPanel
                class="grid-cols-3 lg:grid-cols-3"
                itemList={[
                    { label: "Model providers", value: modelCount, href: "/model-provider" },
                    { label: "Git providers", value: providerCount, href: "/provider" },
                    {
                        label: "Repositories",
                        value: repositoryCount,
                        href: "/repository",
                        sublabel: repositoryCount > 0 ? `${activeReviewCount} with PR review enabled` : undefined,
                    },
                ]} />
        </div>
    </div>
</DefaultLayout>
