<script lang="ts">
    import { goto } from "$app/navigation";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Spinner from "$lib/components/atom/Spinner.svelte";
    import {
        activityModelLabel,
        activityStatusBadge,
        activityTargetLabel,
        activityTypeLabel,
        approvalStatusBadge,
    } from "$lib/utils/label";
    import { formatDuration, formatTimeAgo } from "$lib/utils";
    import fetchApi from "$lib/utils";
    import { activityTargetWebUrl, viewInProviderLabel } from "../../repository/[id]/load.js";
    import type {
        ActivityLogEntry,
        ActivityLogResponse,
        ActivityResponse,
        ActivityStatusResponse,
        ArtifactResponse,
    } from "@proval/types";
    import type { PageProps } from "./$types";
    import { readReviewListBackHref } from "../filterQuery.js";
    import { untrack } from "svelte";
    import { MediaQuery, SvelteSet } from "svelte/reactivity";
    import { CaretRightIcon, WrenchIcon } from "phosphor-svelte";
    import { CODE_HIGHLIGHT_CLASS, messageHtml, serializeActivityLogList } from "./activity-log.js";
    import { buildArtifactDocument } from "@proval/asset/artifact";
    import regularFont from "@proval/asset/font/WantedSansStd-Regular.woff2?inline";
    import semiBoldFont from "@proval/asset/font/WantedSansStd-SemiBold.woff2?inline";
    import tokenCss from "@proval/asset/token.css?raw";
    import { theme } from "$lib/store/theme.js";
    import { toolIconRecord, transformToolName } from "$lib/utils/tool.js";

    const POLL_MS = 1000;
    const ARTIFACT_BASE_CSS = `${tokenCss}
@font-face { font-family: "Wanted Sans Std"; font-weight: 400; src: url("${regularFont}") format("woff2"); }
@font-face { font-family: "Wanted Sans Std"; font-weight: 600 800; src: url("${semiBoldFont}") format("woff2"); }`;

    const { data }: PageProps = $props();
    let review = $derived<ActivityResponse>(data.review);
    let log = $state<ActivityLogResponse | null>(null);
    const openRowKeySet = new SvelteSet<number>();
    let pollInFlight = false;
    let pollAgain = false;
    const status = $derived(activityStatusBadge(review.status));
    const approvalBadge = $derived(approvalStatusBadge(review));
    const target = $derived(activityTargetLabel(review.type, review.targetIid));
    const typeLabel = $derived(activityTypeLabel(review.type));
    const detailTimeLabelOption = { absoluteAfterMinutes: 60 };
    const formatDetailTime = (date: Date) => formatTimeAgo(date, detailTimeLabelOption);
    const isSameSecond = (a: Date | string, b: Date | string) =>
        Math.abs(Math.trunc(new Date(a).getTime() / 1000) - Math.trunc(new Date(b).getTime() / 1000)) <= 5;
    const showQueuedAtBeforeStarted = $derived(
        review.startedAt != null && !isSameSecond(review.queuedAt, review.startedAt),
    );

    let runningClockMs = $state(Date.now());
    $effect(() => {
        if (review.status !== "started") {
            return;
        }
        const timer = setInterval(() => {
            runningClockMs = Date.now();
        }, POLL_MS);
        return () => clearInterval(timer);
    });

    const runningDurationLabel = $derived(
        review.status === "started" && review.startedAt
            ? formatDuration(review.startedAt, new Date(runningClockMs))
            : null,
    );

    const showFinishedTimeline = $derived(
        review.status === "completed" || review.status === "failed" || review.status === "canceled",
    );
    const finishedDurationLabel = $derived(
        showFinishedTimeline && review.startedAt && review.completedAt
            ? formatDuration(review.startedAt, review.completedAt)
            : null,
    );
    const showStatusMessage = $derived(
        (review.status === "failed" || review.status === "canceled") && Boolean(review.errorMessage),
    );
    const showFullErrorButton = $derived.by(() => {
        const message = review.errorMessage;
        if (!showStatusMessage || !message) {
            return false;
        }
        return message.split("\n").length > 5 || message.length > 400;
    });

    let isRetrying = $state(false);
    let selectedLabel = $state<string | null>(null);

    const canRetry = $derived(
        (review.status === "failed" || review.status === "canceled") &&
            review.repositoryId != null &&
            (review.type === "pr_review" ||
                review.type === "issue_open" ||
                ((review.type === "pr_reply" || review.type === "issue_reply") && review.targetCommentId != null)),
    );
    const isQueuedOrStarted = $derived(review.status === "queued" || review.status === "started");
    const canCancel = $derived(isQueuedOrStarted);

    let isCanceling = $state(false);

    const backToListHref = $derived(readReviewListBackHref());

    const targetWebUrl = $derived(activityTargetWebUrl(review, data.provider));
    const viewInGitLabel = $derived(viewInProviderLabel(review.provider));

    async function onRetry(): Promise<void> {
        if (isRetrying || !canRetry) return;

        const retryMessageRecord: Record<ActivityResponse["type"], string> = {
            pr_review:
                "Queue a new activity and run the pull request review again? This may post another review or comment on the pull request.",
            pr_reply:
                "Queue a new activity and reply to the same pull request comment again? This may post another comment on the pull request.",
            issue_open:
                "Queue a new activity and run the issue open workflow again? This may post another comment on the issue.",
            issue_reply:
                "Queue a new activity and reply to the same issue comment again? This may post another comment on the issue.",
        };

        const message = retryMessageRecord[review.type];

        const confirmed = await openConfirm(message, { title: "Retry activity", confirmText: "Retry" });
        if (!confirmed) return;

        isRetrying = true;
        try {
            const response = await fetchApi(`/activity/${review.id}/retry`, { method: "POST" });
            if (!response.ok) {
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                await openAlert(body?.error ?? "Failed to retry activity");
                return;
            }
            await goto(backToListHref);
        } finally {
            isRetrying = false;
        }
    }

    async function onCancel(): Promise<void> {
        if (isCanceling || !canCancel) return;

        const confirmed = await openConfirm(
            "Stop this running job? The agent will stop after the current step finishes.",
            { title: "Cancel job", confirmText: "Cancel job" },
        );
        if (!confirmed) return;

        isCanceling = true;
        try {
            const response = await fetchApi(`/activity/${review.id}/cancel`, { method: "POST" });
            if (!response.ok) {
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                await openAlert(body?.error ?? "Failed to cancel activity");
                return;
            }
            await refreshWhileRunning();
        } finally {
            isCanceling = false;
        }
    }

    let errorModalOpen = $state(false);

    function formatToken(value: number | null): string {
        return value === null ? "—" : value.toLocaleString();
    }

    function formatCacheRate(cached: number | null, input: number | null): string {
        if (cached === null || input === null || input <= 0) {
            return "—";
        }
        return `${((cached / input) * 100).toFixed(1)}%`;
    }

    const cacheRateLabel = $derived(formatCacheRate(review.cachedInputToken, review.inputToken));

    function formatLogTime(timestamp: string): string {
        const date = new Date(timestamp);
        if (Number.isNaN(date.getTime())) {
            return timestamp;
        }
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        const hour = String(date.getHours()).padStart(2, "0");
        const minute = String(date.getMinutes()).padStart(2, "0");
        const second = String(date.getSeconds()).padStart(2, "0");
        return `${year}-${month}-${day} ${hour}:${minute}:${second}`;
    }

    function logLevelTextColor(level: ActivityLogEntry["level"]): string {
        switch (level) {
            case "error":
                return "text-destructive";
            case "warn":
                return "text-warning";
            case "debug":
                return "text-muted-foreground";
            case "info":
                return "text-foreground";
            default:
                return "text-foreground";
        }
    }

    function logRowClass(level: ActivityLogEntry["level"], index: number): string {
        if (level === "error") {
            return "bg-destructive-muted hover:bg-destructive-muted/80";
        }
        const stripe = index % 2 === 1 ? "bg-muted/80 md:bg-transparent" : "";
        return `${stripe} hover:bg-accent/80`;
    }

    const logRowList = $derived(log ? serializeActivityLogList(log.entryList) : []);
    const labelList = $derived([...new Set(logRowList.map((row) => row.entry.label))]);
    const visibleLogList = $derived(logRowList.filter((row) => !selectedLabel || row.entry.label === selectedLabel));

    function logStageLabel(label: string): string {
        return label.split("] ").at(-1) ?? label;
    }

    async function refreshWhileRunning(): Promise<void> {
        if (pollInFlight) {
            pollAgain = true;
            return;
        }
        pollInFlight = true;
        try {
            do {
                pollAgain = false;
                const id = review.id;
                const [logResponse, statusResponse] = await Promise.all([
                    fetchApi(log ? `/activity/${id}/log?from=${log.entryList.length}` : `/activity/${id}/log`),
                    fetchApi(`/activity/${id}/status`),
                ]);
                // Navigated to another review mid request, the effect has set pollAgain to load the new one
                if (id !== review.id) continue;
                if (logResponse.ok) {
                    const delta = (await logResponse.json()) as ActivityLogResponse;
                    if (id !== review.id) continue;
                    if (!log && delta.from == null) {
                        log = delta;
                    } else if (log && delta.from === log.entryList.length && delta.entryList.length > 0) {
                        log = { ...log, status: delta.status, entryList: [...log.entryList, ...delta.entryList] };
                    }
                } else if (!log) {
                    log = { status: review.status, logVersion: "1", entryList: [] };
                }
                if (id !== review.id) continue;
                if (statusResponse.ok) {
                    const nextStatus = (await statusResponse.json()) as ActivityStatusResponse;
                    if (id !== review.id) continue;
                    review = { ...review, ...nextStatus };
                }
            } while (pollAgain);
        } finally {
            pollInFlight = false;
        }
    }

    $effect(() => {
        void data.review.id;
        untrack(() => {
            log = null;
            openRowKeySet.clear();
            void refreshWhileRunning();
        });
    });

    const systemDark = new MediaQuery("(prefers-color-scheme: dark)");
    const isDark = $derived($theme === "dark" || ($theme === "system" && systemDark.current));
    const ARTIFACT_NAME_ORDER = ["product", "code", "change"];
    let artifactList = $state<ArtifactResponse[]>([]);
    let selectedArtifactId = $state<number>();
    const shownArtifact = $derived(artifactList.find((artifact) => artifact.id === selectedArtifactId));
    const submittedArtifactCount = $derived(
        log?.entryList.filter((entry) => entry.type === "tool-result" && /^submit_.*artifact$/.test(entry.toolName))
            .length ?? 0,
    );
    $effect(() => {
        const id = data.review.id;
        if (submittedArtifactCount === 0) {
            artifactList = [];
            selectedArtifactId = undefined;
            return;
        }
        void fetchApi(`/activity/${id}/artifact`).then(async (response) => {
            if (!response.ok) return;
            const next = (await response.json()) as ArtifactResponse[];
            if (id !== data.review.id) return;
            artifactList = next.sort(
                (a, b) => ARTIFACT_NAME_ORDER.indexOf(a.name) - ARTIFACT_NAME_ORDER.indexOf(b.name),
            );
            // Keeps the page on screen when another one arrives later
            selectedArtifactId ??= artifactList[0]?.id;
        });
    });

    $effect(() => {
        if (!isQueuedOrStarted) {
            return;
        }
        const timer = setInterval(() => {
            void refreshWhileRunning();
        }, POLL_MS);
        return () => clearInterval(timer);
    });
