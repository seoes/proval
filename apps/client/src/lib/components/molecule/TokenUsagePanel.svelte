<script lang="ts">
    import type { DashboardRange, TokenBreakdownItem, TokenSeriesPoint } from "@proval/types";
    import { cubicOut } from "svelte/easing";
    import { prefersReducedMotion, Tween } from "svelte/motion";
    import { fade, scale } from "svelte/transition";

    interface Props {
        series: TokenSeriesPoint[];
        range: DashboardRange;
        byModel?: TokenBreakdownItem[];
        /** Omit to hide the repository section, as on a single repository page. */
        byRepository?: TokenBreakdownItem[];
    }

    const { series, range, byModel = [], byRepository }: Props = $props();

    const WIDTH = 720;
    const HEIGHT = 256;
    const Y_AXIS_WIDTH = 44;
    const PAD = { top: 12, right: 8, bottom: 4, left: 0 };
    const BAR_GAP_RATIO = 0.35;

    const COLOR_INPUT = "var(--chart-1)";
    const COLOR_OUTPUT = "var(--chart-2)";
    const COLOR_CACHE = "var(--chart-3)";
    const SERIES_COLOR_LIST = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
    const OTHER_KEY = "\u0000other";

    type SegmentKey = "input" | "output" | "cache";
    type ChartMode = "type" | "model" | "repository";
    type Group = {
        key: string;
        label: string;
        color: string;
        tokens: number;
        value: (point: TokenSeriesPoint) => number;
    };

    const SEGMENT_META: { key: SegmentKey; label: string; color: string }[] = [
        { key: "input", label: "Input Tokens", color: COLOR_INPUT },
        { key: "output", label: "Output Tokens", color: COLOR_OUTPUT },
        { key: "cache", label: "Cached Input Tokens", color: COLOR_CACHE },
    ];

    function formatBucketLabel(iso: string, dashboardRange: DashboardRange): string {
        const date = new Date(iso);
        if (dashboardRange === "24h") {
            return `${String(date.getHours()).padStart(2, "0")}:00`;
        }
        if (dashboardRange === "year") {
            return date.toLocaleString("en-US", { month: "short" });
        }
        return `${date.getMonth() + 1}/${date.getDate()}`;
    }

    function uncachedInput(inputToken: number, cachedInputToken: number): number {
        return Math.max(0, inputToken - cachedInputToken);
    }

    function segmentValue(
        point: Pick<TokenSeriesPoint, "inputToken" | "outputToken" | "cachedInputToken">,
        key: SegmentKey,
    ): number {
        if (key === "input") return uncachedInput(point.inputToken, point.cachedInputToken);
        if (key === "output") return point.outputToken;
        return point.cachedInputToken;
    }

    const labeledSeries = $derived(
        series.map((point) => ({
            ...point,
            label: formatBucketLabel(point.bucketStart, range),
        })),
    );

    const totalTokens = $derived(labeledSeries.reduce((sum, point) => sum + point.tokens, 0));
    const motionDuration = $derived(prefersReducedMotion.current ? 0 : 400);
    const displayedTotal = Tween.of(() => totalTokens, { duration: () => motionDuration, easing: cubicOut });

    let mode = $state<ChartMode>("type");

    const typeGroupList = $derived(
        SEGMENT_META.map(
            (meta): Group => ({
                ...meta,
                tokens: labeledSeries.reduce((sum, point) => sum + segmentValue(point, meta.key), 0),
                value: (point) => segmentValue(point, meta.key),
            }),
        ),
    );

    function breakdownGroupList(itemList: TokenBreakdownItem[], field: "byModel" | "byRepository"): Group[] {
        const top = itemList.slice(0, SERIES_COLOR_LIST.length);
        const groupList: Group[] = top.map((item, index) => ({
            key: item.label,
            label: item.label,
            color: SERIES_COLOR_LIST[index],
            tokens: labeledSeries.reduce((sum, point) => sum + (point[field][item.label] ?? 0), 0),
            value: (point) => point[field][item.label] ?? 0,
        }));
        const otherTokens = totalTokens - groupList.reduce((sum, group) => sum + group.tokens, 0);
        if (otherTokens > 0) {
            groupList.push({
                key: OTHER_KEY,
                label: "Other",
                color: "var(--series-other)",
                tokens: otherTokens,
                value: (point) => point.tokens - top.reduce((sum, item) => sum + (point[field][item.label] ?? 0), 0),
            });
        }
        return groupList;
    }

    const modelGroupList = $derived(breakdownGroupList(byModel, "byModel"));
    const repositoryGroupList = $derived(breakdownGroupList(byRepository ?? [], "byRepository"));
    const activeGroupList = $derived(
        mode === "model" ? modelGroupList : mode === "repository" ? repositoryGroupList : typeGroupList,
    );

    function segmentPercent(value: number, segmentSum: number): string {
        if (segmentSum <= 0) return "0%";
        return `${Math.round((value / segmentSum) * 100)}%`;
    }

    const maxStack = $derived(
        Math.max(
            ...labeledSeries.map((point) => activeGroupList.reduce((sum, group) => sum + group.value(point), 0)),
            1,
        ),
    );

    const yTicks = $derived.by(() => {
        const max = maxStack;
        const step = max <= 4 ? 1 : max / 4;
        const ticks: number[] = [];
        for (let value = 0; value <= max + step * 0.01; value += step) {
            ticks.push(Math.round(value));
        }
        const last = ticks[ticks.length - 1];
        if (last === undefined || last < max) {
            ticks.push(Math.round(max));
        }
        return [...new Set(ticks)].sort((a, b) => a - b);
    });

    const plotW = WIDTH - Y_AXIS_WIDTH - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;
    const baselineY = PAD.top + plotH;

    function yAt(stackValue: number, max: number): number {
        return PAD.top + plotH - (stackValue / max) * plotH;
    }

    type BarSegment = {
        key: string;
        label: string;
        value: number;
        y: number;
        height: number;
        color: string;
        isTop: boolean;
    };

    type BarLayout = {
        index: number;
        x: number;
        width: number;
        centerX: number;
        segments: BarSegment[];
        label: string;
        tokens: number;
    };

    const bars = $derived.by((): BarLayout[] => {
        const length = labeledSeries.length;
        if (length === 0) return [];
        const slotW = plotW / length;
        const barW = Math.max(2, slotW * (1 - BAR_GAP_RATIO));

        return labeledSeries.map((point, index) => {
            const x = index * slotW + (slotW - barW) / 2;
            const centerX = x + barW / 2;
            const segmentsRaw = activeGroupList
                .map((group) => ({ key: group.key, label: group.label, value: group.value(point), color: group.color }))
                .filter((seg) => seg.value > 0);

            let cursorY = baselineY;
            const segments: BarSegment[] = [];
            for (let i = 0; i < segmentsRaw.length; i++) {
                const seg = segmentsRaw[i];
                const height = (seg.value / maxStack) * plotH;
                const y = cursorY - height;
                segments.push({
                    key: seg.key,
                    label: seg.label,
                    value: seg.value,
                    y,
                    height,
                    color: seg.color,
                    isTop: i === segmentsRaw.length - 1,
                });
                cursorY = y;
            }

            return {
                index,
                x,
                width: barW,
                centerX,
                segments,
                label: point.label,
                tokens: point.tokens,
            };
        });
    });

    const xTicks = $derived.by(() => {
        const length = bars.length;
        if (length === 0) return [];
        if (length === 1) {
            return [
                { index: 0, label: bars[0].label, leftPct: (bars[0].centerX / plotW) * 100, align: "start" as const },
            ];
        }
        const indexes = Array.from(
            new Set([0, Math.floor((length - 1) / 3), Math.floor(((length - 1) * 2) / 3), length - 1]),
        ).sort((a, b) => a - b);
        return indexes.map((index) => ({
            index,
            label: bars[index].label,
            leftPct: (bars[index].centerX / plotW) * 100,
            align: index === 0 ? "start" : index === length - 1 ? "end" : "center",
        }));
    });

    let hoveredIndex = $state<number | null>(null);
    let chartEl = $state<HTMLDivElement | null>(null);

    const hoveredBar = $derived(hoveredIndex === null || bars.length === 0 ? null : bars[hoveredIndex]);

    function formatTokens(value: number): string {
        if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
        if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
        return String(value);
    }

    function formatTokensFull(value: number): string {
        return value.toLocaleString();
    }

    function indexFromEvent(event: PointerEvent): number {
        if (!chartEl || bars.length === 0) return 0;
        const rect = chartEl.getBoundingClientRect();
        const ratio = (event.clientX - rect.left) / rect.width;
        const xSvg = ratio * plotW;
        let best = 0;
        let bestDist = Infinity;
        for (const bar of bars) {
            const dist = Math.abs(bar.centerX - xSvg);
            if (dist < bestDist) {
                bestDist = dist;
                best = bar.index;
            }
        }
        return best;
    }

    function onPointerMove(event: PointerEvent) {
        if (!chartEl || bars.length === 0) return;
        hoveredIndex = indexFromEvent(event);
    }

    function onPointerLeave() {
        hoveredIndex = null;
    }

    function onPointerUp(event: PointerEvent) {
        if (event.pointerType !== "touch") return;
        hoveredIndex = null;
    }

    function roundedTopRectPath(x: number, y: number, w: number, h: number, r: number): string {
        const radius = Math.min(r, w / 2, h);
        if (radius <= 0 || h <= 0) {
            return `M ${x} ${y + h} L ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} Z`;
        }
        return [
            `M ${x} ${y + h}`,
            `L ${x} ${y + radius}`,
            `Q ${x} ${y} ${x + radius} ${y}`,
            `L ${x + w - radius} ${y}`,
            `Q ${x + w} ${y} ${x + w} ${y + radius}`,
            `L ${x + w} ${y + h}`,
            "Z",
        ].join(" ");
    }
    function yTickTopPercent(tick: number, max: number): number {
        return (yAt(tick, max) / HEIGHT) * 100;
    }
