<script lang="ts">
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Radio from "$lib/components/atom/Radio.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { openAlert } from "$lib/store/modal";
    import { loadGitAccessRepositoryList, loadGitHubInstallationRepositoryList } from "$lib/utils/repository-list";
    import type {
        KnowledgeSourceCreateInput,
        KnowledgeSourceResponse,
        KnowledgeSourceType,
        ProviderOption,
        RepositorySelectItem,
    } from "@proval/types";

    interface Props {
        initial?: KnowledgeSourceResponse | null;
        providerOptionList: ProviderOption[];
        onSubmit: (payload: KnowledgeSourceCreateInput, options?: { syncAfterSave: boolean }) => Promise<void>;
        onCancel: () => void;
    }

    const { initial = null, providerOptionList, onSubmit, onCancel }: Props = $props();

    const includePresetList = [
        { label: "All (.)", value: "." },
        { label: "obsidian/", value: "obsidian/" },
        { label: "docs/", value: "docs/" },
        { label: "wiki/", value: "wiki/" },
    ];

    function formatProviderKey(option: ProviderOption): string {
        return option.type === "github"
            ? `github:${option.githubInstallationId}`
            : `${option.type}:${option.accessId}`;
    }

    function findInitialProviderKey(source: KnowledgeSourceResponse | null): string {
        if (!source) {
            return providerOptionList.length === 1 ? formatProviderKey(providerOptionList[0]) : "";
        }
        if (source.sourceType !== "git_repository") return "";
        if (source.provider === "github" && source.githubInstallationId != null) {
            return `github:${source.githubInstallationId}`;
        }
        if ((source.provider === "gitlab" || source.provider === "forgejo") && source.gitProviderAccessId != null) {
            return `${source.provider}:${source.gitProviderAccessId}`;
        }
        return "";
    }

    let name = $state(initial?.name ?? "");
    let description = $state(initial?.description ?? "");
    let sourceType = $state<KnowledgeSourceType>(initial?.sourceType ?? "git_repository");
    let enabled = $state(initial?.enabled ?? true);
    let isGlobalDefault = $state(initial?.isGlobalDefault ?? true);
    let enabledForPrReview = $state(initial?.enabledForPrReview ?? true);
    let enabledForIssueOpen = $state(initial?.enabledForIssueOpen ?? false);
    let enabledForReply = $state(initial?.enabledForReply ?? false);

    let selectedProviderKey = $state(findInitialProviderKey(initial));
    let repositoryPath = $state(initial?.repositoryPath ?? "");
    let externalRepositoryId = $state<number | null>(initial?.externalRepositoryId ?? null);
    let branch = $state(initial?.branch ?? "main");
    let localPath = $state(initial?.localPath ?? "");

    let includePathText = $state((initial?.includePathList ?? ["."]).join(", "));
    let excludePathText = $state(
        (initial?.excludePathList ?? [".git", ".obsidian", "node_modules", "img"]).join(", "),
    );
    let extensionText = $state((initial?.extensionList ?? [".md"]).join(", "));
    let syncIntervalMinute = $state(String(initial?.syncIntervalMinute ?? 30));
    let maxNoteCharacterCount = $state(String(initial?.maxNoteCharacterCount ?? 12000));
    let maxSearchResultCount = $state(String(initial?.maxSearchResultCount ?? 8));

    let repositoryOptionList = $state<RepositorySelectItem[]>([]);
    let repoFilterText = $state("");
    let lastAutoFilledName = $state("");
    let loadedProviderKey = $state("");
    let syncAfterSave = $state(!initial);
    let isLoadingRepoList = $state(false);
    let isSaving = $state(false);

    const providerSelectOptionList = $derived([
        { value: "", label: "Select a Git connection" },
        ...providerOptionList.map((option) => ({
            value: formatProviderKey(option),
            label:
                option.type === "github"
                    ? `${option.label} (GitHub)`
                    : `${option.label} (${option.type} · ${option.baseUrl})`,
        })),
    ]);

    const selectedProviderOption = $derived.by(() => {
        if (!selectedProviderKey) return null;
        return providerOptionList.find((option) => formatProviderKey(option) === selectedProviderKey) ?? null;
    });

    const filteredRepositoryOptionList = $derived.by(() => {
        const query = repoFilterText.trim().toLowerCase();
        if (!query) return repositoryOptionList;
        return repositoryOptionList.filter((item) => item.path.toLowerCase().includes(query));
    });

    $effect(() => {
        if (sourceType !== "git_repository" || !selectedProviderOption) {
            return;
        }
        if (selectedProviderKey === loadedProviderKey) {
            return;
        }
        loadedProviderKey = selectedProviderKey;
        void loadProviderRepositoryList(selectedProviderOption);
    });

    async function loadProviderRepositoryList(option = selectedProviderOption) {
        if (!option) return;
        isLoadingRepoList = true;
        try {
            if (option.type === "github") {
                repositoryOptionList = await loadGitHubInstallationRepositoryList(option.githubInstallationId);
            } else {
                repositoryOptionList = await loadGitAccessRepositoryList(option.accessId);
            }
        } catch (error) {
            console.error("Failed to load provider repositories", error);
            await openAlert("Failed to load repositories from the selected Git provider");
            repositoryOptionList = [];
        } finally {
            isLoadingRepoList = false;
        }
    }

    function normalizePathToken(value: string): string {
        const trimmed = value.trim();
        return trimmed === "." ? "." : trimmed.replace(/\/+$/, "");
    }

    function parseIncludePathList(value: string): string[] {
        const seen = new Set<string>();
        const list: string[] = [];
        for (const raw of value.split(",")) {
            const trimmed = raw.trim();
            if (!trimmed) continue;
            const normalized = normalizePathToken(trimmed);
            if (seen.has(normalized)) continue;
            seen.add(normalized);
            list.push(trimmed);
        }
        return list;
    }

    function isIncludePresetSelected(presetValue: string): boolean {
        const target = normalizePathToken(presetValue);
        return parseIncludePathList(includePathText).some((item) => normalizePathToken(item) === target);
    }

    function toggleIncludePreset(presetValue: string) {
        if (presetValue === ".") {
            includePathText = ".";
            return;
        }
        const target = normalizePathToken(presetValue);
        const currentList = parseIncludePathList(includePathText).filter((item) => normalizePathToken(item) !== ".");
        const exists = currentList.some((item) => normalizePathToken(item) === target);
        const nextList = exists
            ? currentList.filter((item) => normalizePathToken(item) !== target)
            : [...currentList, presetValue];
        includePathText = nextList.join(", ");
    }

    function splitCommaList(value: string, fallback: string[]): string[] {
        const parsed = value
            .split(",")
            .map((item) => item.trim())
            .filter((item) => item.length > 0);
        return parsed.length > 0 ? parsed : fallback;
    }

    function handleSelectRepository(e: Event) {
        const select = e.currentTarget as HTMLSelectElement;
        const selectedPath = select.value;
        if (!selectedPath) return;
        repositoryPath = selectedPath;
        const found = repositoryOptionList.find((item) => item.path === selectedPath);
        externalRepositoryId = found ? found.id : null;
        const derivedName = selectedPath.split("/").pop()?.trim() || selectedPath;
        if (!name.trim() || name.trim() === lastAutoFilledName) {
            name = derivedName;
            lastAutoFilledName = derivedName;
        }
    }

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (!name.trim()) {
            await openAlert("Name is required");
            return;
        }
        if (sourceType === "local_directory" && !localPath.trim()) {
            await openAlert("Local directory path is required");
            return;
        }
        if (sourceType === "git_repository") {
            if (!selectedProviderOption) {
                await openAlert("Select a Git provider connection");
                return;
            }
            if (!repositoryPath.trim()) {
                await openAlert("Repository path is required");
                return;
            }
        }

        const parsedInterval = Number(syncIntervalMinute);
        const parsedMaxNote = Number(maxNoteCharacterCount);
        const parsedMaxResult = Number(maxSearchResultCount);

        if (!Number.isInteger(parsedInterval) || parsedInterval < 0) {
            await openAlert("Sync interval must be 0 or a positive integer (minutes)");
            return;
        }
        if (!Number.isInteger(parsedMaxNote) || parsedMaxNote < 500 || parsedMaxNote > 100_000) {
            await openAlert("Max note characters must be an integer between 500 and 100000");
            return;
        }
        if (!Number.isInteger(parsedMaxResult) || parsedMaxResult < 1 || parsedMaxResult > 30) {
            await openAlert("Max search results must be an integer between 1 and 30");
            return;
        }

        const payload: KnowledgeSourceCreateInput = {
            name: name.trim(),
            description: description.trim() || null,
            sourceType,
            enabled,
            isGlobalDefault,
            enabledForPrReview,
            enabledForIssueOpen,
            enabledForReply,
            provider: sourceType === "git_repository" ? selectedProviderOption!.type : null,
            gitProviderAccessId:
                sourceType === "git_repository" && selectedProviderOption!.type !== "github"
                    ? selectedProviderOption!.accessId
                    : null,
            githubInstallationId:
                sourceType === "git_repository" && selectedProviderOption!.type === "github"
                    ? selectedProviderOption!.githubInstallationId
                    : null,
            externalRepositoryId: sourceType === "git_repository" ? externalRepositoryId : null,
            repositoryPath: sourceType === "git_repository" ? repositoryPath.trim() : null,
            branch: branch.trim() || "main",
            localPath: sourceType === "local_directory" ? localPath.trim() : null,
            includePathList: splitCommaList(includePathText, ["."]),
            excludePathList: splitCommaList(excludePathText, []),
            extensionList: splitCommaList(extensionText, [".md"]),
            syncIntervalMinute: parsedInterval,
            maxNoteCharacterCount: parsedMaxNote,
            maxSearchResultCount: parsedMaxResult,
        };

        isSaving = true;
        try {
            await onSubmit(payload, { syncAfterSave });
        } finally {
            isSaving = false;
        }
    }
