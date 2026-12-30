<script lang="ts">
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import { canManageKnowledge } from "$lib/permission";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import type {
        ExternalRagTestResponse,
        KnowledgeEngineResponse,
        KnowledgeNoteDetailResponse,
        KnowledgeSearchMatchType,
        KnowledgeSearchResultResponse,
        KnowledgeSourceCreateInput,
        KnowledgeSourceResponse,
        KnowledgeSourceType,
        KnowledgeSyncResultResponse,
    } from "@proval/types";
    import KnowledgeBulkImportForm from "./KnowledgeBulkImportForm.svelte";
    import KnowledgeEngineCard from "./KnowledgeEngineCard.svelte";
    import KnowledgeSourceForm from "./KnowledgeSourceForm.svelte";
    import type { PageProps } from "./$types";

    type KnowledgeTab = "files" | "search" | "external" | "test";

    const { data }: PageProps = $props();
    const canManage = $derived(canManageKnowledge(data.auth));

    let engine = $state<KnowledgeEngineResponse>(data.engine);
    let sourceList = $state<KnowledgeSourceResponse[]>(data.sourceList);
    let activeTab = $state<KnowledgeTab>("files");
    let formModalOpen = $state(false);
    let createDefaultSourceType = $state<KnowledgeSourceType>("git_repository");
    let bulkModalOpen = $state(false);
    let isSyncingAll = $state(false);
    let editingSource = $state<KnowledgeSourceResponse | null>(null);
    let syncingSourceIdSet = $state<number[]>([]);
    let testingSourceIdSet = $state<number[]>([]);

    let searchQuery = $state("");
    let searchResultList = $state<KnowledgeSearchResultResponse[]>([]);
    let hasSearched = $state(false);
    let isSearching = $state(false);

    let previewHit = $state<KnowledgeSearchResultResponse | null>(null);
    let previewNote = $state<KnowledgeNoteDetailResponse | null>(null);
    let isLoadingPreviewNote = $state(false);
    let previewModalOpen = $state(false);

    const indexedSourceList = $derived(sourceList.filter((source) => source.sourceType !== "external_rag"));
    const externalRagSourceList = $derived(sourceList.filter((source) => source.sourceType === "external_rag"));
    const hasSyncableSource = $derived(indexedSourceList.length > 0);
    const searchTabStatusClass = $derived.by(() => {
        if (engine.reindexStatus === "failed") return "bg-destructive";
        if (engine.reindexStatus === "running" || engine.needsReindex) return "bg-warning";
        return engine.mode === "hybrid" ? "bg-success" : "bg-muted-foreground";
    });

    async function refreshEngine() {
        const res = await fetchApi("/knowledge/engine");
        if (res.ok) {
            engine = (await res.json()) as KnowledgeEngineResponse;
        }
    }

    async function refreshSourceList() {
        const res = await fetchApi("/knowledge/source");
        if (res.ok) {
            sourceList = (await res.json()) as KnowledgeSourceResponse[];
        }
    }

    function openCreateModal(defaultType: KnowledgeSourceType = "git_repository") {
        editingSource = null;
        createDefaultSourceType = defaultType;
        formModalOpen = true;
    }

    function openEditModal(source: KnowledgeSourceResponse) {
        editingSource = source;
        formModalOpen = true;
    }

    async function handleSave(payload: KnowledgeSourceCreateInput, options?: { syncAfterSave: boolean }) {
        const isEdit = editingSource !== null;
        const url = isEdit ? `/knowledge/source/${editingSource!.id}` : "/knowledge/source";
        const res = await fetchApi(url, {
            method: isEdit ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            await openAlert(body.error ?? "Failed to save knowledge source");
            return;
        }
        const saved = (await res.json().catch(() => null)) as KnowledgeSourceResponse | null;
        formModalOpen = false;
        await Promise.all([refreshSourceList(), refreshEngine()]);
        if (!isEdit && saved?.sourceType !== "external_rag" && options?.syncAfterSave && saved?.id) {
            void handleSync(saved);
        }
    }

    async function handleBulkImport(
        payloadList: KnowledgeSourceCreateInput[],
        options: { syncAfterSave: boolean },
    ) {
        const createdList: KnowledgeSourceResponse[] = [];
        const errorList: string[] = [];
        for (const payload of payloadList) {
            const res = await fetchApi("/knowledge/source", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                errorList.push(`${payload.name}: ${body.error ?? "failed"}`);
                continue;
            }
            const created = (await res.json().catch(() => null)) as KnowledgeSourceResponse | null;
            if (created) createdList.push(created);
        }
        bulkModalOpen = false;
        await refreshSourceList();
        if (options.syncAfterSave && createdList.length > 0) {
            for (const created of createdList) {
                await handleSync(created);
            }
        }
        if (errorList.length > 0) {
            await openAlert(`Added ${createdList.length} source(s). Errors:\n${errorList.join("\n")}`);
        } else {
            await openAlert(`Added ${createdList.length} knowledge source(s).`);
        }
    }

    async function handleSyncAll() {
        if (isSyncingAll) return;
        const enabledList = sourceList.filter(
            (source) => source.enabled && source.sourceType !== "external_rag",
        );
        if (enabledList.length === 0) return;
        isSyncingAll = true;
        try {
            for (const source of enabledList) {
                await handleSync(source);
            }
        } finally {
            isSyncingAll = false;
        }
    }

    async function handleDelete(source: KnowledgeSourceResponse) {
        const confirmed = await openConfirm(
            source.sourceType === "external_rag"
                ? `Delete external RAG source "${source.name}"?`
                : `Delete knowledge source "${source.name}" and its indexed notes?`,
        );
        if (!confirmed) return;
        const res = await fetchApi(`/knowledge/source/${source.id}`, { method: "DELETE" });
        if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            await openAlert(body.error ?? "Failed to delete knowledge source");
            return;
        }
        await Promise.all([refreshSourceList(), refreshEngine()]);
    }

    async function handleSync(source: KnowledgeSourceResponse) {
        if (source.sourceType === "external_rag") return;
        if (syncingSourceIdSet.includes(source.id)) return;
        syncingSourceIdSet = [...syncingSourceIdSet, source.id];
        try {
            const res = await fetchApi(`/knowledge/source/${source.id}/sync`, { method: "POST" });
            const body = (await res.json().catch(() => ({}))) as Partial<KnowledgeSyncResultResponse> & {
                error?: string;
            };
            await Promise.all([refreshSourceList(), refreshEngine()]);
            if (!res.ok || body.status === "failed") {
                await openAlert(body.error ?? "Sync failed");
            }
        } catch {
            await openAlert("Failed to sync knowledge source");
        } finally {
            syncingSourceIdSet = syncingSourceIdSet.filter((id) => id !== source.id);
        }
    }

    async function handleTestSource(source: KnowledgeSourceResponse) {
        if (testingSourceIdSet.includes(source.id)) return;
        testingSourceIdSet = [...testingSourceIdSet, source.id];
        try {
            const res = await fetchApi(`/knowledge/source/${source.id}/test`, { method: "POST" });
            const body = (await res.json().catch(() => ({}))) as Partial<ExternalRagTestResponse> & {
                error?: string;
            };
            await refreshSourceList();
            if (!res.ok || !body.ok) {
                await openAlert(body.error ?? "Connectivity test failed");
            } else {
                await openAlert(
                    `Connection OK (${body.latencyMs ?? 0} ms, ${body.resultCount ?? 0} results)`,
                );
            }
        } catch {
            await openAlert("Failed to test external RAG source");
        } finally {
            testingSourceIdSet = testingSourceIdSet.filter((id) => id !== source.id);
        }
    }

    async function handleSearch(e: Event) {
        e.preventDefault();
        const trimmed = searchQuery.trim();
        if (!trimmed) return;
        isSearching = true;
        hasSearched = true;
        try {
            const res = await fetchApi(`/knowledge/search?q=${encodeURIComponent(trimmed)}`);
            if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                await openAlert(body.error ?? "Search failed");
                return;
            }
            searchResultList = (await res.json()) as KnowledgeSearchResultResponse[];
        } finally {
            isSearching = false;
        }
    }

    function openResultPreview(result: KnowledgeSearchResultResponse) {
        previewHit = result;
        previewNote = null;
        isLoadingPreviewNote = false;
        previewModalOpen = true;
    }

    async function loadFullNote(result: KnowledgeSearchResultResponse) {
        if (result.sourceType === "external_rag" || result.noteId === null || isLoadingPreviewNote) return;
        isLoadingPreviewNote = true;
        try {
            const res = await fetchApi(
                `/knowledge/source/${result.sourceId}/note?path=${encodeURIComponent(result.path)}`,
            );
            if (!res.ok) {
                await openAlert("Failed to load note preview");
                return;
            }
            previewNote = (await res.json()) as KnowledgeNoteDetailResponse;
        } finally {
            isLoadingPreviewNote = false;
        }
    }

    function statusVariant(status: KnowledgeSourceResponse["lastSyncStatus"]) {
        if (status === "completed") return "success";
        if (status === "failed") return "danger";
        if (status === "syncing") return "warning";
        return "neutral";
    }

    function sourceStatusLabel(source: KnowledgeSourceResponse): string {
        if (source.sourceType === "external_rag") {
            if (testingSourceIdSet.includes(source.id)) return "testing";
            if (source.lastSyncStatus === "completed") return "ok";
            if (source.lastSyncStatus === "idle") return "untested";
            return source.lastSyncStatus;
        }
        return syncingSourceIdSet.includes(source.id) ? "syncing" : source.lastSyncStatus;
    }

    function formatAuthLabel(source: KnowledgeSourceResponse): string {
        if (source.externalRagAuthType === "bearer") return "Bearer Token";
        if (source.externalRagAuthType === "header") {
            return source.externalRagAuthHeaderName
                ? `Header (${source.externalRagAuthHeaderName})`
                : "Custom Header";
        }
        return "None";
    }

    function matchTypeVariant(matchType: KnowledgeSearchMatchType) {
        if (matchType === "hybrid") return "success";
        if (matchType === "vector") return "primary";
        if (matchType === "external") return "warning";
        return "neutral";
    }

    function formatScore(score: number): string {
        return Number.isFinite(score) ? score.toFixed(3) : "0.000";
    }

    function getSafeExternalUrl(rawUrl: string | null | undefined): string | null {
        if (!rawUrl) return null;
        try {
            const parsed = new URL(rawUrl);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
            return parsed.toString();
        } catch {
            return null;
        }
    }
