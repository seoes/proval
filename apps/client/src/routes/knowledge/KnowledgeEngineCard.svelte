<script lang="ts">
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputCombobox from "$lib/components/atom/InputCombobox.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Radio from "$lib/components/atom/Radio.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { openAlert } from "$lib/store/modal";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import type {
        KnowledgeEngineConnectionType,
        KnowledgeEngineMode,
        KnowledgeEngineResponse,
        KnowledgeEngineTestInput,
        KnowledgeEngineTestResponse,
        KnowledgeEngineUpdateInput,
        KnowledgeReindexResponse,
        ModelProviderModelListResponse,
        ModelProviderResponse,
    } from "@proval/types";
    import { onDestroy } from "svelte";

    interface Props {
        initialEngine: KnowledgeEngineResponse;
        modelProviderList: ModelProviderResponse[];
        expanded?: boolean;
        canManage?: boolean;
        onUpdated?: (engine: KnowledgeEngineResponse) => void;
    }

    const REINDEX_POLL_INTERVAL_MS = 2000;

    const { initialEngine, modelProviderList, expanded = false, canManage = true, onUpdated }: Props = $props();

    function normalizeBaseUrlForCompare(rawUrl: string | null | undefined): string | null {
        const trimmed = rawUrl?.trim() ?? "";
        if (!trimmed) return null;
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
            const auth =
                parsed.username || parsed.password
                    ? `${parsed.username}${parsed.password ? `:${parsed.password}` : ""}@`
                    : "";
            const cleanPath = parsed.pathname.replace(/\/+$/, "");
            return `${parsed.protocol}//${auth}${parsed.host}${cleanPath}${parsed.search}${parsed.hash}`;
        } catch {
            return null;
        }
    }

    let engine = $derived<KnowledgeEngineResponse>(initialEngine);
    let mode = $state<KnowledgeEngineMode>(initialEngine.mode);
    let connectionType = $state<KnowledgeEngineConnectionType>(initialEngine.connectionType);
    let selectedModelProviderId = $state(initialEngine.modelProviderId ? String(initialEngine.modelProviderId) : "");
    let customBaseUrl = $state(initialEngine.customBaseUrl ?? "");
    let customApiKey = $state("");
    let embeddingModel = $state(initialEngine.embeddingModel ?? "");
    let timeoutSecond = $state(String(initialEngine.timeoutSecond));
    let batchSize = $state(String(initialEngine.batchSize));

    let modelSuggestionList = $state<string[]>([]);
    let isLoadingModelList = $state(false);
    let loadedModelProviderId = $state("");
    let modelFetchSeq = 0;

    let isSaving = $state(false);
    let isTesting = $state(false);
    let isStartingReindex = $state(false);
    let configModalOpen = $state(false);
    let testResult = $state<KnowledgeEngineTestResponse | null>(null);

    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let isPolling = false;
    let isDestroyed = false;

    const eligibleModelProviderList = $derived(
        modelProviderList.filter((provider) => provider.provider !== "anthropic" && provider.authMethod === "api_key"),
    );

    const modelProviderSelectOptionList = $derived([
        { value: "", label: "Select an OpenAI compatible provider" },
        ...eligibleModelProviderList.map((provider) => ({
            value: String(provider.id),
            label: `${provider.label} (${provider.provider} · ${provider.baseUrl})`,
        })),
    ]);

    const savedCustomBaseUrlNormalized = $derived(normalizeBaseUrlForCompare(engine.customBaseUrl));
    const currentCustomBaseUrlNormalized = $derived(normalizeBaseUrlForCompare(customBaseUrl));
    const customUrlChanged = $derived(
        Boolean(
            engine.hasCustomApiKey &&
                savedCustomBaseUrlNormalized !== null &&
                currentCustomBaseUrlNormalized !== savedCustomBaseUrlNormalized,
        ),
    );
    const willKeepSavedCustomKey = $derived(
        Boolean(
            engine.hasCustomApiKey &&
                savedCustomBaseUrlNormalized !== null &&
                currentCustomBaseUrlNormalized === savedCustomBaseUrlNormalized,
        ),
    );

    const progressPercent = $derived.by(() => {
        if (engine.totalChunkCount <= 0) return 0;
        return Math.min(100, Math.round((engine.embeddedChunkCount / engine.totalChunkCount) * 100));
    });

    const isReindexing = $derived(engine.reindexStatus === "running");

    const activeConnectionSummary = $derived.by(() => {
        if (engine.mode !== "hybrid") return null;
        if (engine.connectionType === "custom") {
            return engine.customBaseUrl ?? "Custom OpenAI compatible endpoint";
        }
        const matchedProvider = modelProviderList.find((provider) => provider.id === engine.modelProviderId);
        if (matchedProvider) {
            return `${matchedProvider.label} (${matchedProvider.baseUrl})`;
        }
        return engine.modelProviderId ? `Model provider #${engine.modelProviderId}` : null;
    });

    const showProgressBar = $derived(
        engine.totalChunkCount > 0 &&
            (isReindexing || (engine.mode === "hybrid" && engine.embeddedChunkCount < engine.totalChunkCount)),
    );

    const statusBadgeLabel = $derived.by(() => {
        if (engine.reindexStatus === "running") return "Reindexing...";
        if (engine.reindexStatus === "failed") return "Reindex failed";
        if (engine.needsReindex) return "Reindex needed";
        if (engine.mode === "hybrid") return "Up to date";
        return "Local index";
    });

    const statusBadgeVariant = $derived.by(() => {
        if (engine.reindexStatus === "failed") return "danger";
        if (engine.reindexStatus === "running" || engine.needsReindex) return "warning";
        if (engine.mode === "hybrid") return "success";
        return "neutral";
    });

    function resetFormDraft() {
        mode = engine.mode;
        connectionType = engine.connectionType;
        selectedModelProviderId = engine.modelProviderId ? String(engine.modelProviderId) : "";
        customBaseUrl = engine.customBaseUrl ?? "";
        customApiKey = "";
        embeddingModel = engine.embeddingModel ?? "";
        timeoutSecond = String(engine.timeoutSecond);
        batchSize = String(engine.batchSize);
        loadedModelProviderId = "";
        modelSuggestionList = [];
        testResult = null;
    }

    function openConfigModal() {
        resetFormDraft();
        configModalOpen = true;
    }

    function closeConfigModal() {
        if (isSaving) return;
        configModalOpen = false;
        resetFormDraft();
    }

    $effect(() => {
        if (!configModalOpen || mode !== "hybrid" || connectionType !== "model_provider" || !selectedModelProviderId) {
            return;
        }
        const exists = eligibleModelProviderList.some((provider) => String(provider.id) === selectedModelProviderId);
        if (!exists) {
            return;
        }
        if (selectedModelProviderId === loadedModelProviderId) {
            return;
        }
        loadedModelProviderId = selectedModelProviderId;
        void loadModelSuggestionList(selectedModelProviderId);
    });

    $effect(() => {
        if (engine.reindexStatus === "running") {
            startPolling();
        } else {
            stopPolling();
        }
    });

    onDestroy(() => {
        isDestroyed = true;
        stopPolling();
    });

    function stopPolling() {
        if (pollTimer !== null) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
    }

    function startPolling() {
        if (isDestroyed || pollTimer !== null) return;
        pollTimer = setInterval(() => {
            void pollEngineStatus();
        }, REINDEX_POLL_INTERVAL_MS);
    }

    async function pollEngineStatus() {
        if (isDestroyed || isPolling) return;
        isPolling = true;
        try {
            const res = await fetchApi("/knowledge/engine");
            if (isDestroyed || !res.ok) return;
            const nextEngine = (await res.json()) as KnowledgeEngineResponse;
            if (isDestroyed) return;
            engine = nextEngine;
            onUpdated?.(nextEngine);
            if (nextEngine.reindexStatus !== "running") {
                stopPolling();
            }
        } catch {
            // Keep polling quietly on transient network failure until stopped or unmounted.
        } finally {
            isPolling = false;
        }
    }

    async function loadModelSuggestionList(providerId: string) {
        const requestSeq = ++modelFetchSeq;
        isLoadingModelList = true;
        try {
            const res = await fetchApi(`/model-provider/${providerId}/model`);
            if (isDestroyed || requestSeq !== modelFetchSeq) return;
            if (res.ok) {
                const body = (await res.json()) as ModelProviderModelListResponse;
                modelSuggestionList = Array.isArray(body.models) ? body.models.map((item) => item.id) : [];
            } else {
                modelSuggestionList = [];
            }
        } catch {
            if (!isDestroyed && requestSeq === modelFetchSeq) {
                modelSuggestionList = [];
            }
        } finally {
            if (!isDestroyed && requestSeq === modelFetchSeq) {
                isLoadingModelList = false;
            }
        }
    }

    $effect(() => {
        if (!configModalOpen || mode !== "hybrid" || connectionType !== "custom") {
            customApiKey = "";
        }
    });

    function buildTestPayload(): { ok: true; payload: KnowledgeEngineTestInput } | { ok: false; error: string } {
        const parsedTimeout = Number(timeoutSecond);
        if (!Number.isInteger(parsedTimeout) || parsedTimeout < 5 || parsedTimeout > 300) {
            return { ok: false, error: "Timeout must be an integer between 5 and 300 seconds" };
        }
        if (!embeddingModel.trim()) {
            return { ok: false, error: "Embedding model is required" };
        }

        if (connectionType === "model_provider") {
            const parsedProviderId = Number(selectedModelProviderId);
            if (!Number.isInteger(parsedProviderId) || parsedProviderId <= 0) {
                return { ok: false, error: "Select an OpenAI compatible model provider" };
            }
            return {
                ok: true,
                payload: {
                    connectionType: "model_provider",
                    modelProviderId: parsedProviderId,
                    embeddingModel: embeddingModel.trim(),
                    timeoutSecond: parsedTimeout,
                },
            };
        }

        const trimmedUrl = customBaseUrl.trim();
        if (!normalizeBaseUrlForCompare(trimmedUrl)) {
            return { ok: false, error: "Enter a valid http or https embedding base URL" };
        }

        const payload: KnowledgeEngineTestInput = {
            connectionType: "custom",
            customBaseUrl: trimmedUrl,
            embeddingModel: embeddingModel.trim(),
            timeoutSecond: parsedTimeout,
        };
        if (customApiKey.trim()) {
            payload.customApiKey = customApiKey.trim();
        }
        return { ok: true, payload };
    }

    async function handleTest() {
        if (isTesting) return;
        const built = buildTestPayload();
        if (!built.ok) {
            await openAlert(built.error);
            return;
        }
        isTesting = true;
        testResult = null;
        try {
            const res = await fetchApi("/knowledge/engine/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(built.payload),
            });
            const body = (await res.json().catch(() => ({}))) as Partial<KnowledgeEngineTestResponse> & {
                error?: string;
            };
            if (!res.ok) {
                testResult = {
                    ok: false,
                    dimension: null,
                    latencyMs: 0,
                    error: body.error ?? "Failed to test embedding endpoint",
                };
                return;
            }
            testResult = {
                ok: Boolean(body.ok),
                dimension: typeof body.dimension === "number" ? body.dimension : null,
                latencyMs: typeof body.latencyMs === "number" ? body.latencyMs : 0,
                error: body.error ?? null,
            };
        } catch {
            testResult = {
                ok: false,
                dimension: null,
                latencyMs: 0,
                error: "Failed to reach retrieval engine test endpoint",
            };
        } finally {
            isTesting = false;
        }
    }

    async function handleSave(event: Event) {
        event.preventDefault();
        if (isSaving) return;

        const parsedTimeout = Number(timeoutSecond);
        const parsedBatchSize = Number(batchSize);
        if (!Number.isInteger(parsedTimeout) || parsedTimeout < 5 || parsedTimeout > 300) {
            await openAlert("Timeout must be an integer between 5 and 300 seconds");
            return;
        }
        if (!Number.isInteger(parsedBatchSize) || parsedBatchSize < 1 || parsedBatchSize > 128) {
            await openAlert("Batch size must be an integer between 1 and 128");
            return;
        }

        const payload: KnowledgeEngineUpdateInput = {
            mode,
            connectionType,
            embeddingModel: embeddingModel.trim() || null,
            timeoutSecond: parsedTimeout,
            batchSize: parsedBatchSize,
        };

        if (mode === "hybrid") {
            if (!embeddingModel.trim()) {
                await openAlert("Embedding model is required for hybrid mode");
                return;
            }
            if (connectionType === "model_provider") {
                const parsedProviderId = Number(selectedModelProviderId);
                if (!Number.isInteger(parsedProviderId) || parsedProviderId <= 0) {
                    await openAlert("Select an OpenAI compatible model provider");
                    return;
                }
                payload.modelProviderId = parsedProviderId;
            } else {
                const trimmedUrl = customBaseUrl.trim();
                if (!normalizeBaseUrlForCompare(trimmedUrl)) {
                    await openAlert("Enter a valid http or https embedding base URL");
                    return;
                }
                payload.customBaseUrl = trimmedUrl;
                if (customApiKey.trim()) {
                    payload.customApiKey = customApiKey.trim();
                }
            }
        }

        isSaving = true;
        try {
            const res = await fetchApi("/knowledge/engine", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const body = (await res.json().catch(() => ({}))) as KnowledgeEngineResponse & { error?: string };
            if (!res.ok) {
                await openAlert(body.error ?? "Failed to save retrieval engine settings");
                return;
            }
            engine = body;
            onUpdated?.(body);
            configModalOpen = false;
            resetFormDraft();
        } catch {
            await openAlert("Failed to save retrieval engine settings");
        } finally {
            isSaving = false;
        }
    }

    async function handleReindex() {
        if (isStartingReindex || isReindexing) return;
        isStartingReindex = true;
        try {
            const res = await fetchApi("/knowledge/engine/reindex", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({}),
            });
            const body = (await res.json().catch(() => ({}))) as Partial<KnowledgeReindexResponse> & {
                error?: string;
            };
            if (!res.ok) {
                await openAlert(body.error ?? body.message ?? "Failed to start reindex");
                return;
            }
            if (body.status === "running") {
                engine = { ...engine, reindexStatus: "running", reindexError: null };
                startPolling();
            }
            await pollEngineStatus();
        } catch {
            await openAlert("Failed to start reindex");
        } finally {
            isStartingReindex = false;
        }
    }