</script>

<form class="flex min-h-0 flex-1 flex-col" onsubmit={handleSubmit}>
    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
        <div class="grid gap-3 sm:grid-cols-2">
            <FormField label="Name">
                {#snippet children({ id })}
                    <InputText {id} bind:value={name} placeholder="Services Wiki" />
                {/snippet}
            </FormField>
            <FormField label="Description">
                {#snippet children({ id })}
                    <InputText {id} bind:value={description} placeholder="Endpoints, licenses, flows" />
                {/snippet}
            </FormField>
        </div>

        <div class="space-y-2">
            <FieldTitle>Source type</FieldTitle>
            <div class="grid gap-2.5 sm:grid-cols-2">
                <div class="rounded-lg border border-border p-2.5">
                    <Radio
                        name="sourceType"
                        value="git_repository"
                        bind:group={sourceType}
                        label="Git repository" />
                    <Description class="mt-0.5 mb-0 pl-7 text-xs">
                        Central wiki or project repo
                    </Description>
                </div>
                <div class="rounded-lg border border-border p-2.5">
                    <Radio
                        name="sourceType"
                        value="local_directory"
                        bind:group={sourceType}
                        label="Local directory" />
                    <Description class="mt-0.5 mb-0 pl-7 text-xs">
                        Mounted folder in container
                    </Description>
                </div>
            </div>
        </div>

        {#if sourceType === "git_repository"}
            <div class="space-y-3 rounded-lg border border-border p-3.5">
                <div class="flex flex-wrap items-end gap-2.5">
                    <div class="min-w-48 flex-1">
                        <Select
                            label="Git connection"
                            upper
                            bind:value={selectedProviderKey}
                            options={providerSelectOptionList} />
                    </div>
                    <Button
                        type="button"
                        secondary
                        disabled={!selectedProviderOption || isLoadingRepoList}
                        onclick={() => loadProviderRepositoryList()}>
                        {isLoadingRepoList ? "Loading..." : "Refresh"}
                    </Button>
                </div>

                {#if repositoryOptionList.length > 0}
                    <div class="space-y-2">
                        <InputText placeholder="Filter repositories..." bind:value={repoFilterText} />
                        <FormField label="Pick repository (auto-fills name)">
                            {#snippet children({ id })}
                                <select
                                    {id}
                                    class="h-10 w-full rounded-lg bg-input-background px-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                                    value={repositoryPath}
                                    onchange={handleSelectRepository}>
                                    <option value="">Choose a repository...</option>
                                    {#each filteredRepositoryOptionList as repo (repo.id)}
                                        <option value={repo.path}>{repo.path}</option>
                                    {/each}
                                </select>
                            {/snippet}
                        </FormField>
                    </div>
                {/if}

                <div class="grid gap-3 sm:grid-cols-3">
                    <div class="sm:col-span-2">
                        <FormField label="Repository path">
                            {#snippet children({ id })}
                                <InputText {id} bind:value={repositoryPath} placeholder="company/wiki" />
                            {/snippet}
                        </FormField>
                    </div>
                    <FormField label="Branch">
                        {#snippet children({ id })}
                            <InputText {id} bind:value={branch} placeholder="main" />
                        {/snippet}
                    </FormField>
                </div>
            </div>
        {:else}
            <div class="rounded-lg border border-border p-3.5">
                <FormField label="Local directory path" description="Path inside container, e.g. /data/knowledge/wiki">
                    {#snippet children({ id })}
                        <InputText {id} bind:value={localPath} placeholder="/data/knowledge/wiki" />
                    {/snippet}
                </FormField>
            </div>
        {/if}

        <FormField label="Include paths" description="Comma separated prefixes. Click chips to toggle multiple or use . for root">
            {#snippet children({ id })}
                <InputText {id} bind:value={includePathText} placeholder="obsidian/, docs/" />
                <div class="mt-2 flex flex-wrap gap-1.5">
                    {#each includePresetList as preset (preset.value)}
                        {@const active = isIncludePresetSelected(preset.value)}
                        <button
                            type="button"
                            aria-pressed={active}
                            class="cursor-pointer rounded-md border border-border px-2.5 py-1 text-xs transition-colors hover:bg-accent {active
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'text-muted-foreground'}"
                            onclick={() => toggleIncludePreset(preset.value)}>
                            {active ? "✓ " : ""}{preset.label}
                        </button>
                    {/each}
                </div>
            {/snippet}
        </FormField>

        <div class="grid gap-2.5 sm:grid-cols-2">
            <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5">
                <FieldTitle>Enabled</FieldTitle>
                <ToggleSwitch bind:checked={enabled} />
            </div>
            <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5">
                <FieldTitle>Global default</FieldTitle>
                <ToggleSwitch bind:checked={isGlobalDefault} />
            </div>
        </div>

        <details class="group rounded-lg border border-border px-4 py-3">
            <summary class="cursor-pointer list-none text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                <span class="inline-block transition-transform group-open:rotate-90">›</span>
                Advanced (filters, sync interval, limits, workflows)
            </summary>
            <div class="mt-4 space-y-4">
                <div class="grid gap-3 sm:grid-cols-2">
                    <FormField label="Exclude paths">
                        {#snippet children({ id })}
                            <InputText {id} bind:value={excludePathText} placeholder=".git, .obsidian, node_modules, img" />
                        {/snippet}
                    </FormField>
                    <FormField label="Extensions">
                        {#snippet children({ id })}
                            <InputText {id} bind:value={extensionText} placeholder=".md" />
                        {/snippet}
                    </FormField>
                </div>

                <div class="grid gap-3 sm:grid-cols-3">
                    <FormField label="Sync interval (min)" description="0 = manual/webhook">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={syncIntervalMinute} />
                        {/snippet}
                    </FormField>
                    <FormField label="Max results" description="1 to 30">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={maxSearchResultCount} />
                        {/snippet}
                    </FormField>
                    <FormField label="Max note chars" description="500 to 100000">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={maxNoteCharacterCount} />
                        {/snippet}
                    </FormField>
                </div>

                <div class="grid gap-2.5 sm:grid-cols-3">
                    <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                        <FieldTitle>PR Review</FieldTitle>
                        <ToggleSwitch bind:checked={enabledForPrReview} />
                    </div>
                    <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                        <FieldTitle>Issue Open</FieldTitle>
                        <ToggleSwitch bind:checked={enabledForIssueOpen} />
                    </div>
                    <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
                        <FieldTitle>Reply</FieldTitle>
                        <ToggleSwitch bind:checked={enabledForReply} />
                    </div>
                </div>
            </div>
        </details>
    </div>

    <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4">
        {#if !initial}
            <label class="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" bind:checked={syncAfterSave} class="size-4 accent-primary" />
                <span>Sync immediately after saving</span>
            </label>
        {:else}
            <span></span>
        {/if}
        <div class="flex items-center gap-3">
            <Button text type="button" onclick={onCancel} disabled={isSaving}>Cancel</Button>
            <Button primary type="submit" disabled={isSaving}>
                {isSaving ? "Saving..." : initial ? "Save Changes" : "Create Source"}
            </Button>
        </div>
    </div>
</form>
