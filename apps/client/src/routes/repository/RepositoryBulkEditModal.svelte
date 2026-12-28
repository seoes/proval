<script lang="ts">
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputCombobox from "$lib/components/atom/InputCombobox.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { repositoryLanguageList } from "$lib/repositoryLanguageList";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import fetchApi from "$lib/utils";
    import { isValidMaxRetries, USER_PROMPT_MAX_LENGTH } from "@proval/types";
    import type {
        KnowledgeSelectionMode,
        KnowledgeSourceResponse,
        ModelProviderModelListResponse,
        ModelProviderResponse,
        PrReviewOnPush,
        RepositoryBulkUpdatePatch,
        RepositoryResponse,
    } from "@proval/types";
    import { XIcon } from "phosphor-svelte";

    type TabId = "model" | "language" | "pr" | "knowledge";

    interface Props {
        open: boolean;
        selectedRepositoryList: RepositoryResponse[];
        modelList: ModelProviderResponse[];
        knowledgeSourceList: KnowledgeSourceResponse[];
        onApplied: () => Promise<void>;
    }

    let {
        open = $bindable(false),
        selectedRepositoryList,
        modelList,
        knowledgeSourceList,
        onApplied,
    }: Props = $props();

    let activeTab = $state<TabId>("model");
    let isSaving = $state(false);

    // Model tab
    let applyModel = $state(false);
    let selectedModelProviderId = $state("");
    let modelName = $state("");
    let modelFilter = $state("");
    let availableModelList = $state<{ id: string }[]>([]);
    let isLoadingModelList = $state(false);
    let modelListError = $state("");
    let loadedModelProviderId = $state("");

    let applyReasoningEffort = $state(false);
    let reasoningEffort = $state("");

    let applyAutoRetry = $state(false);
    let autoRetry = $state(false);
    let maxRetries = $state(1);

    // Language & Prompt tab
    let applyLanguage = $state(false);
    let language = $state("");

    let applyUserPrompt = $state(false);
    let userPrompt = $state("");

    // PR & Reply tab
    let applyPrReviewOnPush = $state(false);
    let prReviewOnPush = $state<PrReviewOnPush>("off");

    let applyPrInlineReview = $state(false);
    let prInlineReview = $state(true);

    let applyPrIgnoreDraft = $state(false);
    let prIgnoreDraft = $state(true);

    let applyPrReviewOnTrigger = $state(false);
    let prReviewOnTrigger = $state(true);

    let applyPrReviewOnReviewer = $state(false);
    let prReviewOnReviewer = $state(false);

    let applyPrReply = $state(false);
    let prReplyEnabled = $state(true);
    let prMentionOnly = $state(false);

    // Knowledge tab
    let applyKnowledgeEnabled = $state(false);
    let knowledgeEnabled = $state(true);

    let applyKnowledgeSelectionMode = $state(false);
    let knowledgeSelectionMode = $state<KnowledgeSelectionMode>("global_default");
    let knowledgeSourceIdList = $state<number[]>([]);

    const modelProviderOptionList = $derived(
        modelList.map((item) => ({
            value: String(item.id),
            label: item.label,
        })),
    );

    const reasoningEffortOptionList = [
        { value: "", label: "Default" },
        { value: "none", label: "none" },
        { value: "minimal", label: "minimal" },
        { value: "low", label: "low" },
        { value: "medium", label: "medium" },
        { value: "high", label: "high" },
        { value: "xhigh", label: "xhigh" },
        { value: "max", label: "max" },
    ];

    const reviewPushOptionList: { value: PrReviewOnPush; label: string; description: string }[] = [
        { value: "off", label: "Off", description: "Never start a review on push" },
        { value: "on_first_push", label: "First push", description: "Review only the first push" },
        { value: "on_every_push", label: "Every push", description: "Review every new push" },
    ];

    const tabCountMap = $derived<Record<TabId, number>>({
        model: [applyModel, applyReasoningEffort, applyAutoRetry].filter(Boolean).length,
        language: [applyLanguage, applyUserPrompt].filter(Boolean).length,
        pr: [
            applyPrReviewOnPush,
            applyPrInlineReview,
            applyPrIgnoreDraft,
            applyPrReviewOnTrigger,
            applyPrReviewOnReviewer,
            applyPrReply,
        ].filter(Boolean).length,
        knowledge: [applyKnowledgeEnabled, applyKnowledgeSelectionMode].filter(Boolean).length,
    });

    const activeFieldCount = $derived(
        tabCountMap.model + tabCountMap.language + tabCountMap.pr + tabCountMap.knowledge,
    );

    const tabList: { id: TabId; label: string }[] = [
        { id: "model", label: "Model" },
        { id: "language", label: "Language & Prompt" },
        { id: "pr", label: "PR & Reply" },
        { id: "knowledge", label: "Knowledge" },
    ];

    const filteredModelList = $derived.by(() => {
        const query = modelFilter.trim().toLowerCase();
        if (!query) return availableModelList;
        return availableModelList.filter((item) => item.id.toLowerCase().includes(query));
    });

    const selectedSummaryText = $derived.by(() => {
        const preview = selectedRepositoryList.slice(0, 3).map((repo) => repo.path);
        const remaining = selectedRepositoryList.length - preview.length;
        if (remaining > 0) return `${preview.join(", ")} +${remaining} more`;
        return preview.join(", ");
    });

    $effect(() => {
        if (!open) return;
        if (!selectedModelProviderId && modelList.length > 0) {
            selectedModelProviderId = String(modelList[0].id);
        }
    });

    $effect(() => {
        if (!open || !applyModel || !selectedModelProviderId) return;
        if (selectedModelProviderId === loadedModelProviderId) return;
        loadedModelProviderId = selectedModelProviderId;
        void loadModelList(selectedModelProviderId);
    });

    async function loadModelList(providerId: string) {
        isLoadingModelList = true;
        modelListError = "";
        availableModelList = [];
        try {
            const res = await fetchApi(`/model-provider/${providerId}/model`);
            if (providerId !== selectedModelProviderId) return;
            if (res.ok) {
                availableModelList = ((await res.json()) as ModelProviderModelListResponse).models;
            } else {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                modelListError = body.error ?? "Model discovery unavailable. Enter a custom model ID below.";
            }
        } catch {
            if (providerId === selectedModelProviderId) {
                modelListError = "Model discovery unavailable. Enter a custom model ID below.";
            }
        } finally {
            if (providerId === selectedModelProviderId) {
                isLoadingModelList = false;
            }
        }
    }

    function toggleKnowledgeSource(id: number) {
        if (knowledgeSourceIdList.includes(id)) {
            knowledgeSourceIdList = knowledgeSourceIdList.filter((item) => item !== id);
        } else {
            knowledgeSourceIdList = [...knowledgeSourceIdList, id];
        }
    }

    function resetForm() {
        activeTab = "model";
        applyModel = false;
        selectedModelProviderId = modelList[0] ? String(modelList[0].id) : "";
        modelName = "";
        modelFilter = "";
        availableModelList = [];
        modelListError = "";
        loadedModelProviderId = "";

        applyReasoningEffort = false;
        reasoningEffort = "";

        applyAutoRetry = false;
        autoRetry = false;
        maxRetries = 1;

        applyLanguage = false;
        language = "";

        applyUserPrompt = false;
        userPrompt = "";

        applyPrReviewOnPush = false;
        prReviewOnPush = "off";

        applyPrInlineReview = false;
        prInlineReview = true;

        applyPrIgnoreDraft = false;
        prIgnoreDraft = true;

        applyPrReviewOnTrigger = false;
        prReviewOnTrigger = true;

        applyPrReviewOnReviewer = false;
        prReviewOnReviewer = false;

        applyPrReply = false;
        prReplyEnabled = true;
        prMentionOnly = false;

        applyKnowledgeEnabled = false;
        knowledgeEnabled = true;

        applyKnowledgeSelectionMode = false;
        knowledgeSelectionMode = "global_default";
        knowledgeSourceIdList = [];
    }

    async function handleApply() {
        const repositoryIdList = selectedRepositoryList.map((repo) => repo.id);
        if (repositoryIdList.length === 0) {
            await openAlert("Select at least one repository.");
            return;
        }
        if (activeFieldCount === 0) {
            await openAlert("Check at least one setting to override.");
            return;
        }

        const patch: RepositoryBulkUpdatePatch = {};
        if (applyModel) {
            if (!selectedModelProviderId || !modelName.trim()) {
                activeTab = "model";
                await openAlert("Select a model provider and model name.");
                return;
            }
            patch.modelProviderId = Number(selectedModelProviderId);
            patch.modelName = modelName.trim();
        }
        if (applyReasoningEffort) {
            patch.reasoningEffort = reasoningEffort === "" ? null : reasoningEffort;
        }
        if (applyAutoRetry) {
            if (autoRetry && !isValidMaxRetries(maxRetries)) {
                activeTab = "model";
                await openAlert("Enter 1, 2 or 3 for Max retries.");
                return;
            }
            patch.autoRetry = autoRetry;
            if (autoRetry) patch.maxRetries = maxRetries;
        }
        if (applyLanguage) {
            patch.language = language.trim();
        }
        if (applyUserPrompt) {
            patch.userPrompt = userPrompt.trim() || null;
        }
        if (applyPrReviewOnPush) {
            patch.prReviewOnPush = prReviewOnPush;
        }
        if (applyPrInlineReview) {
            patch.prInlineReview = prInlineReview;
        }
        if (applyPrIgnoreDraft) {
            patch.prIgnoreDraft = prIgnoreDraft;
        }
        if (applyPrReviewOnTrigger) {
            patch.prReviewOnTrigger = prReviewOnTrigger;
        }
        if (applyPrReviewOnReviewer) {
            patch.prReviewOnReviewer = prReviewOnReviewer;
        }
        if (applyPrReply) {
            patch.prReplyEnabled = prReplyEnabled;
            patch.prMentionOnly = prMentionOnly;
        }
        if (applyKnowledgeEnabled) {
            patch.knowledgeEnabled = knowledgeEnabled;
        }
        if (applyKnowledgeSelectionMode) {
            patch.knowledgeSelectionMode = knowledgeSelectionMode;
            patch.knowledgeSourceIdList = knowledgeSelectionMode === "selected" ? knowledgeSourceIdList : [];
        }

        const repoLabel = repositoryIdList.length === 1 ? "repository" : "repositories";
        const confirmed = await openConfirm(
            `Apply ${activeFieldCount} checked setting(s) to ${repositoryIdList.length} ${repoLabel}? Unchecked settings will stay unchanged.`,
            { title: "Bulk edit repositories", confirmText: "Apply" },
        );
        if (!confirmed) return;

        isSaving = true;
        try {
            const res = await fetchApi("/repository/bulk", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ repositoryIdList, patch }),
            });
            if (!res.ok) {
                const body = (await res.json().catch(() => ({}))) as { error?: string };
                await openAlert(body.error ?? "Failed to update repositories.");
                return;
            }
            const result = (await res.json()) as { updatedCount: number };
            await openAlert(`Updated ${result.updatedCount} repositories.`);
            resetForm();
            open = false;
            await onApplied();
        } finally {
            isSaving = false;
        }
    }