</script>

<DefaultLayout title="Review">
    <a
        href={backToListHref}
        class="mb-4 inline-block text-sm font-medium text-secondary-foreground transition-colors hover:text-foreground">
        ← Back to list
    </a>

    <Card>
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div class="min-w-0">
                <div class="flex flex-wrap items-center gap-2">
                    {#if review.repositoryId}
                        <a
                            href="/repository/{review.repositoryId}"
                            class="truncate text-base font-medium text-foreground underline-offset-2 transition-colors hover:text-primary-text hover:underline">
                            {review.repositoryPath}
                        </a>
                    {:else}
                        <span class="truncate text-base font-medium text-foreground">{review.repositoryPath}</span>
                    {/if}
                    <Badge variant={status.variant}>{status.label}</Badge>
                    {#if approvalBadge}
                        <Badge variant={approvalBadge.variant}>{approvalBadge.label}</Badge>
                    {/if}
                </div>
                <p class="mt-1 text-sm text-muted-foreground">
                    {target}
                    <span class="text-border-strong">·</span>
                    {typeLabel}
                    <span class="text-border-strong">·</span>
                    {activityModelLabel(review)}
                    {#if review.headSha}
                        <span class="text-border-strong">·</span>
                        <span class="font-mono text-secondary-foreground">{review.headSha.slice(0, 7)}</span>
                    {/if}
                </p>
            </div>
            <div class="shrink-0 space-y-1 text-right text-xs">
                {#if review.status === "queued"}
                    <div>
                        <span class="text-muted-foreground">Queued at</span>
                        <span class="ml-1.5 text-secondary-foreground">{formatDetailTime(review.queuedAt)}</span>
                    </div>
                {:else if review.status === "started"}
                    {#if review.startedAt}
                        {#if showQueuedAtBeforeStarted}
                            <div>
                                <span class="text-muted-foreground">Queued at</span>
                                <span class="ml-1.5 text-secondary-foreground">
                                    {formatDetailTime(review.queuedAt)}
                                </span>
                            </div>
                        {/if}
                        <div>
                            <span class="text-muted-foreground">Started at</span>
                            <span class="ml-1.5 text-secondary-foreground">{formatDetailTime(review.startedAt)}</span>
                        </div>
                    {/if}
                    {#if runningDurationLabel}
                        <div>
                            <span class="text-muted-foreground">Duration</span>
                            <span class="ml-1.5 font-medium text-foreground tabular-nums">{runningDurationLabel}</span>
                        </div>
                    {/if}
                {:else if showFinishedTimeline}
                    {#if review.startedAt}
                        {#if showQueuedAtBeforeStarted}
                            <div>
                                <span class="text-muted-foreground">Queued at</span>
                                <span class="ml-1.5 text-secondary-foreground">
                                    {formatDetailTime(review.queuedAt)}
                                </span>
                            </div>
                        {/if}
                        <div>
                            <span class="text-muted-foreground">Started at</span>
                            <span class="ml-1.5 text-secondary-foreground">{formatDetailTime(review.startedAt)}</span>
                        </div>
                    {:else}
                        <div>
                            <span class="text-muted-foreground">Queued at</span>
                            <span class="ml-1.5 text-secondary-foreground">{formatDetailTime(review.queuedAt)}</span>
                        </div>
                    {/if}
                    {#if finishedDurationLabel}
                        <div>
                            <span class="text-muted-foreground">Duration</span>
                            <span class="ml-1.5 font-medium text-foreground tabular-nums">{finishedDurationLabel}</span>
                        </div>
                    {/if}
                {/if}
            </div>
        </div>

        {#if showStatusMessage}
            <div class="mt-3 rounded-md px-3 py-2 {review.status === 'failed' ? 'bg-destructive-muted' : 'bg-muted'}">
                <p
                    class="line-clamp-5 text-sm wrap-break-word whitespace-pre-wrap {review.status === 'failed'
                        ? 'text-destructive'
                        : 'text-secondary-foreground'}">
                    {review.errorMessage}
                </p>
                {#if showFullErrorButton}
                    <button
                        type="button"
                        class="mt-1.5 cursor-pointer text-xs font-medium underline-offset-2 hover:underline {review.status ===
                        'failed'
                            ? 'text-destructive'
                            : 'text-secondary-foreground'}"
                        onclick={() => (errorModalOpen = true)}>
                        View full
                    </button>
                {/if}
            </div>
        {/if}

        <div class="mt-4 border-t border-border pt-3">
            <div class="flex flex-col gap-5 md:flex-row md:items-center md:justify-between md:gap-3">
                <div class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    <div>
                        <span class="text-muted-foreground">Input</span>
                        <span class="ml-1.5 font-medium text-foreground tabular-nums">
                            {formatToken(review.inputToken)}
                        </span>
                    </div>
                    <div>
                        <span class="text-muted-foreground">Cached</span>
                        <span class="ml-1.5 font-medium text-foreground tabular-nums">
                            {formatToken(review.cachedInputToken)}
                        </span>
                    </div>
                    <div>
                        <span class="text-muted-foreground">Output</span>
                        <span class="ml-1.5 font-medium text-foreground tabular-nums">
                            {formatToken(review.outputToken)}
                        </span>
                    </div>
                    <div>
                        <span class="text-muted-foreground">Cache Rate</span>
                        <span class="ml-1.5 font-medium text-foreground tabular-nums">{cacheRateLabel}</span>
                    </div>
                </div>
                {#if targetWebUrl || canCancel || canRetry}
                    <div class="flex shrink-0 flex-wrap items-center justify-end gap-2 md:ml-4">
                        {#if targetWebUrl}
                            <Button href={targetWebUrl} secondary target="_blank" rel="noopener noreferrer">
                                {viewInGitLabel}
                            </Button>
                        {/if}
                        {#if canCancel}
                            <Button secondary type="button" disabled={isCanceling} onclick={() => void onCancel()}>
                                {isCanceling ? "Canceling…" : "Cancel job"}
                            </Button>
                        {:else if canRetry}
                            <Button primary type="button" disabled={isRetrying} onclick={() => void onRetry()}>
                                {isRetrying ? "Retrying…" : "Retry"}
                            </Button>
                        {/if}
                    </div>
                {/if}
            </div>
        </div>
    </Card>

    <div class="mt-8">
        <h3 class="mb-3 pl-1 text-base font-medium text-foreground">Log</h3>
        {#if labelList.length > 0}
            <div class="mb-3 flex gap-1.5 overflow-x-auto">
                {#each [null, ...labelList] as label (label ?? "all")}
                    <button
                        type="button"
                        class="shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium {selectedLabel ===
                        label
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border text-secondary-foreground'}"
                        onclick={() => (selectedLabel = label)}>
                        {label ? logStageLabel(label) : "All"}
                    </button>
                {/each}
            </div>
        {/if}
        <div class="h-160 overflow-hidden rounded-xl border border-border bg-card font-code **:font-code">
            {#if !log}
                <div class="flex h-full items-center justify-center"><Spinner /></div>
            {:else if visibleLogList.length === 0}
                <p class="flex h-full items-center justify-center text-xs text-muted-foreground">No log entries yet.</p>
            {:else}
                {#key review.id}
                    <ul class="h-full overflow-y-auto py-2 text-xs leading-5 tracking-tight">
                        {#each visibleLogList as row, index (row.key)}
                            {@const entry = row.entry}
                            <li class={logRowClass(entry.level, index)}>
                                {#if entry.type === "tool-call"}
                                    {@const ToolIcon = Object.hasOwn(toolIconRecord, entry.toolName)
                                        ? toolIconRecord[entry.toolName]
                                        : WrenchIcon}
                                    <details
                                        class="group/tool"
                                        ontoggle={(event) =>
                                            event.currentTarget.open
                                                ? openRowKeySet.add(row.key)
                                                : openRowKeySet.delete(row.key)}>
                                        <summary
                                            class="group flex cursor-pointer list-none gap-2.5 px-2 py-0.5 [&::-webkit-details-marker]:hidden">
                                            <span class="hidden shrink-0 text-muted-foreground md:inline">
                                                [{logStageLabel(entry.label)}]
                                            </span>
                                            <ToolIcon
                                                size={16}
                                                class="mt-0.5 shrink-0 text-muted-foreground"
                                                aria-hidden="true" />
                                            <span
                                                class="min-w-0 flex-1 wrap-break-word {logLevelTextColor(entry.level)}">
                                                <span class="block">
                                                    {transformToolName(entry.toolName)}
                                                    <span
                                                        class="pointer-events-none ml-2 inline-block font-normal text-muted-foreground opacity-0 transition-opacity select-none group-hover:opacity-100 group-focus-visible:opacity-100">
                                                        {formatLogTime(entry.timestamp)}
                                                    </span>
                                                </span>
                                                <!-- eslint-disable svelte/no-at-html-tags -- Highlight.js escapes the argument text before adding markup -->
                                                <code class={CODE_HIGHLIGHT_CLASS}>{@html row.argumentHtml}</code>
                                                <!-- eslint-enable svelte/no-at-html-tags -->
                                            </span>
                                            <CaretRightIcon
                                                size={14}
                                                class="mt-0.5 shrink-0 text-muted-foreground transition-transform group-open/tool:rotate-90"
                                                aria-hidden="true" />
                                        </summary>
                                        <div class="mx-2 pb-2">
                                            {#if !openRowKeySet.has(row.key)}
                                                <!-- Results render only while open to keep large tool outputs out of the DOM -->
                                            {:else if row.result}
                                                {@const resultHtml = messageHtml(row.result.message, row.filePath)}
                                                <div
                                                    class="group min-w-0 wrap-break-word {logLevelTextColor(
                                                        row.result.level,
                                                    )}">
                                                    <!-- <span class="block font-semibold">Result</span> -->
                                                    <div
                                                        class="rounded-sm border border-border bg-card px-2 py-1.5 text-secondary-foreground">
                                                        {#if resultHtml}
                                                            <!-- eslint-disable svelte/no-at-html-tags -- Highlight.js escapes text before adding markup -->
                                                            <code class={CODE_HIGHLIGHT_CLASS}>
                                                                {@html resultHtml}
                                                            </code>
                                                            <!-- eslint-enable svelte/no-at-html-tags -->
                                                        {:else}
                                                            <span class="whitespace-pre-wrap">
                                                                {row.result.message}
                                                            </span>
                                                        {/if}
                                                    </div>
                                                </div>
                                            {:else}
                                                <p class="text-muted-foreground">No result recorded.</p>
                                            {/if}
                                        </div>
                                    </details>
                                {:else}
                                    <div class="group flex gap-2.5 px-2 py-0.5">
                                        <span class="hidden shrink-0 text-muted-foreground md:inline">
                                            [{logStageLabel(entry.label)}]
                                        </span>
                                        <span class="min-w-0 flex-1 wrap-break-word {logLevelTextColor(entry.level)}">
                                            {#if entry.type === "tool-error"}
                                                <span class="block font-semibold">Error · {entry.toolName}</span>
                                            {/if}
                                            <span class="whitespace-pre-wrap">{entry.message}</span>
                                            <span
                                                class="pointer-events-none ml-2 inline-block font-normal text-muted-foreground opacity-0 transition-opacity select-none group-hover:opacity-100">
                                                {formatLogTime(entry.timestamp)}
                                            </span>
                                        </span>
                                    </div>
                                {/if}
                            </li>
                        {/each}
                    </ul>
                {/key}
            {/if}
        </div>
    </div>

    {#if shownArtifact}
        <div class="mt-8">
            <h3 class="mb-3 pl-1 text-base font-medium text-foreground">Artifact</h3>
            {#if artifactList.length > 1}
                <div class="mb-3 flex gap-1.5">
                    {#each artifactList as artifact (artifact.id)}
                        <button
                            type="button"
                            class="shrink-0 cursor-pointer rounded-full border px-2.5 py-1 text-xs font-medium capitalize {artifact.id ===
                            shownArtifact.id
                                ? 'border-primary bg-primary text-primary-foreground'
                                : 'border-border text-secondary-foreground'}"
                            aria-pressed={artifact.id === shownArtifact.id}
                            onclick={() => (selectedArtifactId = artifact.id)}>
                            {artifact.name}
                        </button>
                    {/each}
                </div>
            {/if}
            <!-- The body is written by a model from pull request content, so the empty sandbox must stay -->
            <iframe
                title="Artifact"
                sandbox=""
                srcdoc={buildArtifactDocument(shownArtifact.body, ARTIFACT_BASE_CSS, isDark)}
                class="h-[80vh] w-full rounded-xl border border-border">
            </iframe>
        </div>
    {/if}
</DefaultLayout>

{#if review.errorMessage && showStatusMessage}
    <Modal bind:open={errorModalOpen} class="max-w-2xl">
        <h3 class="mb-3 text-lg font-semibold tracking-tight text-foreground">
            {review.status === "canceled" ? "Canceled" : "Error"}
        </h3>
        <pre
            class="max-h-[min(28rem,70vh)] overflow-auto rounded-md px-3 py-2 font-mono text-xs leading-5 wrap-break-word whitespace-pre-wrap {review.status ===
            'canceled'
                ? 'bg-muted text-secondary-foreground'
                : 'bg-destructive-muted text-destructive'}">{review.errorMessage}</pre>
        <div class="mt-6 flex justify-end">
            <Button primary onclick={() => (errorModalOpen = false)}>Close</Button>
        </div>
    </Modal>
{/if}