</script>

{#if expanded}
    <div class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
            <p class="text-sm text-muted-foreground">
                Controls how Signet indexes and searches your Markdown files from Git repos and local folders.
            </p>
            {#if canManage}
                <div class="flex shrink-0 items-center gap-2">
                    {#if engine.mode === "hybrid" || isReindexing}
                        <Button
                            type="button"
                            secondary
                            disabled={engine.mode !== "hybrid" || isReindexing || isStartingReindex}
                            onclick={handleReindex}>
                            {isReindexing ? "Reindexing..." : isStartingReindex ? "Starting..." : "Reindex"}
                        </Button>
                    {/if}
                    <Button primary type="button" onclick={openConfigModal}>Configure</Button>
                </div>
            {/if}
        </div>

        <Card spaceY>
            <div class="space-y-4">
                <div class="space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                        <h3 class="text-base font-semibold text-foreground">Active Format</h3>
                        <Badge variant={engine.mode === "hybrid" ? "primary" : "neutral"}>
                            {engine.mode === "hybrid" ? "Hybrid (FTS5 + Embeddings)" : "FTS5 Only"}
                        </Badge>
                        <Badge variant={statusBadgeVariant}>{statusBadgeLabel}</Badge>
                        {#if engine.warningMessage}
                            <Badge variant="warning">Warning</Badge>
                        {/if}
                    </div>
                    {#if activeConnectionSummary}
                        <p class="font-mono text-xs break-all text-muted-foreground">
                            {activeConnectionSummary}
                            {#if engine.indexedModel}
                                · {engine.indexedModel}
                            {:else if engine.embeddingModel}
                                · {engine.embeddingModel}
                            {/if}
                        </p>
                    {:else}
                        <p class="text-xs text-muted-foreground">
                            Fast local SQLite full text search with no external embedding requests.
                        </p>
                    {/if}
                </div>

                <div class="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                    <div class="rounded-lg border border-border bg-background/60 px-3.5 py-3">
                        <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                            Embedded Chunks
                        </p>
                        <p class="mt-1 text-lg font-semibold text-foreground tabular-nums">
                            {engine.embeddedChunkCount} / {engine.totalChunkCount}
                        </p>
                    </div>
                    <div class="rounded-lg border border-border bg-background/60 px-3.5 py-3">
                        <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                            Vector Dimensions
                        </p>
                        <p class="mt-1 text-lg font-semibold text-foreground tabular-nums">
                            {engine.indexedDimension ?? "—"}
                        </p>
                    </div>
                    <div class="rounded-lg border border-border bg-background/60 px-3.5 py-3">
                        <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                            Last Indexed
                        </p>
                        <p class="mt-1 text-lg font-semibold text-foreground">
                            {engine.lastReindexedAt ? formatTimeAgo(new Date(engine.lastReindexedAt)) : "Never"}
                        </p>
                    </div>
                    <div class="rounded-lg border border-border bg-background/60 px-3.5 py-3">
                        <p class="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                            Batch / Timeout
                        </p>
                        <p class="mt-1 text-lg font-semibold text-foreground tabular-nums">
                            {engine.batchSize} · {engine.timeoutSecond}s
                        </p>
                    </div>
                </div>

                {#if engine.totalChunkCount > 0 && (engine.mode === "hybrid" || isReindexing)}
                    <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                            class="h-full rounded-full bg-primary transition-all duration-300"
                            style="width: {progressPercent}%">
                        </div>
                    </div>
                {/if}

                {#if engine.warningMessage}
                    <p class="text-xs text-warning">{engine.warningMessage}</p>
                {/if}
                {#if engine.reindexStatus === "failed" && engine.reindexError}
                    <p class="text-xs text-destructive">Reindex error: {engine.reindexError}</p>
                {/if}
            </div>
        </Card>

        <Card>
            <div class="space-y-3">
                <h3 class="text-sm font-semibold text-foreground">How the two formats work</h3>
                <div class="grid gap-3 md:grid-cols-2">
                    <div
                        class="rounded-lg border p-3.5 {engine.mode === 'fts'
                            ? 'border-primary bg-primary/5'
                            : 'border-border bg-background/40'}">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-sm font-semibold text-foreground">FTS5 Only (Lexical)</span>
                            <Badge variant={engine.mode === "fts" ? "success" : "neutral"}>
                                {engine.mode === "fts" ? "Active" : "Default"}
                            </Badge>
                        </div>
                        <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                            Splits Markdown by headings and indexes locally in SQLite. Zero API cost with fast exact
                            matches for endpoints, IDs, and symbols.
                        </p>
                    </div>
                    <div
                        class="rounded-lg border p-3.5 {engine.mode === 'hybrid'
                            ? 'border-primary bg-primary/5'
                            : 'border-border bg-background/40'}">
                        <div class="flex items-center justify-between gap-2">
                            <span class="text-sm font-semibold text-foreground">Hybrid (FTS5 + Embeddings)</span>
                            <Badge variant={engine.mode === "hybrid" ? "success" : "neutral"}>
                                {engine.mode === "hybrid" ? "Active" : "Optional"}
                            </Badge>
                        </div>
                        <p class="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                            Combines exact FTS5 matches with semantic vector search via rank fusion. Use Configure to
                            change provider, model, or switch back to FTS5.
                        </p>
                    </div>
                </div>
                <div class="rounded-lg border border-border border-l-2 border-l-primary bg-background/40 px-3.5 py-2.5 text-xs text-muted-foreground">
                    This tab applies <span class="font-medium text-foreground">only</span> to files inside
                    <span class="font-medium text-foreground">Knowledge Files</span>. Endpoints inside
                    <span class="font-medium text-foreground">External RAG</span> are queried directly over HTTP and
                    ignore local vectors.
                </div>
            </div>
        </Card>
    </div>
{:else}
    <Card compact>
        <div class="space-y-2.5">
            <div class="flex flex-wrap items-start justify-between gap-3">
                <div class="min-w-0 flex-1 space-y-0.5">
                    <div class="flex flex-wrap items-center gap-2">
                        <h3 class="text-base font-semibold text-foreground">Retrieval Engine</h3>
                        <Badge variant={engine.mode === "hybrid" ? "primary" : "neutral"}>
                            {engine.mode === "hybrid" ? "Hybrid (FTS5 + Embeddings)" : "FTS5 Only"}
                        </Badge>
                        {#if engine.reindexStatus === "running"}
                            <Badge variant="warning">Reindexing...</Badge>
                        {:else if engine.reindexStatus === "failed"}
                            <Badge variant="danger">Reindex failed</Badge>
                        {/if}
                        {#if engine.needsReindex}
                            <Badge variant="warning">Reindex needed</Badge>
                        {/if}
                        {#if engine.warningMessage}
                            <Badge variant="warning">Warning</Badge>
                        {/if}
                    </div>
                    {#if activeConnectionSummary}
                        <p class="font-mono text-xs break-all text-muted-foreground">{activeConnectionSummary}</p>
                    {/if}
                    <p class="text-xs text-muted-foreground">
                        {engine.embeddedChunkCount} / {engine.totalChunkCount} chunks embedded
                        {#if engine.indexedDimension !== null}
                            · {engine.indexedDimension} dims
                        {/if}
                        {#if engine.indexedModel}
                            · {engine.indexedModel}
                        {:else if engine.mode === "hybrid" && engine.embeddingModel}
                            · {engine.embeddingModel}
                        {/if}
                        {#if engine.lastReindexedAt}
                            · Indexed {formatTimeAgo(new Date(engine.lastReindexedAt))}
                        {/if}
                    </p>
                    {#if engine.warningMessage}
                        <p class="text-xs text-warning">{engine.warningMessage}</p>
                    {/if}
                    {#if engine.reindexStatus === "failed" && engine.reindexError}
                        <p class="text-xs text-destructive">Reindex error: {engine.reindexError}</p>
                    {/if}
                </div>

                {#if canManage}
                    <div class="flex shrink-0 items-center gap-2">
                        {#if engine.mode === "hybrid" || isReindexing}
                            <Button
                                type="button"
                                secondary
                                disabled={engine.mode !== "hybrid" || isReindexing || isStartingReindex}
                                onclick={handleReindex}>
                                {isReindexing ? "Reindexing..." : isStartingReindex ? "Starting..." : "Reindex"}
                            </Button>
                        {/if}
                        <Button type="button" onclick={openConfigModal}>Configure</Button>
                    </div>
                {/if}
            </div>

            {#if showProgressBar}
                <div class="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div
                        class="h-full rounded-full bg-primary transition-all duration-300"
                        style="width: {progressPercent}%">
                    </div>
                </div>
            {/if}
        </div>
    </Card>
{/if}

<Modal
    bind:open={configModalOpen}
    onclose={resetFormDraft}
    class="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden p-0">
    <div class="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
        <h2 class="text-lg font-semibold text-foreground">Configure Retrieval Engine</h2>
        <button
            type="button"
            class="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Close modal"
            onclick={closeConfigModal}>
            <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
        </button>
    </div>

    {#if configModalOpen}
        <form class="flex min-h-0 flex-1 flex-col overflow-hidden" onsubmit={handleSave}>
            <div class="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                <div class="space-y-2">
                    <FieldTitle>Mode</FieldTitle>
                    <div class="grid gap-2.5 sm:grid-cols-2">
                        <div class="rounded-lg border border-border p-3">
                            <Radio
                                name="knowledgeEngineMode"
                                value="fts"
                                bind:group={mode}
                                label="FTS5 Only (Default)" />
                            <Description class="mt-0.5 mb-0 pl-7 text-xs">
                                Fast local lexical search with no embedding requests
                            </Description>
                        </div>
                        <div class="rounded-lg border border-border p-3">
                            <Radio
                                name="knowledgeEngineMode"
                                value="hybrid"
                                bind:group={mode}
                                label="Hybrid (FTS5 + Embeddings)" />
                            <Description class="mt-0.5 mb-0 pl-7 text-xs">
                                Combines FTS5 with semantic vector search via rank fusion
                            </Description>
                        </div>
                    </div>
                </div>

                {#if mode === "hybrid"}
                    <div class="space-y-4 rounded-lg border border-border p-4">
                        <div class="space-y-2">
                            <FieldTitle>Embedding connection</FieldTitle>
                            <div class="grid gap-2.5 sm:grid-cols-2">
                                <div class="rounded-lg border border-border p-2.5">
                                    <Radio
                                        name="knowledgeEngineConnectionType"
                                        value="model_provider"
                                        bind:group={connectionType}
                                        label="Existing Model Provider" />
                                </div>
                                <div class="rounded-lg border border-border p-2.5">
                                    <Radio
                                        name="knowledgeEngineConnectionType"
                                        value="custom"
                                        bind:group={connectionType}
                                        label="Custom OpenAI Compatible Endpoint" />
                                </div>
                            </div>
                        </div>

                        {#if connectionType === "model_provider"}
                            <div class="space-y-2">
                                {#if eligibleModelProviderList.length === 0}
                                    <Description class="mb-0 text-warning">
                                        No API key OpenAI compatible model providers found. Add one under Model
                                        Providers or switch to a custom endpoint.
                                    </Description>
                                {/if}
                                <div class="flex flex-wrap items-end gap-2.5">
                                    <div class="min-w-60 flex-1">
                                        <Select
                                            label="Model provider"
                                            upper
                                            bind:value={selectedModelProviderId}
                                            options={modelProviderSelectOptionList}
                                            onValueChange={() => {
                                                testResult = null;
                                            }} />
                                    </div>
                                    <Button
                                        type="button"
                                        secondary
                                        disabled={!selectedModelProviderId || isLoadingModelList}
                                        onclick={() => {
                                            loadedModelProviderId = selectedModelProviderId;
                                            void loadModelSuggestionList(selectedModelProviderId);
                                        }}>
                                        {isLoadingModelList ? "Loading..." : "Refresh models"}
                                    </Button>
                                </div>
                            </div>
                        {:else}
                            <div class="grid gap-3 sm:grid-cols-2">
                                <FormField
                                    label="Base URL"
                                    description="OpenAI compatible base URL, e.g. http://localhost:11434/v1">
                                    {#snippet children({ id })}
                                        <InputText
                                            {id}
                                            bind:value={customBaseUrl}
                                            placeholder="http://localhost:11434/v1" />
                                    {/snippet}
                                </FormField>
                                <FormField
                                    label="API key (optional)"
                                    description={customUrlChanged
                                        ? "Base URL changed. Saved API key will not be reused."
                                        : willKeepSavedCustomKey
                                          ? "Leave blank to preserve saved API key"
                                          : "Optional for local Ollama or llama.cpp endpoints"}>
                                    {#snippet children({ id })}
                                        <InputText
                                            {id}
                                            password
                                            bind:value={customApiKey}
                                            placeholder={willKeepSavedCustomKey
                                                ? "Saved API key (leave blank to keep)"
                                                : "sk-..."} />
                                    {/snippet}
                                </FormField>
                            </div>
                        {/if}

                        <FormField
                            label="Embedding model"
                            description={connectionType === "model_provider"
                                ? "Select a suggestion or type any embedding model ID"
                                : "Enter the embedding model name served by your endpoint"}>
                            {#snippet children({ id })}
                                <InputCombobox
                                    {id}
                                    bind:value={embeddingModel}
                                    suggestionList={connectionType === "model_provider" ? modelSuggestionList : []}
                                    placeholder="text-embedding-3-small" />
                            {/snippet}
                        </FormField>

                        <details class="group rounded-lg border border-border px-4 py-2.5">
                            <summary
                                class="cursor-pointer list-none text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                                <span class="inline-block transition-transform group-open:rotate-90">›</span>
                                Advanced (timeout and batch size)
                            </summary>
                            <div class="mt-3 grid gap-3 sm:grid-cols-2">
                                <FormField label="Timeout (seconds)" description="5 to 300">
                                    {#snippet children({ id })}
                                        <InputText {id} numeric bind:value={timeoutSecond} />
                                    {/snippet}
                                </FormField>
                                <FormField label="Batch size" description="1 to 128 chunks per request">
                                    {#snippet children({ id })}
                                        <InputText {id} numeric bind:value={batchSize} />
                                    {/snippet}
                                </FormField>
                            </div>
                        </details>

                        {#if testResult}
                            <div
                                class="rounded-lg border px-3 py-2 text-xs {testResult.ok
                                    ? 'border-success/40 bg-success-muted text-success'
                                    : 'border-destructive/40 bg-destructive-muted text-destructive'}">
                                {#if testResult.ok}
                                    Connection OK · {testResult.dimension ?? "?"} dimensions · {testResult.latencyMs} ms
                                {:else}
                                    Test failed: {testResult.error ?? "Unknown error"}
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>

            <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4">
                <div class="text-xs text-muted-foreground">
                    {#if mode === "hybrid" && engine.mode !== "hybrid"}
                        <span>Save settings before running reindex</span>
                    {:else if mode === "hybrid" && connectionType === "custom" && customUrlChanged}
                        <span class="text-warning">URL changed. Enter a new API key if required.</span>
                    {/if}
                </div>

                <div class="flex items-center gap-2">
                    {#if mode === "hybrid"}
                        <Button type="button" secondary disabled={isTesting || isSaving} onclick={handleTest}>
                            {isTesting ? "Testing..." : "Test"}
                        </Button>
                    {/if}
                    <Button text type="button" disabled={isSaving} onclick={closeConfigModal}>Cancel</Button>
                    <Button primary type="submit" disabled={isSaving}>
                        {isSaving ? "Saving..." : "Save"}
                    </Button>
                </div>
            </div>
        </form>
    {/if}
</Modal>