</script>

{#snippet section(title: string, groupList: Group[], sectionMode: ChartMode)}
    {@const groupSum = groupList.reduce((sum, group) => sum + group.tokens, 0)}
    <button
        type="button"
        class="-mx-3 flex w-[calc(100%+1.5rem)] cursor-pointer flex-col rounded-md px-3 py-1.5 text-left transition-colors hover:bg-card/70 disabled:pointer-events-none xl:h-33"
        aria-pressed={mode === sectionMode}
        disabled={groupList.length === 0}
        onclick={() => (mode = mode === sectionMode ? "type" : sectionMode)}>
        <h4 class="flex items-center gap-1.5 text-sm font-medium text-foreground">
            {title}
            {#if mode === sectionMode}
                <span
                    class="size-1.5 rounded-full bg-primary"
                    transition:scale={{ duration: motionDuration / 2, easing: cubicOut }}>
                </span>
            {/if}
        </h4>
        {#if groupList.length === 0}
            <p class="mt-2 text-sm text-muted-foreground">No usage yet.</p>
        {:else}
            <ul class="mt-2 space-y-1">
                {#each groupList as group (group.key)}
                    <li class="flex items-center gap-2 text-sm">
                        <span class="size-2 shrink-0 rounded-full" style="background-color: {group.color}"></span>
                        <span class="min-w-0 flex-1 truncate text-secondary-foreground" title={group.label}>
                            {group.label}
                        </span>
                        <span
                            class="w-14 shrink-0 text-right text-foreground tabular-nums"
                            title={formatTokensFull(group.tokens)}>
                            {formatTokens(group.tokens)}
                        </span>
                        <span class="w-10 shrink-0 text-right text-muted-foreground tabular-nums">
                            {segmentPercent(group.tokens, groupSum)}
                        </span>
                    </li>
                {/each}
            </ul>
        {/if}
    </button>
{/snippet}

<div class="grid gap-2 surface xl:grid-cols-[2fr_minmax(0,1fr)]">
    <div class="flex min-w-0 flex-col">
        <div class="flex items-center justify-between gap-4 px-4 pt-4">
            <p class="shrink-0 text-2xl font-semibold tracking-tight text-foreground tabular-nums">
                {formatTokensFull(Math.round(displayedTotal.current))}
                <span class="text-base font-semibold tracking-normal">Tokens used</span>
            </p>
            <!-- Stack old and new legend in one grid cell so the crossfade does not shift layout. -->
            <div class="grid min-w-0 grid-cols-1 justify-items-end">
                {#key activeGroupList.map((group) => group.key).join()}
                    <ul
                        class="col-start-1 row-start-1 flex min-w-0 flex-wrap justify-end gap-x-3 gap-y-1"
                        transition:fade={{ duration: motionDuration / 3 }}>
                        {#each activeGroupList as group (group.key)}
                            <li class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                <span class="size-2 shrink-0 rounded-full" style="background-color: {group.color}">
                                </span>
                                <span class="max-w-32 truncate" title={group.label}>{group.label}</span>
                            </li>
                        {/each}
                    </ul>
                {/key}
            </div>
        </div>

        <div class="flex flex-1 flex-col justify-end px-3 pt-2 pb-3 sm:px-4">
            {#if labeledSeries.length === 0}
                <div class="flex h-64 items-center justify-center">
                    <p class="text-sm text-muted-foreground">No token usage in this period.</p>
                </div>
            {:else}
                <div
                    class="relative select-none"
                    role="img"
                    aria-label="Token usage stacked bar chart for the selected period"
                    onpointerleave={onPointerLeave}
                    onpointerup={onPointerUp}
                    onpointercancel={onPointerLeave}>
                    <div class="relative pt-4">
                        <div class="flex h-64">
                            <div class="relative w-11 shrink-0" aria-hidden="true">
                                {#each yTicks as tick (tick)}
                                    <span
                                        class="absolute right-1 -translate-y-1/2 text-[10px] leading-none text-muted-foreground tabular-nums"
                                        style="top: {yTickTopPercent(tick, maxStack)}%">
                                        {formatTokens(tick)}
                                    </span>
                                {/each}
                            </div>
                            <div bind:this={chartEl} class="relative min-w-0 flex-1" onpointermove={onPointerMove}>
                                {#if hoveredBar}
                                    {@const leftPct = (hoveredBar.centerX / plotW) * 100}
                                    <div
                                        class="pointer-events-none absolute top-0 z-20 w-52 rounded-md border border-border bg-popover px-2.5 py-1.5 text-popover-foreground shadow-sm {leftPct >
                                        50
                                            ? '-translate-x-full'
                                            : ''}"
                                        style="left: calc({leftPct}% {leftPct > 50 ? '-' : '+'} 0.75rem)">
                                        <p class="text-[11px] leading-none text-muted-foreground">{hoveredBar.label}</p>
                                        <p class="mt-1 text-sm font-semibold text-foreground tabular-nums">
                                            {formatTokensFull(hoveredBar.tokens)}
                                            <span class="text-xs font-normal text-muted-foreground">total</span>
                                        </p>
                                        <ul class="mt-1 space-y-0.5">
                                            {#each hoveredBar.segments as seg (seg.key)}
                                                <li
                                                    class="flex items-center gap-1.5 text-[11px] text-muted-foreground tabular-nums">
                                                    <span
                                                        class="size-1.5 shrink-0 rounded-full"
                                                        style="background-color: {seg.color}">
                                                    </span>
                                                    <span class="min-w-0 flex-1 truncate">{seg.label}</span>
                                                    <span class="shrink-0 pl-2 text-foreground">
                                                        {formatTokensFull(seg.value)}
                                                    </span>
                                                </li>
                                            {/each}
                                        </ul>
                                    </div>
                                {/if}

                                <svg
                                    viewBox="0 0 {plotW} {HEIGHT}"
                                    class="h-full w-full overflow-visible"
                                    preserveAspectRatio="none">
                                    {#each yTicks as tick (tick)}
                                        {@const y = yAt(tick, maxStack)}
                                        <line
                                            x1={0}
                                            y1={y}
                                            x2={plotW}
                                            y2={y}
                                            stroke="currentColor"
                                            class="text-border/60"
                                            stroke-width="1"
                                            vector-effect="non-scaling-stroke" />
                                    {/each}

                                    <line
                                        x1={0}
                                        y1={baselineY}
                                        x2={plotW}
                                        y2={baselineY}
                                        stroke="currentColor"
                                        class="text-border"
                                        stroke-width="1"
                                        vector-effect="non-scaling-stroke" />

                                    {#key activeGroupList}
                                        {#each bars as bar (bar.index)}
                                            <g
                                                class="bar-grow"
                                                style="animation-delay: {(bar.index / bars.length) * 240}ms">
                                                {#each bar.segments as seg (seg.key)}
                                                    {#if seg.isTop}
                                                        <path
                                                            d={roundedTopRectPath(
                                                                bar.x,
                                                                seg.y,
                                                                bar.width,
                                                                seg.height,
                                                                3,
                                                            )}
                                                            fill={seg.color}
                                                            opacity={hoveredIndex === null || hoveredIndex === bar.index
                                                                ? 1
                                                                : 0.45} />
                                                    {:else}
                                                        <rect
                                                            x={bar.x}
                                                            y={seg.y}
                                                            width={bar.width}
                                                            height={seg.height}
                                                            fill={seg.color}
                                                            opacity={hoveredIndex === null || hoveredIndex === bar.index
                                                                ? 1
                                                                : 0.45} />
                                                    {/if}
                                                {/each}
                                            </g>
                                        {/each}
                                    {/key}

                                    {#if hoveredBar}
                                        <line
                                            x1={hoveredBar.centerX}
                                            y1={PAD.top}
                                            x2={hoveredBar.centerX}
                                            y2={baselineY}
                                            stroke="var(--chart-1)"
                                            stroke-opacity="0.22"
                                            stroke-width="1"
                                            stroke-dasharray="4 3"
                                            vector-effect="non-scaling-stroke" />
                                    {/if}
                                </svg>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="mt-1.5 flex h-4">
                    <div class="w-11 shrink-0" aria-hidden="true"></div>
                    <div class="relative min-w-0 flex-1">
                        {#each xTicks as tick (tick.index)}
                            <span
                                class="absolute text-[11px] text-muted-foreground {tick.align === 'start'
                                    ? 'translate-x-0'
                                    : tick.align === 'end'
                                      ? '-translate-x-full'
                                      : '-translate-x-1/2'}"
                                style="left: {tick.leftPct}%">
                                {tick.label}
                            </span>
                        {/each}
                    </div>
                </div>
            {/if}
        </div>
    </div>

    <div class="min-w-0 space-y-1 rounded-lg bg-muted/60 px-5 py-2.5">
        {@render section("Token type", typeGroupList, "type")}
        {@render section("Model", modelGroupList, "model")}
        {#if byRepository}
            {@render section("Repository", repositoryGroupList, "repository")}
        {/if}
    </div>
</div>

<style>
    .bar-grow {
        transform-box: fill-box;
        transform-origin: bottom;
        animation: bar-grow 500ms cubic-bezier(0.22, 1, 0.36, 1) both;
    }

    @keyframes bar-grow {
        from {
            transform: scaleY(0);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .bar-grow {
            animation: none;
        }
    }
</style>
