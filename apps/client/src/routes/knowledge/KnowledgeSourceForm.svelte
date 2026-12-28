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
    import fetchApi from "$lib/utils";
    import { loadGitAccessRepositoryList, loadGitHubInstallationRepositoryList } from "$lib/utils/repository-list";
    import type {
        ExternalRagAuthType,
        ExternalRagTestInput,
        ExternalRagTestResponse,
        KnowledgeSourceCreateInput,
        KnowledgeSourceResponse,
        KnowledgeSourceType,
        ProviderOption,
        RepositorySelectItem,
    } from "@proval/types";

    interface Props {
        initial?: KnowledgeSourceResponse | null;
        defaultSourceType?: KnowledgeSourceType;
        providerOptionList: ProviderOption[];
        onSubmit: (payload: KnowledgeSourceCreateInput, options?: { syncAfterSave: boolean }) => Promise<void>;
        onCancel: () => void;
    }

    const {
        initial = null,
        defaultSourceType = "git_repository",
        providerOptionList,
        onSubmit,
        onCancel,
    }: Props = $props();

    const includePresetList = [
        { label: "All (.)", value: "." },
        { label: "obsidian/", value: "obsidian/" },
        { label: "docs/", value: "docs/" },
        { label: "wiki/", value: "wiki/" },
    ];

    const externalRagAuthOptionList: { value: ExternalRagAuthType; label: string }[] = [
        { value: "none", label: "None" },
        { value: "bearer", label: "Bearer Token" },
        { value: "header", label: "Custom Header" },
    ];

    const externalRagRequestExample = JSON.stringify(
        {
            query: "string",
            limit: 8,
            sourceName: "Company RAG",
            context: {
                repositoryPath: "org/repo",
                workflow: "pr_review",
            },
        },
        null,
        2,
    );

    const externalRagResponseExample = JSON.stringify(
        {
            results: [
                {
                    title: "Auth Contract",
                    path: "docs/auth.md",
                    headingPath: "Integration Token",
                    content: "Matched chunk text...",
                    score: 0.91,
                    url: "https://wiki.company.com/auth",
                },
            ],
        },
        null,
        2,
    );

    function normalizeExternalRagUrl(rawUrl: string | null | undefined): string | null {
        const trimmed = rawUrl?.trim() ?? "";
        if (!trimmed) return null;
        try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
            if (!parsed.hostname) return null;
            return parsed.toString();
        } catch {
            return null;
        }
    }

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
    let sourceType = $state<KnowledgeSourceType>(initial?.sourceType ?? defaultSourceType);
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

    let externalRagUrl = $state(initial?.externalRagUrl ?? "");
    let externalRagAuthType = $state<ExternalRagAuthType>(initial?.externalRagAuthType ?? "none");
    let externalRagAuthHeaderName = $state(initial?.externalRagAuthHeaderName ?? "");
    let externalRagAuthSecret = $state("");
    let externalRagTimeoutSecond = $state(String(initial?.externalRagTimeoutSecond ?? 15));
    let externalRagExtraHeaderJson = $state(initial?.externalRagExtraHeaderJson ?? "");
    let isTestingExternalRag = $state(false);
    let externalRagTestResult = $state<ExternalRagTestResponse | null>(null);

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

    const initialExternalRagUrlNormalized = $derived(
        initial?.sourceType === "external_rag" ? normalizeExternalRagUrl(initial.externalRagUrl) : null,
    );
    const currentExternalRagUrlNormalized = $derived(normalizeExternalRagUrl(externalRagUrl));
    const hasSavedExternalRagSecret = $derived(
        Boolean(initial?.sourceType === "external_rag" && initial.hasExternalRagAuthSecret),
    );
    const externalRagUrlChanged = $derived(
        Boolean(
            hasSavedExternalRagSecret &&
                initialExternalRagUrlNormalized !== null &&
                currentExternalRagUrlNormalized !== initialExternalRagUrlNormalized,
        ),
    );
    const willKeepSavedExternalRagSecret = $derived(
        Boolean(
            hasSavedExternalRagSecret &&
                initialExternalRagUrlNormalized !== null &&
                currentExternalRagUrlNormalized === initialExternalRagUrlNormalized,
        ),
    );

    $effect(() => {
        if (sourceType !== "external_rag") {
            externalRagAuthSecret = "";
        }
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

    function validateExtraHeaderText(raw: string): string | null {
        const trimmed = raw.trim();
        if (!trimmed) return null;
        try {
            const parsed: unknown = JSON.parse(trimmed);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                return "Extra headers must be a JSON object mapping header names to string values";
            }
            for (const value of Object.values(parsed)) {
                if (typeof value !== "string") {
                    return "Every extra header value must be a string";
                }
            }
            return null;
        } catch {
            return "Extra headers must be valid JSON";
        }
    }

    async function handleTestExternalRag() {
        if (isTestingExternalRag) return;
        const normalizedUrl = normalizeExternalRagUrl(externalRagUrl);
        if (!normalizedUrl) {
            await openAlert("Enter a valid http or https endpoint URL");
            return;
        }
        const parsedTimeout = Number(externalRagTimeoutSecond);
        if (!Number.isInteger(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 120) {
            await openAlert("Timeout must be an integer between 1 and 120 seconds");
            return;
        }
        const parsedMaxNote = Number(maxNoteCharacterCount);
        if (!Number.isInteger(parsedMaxNote) || parsedMaxNote < 500 || parsedMaxNote > 100_000) {
            await openAlert("Max characters must be an integer between 500 and 100000");
            return;
        }
        if (externalRagAuthType === "header" && !externalRagAuthHeaderName.trim()) {
            await openAlert("Custom header name is required for header auth");
            return;
        }
        const extraHeaderError = validateExtraHeaderText(externalRagExtraHeaderJson);
        if (extraHeaderError) {
            await openAlert(extraHeaderError);
            return;
        }

        const payload: ExternalRagTestInput = {
            name: name.trim() || undefined,
            externalRagUrl: externalRagUrl.trim(),
            externalRagAuthType,
            externalRagAuthHeaderName: externalRagAuthType === "header" ? externalRagAuthHeaderName.trim() : null,
            externalRagTimeoutSecond: parsedTimeout,
            externalRagExtraHeaderJson: externalRagExtraHeaderJson.trim() || null,
            maxNoteCharacterCount: parsedMaxNote,
        };
        if (initial?.sourceType === "external_rag") {
            payload.sourceId = initial.id;
        }
        if (externalRagAuthType !== "none" && externalRagAuthSecret.trim()) {
            payload.externalRagAuthSecret = externalRagAuthSecret.trim();
        }

        isTestingExternalRag = true;
        externalRagTestResult = null;
        try {
            const res = await fetchApi("/knowledge/source/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            const body = (await res.json().catch(() => ({}))) as Partial<ExternalRagTestResponse> & {
                error?: string;
            };
            if (!res.ok) {
                externalRagTestResult = {
                    ok: false,
                    latencyMs: 0,
                    resultCount: 0,
                    sampleList: [],
                    error: body.error ?? "Failed to test external RAG endpoint",
                };
                return;
            }
            externalRagTestResult = {
                ok: Boolean(body.ok),
                latencyMs: typeof body.latencyMs === "number" ? body.latencyMs : 0,
                resultCount: typeof body.resultCount === "number" ? body.resultCount : 0,
                sampleList: Array.isArray(body.sampleList) ? body.sampleList : [],
                error: body.error ?? null,
            };
        } catch {
            externalRagTestResult = {
                ok: false,
                latencyMs: 0,
                resultCount: 0,
                sampleList: [],
                error: "Failed to reach external RAG test endpoint",
            };
        } finally {
            isTestingExternalRag = false;
        }
    }

    function handleCancelClick() {
        externalRagAuthSecret = "";
        onCancel();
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

        const parsedMaxNote = Number(maxNoteCharacterCount);
        const parsedMaxResult = Number(maxSearchResultCount);

        if (!Number.isInteger(parsedMaxNote) || parsedMaxNote < 500 || parsedMaxNote > 100_000) {
            await openAlert("Max characters must be an integer between 500 and 100000");
            return;
        }
        if (!Number.isInteger(parsedMaxResult) || parsedMaxResult < 1 || parsedMaxResult > 30) {
            await openAlert("Max search results must be an integer between 1 and 30");
            return;
        }

        if (sourceType === "external_rag") {
            if (!normalizeExternalRagUrl(externalRagUrl)) {
                await openAlert("Enter a valid http or https endpoint URL");
                return;
            }
            const parsedTimeout = Number(externalRagTimeoutSecond);
            if (!Number.isInteger(parsedTimeout) || parsedTimeout < 1 || parsedTimeout > 120) {
                await openAlert("Timeout must be an integer between 1 and 120 seconds");
                return;
            }
            if (externalRagAuthType === "header" && !externalRagAuthHeaderName.trim()) {
                await openAlert("Custom header name is required for header auth");
                return;
            }
            if (
                externalRagAuthType !== "none" &&
                !externalRagAuthSecret.trim() &&
                !willKeepSavedExternalRagSecret
            ) {
                await openAlert(
                    externalRagUrlChanged
                        ? "Reenter the auth secret because the endpoint URL changed"
                        : "Auth secret is required for bearer and header auth",
                );
                return;
            }
            const extraHeaderError = validateExtraHeaderText(externalRagExtraHeaderJson);
            if (extraHeaderError) {
                await openAlert(extraHeaderError);
                return;
            }

            const payload: KnowledgeSourceCreateInput = {
                name: name.trim(),
                description: description.trim() || null,
                sourceType: "external_rag",
                enabled,
                isGlobalDefault,
                enabledForPrReview,
                enabledForIssueOpen,
                enabledForReply,
                provider: null,
                gitProviderAccessId: null,
                githubInstallationId: null,
                externalRepositoryId: null,
                repositoryPath: null,
                branch: "main",
                localPath: null,
                externalRagUrl: externalRagUrl.trim(),
                externalRagAuthType,
                externalRagAuthHeaderName:
                    externalRagAuthType === "header" ? externalRagAuthHeaderName.trim() : null,
                externalRagTimeoutSecond: parsedTimeout,
                externalRagExtraHeaderJson: externalRagExtraHeaderJson.trim() || null,
                includePathList: ["."],
                excludePathList: [],
                extensionList: [".md"],
                syncIntervalMinute: 0,
                maxNoteCharacterCount: parsedMaxNote,
                maxSearchResultCount: parsedMaxResult,
            };
            if (externalRagAuthType !== "none" && externalRagAuthSecret.trim()) {
                payload.externalRagAuthSecret = externalRagAuthSecret.trim();
            }

            isSaving = true;
            try {
                await onSubmit(payload, { syncAfterSave: false });
            } finally {
                isSaving = false;
            }
            return;
        }

        const parsedInterval = Number(syncIntervalMinute);
        if (!Number.isInteger(parsedInterval) || parsedInterval < 0) {
            await openAlert("Sync interval must be 0 or a positive integer (minutes)");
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
            <div class="grid gap-2.5 sm:grid-cols-3">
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
                <div class="rounded-lg border border-border p-2.5">
                    <Radio
                        name="sourceType"
                        value="external_rag"
                        bind:group={sourceType}
                        label="External RAG" />
                    <Description class="mt-0.5 mb-0 pl-7 text-xs">
                        HTTP search API endpoint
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
        {:else if sourceType === "external_rag"}
            <div class="space-y-4 rounded-lg border border-border p-3.5">
                <FormField label="Endpoint URL" description="HTTP POST endpoint receiving Signet retrieval queries">
                    {#snippet children({ id })}
                        <InputText {id} bind:value={externalRagUrl} placeholder="https://rag.company.com/query" />
                    {/snippet}
                </FormField>

                <div class="grid gap-3 sm:grid-cols-2">
                    <Select
                        label="Authentication"
                        upper
                        bind:value={externalRagAuthType}
                        options={externalRagAuthOptionList}
                        onValueChange={() => {
                            externalRagTestResult = null;
                            if (externalRagAuthType === "none") {
                                externalRagAuthSecret = "";
                            }
                        }} />
                    {#if externalRagAuthType === "header"}
                        <FormField label="Custom Header Name">
                            {#snippet children({ id })}
                                <InputText {id} bind:value={externalRagAuthHeaderName} placeholder="X-API-Key" />
                            {/snippet}
                        </FormField>
                    {/if}
                </div>

                {#if externalRagAuthType !== "none"}
                    <FormField
                        label="Auth Secret"
                        description={externalRagUrlChanged
                            ? "Endpoint URL changed. Reenter secret before testing or saving."
                            : willKeepSavedExternalRagSecret
                              ? "Leave blank to keep the saved secret"
                              : "Sent in Authorization Bearer or your custom header"}>
                        {#snippet children({ id })}
                            <InputText
                                {id}
                                password
                                bind:value={externalRagAuthSecret}
                                placeholder={willKeepSavedExternalRagSecret
                                    ? "Saved secret (leave blank to keep)"
                                    : "Enter token or API key"} />
                        {/snippet}
                    </FormField>
                    {#if externalRagUrlChanged}
                        <p class="text-xs text-warning">
                            Warning: the saved auth secret will not be forwarded to the new URL.
                        </p>
                    {/if}
                {/if}

                <div class="grid gap-3 sm:grid-cols-3">
                    <FormField label="Timeout (seconds)" description="1 to 120">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={externalRagTimeoutSecond} />
                        {/snippet}
                    </FormField>
                    <FormField label="Max results" description="1 to 30">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={maxSearchResultCount} />
                        {/snippet}
                    </FormField>
                    <FormField label="Max characters" description="500 to 100000">
                        {#snippet children({ id })}
                            <InputText {id} numeric bind:value={maxNoteCharacterCount} />
                        {/snippet}
                    </FormField>
                </div>

                <FormField
                    label="Extra Headers JSON (optional)"
                    description={'Optional JSON object, e.g. {"X-Tenant": "acme"}'}>
                    {#snippet children({ id })}
                        <textarea
                            {id}
                            rows="3"
                            bind:value={externalRagExtraHeaderJson}
                            placeholder={'{"X-Tenant": "acme"}'}
                            class="w-full rounded-lg bg-input-background px-4 py-2.5 font-mono text-xs text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"></textarea>
                    {/snippet}
                </FormField>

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

                <div class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <Description class="mb-0 text-xs">
                        Sends a connectivity probe with HTTP POST and expects HTTP 200 JSON.
                    </Description>
                    <Button
                        type="button"
                        secondary
                        disabled={isTestingExternalRag || isSaving}
                        onclick={handleTestExternalRag}>
                        {isTestingExternalRag ? "Testing..." : "Test Connection"}
                    </Button>
                </div>

                {#if externalRagTestResult}
                    <div
                        class="rounded-lg border px-3 py-2 text-xs {externalRagTestResult.ok
                            ? 'border-success/40 bg-success-muted text-success'
                            : 'border-destructive/40 bg-destructive-muted text-destructive'}">
                        {#if externalRagTestResult.ok}
                            Connection OK · {externalRagTestResult.latencyMs} ms · {externalRagTestResult.resultCount}
                            results
                        {:else}
                            Connection failed: {externalRagTestResult.error ?? "Unknown error"}
                        {/if}
                    </div>
                {/if}

                <details class="group rounded-lg border border-border px-4 py-3">
                    <summary
                        class="cursor-pointer list-none text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                        <span class="inline-block transition-transform group-open:rotate-90">›</span>
                        Signet HTTP JSON contract reference
                    </summary>
                    <div class="mt-3 space-y-3 text-xs text-muted-foreground">
                        <p>
                            Request uses <code class="font-mono text-foreground">POST &lt;externalRagUrl&gt;</code> with
                            <code class="font-mono text-foreground">Content-Type: application/json</code>,
                            <code class="font-mono text-foreground">User-Agent: Signet</code>, optional auth header, and
                            optional extra headers.
                        </p>
                        <div>
                            <p class="mb-1 font-medium text-foreground">Request body</p>
                            <pre
                                class="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs text-foreground">{externalRagRequestExample}</pre>
                        </div>
                        <div>
                            <p class="mb-1 font-medium text-foreground">
                                Response body (accepts results or resultList)
                            </p>
                            <pre
                                class="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-xs text-foreground">{externalRagResponseExample}</pre>
                        </div>
                        <p>
                            Each item requires non empty <code class="font-mono text-foreground">content</code>.
                            <code class="font-mono text-foreground">path</code> falls back to url, title, or external.
                            <code class="font-mono text-foreground">title</code> falls back to path. HTTP 200 with
                            <code class="font-mono text-foreground">{'{"results": []}'}</code> passes the connectivity
                            test.
                        </p>
                    </div>
                </details>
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

        {#if sourceType !== "external_rag"}
            <FormField
                label="Include paths"
                description="Comma separated prefixes. Click chips to toggle multiple or use . for root">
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
        {/if}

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

        {#if sourceType !== "external_rag"}
            <details class="group rounded-lg border border-border px-4 py-3">
                <summary
                    class="cursor-pointer list-none text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    <span class="inline-block transition-transform group-open:rotate-90">›</span>
                    Advanced (filters, sync interval, limits, workflows)
                </summary>
                <div class="mt-4 space-y-4">
                    <div class="grid gap-3 sm:grid-cols-2">
                        <FormField label="Exclude paths">
                            {#snippet children({ id })}
                                <InputText
                                    {id}
                                    bind:value={excludePathText}
                                    placeholder=".git, .obsidian, node_modules, img" />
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
        {/if}
    </div>

    <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4">
        {#if !initial && sourceType !== "external_rag"}
            <label class="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input type="checkbox" bind:checked={syncAfterSave} class="size-4 accent-primary" />
                <span>Sync immediately after saving</span>
            </label>
        {:else}
            <span></span>
        {/if}
        <div class="flex items-center gap-3">
            <Button text type="button" onclick={handleCancelClick} disabled={isSaving}>Cancel</Button>
            <Button primary type="submit" disabled={isSaving}>
                {isSaving ? "Saving..." : initial ? "Save Changes" : "Create Source"}
            </Button>
        </div>
    </div>
</form>
