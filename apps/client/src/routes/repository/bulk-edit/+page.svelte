<script lang="ts">
    import { goto } from "$app/navigation";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputCombobox from "$lib/components/atom/InputCombobox.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { repositoryLanguageList } from "$lib/repositoryLanguageList";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import fetchApi from "$lib/utils";
    import { isValidMaxRetries, USER_PROMPT_MAX_LENGTH } from "@proval/types";
    import type {
        KnowledgeSelectionMode,
        ModelProviderModelListResponse,
        PrReviewOnPush,
        RepositoryBulkUpdatePatch,
    } from "@proval/types";
    import type { PageProps } from "./$types";

    const { data }: PageProps = $props();

    let selectedIdList = $state<number[]>(data.repositoryList.map((repo) => repo.id));
    let isSaving = $state(false);

    // Explicit override checkboxes (unchecked = keep each repository's current value)
    let applyModel = $state(false);
    let selectedModelProviderId = $state(data.modelList[0] ? String(data.modelList[0].id) : "");
    let modelName = $state("");
    let availableModelList = $state<{ id: string }[]>([]);
    let isLoadingModelList = $state(false);
    let modelPickerOpen = $state(false);
    let modelNameDraft = $state("");

    let applyReasoningEffort = $state(false);
    let reasoningEffort = $state("");

    let applyLanguage = $state(false);
    let language = $state("");

    let applyUserPrompt = $state(false);
    let userPrompt = $state("");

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

    let applyAutoRetry = $state(false);
    let autoRetry = $state(false);
    let maxRetries = $state(1);

    let applyKnowledgeEnabled = $state(false);
    let knowledgeEnabled = $state(true);

    let applyKnowledgeSelectionMode = $state(false);
    let knowledgeSelectionMode = $state<KnowledgeSelectionMode>("global_default");
    let knowledgeSourceIdList = $state<number[]>([]);

    const modelProviderOptionList = $derived(
        data.modelList.map((item) => ({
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

    const reviewPushOptionList: { value: PrReviewOnPush; label: string }[] = [
        { value: "off", label: "Off" },
        { value: "on_first_push", label: "First push only" },
        { value: "on_every_push", label: "Every push" },
    ];

    const filteredModelList = $derived.by(() => {
        const query = modelNameDraft.trim().toLowerCase();
        if (!query) return availableModelList;
        return availableModelList.filter((m) => m.id.toLowerCase().includes(query));
    });

    const activeFieldCount = $derived(
        [
            applyModel,
            applyReasoningEffort,
            applyLanguage,
            applyUserPrompt,
            applyPrReviewOnPush,
            applyPrInlineReview,
            applyPrIgnoreDraft,
            applyPrReviewOnTrigger,
            applyPrReviewOnReviewer,
            applyPrReply,
            applyAutoRetry,
            applyKnowledgeEnabled,
            applyKnowledgeSelectionMode,
        ].filter(Boolean).length,
    );

    function toggleRepository(id: number) {
        if (selectedIdList.includes(id)) {
            selectedIdList = selectedIdList.filter((item) => item !== id);
        } else {
            selectedIdList = [...selectedIdList, id];
        }
    }

    function toggleKnowledgeSource(id: number) {
        if (knowledgeSourceIdList.includes(id)) {
            knowledgeSourceIdList = knowledgeSourceIdList.filter((item) => item !== id);
        } else {
            knowledgeSourceIdList = [...knowledgeSourceIdList, id];
        }
    }

    async function loadModelList() {
        if (!selectedModelProviderId) return;
        isLoadingModelList = true;
        try {
            const res = await fetchApi(`/model-provider/${selectedModelProviderId}/model`);
            availableModelList = res.ok ? ((await res.json()) as ModelProviderModelListResponse).models : [];
        } catch {
            availableModelList = [];
        } finally {
            isLoadingModelList = false;
        }
    }

    async function toggleModelPicker() {
        if (!selectedModelProviderId) return;
        modelPickerOpen = !modelPickerOpen;
        if (modelPickerOpen) {
            modelNameDraft = modelName;
            await loadModelList();
        }
    }

    async function onApply() {
        if (selectedIdList.length === 0) {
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
                await openAlert("Select a model provider and model name.");
                return;
            }
            patch.modelProviderId = Number(selectedModelProviderId);
            patch.modelName = modelName.trim();
        }
        if (applyReasoningEffort) {
            patch.reasoningEffort = reasoningEffort === "" ? null : reasoningEffort;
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
        if (applyAutoRetry) {
            if (autoRetry && !isValidMaxRetries(maxRetries)) {
                await openAlert("Enter 1, 2 or 3 for Max retries.");
                return;
            }
            patch.autoRetry = autoRetry;
            if (autoRetry) patch.maxRetries = maxRetries;
        }
        if (applyKnowledgeEnabled) {
            patch.knowledgeEnabled = knowledgeEnabled;
        }
        if (applyKnowledgeSelectionMode) {
            patch.knowledgeSelectionMode = knowledgeSelectionMode;
            patch.knowledgeSourceIdList = knowledgeSelectionMode === "selected" ? knowledgeSourceIdList : [];
        }

        const confirmed = await openConfirm(
            `Apply ${activeFieldCount} checked setting(s) to ${selectedIdList.length} repository(ies)? Unchecked settings will remain unchanged.`,
            { title: "Bulk edit repositories", confirmText: "Apply" },
        );
        if (!confirmed) return;

        isSaving = true;
        try {
            const res = await fetchApi("/repository/bulk", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ repositoryIdList: selectedIdList, patch }),
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                await openAlert(body.error ?? "Failed to update repositories.");
                return;
            }
            const result = (await res.json()) as { updatedCount: number };
            await openAlert(`Updated ${result.updatedCount} repositories.`);
            await goto("/repository", { invalidateAll: true });
        } finally {
            isSaving = false;
        }
    }
</script>

<DefaultLayout title="Bulk Edit Repositories" narrow>
    <div class="space-y-6">
        <Card shadow title="Target repositories" spaceY>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <Description class="mb-0">
                    {selectedIdList.length} of {data.repositoryList.length} selected
                </Description>
                <div class="flex gap-2">
                    <Button
                        secondary
                        size="sm"
                        onclick={() => (selectedIdList = data.repositoryList.map((repo) => repo.id))}>
                        Select all
                    </Button>
                    <Button secondary size="sm" onclick={() => (selectedIdList = [])}>Clear</Button>
                </div>
            </div>

            <div class="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                {#each data.repositoryList as repository (repository.id)}
                    <label
                        class="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-sm hover:bg-muted/50">
                        <div class="flex min-w-0 items-center gap-3">
                            <input
                                type="checkbox"
                                checked={selectedIdList.includes(repository.id)}
                                onchange={() => toggleRepository(repository.id)}
                                class="size-4 accent-primary" />
                            <div class="min-w-0">
                                <p class="truncate font-medium text-foreground">{repository.path}</p>
                                <p class="truncate text-xs text-muted-foreground">{repository.modelName}</p>
                            </div>
                        </div>
                        <Badge variant="neutral">{repository.language || "Global default"}</Badge>
                    </label>
                {/each}
            </div>
        </Card>

        <Card shadow title="Model, language & prompt" spaceY>
            <Description class="mb-0">Check only the fields you want to override. Unchecked fields are kept as is.</Description>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyModel} class="size-4 accent-primary" />
                    <FieldTitle>Model provider & model</FieldTitle>
                </label>
                {#if applyModel}
                    <div class="ml-6 space-y-3">
                        <Select
                            label="Model Provider"
                            bind:value={selectedModelProviderId}
                            options={modelProviderOptionList} />
                        <FormField label="Model" description="Click to pick from provider or enter custom ID">
                            {#snippet children({ id })}
                                <button
                                    type="button"
                                    {id}
                                    disabled={!selectedModelProviderId}
                                    onclick={toggleModelPicker}
                                    class="h-10 w-full rounded-lg bg-input-background px-4 text-left text-sm {modelName
                                        ? 'text-foreground'
                                        : 'text-muted-foreground'}">
                                    {modelName || "Select model"}
                                </button>
                            {/snippet}
                        </FormField>
                        {#if modelPickerOpen}
                            <div class="space-y-3 rounded-lg border border-border p-3">
                                <InputText placeholder="models/gemini-3.1-flash-lite" bind:value={modelNameDraft} />
                                {#if isLoadingModelList}
                                    <Description>Loading models...</Description>
                                {:else if filteredModelList.length > 0}
                                    <div class="max-h-56 overflow-y-auto rounded-lg border border-border p-1">
                                        <ul class="space-y-1">
                                            {#each filteredModelList as model (model.id)}
                                                <li>
                                                    <button
                                                        type="button"
                                                        class="w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-accent"
                                                        onclick={() => {
                                                            modelName = model.id;
                                                            modelPickerOpen = false;
                                                        }}>
                                                        {model.id}
                                                    </button>
                                                </li>
                                            {/each}
                                        </ul>
                                    </div>
                                {/if}
                                <div class="flex justify-end gap-2">
                                    <Button text type="button" onclick={() => (modelPickerOpen = false)}>Close</Button>
                                    <Button
                                        primary
                                        type="button"
                                        onclick={() => {
                                            const trimmed = modelNameDraft.trim();
                                            if (trimmed) {
                                                modelName = trimmed;
                                                modelPickerOpen = false;
                                            }
                                        }}>
                                        Use custom ID
                                    </Button>
                                </div>
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyReasoningEffort} class="size-4 accent-primary" />
                    <FieldTitle>Reasoning effort</FieldTitle>
                </label>
                {#if applyReasoningEffort}
                    <div class="ml-6">
                        <Select
                            label="Reasoning effort"
                            bind:value={reasoningEffort}
                            options={reasoningEffortOptionList} />
                    </div>
                {/if}
            </div>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyLanguage} class="size-4 accent-primary" />
                    <FieldTitle>Language</FieldTitle>
                </label>
                {#if applyLanguage}
                    <div class="ml-6">
                        <FormField
                            label="Language"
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

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyUserPrompt} class="size-4 accent-primary" />
                    <FieldTitle>Custom prompt</FieldTitle>
                </label>
                {#if applyUserPrompt}
                    <div class="ml-6">
                        <FormField
                            label="Repository custom prompt"
                            description="Leave empty to clear per-repo prompts so selected repos use only the global prompt from Settings.">
                            {#snippet children({ id })}
                                <textarea
                                    {id}
                                    bind:value={userPrompt}
                                    maxlength={USER_PROMPT_MAX_LENGTH}
                                    rows={4}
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
        </Card>

        <Card shadow title="Pull request review & retry" spaceY>
            <div class="flex flex-wrap items-center justify-between gap-2">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrReviewOnPush} class="size-4 accent-primary" />
                    <FieldTitle>Auto review</FieldTitle>
                </label>
                {#if applyPrReviewOnPush}
                    <Select bind:value={prReviewOnPush} options={reviewPushOptionList} />
                {/if}
            </div>

            <div class="flex items-center justify-between gap-2 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrInlineReview} class="size-4 accent-primary" />
                    <FieldTitle>Inline review comments</FieldTitle>
                </label>
                {#if applyPrInlineReview}
                    <ToggleSwitch label="Inline review comments" bind:checked={prInlineReview} />
                {/if}
            </div>

            <div class="flex items-center justify-between gap-2 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrIgnoreDraft} class="size-4 accent-primary" />
                    <FieldTitle>Ignore draft PRs</FieldTitle>
                </label>
                {#if applyPrIgnoreDraft}
                    <ToggleSwitch label="Ignore draft PRs" bind:checked={prIgnoreDraft} />
                {/if}
            </div>

            <div class="flex items-center justify-between gap-2 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrReviewOnTrigger} class="size-4 accent-primary" />
                    <FieldTitle>Review on trigger comment</FieldTitle>
                </label>
                {#if applyPrReviewOnTrigger}
                    <ToggleSwitch label="Review on trigger comment" bind:checked={prReviewOnTrigger} />
                {/if}
            </div>

            <div class="flex items-center justify-between gap-2 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrReviewOnReviewer} class="size-4 accent-primary" />
                    <FieldTitle>Review on reviewer assigned</FieldTitle>
                </label>
                {#if applyPrReviewOnReviewer}
                    <ToggleSwitch label="Review on reviewer assigned" bind:checked={prReviewOnReviewer} />
                {/if}
            </div>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyPrReply} class="size-4 accent-primary" />
                    <FieldTitle>PR reply policy</FieldTitle>
                </label>
                {#if applyPrReply}
                    <div class="ml-6 space-y-3">
                        <div class="flex items-center justify-between">
                            <Description class="mb-0">Enable PR replies</Description>
                            <ToggleSwitch label="Enable PR replies" bind:checked={prReplyEnabled} />
                        </div>
                        <div class="flex items-center justify-between">
                            <Description class="mb-0">Reply only when mentioned</Description>
                            <ToggleSwitch label="Reply only when mentioned" bind:checked={prMentionOnly} />
                        </div>
                    </div>
                {/if}
            </div>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyAutoRetry} class="size-4 accent-primary" />
                    <FieldTitle>Auto retry</FieldTitle>
                </label>
                {#if applyAutoRetry}
                    <div class="ml-6 space-y-3">
                        <div class="flex items-center justify-between">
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
                                        class="h-10 w-24 rounded-lg bg-input-background px-3 text-sm text-foreground" />
                                {/snippet}
                            </FormField>
                        {/if}
                    </div>
                {/if}
            </div>
        </Card>

        <Card shadow title="Knowledge base" spaceY>
            <div class="flex items-center justify-between gap-2">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyKnowledgeEnabled} class="size-4 accent-primary" />
                    <FieldTitle>Knowledge base enabled</FieldTitle>
                </label>
                {#if applyKnowledgeEnabled}
                    <ToggleSwitch label="Knowledge base enabled" bind:checked={knowledgeEnabled} />
                {/if}
            </div>

            <div class="space-y-3 border-t border-border pt-4">
                <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" bind:checked={applyKnowledgeSelectionMode} class="size-4 accent-primary" />
                    <FieldTitle>Knowledge source selection</FieldTitle>
                </label>
                {#if applyKnowledgeSelectionMode}
                    <div class="ml-6 space-y-3">
                        <Select
                            label="Mode"
                            bind:value={knowledgeSelectionMode}
                            options={[
                                { value: "global_default", label: "Global default sources" },
                                { value: "selected", label: "Selected sources only" },
                            ]} />
                        {#if knowledgeSelectionMode === "selected"}
                            <div class="space-y-2 rounded-lg border border-border p-3">
                                {#each data.knowledgeSourceList as source (source.id)}
                                    <label class="flex cursor-pointer items-center gap-2 text-sm">
                                        <input
                                            type="checkbox"
                                            checked={knowledgeSourceIdList.includes(source.id)}
                                            onchange={() => toggleKnowledgeSource(source.id)}
                                            class="size-4 accent-primary" />
                                        <span class="text-foreground">{source.name}</span>
                                        <span class="text-xs text-muted-foreground">({source.noteCount} notes)</span>
                                    </label>
                                {/each}
                            </div>
                        {/if}
                    </div>
                {/if}
            </div>
        </Card>

        <div class="flex flex-wrap items-center justify-between gap-3">
            <Description class="mb-0">
                {activeFieldCount} setting(s) checked · {selectedIdList.length} repository(ies) selected
            </Description>
            <div class="flex gap-2">
                <Button secondary href="/repository">Cancel</Button>
                <Button
                    primary
                    disabled={selectedIdList.length === 0 || activeFieldCount === 0 || isSaving}
                    onclick={onApply}>
                    {isSaving ? "Applying…" : `Apply to ${selectedIdList.length} repo(s)`}
                </Button>
            </div>
        </div>
    </div>
</DefaultLayout>