</script>

<Modal
    bind:open
    closeOnOverlayClick={!isSaving}
    class="flex h-[min(82dvh,42rem)] max-h-[calc(100dvh-2rem)] w-full max-w-2xl flex-col overflow-hidden p-0">
    <!-- Header -->
    <div class="flex shrink-0 items-start justify-between gap-4 border-b border-border px-6 py-4">
        <div class="min-w-0">
            <h2 class="text-base font-semibold text-foreground">
                Edit {selectedRepositoryList.length}
                {selectedRepositoryList.length === 1 ? "repository" : "repositories"}
            </h2>
            <p class="mt-0.5 truncate text-xs text-muted-foreground" title={selectedRepositoryList.map((r) => r.path).join(", ")}>
                {selectedSummaryText}
            </p>
        </div>
        <button
            type="button"
            aria-label="Close"
            disabled={isSaving}
            onclick={() => (open = false)}
            class="cursor-pointer rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50">
            <XIcon class="size-4" />
        </button>
    </div>

    <!-- Tabs -->
    <div class="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-muted/30 px-4 pt-2" role="tablist">
        {#each tabList as tab (tab.id)}
            {@const count = tabCountMap[tab.id]}
            {@const active = activeTab === tab.id}
            <button
                type="button"
                role="tab"
                aria-selected={active}
                onclick={() => (activeTab = tab.id)}
                class="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium transition-colors {active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'}">
                <span>{tab.label}</span>
                {#if count > 0}
                    <span class="rounded-full bg-primary/15 px-1.5 py-0.5 text-[11px] leading-none font-semibold text-primary">
                        {count}
                    </span>
                {/if}
            </button>
        {/each}
    </div>

    <!-- Body -->
    <div class="min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-5">
        <p class="text-xs text-muted-foreground">
            Check only the settings you want to override. Unchecked rows stay unchanged on each repository.
        </p>

        {#if activeTab === "model"}
            <!-- Model provider & model -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyModel
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyModel} class="size-4 accent-primary" />
                        <FieldTitle>Model provider & model</FieldTitle>
                    </label>
                    {#if !applyModel}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyModel}
                    <div class="mt-3 space-y-3 border-t border-border/60 pt-3">
                        <Select
                            label="Model provider"
                            bind:value={selectedModelProviderId}
                            placeholder="Select a model provider"
                            options={modelProviderOptionList} />
                        <FormField label="Model ID" description="Pick from the provider list or enter a custom ID">
                            {#snippet children({ id })}
                                <InputText
                                    {id}
                                    bind:value={modelName}
                                    placeholder="e.g. models/gemini-3.1-flash-lite" />
                            {/snippet}
                        </FormField>
                        {#if selectedModelProviderId}
                            <div class="space-y-2 rounded-lg border border-border bg-card p-2.5">
                                <div class="flex items-center gap-2">
                                    <div class="min-w-0 flex-1">
                                        <InputText placeholder="Filter provider models..." bind:value={modelFilter} />
                                    </div>
                                    <Button
                                        type="button"
                                        secondary
                                        size="sm"
                                        disabled={isLoadingModelList}
                                        onclick={() => {
                                            loadedModelProviderId = selectedModelProviderId;
                                            void loadModelList(selectedModelProviderId);
                                        }}>
                                        {isLoadingModelList ? "Loading…" : "Refresh"}
                                    </Button>
                                </div>
                                {#if modelListError}
                                    <Description class="mb-0 text-xs">{modelListError}</Description>
                                {:else if isLoadingModelList}
                                    <Description class="mb-0 py-2 text-center text-xs">Loading models…</Description>
                                {:else if filteredModelList.length === 0}
                                    <Description class="mb-0 py-2 text-center text-xs">No matching models.</Description>
                                {:else}
                                    <div class="max-h-40 overflow-y-auto rounded-md border border-border/60 p-1">
                                        <ul class="space-y-0.5">
                                            {#each filteredModelList as model (model.id)}
                                                <li>
                                                    <button
                                                        type="button"
                                                        onclick={() => (modelName = model.id)}
                                                        class="w-full cursor-pointer rounded-md px-2.5 py-1.5 text-left text-xs transition-colors {modelName ===
                                                        model.id
                                                            ? 'bg-primary/10 font-medium text-primary'
                                                            : 'text-foreground hover:bg-muted'}">
                                                        {model.id}
                                                    </button>
                                                </li>
                                            {/each}
                                        </ul>
                                    </div>
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>

            <!-- Reasoning effort -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyReasoningEffort
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyReasoningEffort} class="size-4 accent-primary" />
                        <FieldTitle>Reasoning effort</FieldTitle>
                    </label>
                    {#if !applyReasoningEffort}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyReasoningEffort}
                    <div class="mt-3 border-t border-border/60 pt-3">
                        <Select
                            label="Reasoning effort"
                            description="Default sends empty to the model API"
                            bind:value={reasoningEffort}
                            options={reasoningEffortOptionList} />
                    </div>
                {/if}
            </div>

            <!-- Auto retry -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyAutoRetry
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyAutoRetry} class="size-4 accent-primary" />
                        <FieldTitle>Auto retry</FieldTitle>
                    </label>
                    {#if !applyAutoRetry}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyAutoRetry}
                    <div class="mt-3 space-y-3 border-t border-border/60 pt-3">
                        <div class="flex items-center justify-between gap-2">
                            <Description class="mb-0">Automatically retry failed tasks</Description>
                            <ToggleSwitch label="Auto retry" bind:checked={autoRetry} />
                        </div>
                        {#if autoRetry}
                            <FormField label="Max retries (1 to 3)">
                                {#snippet children({ id })}
                                    <input
                                        {id}
                                        type="number"
                                        min="1"
                                        max="3"
                                        step="1"
                                        bind:value={maxRetries}
                                        class="h-10 w-24 rounded-lg bg-input-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                                {/snippet}
                            </FormField>
                        {/if}
                    </div>
                {/if}
            </div>
        {:else if activeTab === "language"}
            <!-- Language -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyLanguage
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyLanguage} class="size-4 accent-primary" />
                        <FieldTitle>Language</FieldTitle>
                    </label>
                    {#if !applyLanguage}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyLanguage}
                    <div class="mt-3 border-t border-border/60 pt-3">
                        <FormField
                            label="Review language"
                            description="Leave empty to inherit the global default language from Settings">
                            {#snippet children({ id })}
                                <InputCombobox
                                    {id}
                                    placeholder="Global default"
                                    bind:value={language}
                                    suggestionList={repositoryLanguageList} />
                            {/snippet}
                        </FormField>
                    </div>
                {/if}
            </div>

            <!-- Custom prompt -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyUserPrompt
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyUserPrompt} class="size-4 accent-primary" />
                        <FieldTitle>Custom prompt</FieldTitle>
                    </label>
                    {#if !applyUserPrompt}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyUserPrompt}
                    <div class="mt-3 border-t border-border/60 pt-3">
                        <FormField
                            label="Repository instructions"
                            description="Leave empty to clear per-repo prompts so selected repositories use only the global prompt from Settings.">
                            {#snippet children({ id })}
                                <textarea
                                    {id}
                                    bind:value={userPrompt}
                                    maxlength={USER_PROMPT_MAX_LENGTH}
                                    rows={5}
                                    placeholder="Leave empty to use global prompt only"
                                    class="w-full resize-y rounded-lg bg-input-background px-4 py-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                                </textarea>
                                <p class="mt-1 text-right text-xs text-muted-foreground">
                                    {userPrompt.length}/{USER_PROMPT_MAX_LENGTH}
                                </p>
                            {/snippet}
                        </FormField>
                    </div>
                {/if}
            </div>
        {:else if activeTab === "pr"}
            <!-- Auto review -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrReviewOnPush
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrReviewOnPush} class="size-4 accent-primary" />
                        <FieldTitle>Auto review</FieldTitle>
                    </label>
                    {#if !applyPrReviewOnPush}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrReviewOnPush}
                    <div class="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
                        <Description class="mb-0">
                            {reviewPushOptionList.find((o) => o.value === prReviewOnPush)?.description}
                        </Description>
                        <div class="inline-flex rounded-lg border border-border bg-card p-0.5" role="group">
                            {#each reviewPushOptionList as option (option.value)}
                                <button
                                    type="button"
                                    aria-pressed={prReviewOnPush === option.value}
                                    onclick={() => (prReviewOnPush = option.value)}
                                    class="cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors {prReviewOnPush ===
                                    option.value
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground'}">
                                    {option.label}
                                </button>
                            {/each}
                        </div>
                    </div>
                {/if}
            </div>

            <!-- Inline review -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrInlineReview
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrInlineReview} class="size-4 accent-primary" />
                        <FieldTitle>Inline review</FieldTitle>
                    </label>
                    {#if !applyPrInlineReview}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrInlineReview}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <Description class="mb-0">Post inline comments on changed lines</Description>
                        <ToggleSwitch label="Inline review" bind:checked={prInlineReview} />
                    </div>
                {/if}
            </div>

            <!-- Ignore draft PRs -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrIgnoreDraft
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrIgnoreDraft} class="size-4 accent-primary" />
                        <FieldTitle>Ignore draft PRs</FieldTitle>
                    </label>
                    {#if !applyPrIgnoreDraft}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrIgnoreDraft}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <Description class="mb-0">Skip automatic reviews while PR is a draft</Description>
                        <ToggleSwitch label="Ignore draft PRs" bind:checked={prIgnoreDraft} />
                    </div>
                {/if}
            </div>

            <!-- Review on trigger comment -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrReviewOnTrigger
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrReviewOnTrigger} class="size-4 accent-primary" />
                        <FieldTitle>Review on trigger comment</FieldTitle>
                    </label>
                    {#if !applyPrReviewOnTrigger}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrReviewOnTrigger}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <Description class="mb-0">Start a review when mentioned with the review command</Description>
                        <ToggleSwitch label="Review on trigger comment" bind:checked={prReviewOnTrigger} />
                    </div>
                {/if}
            </div>

            <!-- Review when requested as reviewer -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrReviewOnReviewer
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrReviewOnReviewer} class="size-4 accent-primary" />
                        <FieldTitle>Review when requested as reviewer</FieldTitle>
                    </label>
                    {#if !applyPrReviewOnReviewer}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrReviewOnReviewer}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <Description class="mb-0">GitLab and Forgejo repositories only</Description>
                        <ToggleSwitch label="Review when requested as reviewer" bind:checked={prReviewOnReviewer} />
                    </div>
                {/if}
            </div>

            <!-- PR reply policy -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyPrReply
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyPrReply} class="size-4 accent-primary" />
                        <FieldTitle>PR reply policy</FieldTitle>
                    </label>
                    {#if !applyPrReply}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyPrReply}
                    <div class="mt-3 space-y-3 border-t border-border/60 pt-3">
                        <div class="flex items-center justify-between gap-2">
                            <Description class="mb-0">Enable PR replies</Description>
                            <ToggleSwitch label="Enable PR replies" bind:checked={prReplyEnabled} />
                        </div>
                        <div class="flex items-center justify-between gap-2">
                            <Description class="mb-0">Reply only when mentioned</Description>
                            <ToggleSwitch label="Reply only when mentioned" bind:checked={prMentionOnly} />
                        </div>
                    </div>
                {/if}
            </div>
        {:else if activeTab === "knowledge"}
            <!-- Knowledge base enabled -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyKnowledgeEnabled
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input type="checkbox" bind:checked={applyKnowledgeEnabled} class="size-4 accent-primary" />
                        <FieldTitle>Knowledge base enabled</FieldTitle>
                    </label>
                    {#if !applyKnowledgeEnabled}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyKnowledgeEnabled}
                    <div class="mt-3 flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                        <Description class="mb-0">Use indexed knowledge notes during PR reviews</Description>
                        <ToggleSwitch label="Knowledge base enabled" bind:checked={knowledgeEnabled} />
                    </div>
                {/if}
            </div>

            <!-- Knowledge source selection -->
            <div
                class="rounded-lg border px-4 py-3.5 transition-colors {applyKnowledgeSelectionMode
                    ? 'border-primary/40 bg-primary/[0.03]'
                    : 'border-border'}">
                <div class="flex items-center justify-between gap-3">
                    <label class="flex cursor-pointer items-center gap-2.5">
                        <input
                            type="checkbox"
                            bind:checked={applyKnowledgeSelectionMode}
                            class="size-4 accent-primary" />
                        <FieldTitle>Knowledge source selection</FieldTitle>
                    </label>
                    {#if !applyKnowledgeSelectionMode}
                        <span class="text-xs text-muted-foreground">Keep current</span>
                    {/if}
                </div>
                {#if applyKnowledgeSelectionMode}
                    <div class="mt-3 space-y-3 border-t border-border/60 pt-3">
                        <Select
                            label="Selection mode"
                            bind:value={knowledgeSelectionMode}
                            options={[
                                { value: "global_default", label: "Global default sources" },
                                { value: "selected", label: "Selected sources only" },
                            ]} />
                        {#if knowledgeSelectionMode === "selected"}
                            {#if knowledgeSourceList.length === 0}
                                <Description class="mb-0 text-xs">No knowledge sources configured yet.</Description>
                            {:else}
                                <div class="max-h-52 divide-y divide-border overflow-y-auto rounded-lg border border-border bg-card">
                                    {#each knowledgeSourceList as source (source.id)}
                                        <label
                                            class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-muted/50">
                                            <div class="flex min-w-0 items-center gap-2.5">
                                                <input
                                                    type="checkbox"
                                                    checked={knowledgeSourceIdList.includes(source.id)}
                                                    onchange={() => toggleKnowledgeSource(source.id)}
                                                    class="size-4 accent-primary" />
                                                <span class="truncate text-foreground">{source.name}</span>
                                            </div>
                                            <Badge variant="neutral">
                                                {source.sourceType === "external_rag"
                                                    ? "external rag"
                                                    : `${source.noteCount} notes`}
                                            </Badge>
                                        </label>
                                    {/each}
                                </div>
                            {/if}
                        {/if}
                    </div>
                {/if}
            </div>
        {/if}
    </div>

    <!-- Footer -->
    <div class="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-6 py-4">
        <div class="flex items-center gap-3">
            <span class="text-xs text-muted-foreground">
                {activeFieldCount}
                {activeFieldCount === 1 ? "setting" : "settings"} to update
            </span>
            {#if activeFieldCount > 0}
                <Button text type="button" size="sm" disabled={isSaving} onclick={resetForm}>Reset</Button>
            {/if}
        </div>
        <div class="flex items-center gap-3">
            <Button text type="button" disabled={isSaving} onclick={() => (open = false)}>Cancel</Button>
            <Button
                primary
                type="button"
                disabled={activeFieldCount === 0 || selectedRepositoryList.length === 0 || isSaving}
                onclick={handleApply}>
                {isSaving ? "Applying…" : `Apply to ${selectedRepositoryList.length} repo(s)`}
            </Button>
        </div>
    </div>
</Modal>
