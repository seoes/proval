<script lang="ts">
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import type {
        KnowledgeNoteDetailResponse,
        KnowledgeSearchResultResponse,
        KnowledgeSourceCreateInput,
        KnowledgeSourceResponse,
        KnowledgeSyncResultResponse,
    } from "@proval/types";
    import KnowledgeBulkImportForm from "./KnowledgeBulkImportForm.svelte";
    import KnowledgeSourceForm from "./KnowledgeSourceForm.svelte";
    import type { PageProps } from "./$types";

    const { data }: PageProps = $props();

    let sourceList = $state<KnowledgeSourceResponse[]>(data.sourceList);
    let formModalOpen = $state(false);
    let bulkModalOpen = $state(false);
    let isSyncingAll = $state(false);
    let editingSource = $state<KnowledgeSourceResponse | null>(null);
    let syncingSourceIdSet = $state<number[]>([]);

    let searchQuery = $state("");
    let searchResultList = $state<KnowledgeSearchResultResponse[]>([]);
    let hasSearched = $state(false);
    let isSearching = $state(false);

    let previewNote = $state<KnowledgeNoteDetailResponse | null>(null);
    let previewModalOpen = $state(false);

    async function refreshSourceList() {
        const res = await fetchApi("/knowledge/source");
        if (res.ok) {
            sourceList = await res.json();
        }
    }

    function openCreateModal() {
        editingSource = null;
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
        await refreshSourceList();
        if (!isEdit && options?.syncAfterSave && saved?.id) {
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
        const enabledList = sourceList.filter((source) => source.enabled);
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
        const confirmed = await openConfirm(`Delete knowledge source "${source.name}" and its indexed notes?`);
        if (!confirmed) return;
        const res = await fetchApi(`/knowledge/source/${source.id}`, { method: "DELETE" });
        if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            await openAlert(body.error ?? "Failed to delete knowledge source");
            return;
        }
        await refreshSourceList();
    }

    async function handleSync(source: KnowledgeSourceResponse) {
        if (syncingSourceIdSet.includes(source.id)) return;
        syncingSourceIdSet = [...syncingSourceIdSet, source.id];
        try {
            const res = await fetchApi(`/knowledge/source/${source.id}/sync`, { method: "POST" });
            const body = (await res.json().catch(() => ({}))) as Partial<KnowledgeSyncResultResponse> & {
                error?: string;
            };
            await refreshSourceList();
            if (!res.ok || body.status === "failed") {
                await openAlert(body.error ?? "Sync failed");
            }
        } catch {
            await openAlert("Failed to sync knowledge source");
        } finally {
            syncingSourceIdSet = syncingSourceIdSet.filter((id) => id !== source.id);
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
            searchResultList = await res.json();
        } finally {
            isSearching = false;
        }
    }

    async function openNotePreview(result: KnowledgeSearchResultResponse) {
        const res = await fetchApi(
            `/knowledge/source/${result.sourceId}/note?path=${encodeURIComponent(result.path)}`,
        );
        if (!res.ok) {
            await openAlert("Failed to load note preview");
            return;
        }
        previewNote = await res.json();
        previewModalOpen = true;
    }

    function statusVariant(status: KnowledgeSourceResponse["lastSyncStatus"]) {
        if (status === "completed") return "success";
        if (status === "failed") return "danger";
        if (status === "syncing") return "warning";
        return "neutral";
    }
</script>

