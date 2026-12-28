<script lang="ts">
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { openAlert } from "$lib/store/modal";
    import { loadGitAccessRepositoryList, loadGitHubInstallationRepositoryList } from "$lib/utils/repository-list";
    import type {
        KnowledgeSourceCreateInput,
        KnowledgeSourceResponse,
        ProviderOption,
        RepositorySelectItem,
    } from "@proval/types";

    interface Props {
        providerOptionList: ProviderOption[];
        existingSourceList: KnowledgeSourceResponse[];
        onSubmit: (
            payloadList: KnowledgeSourceCreateInput[],
            options: { syncAfterSave: boolean },
        ) => Promise<void>;
        onCancel: () => void;
    }

    const { providerOptionList, existingSourceList, onSubmit, onCancel }: Props = $props();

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

    let selectedProviderKey = $state(
        providerOptionList.length === 1 ? formatProviderKey(providerOptionList[0]) : "",
    );
    let loadedProviderKey = $state("");
    let repositoryOptionList = $state<RepositorySelectItem[]>([]);
    let selectedPathList = $state<string[]>([]);
    let filterText = $state("");
    let branch = $state("main");
    let includePathText = $state("obsidian/");
    let isGlobalDefault = $state(true);
    let syncAfterSave = $state(true);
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

    const existingPathSet = $derived(
        new Set(
            existingSourceList
                .filter((source) => source.sourceType === "git_repository" && source.repositoryPath)
                .map((source) => source.repositoryPath!.trim().toLowerCase()),
        ),
    );

    const existingNameSet = $derived(
        new Set(existingSourceList.map((source) => source.name.trim().toLowerCase())),
    );

    const filteredRepositoryList = $derived.by(() => {
        const query = filterText.trim().toLowerCase();
        if (!query) return repositoryOptionList;
        return repositoryOptionList.filter((repo) => repo.path.toLowerCase().includes(query));
    });

    const availableRepositoryList = $derived(
        repositoryOptionList.filter((repo) => !existingPathSet.has(repo.path.trim().toLowerCase())),
    );

    $effect(() => {
        if (!selectedProviderOption) return;
        if (selectedProviderKey === loadedProviderKey) return;
        loadedProviderKey = selectedProviderKey;
        selectedPathList = [];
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

    function toggleRepository(path: string) {
        if (selectedPathList.includes(path)) {
            selectedPathList = selectedPathList.filter((item) => item !== path);
        } else {
            selectedPathList = [...selectedPathList, path];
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

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (!selectedProviderOption) {
            await openAlert("Select a Git provider connection");
            return;
        }
        if (selectedPathList.length === 0) {
            await openAlert("Select at least one repository");
            return;
        }

        const usedNameSet = new Set(existingNameSet);
        const includePathList = splitCommaList(includePathText, ["."]);
        const targetBranch = branch.trim() || "main";

        const payloadList: KnowledgeSourceCreateInput[] = [];
        for (const repoPath of selectedPathList) {
            const found = repositoryOptionList.find((item) => item.path === repoPath);
            const baseName = repoPath.split("/").pop()?.trim() || repoPath;
            const resolvedName = usedNameSet.has(baseName.toLowerCase()) ? repoPath : baseName;
            usedNameSet.add(resolvedName.toLowerCase());

            payloadList.push({
                name: resolvedName,
                description: null,
                sourceType: "git_repository",
                enabled: true,
                isGlobalDefault,
                enabledForPrReview: true,
                enabledForIssueOpen: false,
                enabledForReply: false,
                provider: selectedProviderOption.type,
                gitProviderAccessId:
                    selectedProviderOption.type !== "github" ? selectedProviderOption.accessId : null,
                githubInstallationId:
                    selectedProviderOption.type === "github" ? selectedProviderOption.githubInstallationId : null,
                externalRepositoryId: found ? found.id : null,
                repositoryPath: repoPath,
                branch: targetBranch,
                localPath: null,
                includePathList,
                excludePathList: [".git", ".obsidian", "node_modules", "img"],
                extensionList: [".md"],
                syncIntervalMinute: 30,
                maxNoteCharacterCount: 12000,
                maxSearchResultCount: 8,
            });
        }

        isSaving = true;
        try {
            await onSubmit(payloadList, { syncAfterSave });
        } finally {
            isSaving = false;
        }
    }
</script>

<form class="flex min-h-0 flex-1 flex-col" onsubmit={handleSubmit}>
    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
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

        <div class="space-y-2 rounded-lg border border-border p-3">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <Description class="mb-0">
                    {selectedPathList.length} selected · {availableRepositoryList.length} available
                </Description>
                <div class="flex gap-2">
                    <Button
                        type="button"
                        secondary
                        size="sm"
                        disabled={availableRepositoryList.length === 0}
                        onclick={() => (selectedPathList = availableRepositoryList.map((repo) => repo.path))}>
                        Select all available
                    </Button>
                    <Button type="button" secondary size="sm" onclick={() => (selectedPathList = [])}>Clear</Button>
                </div>
            </div>

            <InputText placeholder="Filter repositories..." bind:value={filterText} />

            {#if isLoadingRepoList}
                <Description class="py-4 text-center">Loading repositories...</Description>
            {:else if filteredRepositoryList.length === 0}
                <Description class="py-4 text-center">
                    {selectedProviderOption ? "No repositories found." : "Select a Git connection to list repositories."}
                </Description>
            {:else}
                <div class="max-h-60 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                    {#each filteredRepositoryList as repo (repo.id)}
                        {@const isExisting = existingPathSet.has(repo.path.trim().toLowerCase())}
                        <label
                            class="flex items-center justify-between gap-3 px-3 py-2 text-sm {isExisting
                                ? 'cursor-not-allowed opacity-60'
                                : 'cursor-pointer hover:bg-muted/50'}">
                            <div class="flex min-w-0 items-center gap-2.5">
                                <input
                                    type="checkbox"
                                    disabled={isExisting}
                                    checked={selectedPathList.includes(repo.path)}
                                    onchange={() => toggleRepository(repo.path)}
                                    class="size-4 accent-primary" />
                                <span class="truncate text-foreground">{repo.path}</span>
                            </div>
                            {#if isExisting}
                                <Badge variant="neutral">Already added</Badge>
                            {/if}
                        </label>
                    {/each}
                </div>
            {/if}
        </div>

        <div class="grid gap-3 sm:grid-cols-3">
            <FormField label="Branch">
                {#snippet children({ id })}
                    <InputText {id} bind:value={branch} placeholder="main" />
                {/snippet}
            </FormField>
            <div class="sm:col-span-2">
                <FormField label="Include paths" description="Comma separated prefixes shared by all selected repos">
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
            </div>
        </div>

        <div class="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5">
            <FieldTitle>Global default (enabled for all repos)</FieldTitle>
            <ToggleSwitch bind:checked={isGlobalDefault} />
        </div>
    </div>

    <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4">
        <label class="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" bind:checked={syncAfterSave} class="size-4 accent-primary" />
            <span>Sync immediately after adding</span>
        </label>
        <div class="flex items-center gap-3">
            <Button text type="button" onclick={onCancel} disabled={isSaving}>Cancel</Button>
            <Button primary type="submit" disabled={isSaving || selectedPathList.length === 0}>
                {isSaving ? "Adding..." : `Add ${selectedPathList.length} Source(s)`}
            </Button>
        </div>
    </div>
</form>