</script>

<DefaultLayout title="Knowledge">
    <div class="space-y-5">
        <Description class="mb-0">
            Separate tabs for managing your files, search format, external RAG endpoints, and test queries.
        </Description>

        <div class="flex flex-wrap gap-1 border-b border-border" role="tablist" aria-label="Knowledge sections">
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === "files"}
                class="flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors {activeTab ===
                'files'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'}"
                onclick={() => (activeTab = "files")}>
                <span>Knowledge Files</span>
                <span
                    class="rounded-full px-2 py-0.5 text-[11px] font-semibold {activeTab === 'files'
                        ? 'bg-primary-muted text-primary-text'
                        : 'bg-muted text-muted-foreground'}">
                    {indexedSourceList.length}
                </span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === "search"}
                class="flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors {activeTab ===
                'search'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'}"
                onclick={() => (activeTab = "search")}>
                <span class="size-2 rounded-full {searchTabStatusClass}"></span>
                <span>Search Mode</span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === "external"}
                class="flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors {activeTab ===
                'external'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'}"
                onclick={() => (activeTab = "external")}>
                <span>External RAG</span>
                <span
                    class="rounded-full px-2 py-0.5 text-[11px] font-semibold {activeTab === 'external'
                        ? 'bg-primary-muted text-primary-text'
                        : 'bg-muted text-muted-foreground'}">
                    {externalRagSourceList.length}
                </span>
            </button>
            <button
                type="button"
                role="tab"
                aria-selected={activeTab === "test"}
                class="flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors {activeTab ===
                'test'
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'}"
                onclick={() => (activeTab = "test")}>
                <span>Test Search</span>
            </button>
        </div>

        {#if activeTab === "files"}
            <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-3">
                    <p class="text-sm text-muted-foreground">
                        Git repositories and mounted local Markdown folders synced and indexed by Signet.
                    </p>
                    <div class="flex flex-wrap items-center gap-2">
                        {#if canManage}
                            {#if hasSyncableSource}
                                <Button secondary disabled={isSyncingAll} onclick={handleSyncAll}>
                                    {isSyncingAll ? "Syncing all..." : "Sync All"}
                                </Button>
                            {/if}
                            {#if data.providerOptionList.length > 0}
                                <Button secondary onclick={() => (bulkModalOpen = true)}>Add Multiple</Button>
                            {/if}
                            <Button primary onclick={() => openCreateModal("git_repository")}>Add Source</Button>
                        {/if}
                    </div>
                </div>

                {#if indexedSourceList.length === 0}
                    <Card compact>
                        <div class="flex flex-col items-center justify-center gap-3 py-8 text-center">
                            <p class="text-sm font-medium text-foreground">No knowledge files configured yet</p>
                            <Description class="mb-0 max-w-md">
                                Add a Git repository or mounted local directory containing your Markdown documentation.
                            </Description>
                            {#if canManage}
                                <Button primary onclick={() => openCreateModal("git_repository")}>
                                    Add First Source
                                </Button>
                            {/if}
                        </div>
                    </Card>
                {:else}
                    <div class="grid gap-3">
                        {#each indexedSourceList as source (source.id)}
                            <Card compact>
                                <div class="flex flex-wrap items-start justify-between gap-3">
                                    <div class="min-w-0 flex-1 space-y-0.5">
                                        <div class="flex flex-wrap items-center gap-2">
                                            <h3 class="text-base font-semibold text-foreground">{source.name}</h3>
                                            <Badge variant="neutral">
                                                {#if source.sourceType === "git_repository"}
                                                    {source.provider ?? "git"} repository
                                                {:else}
                                                    local directory
                                                {/if}
                                            </Badge>
                                            <Badge variant={statusVariant(source.lastSyncStatus)}>
                                                {sourceStatusLabel(source)}
                                            </Badge>
                                            {#if !source.enabled}
                                                <Badge variant="warning">Disabled</Badge>
                                            {/if}
                                            {#if source.isGlobalDefault}
                                                <Badge variant="neutral">Global default</Badge>
                                            {/if}
                                        </div>
                                        {#if source.description}
                                            <p class="text-sm text-secondary-foreground">{source.description}</p>
                                        {/if}
                                        <p class="font-mono text-xs break-all text-muted-foreground">
                                            {#if source.sourceType === "git_repository"}
                                                {source.repositoryPath} ({source.branch})
                                            {:else}
                                                {source.localPath}
                                            {/if}
                                        </p>
                                        <p class="text-xs text-muted-foreground">
                                            {source.noteCount} notes · Include: {source.includePathList.join(", ")} ·
                                            Interval:
                                            {source.syncIntervalMinute === 0
                                                ? "manual/webhook"
                                                : `${source.syncIntervalMinute} min`}
                                            {#if source.lastSyncedAt}
                                                · Synced {formatTimeAgo(new Date(source.lastSyncedAt))}
                                            {/if}
                                        </p>
                                        {#if source.lastSyncError}
                                            <p class="text-xs text-danger">Last error: {source.lastSyncError}</p>
                                        {/if}
                                    </div>

                                    {#if canManage}
                                        <div class="flex shrink-0 items-center gap-2">
                                            <Button
                                                type="button"
                                                disabled={syncingSourceIdSet.includes(source.id)}
                                                onclick={() => handleSync(source)}>
                                                {syncingSourceIdSet.includes(source.id) ? "Syncing..." : "Sync now"}
                                            </Button>
                                            <Button type="button" onclick={() => openEditModal(source)}>Edit</Button>
                                            <Button text type="button" onclick={() => handleDelete(source)}>
                                                Delete
                                            </Button>
                                        </div>
                                    {/if}
                                </div>
                            </Card>
                        {/each}
                    </div>
                {/if}

                <div
                    class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card/60 px-5 py-3 text-xs text-muted-foreground">
                    <span>
                        Index status
                        <strong class="ml-1 font-semibold text-foreground">
                            {engine.mode === "hybrid" ? "Hybrid (FTS5 + Embeddings)" : "FTS5 Only"}
                        </strong>
                        · {engine.embeddedChunkCount} / {engine.totalChunkCount} chunks embedded
                        {#if engine.reindexStatus === "running"}
                            · Reindexing...
                        {:else if engine.needsReindex}
                            · Reindex needed
                        {/if}
                    </span>
                    <Button type="button" secondary onclick={() => (activeTab = "search")}>
                        Open Search Mode tab
                    </Button>
                </div>
            </div>
        {:else if activeTab === "search"}
            <KnowledgeEngineCard
                expanded
                {canManage}
                initialEngine={engine}
                modelProviderList={data.modelProviderList}
                onUpdated={(nextEngine) => {
                    engine = nextEngine;
                }} />
        {:else if activeTab === "external"}
            <div class="space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-3">
                    <p class="text-sm text-muted-foreground">
                        External HTTP RAG services queried live during reviews. No files are synced and no local vectors
                        are created.
                    </p>
                    {#if canManage}
                        <Button primary onclick={() => openCreateModal("external_rag")}>Add External RAG</Button>
                    {/if}
                </div>

                {#if externalRagSourceList.length === 0}
                    <Card compact>
                        <div class="flex flex-col items-center justify-center gap-3 py-8 text-center">
                            <p class="text-sm font-medium text-foreground">No external RAG endpoints connected yet</p>
                            <Description class="mb-0 max-w-md">
                                Connect an existing Qdrant, Dify, or custom HTTP RAG API without duplicating vectors in
                                Signet.
                            </Description>
                            {#if canManage}
                                <Button primary onclick={() => openCreateModal("external_rag")}>
                                    Add External RAG
                                </Button>
                            {/if}
                        </div>
                    </Card>
                {:else}
                    <div class="grid gap-3">
                        {#each externalRagSourceList as source (source.id)}
                            <Card compact>
                                <div class="flex flex-wrap items-start justify-between gap-3">
                                    <div class="min-w-0 flex-1 space-y-0.5">
                                        <div class="flex flex-wrap items-center gap-2">
                                            <h3 class="text-base font-semibold text-foreground">{source.name}</h3>
                                            <Badge variant="primary">external rag</Badge>
                                            <Badge
                                                variant={testingSourceIdSet.includes(source.id)
                                                    ? "warning"
                                                    : statusVariant(source.lastSyncStatus)}>
                                                {sourceStatusLabel(source)}
                                            </Badge>
                                            {#if !source.enabled}
                                                <Badge variant="warning">Disabled</Badge>
                                            {/if}
                                            {#if source.isGlobalDefault}
                                                <Badge variant="neutral">Global default</Badge>
                                            {/if}
                                        </div>
                                        {#if source.description}
                                            <p class="text-sm text-secondary-foreground">{source.description}</p>
                                        {/if}
                                        <p class="font-mono text-xs break-all text-muted-foreground">
                                            {source.externalRagUrl}
                                        </p>
                                        <p class="text-xs text-muted-foreground">
                                            Auth: {formatAuthLabel(source)} · Timeout:
                                            {source.externalRagTimeoutSecond ?? 15}s
                                            {#if source.lastSyncedAt}
                                                · Tested {formatTimeAgo(new Date(source.lastSyncedAt))}
                                            {/if}
                                        </p>
                                        {#if source.lastSyncError}
                                            <p class="text-xs text-danger">Last error: {source.lastSyncError}</p>
                                        {/if}
                                    </div>

                                    {#if canManage}
                                        <div class="flex shrink-0 items-center gap-2">
                                            <Button
                                                type="button"
                                                disabled={testingSourceIdSet.includes(source.id)}
                                                onclick={() => handleTestSource(source)}>
                                                {testingSourceIdSet.includes(source.id) ? "Testing..." : "Test"}
                                            </Button>
                                            <Button type="button" onclick={() => openEditModal(source)}>Edit</Button>
                                            <Button text type="button" onclick={() => handleDelete(source)}>
                                                Delete
                                            </Button>
                                        </div>
                                    {/if}
                                </div>
                            </Card>
                        {/each}
                    </div>
                {/if}

                <Card>
                    <div class="space-y-2">
                        <h3 class="text-sm font-semibold text-foreground">How External RAG works</h3>
                        <p class="text-xs leading-relaxed text-muted-foreground">
                            Signet sends a POST request with the search query at review time and merges the returned
                            snippets with results from Knowledge Files. Secrets are encrypted at rest and never exposed
                            in responses.
                        </p>
                        <pre
                            class="overflow-x-auto rounded-lg border border-border bg-background/70 px-3 py-2 font-mono text-xs text-secondary-foreground">POST /v1/search  &#123; "query": "...", "limit": 8 &#125;  -&gt;  &#123; "results": [&#123; "title": "...", "path": "...", "content": "...", "score": 0.91 &#125;] &#125;</pre>
                    </div>
                </Card>
            </div>
        {:else}
            <div class="space-y-4">
                <p class="text-sm text-muted-foreground">
                    Run a search query across all enabled Knowledge Files and External RAG endpoints to verify match
                    ranking.
                </p>

                <Card spaceY>
                    <form class="flex flex-wrap gap-3" onsubmit={handleSearch}>
                        <div class="min-w-60 flex-1">
                            <InputText
                                placeholder="Try searching POST /relatorio/enviar, licencaId, or a flow name"
                                bind:value={searchQuery} />
                        </div>
                        <Button primary type="submit" disabled={isSearching || !searchQuery.trim()}>
                            {isSearching ? "Searching..." : "Search"}
                        </Button>
                    </form>

                    {#if hasSearched}
                        {#if searchResultList.length === 0}
                            <Description class="mb-0">No indexed notes matched your query.</Description>
                        {:else}
                            <div class="divide-y divide-border rounded-lg border border-border">
                                {#each searchResultList as result, index (`${result.sourceId}:${result.chunkId ?? result.noteId ?? index}:${result.path}`)}
                                    <button
                                        type="button"
                                        class="w-full cursor-pointer p-3 text-left transition-colors hover:bg-accent"
                                        onclick={() => openResultPreview(result)}>
                                        <div class="flex flex-wrap items-center gap-2">
                                            <span class="text-sm font-medium text-foreground">{result.title}</span>
                                            <Badge variant="neutral">{result.sourceName}</Badge>
                                            <Badge variant={matchTypeVariant(result.matchType)}>
                                                {result.matchType}
                                            </Badge>
                                            <span class="font-mono text-xs text-muted-foreground">
                                                {formatScore(result.score)}
                                            </span>
                                        </div>
                                        <p class="mt-0.5 font-mono text-xs text-muted-foreground">{result.path}</p>
                                        {#if result.headingPath}
                                            <p class="mt-0.5 text-xs text-muted-foreground">{result.headingPath}</p>
                                        {/if}
                                        <p class="mt-1 text-xs text-secondary-foreground">{result.snippet}</p>
                                    </button>
                                {/each}
                            </div>
                        {/if}
                    {/if}
                </Card>
            </div>
        {/if}
    </div>
</DefaultLayout>

{#if canManage}
<Modal bind:open={formModalOpen} class="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden p-0">
    <div class="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
        <h2 class="text-lg font-semibold text-foreground">
            {editingSource ? `Edit ${editingSource.name}` : "Add Knowledge Source"}
        </h2>
        <button
            type="button"
            class="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Close modal"
            onclick={() => (formModalOpen = false)}>
            <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
        </button>
    </div>
    {#if formModalOpen}
        {#key `${editingSource?.id ?? "new"}:${createDefaultSourceType}`}
            <KnowledgeSourceForm
                initial={editingSource}
                defaultSourceType={createDefaultSourceType}
                providerOptionList={data.providerOptionList}
                onSubmit={handleSave}
                onCancel={() => (formModalOpen = false)} />
        {/key}
    {/if}
</Modal>

<Modal bind:open={bulkModalOpen} class="flex max-h-[85dvh] max-w-xl flex-col overflow-hidden p-0">
    <div class="flex shrink-0 items-center justify-between border-b border-border px-6 py-4">
        <h2 class="text-lg font-semibold text-foreground">Add Multiple Knowledge Sources</h2>
        <button
            type="button"
            class="cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            aria-label="Close modal"
            onclick={() => (bulkModalOpen = false)}>
            <svg class="size-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="18" y1="6" x2="6" y2="18" />
            </svg>
        </button>
    </div>
    {#if bulkModalOpen}
        <KnowledgeBulkImportForm
            providerOptionList={data.providerOptionList}
            existingSourceList={sourceList}
            onSubmit={handleBulkImport}
            onCancel={() => (bulkModalOpen = false)} />
    {/if}
</Modal>
{/if}

<Modal bind:open={previewModalOpen} class="max-w-3xl">
    {#if previewHit}
        {@const activePreviewHit = previewHit}
        {@const safeExternalUrl = getSafeExternalUrl(activePreviewHit.url)}
        <div class="space-y-4">
            <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-2">
                    <h2 class="text-lg font-semibold text-foreground">{previewHit.title}</h2>
                    <Badge variant={matchTypeVariant(previewHit.matchType)}>{previewHit.matchType}</Badge>
                    <span class="font-mono text-xs text-muted-foreground">{formatScore(previewHit.score)}</span>
                </div>
                <p class="font-mono text-xs text-muted-foreground">
                    {previewHit.sourceName} · {previewHit.path}
                </p>
                {#if previewHit.headingPath}
                    <p class="text-xs text-secondary-foreground">{previewHit.headingPath}</p>
                {/if}
                {#if safeExternalUrl}
                    <a
                        href={safeExternalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-block text-xs text-primary underline">
                        Open external link
                    </a>
                {/if}
            </div>

            {#if previewNote}
                <pre
                    class="max-h-96 overflow-auto rounded-lg bg-muted p-4 font-mono text-xs whitespace-pre-wrap text-foreground">{previewNote.content}</pre>
                {#if previewNote.linkList.length > 0 || previewNote.backlinkList.length > 0}
                    <div class="grid gap-3 text-xs sm:grid-cols-2">
                        <div>
                            <p class="font-medium text-foreground">Outgoing links</p>
                            <ul class="mt-1 space-y-0.5 font-mono text-muted-foreground">
                                {#each previewNote.linkList as link}
                                    <li>{link}</li>
                                {/each}
                            </ul>
                        </div>
                        <div>
                            <p class="font-medium text-foreground">Backlinks</p>
                            <ul class="mt-1 space-y-0.5 font-mono text-muted-foreground">
                                {#each previewNote.backlinkList as link}
                                    <li>{link}</li>
                                {/each}
                            </ul>
                        </div>
                    </div>
                {/if}
            {:else}
                <pre
                    class="max-h-96 overflow-auto rounded-lg bg-muted p-4 font-mono text-xs whitespace-pre-wrap text-foreground">{previewHit.content || previewHit.snippet}</pre>
                {#if previewHit.linkList.length > 0}
                    <div class="text-xs">
                        <p class="font-medium text-foreground">Outgoing links</p>
                        <ul class="mt-1 space-y-0.5 font-mono text-muted-foreground">
                            {#each previewHit.linkList as link}
                                <li>{link}</li>
                            {/each}
                        </ul>
                    </div>
                {/if}
            {/if}

            <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                    {#if !previewNote && previewHit.sourceType !== "external_rag" && previewHit.noteId !== null}
                        <Button
                            type="button"
                            secondary
                            disabled={isLoadingPreviewNote}
                            onclick={() => loadFullNote(activePreviewHit)}>
                            {isLoadingPreviewNote ? "Loading note..." : "Load full note"}
                        </Button>
                    {/if}
                </div>
                <Button text type="button" onclick={() => (previewModalOpen = false)}>Close</Button>
            </div>
        </div>
    {/if}
</Modal>