{#snippet headerActions()}
    <div class="flex flex-wrap items-center gap-2">
        {#if sourceList.length > 0}
            <Button secondary disabled={isSyncingAll} onclick={handleSyncAll}>
                {isSyncingAll ? "Syncing all..." : "Sync All"}
            </Button>
        {/if}
        {#if data.providerOptionList.length > 0}
            <Button secondary onclick={() => (bulkModalOpen = true)}>Add Multiple</Button>
        {/if}
        <Button primary onclick={openCreateModal}>Add Source</Button>
    </div>
{/snippet}

<DefaultLayout title="Knowledge" actions={headerActions}>
    <div class="space-y-6">
        <Description>
            Connect one central wiki repository, multiple project repositories, or local markdown directories so Proval
            review agents can search company flows, endpoints, and Obsidian notes.
        </Description>

        {#if sourceList.length === 0}
            <Card>
                <div class="flex flex-col items-center justify-center gap-3 py-10 text-center">
                    <p class="text-sm font-medium text-foreground">No knowledge sources configured yet</p>
                    <Description class="mb-0 max-w-md">
                        Add a Git repository or mounted local directory containing your Obsidian/Wiki markdown notes.
                    </Description>
                    <Button primary onclick={openCreateModal}>Add First Source</Button>
                </div>
            </Card>
        {:else}
            <div class="grid gap-4">
                {#each sourceList as source (source.id)}
                    <Card spaceY>
                        <div class="flex flex-wrap items-start justify-between gap-4">
                            <div class="min-w-0 flex-1 space-y-1">
                                <div class="flex flex-wrap items-center gap-2">
                                    <h3 class="text-base font-semibold text-foreground">{source.name}</h3>
                                    <Badge variant="neutral">
                                        {source.sourceType === "git_repository"
                                            ? `${source.provider ?? "git"} repository`
                                            : "local directory"}
                                    </Badge>
                                    <Badge variant={statusVariant(source.lastSyncStatus)}>
                                        {syncingSourceIdSet.includes(source.id) ? "syncing" : source.lastSyncStatus}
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
                                <p class="font-mono text-xs text-muted-foreground">
                                    {#if source.sourceType === "git_repository"}
                                        {source.repositoryPath} ({source.branch})
                                    {:else}
                                        {source.localPath}
                                    {/if}
                                </p>
                                <p class="text-xs text-muted-foreground">
                                    {source.noteCount} notes · Include: {source.includePathList.join(", ")} · Interval:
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

                            <div class="flex shrink-0 items-center gap-2">
                                <Button
                                    type="button"
                                    disabled={syncingSourceIdSet.includes(source.id)}
                                    onclick={() => handleSync(source)}>
                                    {syncingSourceIdSet.includes(source.id) ? "Syncing..." : "Sync now"}
                                </Button>
                                <Button type="button" onclick={() => openEditModal(source)}>Edit</Button>
                                <Button text type="button" onclick={() => handleDelete(source)}>Delete</Button>
                            </div>
                        </div>
                    </Card>
                {/each}
            </div>
        {/if}

        <Card title="Test Search" spaceY>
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
                        {#each searchResultList as result (`${result.sourceId}:${result.noteId}`)}
                            <button
                                type="button"
                                class="w-full cursor-pointer p-3 text-left transition-colors hover:bg-accent"
                                onclick={() => openNotePreview(result)}>
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="text-sm font-medium text-foreground">{result.title}</span>
                                    <Badge variant="neutral">{result.sourceName}</Badge>
                                </div>
                                <p class="mt-0.5 font-mono text-xs text-muted-foreground">{result.path}</p>
                                <p class="mt-1 text-xs text-secondary-foreground">{result.snippet}</p>
                            </button>
                        {/each}
                    </div>
                {/if}
            {/if}
        </Card>
    </div>
</DefaultLayout>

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
    {#key editingSource?.id ?? "new"}
        <KnowledgeSourceForm
            initial={editingSource}
            providerOptionList={data.providerOptionList}
            onSubmit={handleSave}
            onCancel={() => (formModalOpen = false)} />
    {/key}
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

<Modal bind:open={previewModalOpen} class="max-w-3xl">
    {#if previewNote}
        <div class="space-y-4">
            <div>
                <h2 class="text-lg font-semibold text-foreground">{previewNote.title}</h2>
                <p class="font-mono text-xs text-muted-foreground">
                    {previewNote.sourceName} · {previewNote.path}
                </p>
            </div>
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
            <div class="flex justify-end">
                <Button text type="button" onclick={() => (previewModalOpen = false)}>Close</Button>
            </div>
        </div>
    {/if}
</Modal>
