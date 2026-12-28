<script lang="ts">
    import InputText from "../atom/InputText.svelte";
    import InputCombobox from "../atom/InputCombobox.svelte";
    import { repositoryLanguageList } from "$lib/repositoryLanguageList";
    import fetchApi from "$lib/utils";
    import { isValidMaxRetries, USER_PROMPT_MAX_LENGTH } from "@proval/types";
    import type {
        KnowledgeSelectionMode,
        KnowledgeSourceResponse,
        ModelProviderModelListResponse,
        ModelProviderResponse,
        ProviderOption,
        PrReviewOnClose,
        PrReviewOnPush,
        ReasoningEffort,
        RepositoryCreateInput,
        RepositorySelectItem,
        RepositoryUpdateInput,
    } from "@proval/types";
    import FormField from "../molecule/FormField.svelte";
    import Select from "../atom/Select.svelte";
    import Radio from "../atom/Radio.svelte";
    import RepositoryPicker from "./RepositoryPicker.svelte";
    import PatchSecret from "../molecule/PatchSecret.svelte";
    import GitProviderIcon from "../atom/GitProviderIcon.svelte";
    import Card from "../layout/Card.svelte";
    import Button from "../atom/Button.svelte";
    import Modal from "../atom/Modal.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import Description from "../atom/Description.svelte";
    import ToggleSwitch from "../atom/ToggleSwitch.svelte";
    import FieldTitle from "../atom/FieldTitle.svelte";

    interface Config {
        modelProviderId: number | null;
        modelName: string | null;
        reasoningEffort: ReasoningEffort;
        repositoryId: number | null; // repository id from github/gitlab/forgejo for selection

        description: string | null;
        language: string | null;
        autoRetry?: boolean;
        maxRetries?: number;
        prEnabled: boolean;
        prMinAccessLevel: number;
        prInlineReview: boolean;
        prReviewOnPush: PrReviewOnPush;
        prReviewOnTrigger: boolean;
        prReviewOnReviewer: boolean | null;
        prReviewOnClose: PrReviewOnClose;
        prIgnoreDraft: boolean;
        prTriageEnabled: boolean;
        prAllowedTargetBranchList: string[];
        userPrompt: string | null;
        prReplyEnabled: boolean;
        prMentionOnly: boolean;
        issueEnabled: boolean;
        issueMinAccessLevel: number;
        issueCommentOnOpenEnabled: boolean;
        issueLabelOnOpenEnabled: boolean;
        issueReplyEnabled: boolean;
        issueMentionOnly: boolean;
        knowledgeEnabled?: boolean;
        knowledgeSelectionMode?: KnowledgeSelectionMode;
        knowledgeSourceIdList?: number[];
        knowledgeMaxSearchResultCount?: number | null;
        knowledgeMaxNoteCharacterCount?: number | null;
    }

    interface Props {
        editRepositoryId: number | null; // repository id in the database for editing

        modelList: ModelProviderResponse[];
        knowledgeSourceList?: KnowledgeSourceResponse[];
        repositoryList: RepositorySelectItem[];
        isLoadingRepositoryList?: boolean;

        provider: ProviderOption;
        botUsername?: string | null;
        config: Config;
        onSubmit: (data: Record<string, unknown>) => Promise<void>;
        onDelete?: (repositoryId: number) => Promise<void>;
        onCancel: () => void;
        onBack?: () => void;
    }

    interface ReviewPushOption {
        value: PrReviewOnPush;
        label: string;
        description: string;
    }

    interface ReviewOnCloseOption {
        value: PrReviewOnClose;
        label: string;
        description: string;
    }

    interface AccessLevelOption {
        value: string;
        label: string;
        description: string;
        hideOnForgejo?: boolean;
    }

    const {
        modelList,
        knowledgeSourceList = [],
        provider,
        repositoryList,
        isLoadingRepositoryList = false,
        editRepositoryId,
        botUsername = null,
        config,
        onSubmit,
        onDelete,
        onCancel,
        onBack,
    }: Props = $props();

    let selectedModelProviderId = $state<string>(String(config.modelProviderId ?? ""));
    let modelName = $state<string>(config.modelName ?? "");
    let reasoningEffort = $state<string>(config.reasoningEffort ?? "");

    const authMethod = $derived(modelList.find((item) => item.id === Number(selectedModelProviderId))?.authMethod);
    // Reasoning effort values the OAuth APIs accept. The server sends the value as is.
    const oauthReasoningEffortList = $derived(
        authMethod === "xai_oauth"
            ? ["low", "medium", "high", "xhigh"]
            : authMethod === "openai_oauth"
              ? ["minimal", "low", "medium", "high", "xhigh"]
              : null,
    );
    // Shown only when the catalog has no effort list for the model.
    const fallbackReasoningEffortList = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
    let catalogReasoningEffortList = $state<string[] | null>(null);
    const reasoningEffortSelectOptionList = $derived([
        {
            value: "",
            label: "Default",
        },
        ...(catalogReasoningEffortList ?? fallbackReasoningEffortList)
            .filter((value) => !oauthReasoningEffortList || oauthReasoningEffortList.includes(value))
            .map((value) => ({
                value,
                label: value,
            })),
    ]);
    $effect(() => {
        if (oauthReasoningEffortList && reasoningEffort && !oauthReasoningEffortList.includes(reasoningEffort))
            reasoningEffort = "";
    });
    $effect(() => {
        const id = modelName.trim();
        catalogReasoningEffortList = null;
        if (!id) return;
        void loadCatalogReasoningEffort(id);
    });
    let availableModels = $state<{ id: string }[]>([]);
    let isLoadingModels = $state(false);
    let modelListError = $state("");
    let selectedRepositoryId = $state<string>(String(config.repositoryId ?? ""));

    let previousModelProviderId = selectedModelProviderId;

    $effect(() => {
        const id = selectedModelProviderId;
        if (id !== previousModelProviderId) {
            if (previousModelProviderId !== "") modelName = "";
            previousModelProviderId = id;
            availableModels = [];
        }
        void loadModelList();
    });

    const path = $derived(
        selectedRepositoryId ? repositoryList.find((r) => r.id === Number(selectedRepositoryId))?.path : null,
    );
    const isRepositoryConnected = $derived(
        selectedRepositoryId ? repositoryList.find((r) => r.id === Number(selectedRepositoryId))?.isConnected : false,
    );
    const webhookSettingUrl = $derived.by(() => {
        if ((provider.type !== "gitlab" && provider.type !== "forgejo") || !path) return null;
        const base = provider.baseUrl.replace(/\/$/, "");
        const repoPath = path.replace(/^\//, "");
        if (!repoPath) return null;
        return provider.type === "gitlab" ? `${base}/${repoPath}/-/hooks` : `${base}/${repoPath}/settings/hooks`;
    });

    let description = $state<string>(config.description ?? "");
    let language = $state<string>(config.language ?? "");
    let autoRetry = $state(config.autoRetry ?? false);
    let maxRetryCount = $state<number | undefined>(config.maxRetries ?? 1);

    // Pull Request Configuration
    let prEnabled = $state<boolean>(config.prEnabled);
    let prMinAccessLevel = $state<string>(String(config.prMinAccessLevel));
    let prInlineReview = $state<boolean>(config.prInlineReview);
    let prReviewOnPush = $state<PrReviewOnPush>(config.prReviewOnPush);
    let prReviewOnTrigger = $state<boolean>(config.prReviewOnTrigger);
    let prReviewOnReviewer = $state<boolean>(config.prReviewOnReviewer ?? false);
    const reviewOff = $derived(
        prReviewOnPush === "off" && !prReviewOnTrigger && (provider.type === "github" || !prReviewOnReviewer),
    );
    let prReviewOnClose = $state<PrReviewOnClose>(config.prReviewOnClose);
    let prIgnoreDraft = $state<boolean>(config.prIgnoreDraft);
    let prTriageEnabled = $state<boolean>(config.prTriageEnabled);
    let allowedTargetBranchText = $state(config.prAllowedTargetBranchList.join(", "));
    let userPrompt = $state<string>(config.userPrompt ?? "");
    let prReplyEnabled = $state<boolean>(config.prReplyEnabled);

    const userPromptLength = $derived(userPrompt.length);
    let prMentionOnly = $state<boolean>(config.prMentionOnly);

    // Issue Configuration
    let issueEnabled = $state<boolean>(config.issueEnabled);
    let issueMinAccessLevel = $state<string>(String(config.issueMinAccessLevel));
    let issueCommentOnOpenEnabled = $state<boolean>(config.issueCommentOnOpenEnabled);
    let issueLabelOnOpenEnabled = $state<boolean>(config.issueLabelOnOpenEnabled);
    let issueReplyEnabled = $state<boolean>(config.issueReplyEnabled);
    let issueMentionOnly = $state<boolean>(config.issueMentionOnly);

    // Knowledge Context Configuration
    let knowledgeEnabled = $state<boolean>(config.knowledgeEnabled ?? true);
    let knowledgeSelectionMode = $state<KnowledgeSelectionMode>(config.knowledgeSelectionMode ?? "global_default");
    let knowledgeSourceIdList = $state<number[]>(config.knowledgeSourceIdList ?? []);
    let knowledgeMaxSearchResultText = $state<string>(
        config.knowledgeMaxSearchResultCount != null ? String(config.knowledgeMaxSearchResultCount) : "",
    );
    let knowledgeMaxNoteCharacterText = $state<string>(
        config.knowledgeMaxNoteCharacterCount != null ? String(config.knowledgeMaxNoteCharacterCount) : "",
    );

    function toggleKnowledgeSource(sourceId: number) {
        if (knowledgeSourceIdList.includes(sourceId)) {
            knowledgeSourceIdList = knowledgeSourceIdList.filter((id) => id !== sourceId);
        } else {
            knowledgeSourceIdList = [...knowledgeSourceIdList, sourceId];
        }
    }

    let webhookSecret = $state("");
    let webhookTokenType = $state<"secret" | "signing">("secret");
    let webhookSigningToken = $state("");
    let webhookSigningTokenModalOpen = $state(false);
    let webhookSecretModalOpen = $state(false);
    let modelListModalOpen = $state(false);
    let modelNameDraft = $state("");

    async function loadModelList() {
        const id = selectedModelProviderId;
        if (!id) return;
        isLoadingModels = true;
        modelListError = "";
        try {
            const res = await fetchApi(`/model-provider/${id}/model`);
            if (id !== selectedModelProviderId) return;
            if (res.ok) availableModels = ((await res.json()) as ModelProviderModelListResponse).models;
            else {
                const body = await res.json().catch(() => ({}));
                availableModels = [];
                modelListError = body.error ?? "Model discovery is unavailable. You can enter a model ID manually.";
            }
        } catch {
            if (id === selectedModelProviderId) availableModels = [];
        } finally {
            if (id === selectedModelProviderId) isLoadingModels = false;
        }
    }

    async function loadCatalogReasoningEffort(id: string) {
        try {
            const res = await fetchApi(`/catalog/model?id=${encodeURIComponent(id)}`);
            if (id !== modelName.trim() || !res.ok) return;
            const body = (await res.json()) as { reasoningEffort?: unknown };
            if (id !== modelName.trim() || !Array.isArray(body.reasoningEffort)) return;
            const effortList = body.reasoningEffort.filter((value): value is string => typeof value === "string");
            if (effortList.length > 0) catalogReasoningEffortList = effortList;
        } catch {
            return;
        }
    }

    function openModelModal() {
        if (!selectedModelProviderId) return;
        modelNameDraft = modelName;
        modelListModalOpen = true;
    }

    function confirmModelSelection() {
        const trimmed = modelNameDraft.trim();
        if (!trimmed) return;
        modelName = trimmed;
        modelListModalOpen = false;
    }

    function selectModelFromList(id: string) {
        modelName = id;
        modelListModalOpen = false;
    }

    const filteredAvailableModels = $derived.by(() => {
        const query = modelNameDraft.trim().toLowerCase();
        if (!query) return availableModels;
        return availableModels.filter((m) => m.id.toLowerCase().includes(query));
    });

    const selectClass =
        "h-10 w-full rounded-lg bg-input-background px-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";

    const sectionTitleClass = "ml-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase";

    const reviewPushOptionList: ReviewPushOption[] = [
        { value: "off", label: "Off", description: "Never start a review on push" },
        {
            value: "on_first_push",
            label: "First push",
            description: "Review only the first push",
        },
        {
            value: "on_every_push",
            label: "Every push",
            description: "Review every new push",
        },
    ];

    const reviewOnCloseOptionList: ReviewOnCloseOption[] = [
        { value: "continue", label: "Continue", description: "Finish and post the review" },
        {
            value: "continue_if_started",
            label: "Continue if already started",
            description:
                "If a review has started, finish every review for that pull request. Otherwise cancel reviews that are still waiting.",
        },
        { value: "cancel", label: "Cancel", description: "Cancel the review" },
    ];

    const accessLevelOptionList: AccessLevelOption[] = [
        {
            value: "0",
            label: "Anyone",
            description: "Anyone who can see this repository can trigger the bot. Public repos can raise model cost.",
        },
        {
            value: "1",
            label: "Reader",
            description: "People who can read the repository, and everyone above.",
        },
        {
            value: "2",
            label: "Reviewer",
            description: "People who can manage issues and pull requests without write access, and everyone above.",
            hideOnForgejo: true,
        },
        {
            value: "3",
            label: "Developer",
            description: "People who can push code, and everyone above.",
        },
        {
            value: "4",
            label: "Maintainer",
            description: "People who can manage repository settings, and everyone above.",
        },
        {
            value: "5",
            label: "Owner",
            description: "Owners and admins only.",
        },
    ];

    const visibleAccessLevelOptionList = $derived(
        accessLevelOptionList.filter((option) => provider.type !== "forgejo" || !option.hideOnForgejo),
    );

    const modelProviderSelectOptionList = $derived(
        modelList.map((mp) => ({
            value: mp.id.toString(),
            label: mp.label,
        })),
    );

    async function handleSubmit(e: Event) {
        e.preventDefault();

        if (!selectedModelProviderId) {
            await openAlert("Model provider is required");
            return;
        }
        if (!modelName.trim()) {
            await openAlert("Model is required");
            return;
        }
        if (!selectedRepositoryId || !path) {
            await openAlert("Repository is required");
            return;
        }
        if (autoRetry && !isValidMaxRetries(maxRetryCount)) {
            await openAlert("Enter 1, 2 or 3 for Max retry times");
            return;
        }

        if (!editRepositoryId) {
            if (provider.type === "gitlab" || provider.type === "forgejo") {
                const useSigningToken = provider.type === "gitlab" && webhookTokenType === "signing";
                if (useSigningToken ? !webhookSigningToken.trim() : !webhookSecret?.trim()) {
                    await openAlert(useSigningToken ? "Signing token is required" : "Webhook secret is required");
                    return;
                }
            }
            if (isRepositoryConnected) {
                await openAlert("This repository is already connected to Signet");
                return;
            }
        }

        const body: RepositoryUpdateInput | RepositoryCreateInput = {
            path,
            description: description.trim() || null,
            provider: provider.type,
            language: language.trim(),
            autoRetry,
            maxRetries: isValidMaxRetries(maxRetryCount) ? maxRetryCount : (config.maxRetries ?? 1),
            modelProviderId: Number(selectedModelProviderId),
            modelName: modelName.trim(),
            reasoningEffort: reasoningEffort === "" ? null : reasoningEffort,
            prEnabled,
            prMinAccessLevel: Number(prMinAccessLevel),
            prInlineReview,
            prReviewOnPush,
            prReviewOnTrigger,
            prReviewOnReviewer: provider.type === "github" ? null : prReviewOnReviewer,
            prReviewOnClose,
            prIgnoreDraft,
            prTriageEnabled,
            prAllowedTargetBranchList: allowedTargetBranchText
                .split(",")
                .map((branch) => branch.trim())
                .filter((branch) => branch.length > 0),
            userPrompt: userPrompt.trim() || null,
            prReplyEnabled,
            prMentionOnly,
            issueEnabled,
            issueMinAccessLevel: Number(issueMinAccessLevel),
            issueCommentOnOpenEnabled,
            issueLabelOnOpenEnabled,
            issueReplyEnabled,
            issueMentionOnly,
            knowledgeEnabled,
            knowledgeSelectionMode,
            knowledgeSourceIdList,
            knowledgeMaxSearchResultCount: knowledgeMaxSearchResultText.trim()
                ? Number(knowledgeMaxSearchResultText.trim())
                : null,
            knowledgeMaxNoteCharacterCount: knowledgeMaxNoteCharacterText.trim()
                ? Number(knowledgeMaxNoteCharacterText.trim())
                : null,
        };

        if (provider.type === "gitlab" || provider.type === "forgejo") {
            body.gitProviderAccessId = provider.accessId;
            if (!editRepositoryId) {
                // new repository
                if (provider.type === "gitlab" && webhookTokenType === "signing") {
                    (body as RepositoryCreateInput).webhookSigningToken = webhookSigningToken.trim();
                } else {
                    (body as RepositoryCreateInput).webhookSecret = webhookSecret?.trim();
                }
                body.gitProviderRepositoryId = Number(selectedRepositoryId);
            } else if (config.repositoryId !== Number(selectedRepositoryId)) {
                // update repository
                body.gitProviderRepositoryId = Number(selectedRepositoryId);
            }
        } else if (provider.type === "github") {
            body.githubInstallationId = provider.githubInstallationId;
            body.githubRepositoryId = Number(selectedRepositoryId);
        }

        let confirmMessage = editRepositoryId ? "Save changes to this repository?" : "Create this repository?";
        if (prMinAccessLevel === "0" || issueMinAccessLevel === "0") {
            confirmMessage += " Minimum access is Anyone. Anyone can trigger the bot and that can increase model cost.";
        }
        const confirm = await openConfirm(confirmMessage);
        if (!confirm) return;

        try {
            await onSubmit(body);
        } catch (error) {
            await openAlert(error instanceof Error ? error.message : "Failed to submit repository");
            return;
        }
    }

    const capitalizeFirstLetter = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
</script>

<form onsubmit={handleSubmit} class="space-y-8">
    <Card spaceY>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-center gap-2">
                <GitProviderIcon provider={provider.type} boxed />
                <div class="min-w-0 flex-1">
                    {#if provider.type === "gitlab" || provider.type === "forgejo"}
                        <FieldTitle>{provider.label}</FieldTitle>
                        <Description class="truncate">{provider.baseUrl}</Description>
                    {:else if provider.type === "github"}
                        <FieldTitle>{provider.label}</FieldTitle>
                        <Description>{capitalizeFirstLetter(provider.type)}</Description>
                    {/if}
                </div>
            </div>
            <div class="flex min-w-0 items-center justify-between gap-2">
                <p class="truncate text-sm text-foreground">
                    {path ?? "—"}
                </p>
            </div>
        </div>

        {#if editRepositoryId}
            <RepositoryPicker
                label="Repository"
                description={isLoadingRepositoryList
                    ? "Loading repository list..."
                    : "Select a repository from the list"}
                bind:value={selectedRepositoryId}
                loading={isLoadingRepositoryList}
                placeholder={repositoryList.length === 0 ? "No repositories available" : "Select a repository"}
                {repositoryList}
                allowConnectedId={config.repositoryId ?? undefined} />
        {/if}
        {#if provider.type === "gitlab" && !editRepositoryId}
            <FormField label="Webhook token type" linkLabelToControl={false}>
                {#snippet children({ id })}
                    <div {id} class="mt-4 ml-1 flex flex-wrap gap-x-8 gap-y-3" role="radiogroup">
                        <Radio name="{id}-token" bind:group={webhookTokenType} value="secret" label="Secret token" />
                        <Radio name="{id}-token" bind:group={webhookTokenType} value="signing" label="Signing token" />
                    </div>
                {/snippet}
            </FormField>
            {#if webhookTokenType === "signing"}
                <FormField
                    label="Signing token"
                    description="Paste the signing token generated in your GitLab webhook settings">
                    {#snippet children({ id })}
                        <InputText {id} password placeholder="whsec_..." bind:value={webhookSigningToken} required />
                    {/snippet}
                </FormField>
            {:else}
                <FormField
                    label="Webhook secret"
                    description="Must match the Secret Token in your GitLab webhook settings">
                    {#snippet children({ id })}
                        <InputText {id} password placeholder="secret" bind:value={webhookSecret} required />
                    {/snippet}
                </FormField>
            {/if}
        {:else if provider.type === "forgejo" && !editRepositoryId}
            <!-- forgejo -->
            <FormField
                label="Webhook secret"
                description="Must match the Secret Token in your GitLab or Forgejo webhook settings">
                {#snippet children({ id })}
                    <InputText {id} password placeholder="secret" bind:value={webhookSecret} required />
                {/snippet}
            </FormField>
        {/if}
        <FormField
            label="Webhook URL"
            description="You MUST configure webhook in your {provider.type === 'gitlab'
                ? 'GitLab'
                : 'Forgejo'} settings.">
            {#snippet children({ id })}
                <InputText
                    {id}
                    disabled
                    class="font-mono"
                    placeholder={`<your-ip-or-url-7902>/webhook/${provider.type}`} />
            {/snippet}
        </FormField>
        <div>
            {#if editRepositoryId}
                <div>
                    {#if provider.type === "gitlab"}
                        <div class="flex flex-wrap justify-end">
                            <Button
                                text
                                onclick={() => (webhookSigningTokenModalOpen = true)}
                                type="button"
                                class="w-auto text-xs">
                                Update Signing Token
                            </Button>
                        </div>
                    {/if}
                    <div class="flex flex-wrap justify-end">
                        <Button
                            text
                            onclick={() => (webhookSecretModalOpen = true)}
                            type="button"
                            class="w-auto text-xs">
                            Update Webhook Secret
                        </Button>
                    </div>
                </div>
            {/if}
            {#if webhookSettingUrl}
                <div class="flex flex-wrap justify-end">
                    <Button
                        text
                        href={webhookSettingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="w-auto text-xs">
                        Open webhook settings in {provider.type === "gitlab" ? "GitLab" : "Forgejo"}
                    </Button>
                </div>
            {/if}
        </div>
    </Card>
    <Card title="Review Agent" spaceY>
        <FormField label="Description" description="Optional note for your team (not shown on the Git host)">
            {#snippet children({ id })}
                <InputText {id} placeholder="e.g. Backend API" bind:value={description} />
            {/snippet}
        </FormField>
        <div>
            <Select
                label="Model Provider"
                description="LLM connection for this repository"
                bind:value={selectedModelProviderId}
                placeholder="Select a model provider"
                options={modelProviderSelectOptionList} />
        </div>
        <div>
            <FormField
                label="Model"
                description="Model ID sent to the API. Click to type or choose from the provider list.">
                {#snippet children({ id })}
                    <button
                        type="button"
                        {id}
                        disabled={!selectedModelProviderId}
                        onclick={openModelModal}
                        class="{selectClass} text-left {selectedModelProviderId ? 'cursor-pointer' : ''} {modelName
                            ? 'text-foreground'
                            : 'text-muted-foreground'}">
                        {modelName || "anthropic/claude-sonnet-4.6"}
                    </button>
                {/snippet}
            </FormField>
        </div>
        <div>
            <Select
                label="Reasoning effort"
                description="Chosen value is sent to the model API. (Default sends empty)"
                bind:value={reasoningEffort}
                options={reasoningEffortSelectOptionList} />
        </div>
        <div>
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
        <div class="flex items-center justify-between gap-2">
            <div class="ml-1">
                <FieldTitle>Auto retry</FieldTitle>
                <Description class="mb-0">Automatically retry failed agent tasks</Description>
            </div>
            <ToggleSwitch label="Auto retry" bind:checked={autoRetry} />
        </div>
        {#if autoRetry}
            <FormField
                label="Max retry times"
                description="Number of additional attempts after the first failure (1 to 3)">
                {#snippet children({ id })}
                    <input
                        {id}
                        type="number"
                        min="1"
                        max="3"
                        step="1"
                        required
                        bind:value={maxRetryCount}
                        class="h-10 w-full rounded-lg bg-input-background px-4 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring" />
                {/snippet}
            </FormField>
        {/if}
        <FormField
            label="Custom prompt"
            description="Applied to pull request reviews and to replies on pull requests and issues. Not applied to the initial comment on new issues. The instance custom prompt from Settings is added before this prompt. Repository instructions take precedence when they conflict.">
            {#snippet children({ id })}
                <textarea
                    {id}
                    bind:value={userPrompt}
                    maxlength={USER_PROMPT_MAX_LENGTH}
                    placeholder="Ignore the lack of test coverage."
                    rows={4}
                    class="w-full resize-y rounded-lg bg-input-background px-4 py-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
                </textarea>
                <p class="mt-1 text-right text-xs text-muted-foreground">
                    {userPromptLength}/{USER_PROMPT_MAX_LENGTH}
                </p>
            {/snippet}
        </FormField>
    </Card>

    <Card spaceY>
        <div class="flex items-center justify-between gap-2">
            <div>
                <h3 class="text-base font-medium text-foreground">Pull request</h3>
                <Description class="mb-0">Turns every pull request feature on or off</Description>
            </div>
            <ToggleSwitch bind:checked={prEnabled} />
        </div>
        <div class="space-y-10" class:opacity-40={!prEnabled} inert={!prEnabled}>
            <div class="space-y-6">
                <p class={sectionTitleClass}>Review</p>
                <div class="ml-3 space-y-8 border-l border-border pl-3">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <FieldTitle>Auto Review</FieldTitle>
                            <Description class="mb-0">
                                {reviewPushOptionList.find((o) => o.value === prReviewOnPush)?.description}
                            </Description>
                        </div>
                        <div class="inline-flex rounded-lg border border-border bg-card p-0.5" role="group">
                            {#each reviewPushOptionList as o (o.value)}
                                <button
                                    type="button"
                                    class="cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors {prReviewOnPush ===
                                    o.value
                                        ? 'bg-primary text-primary-foreground'
                                        : 'text-muted-foreground hover:text-foreground'}"
                                    aria-pressed={prReviewOnPush === o.value}
                                    onclick={() => (prReviewOnPush = o.value)}>
                                    {o.label}
                                </button>
                            {/each}
                        </div>
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <div>
                            <FieldTitle>Review on trigger word</FieldTitle>
                            <Description class="mb-0">
                                Comment <code class="rounded bg-muted px-1 py-0.5 text-xs">
                                    @{botUsername ?? "<bot>"} review
                                </code>
                                on a pull request to start a review
                                {#if provider.type === "gitlab"}
                                    <br />
                                    Typing @Signet also finds the bot in GitLab autocomplete
                                {/if}
                            </Description>
                        </div>
                        <ToggleSwitch bind:checked={prReviewOnTrigger} />
                    </div>
                    {#if provider.type !== "github"}
                        <div class="flex items-center justify-between gap-2">
                            <div>
                                <FieldTitle>Review when requested as reviewer</FieldTitle>
                                <Description class="mb-0">
                                    Start a review when the bot is requested as a reviewer on a pull request
                                </Description>
                            </div>
                            <ToggleSwitch bind:checked={prReviewOnReviewer} />
                        </div>
                    {/if}
                    {#if reviewOff}
                        <p class="text-sm text-warning">
                            {provider.type === "github"
                                ? "Reviews will never run with both options off"
                                : "Reviews will never run with all review triggers off"}
                        </p>
                    {/if}
                    <div
                        class="flex items-center justify-between gap-2"
                        class:opacity-40={prEnabled && reviewOff}
                        inert={reviewOff}>
                        <FieldTitle>Inline review</FieldTitle>
                        <ToggleSwitch bind:checked={prInlineReview} />
                    </div>
                </div>
            </div>

            <div class="space-y-6">
                <div class="flex items-center justify-between gap-2">
                    <p class={sectionTitleClass}>Reply</p>
                    <ToggleSwitch bind:checked={prReplyEnabled} />
                </div>
                <div
                    class="ml-3 flex items-center justify-between gap-2 border-l border-border pl-3"
                    class:opacity-40={prEnabled && !prReplyEnabled}
                    inert={!prReplyEnabled}>
                    <div>
                        <FieldTitle>Mentioned only</FieldTitle>
                        <Description class="mb-0">
                            Reply only when someone at or above minimum access @mentions the bot
                        </Description>
                    </div>
                    <ToggleSwitch bind:checked={prMentionOnly} />
                </div>
            </div>

            <div class="space-y-6">
                <p class={sectionTitleClass}>Permission</p>
                <div class="ml-3 border-l border-border pl-3">
                    <Select
                        label="Minimum access"
                        description="Lowest repository role that can trigger pull request review and reply"
                        upper
                        bind:value={prMinAccessLevel}
                        options={visibleAccessLevelOptionList} />
                </div>
            </div>

            <details class="group">
                <summary class="{sectionTitleClass} cursor-pointer list-none">
                    <span class="inline-block transition-transform group-open:rotate-90">›</span>
                    Advanced
                </summary>
                <div class="mt-6 space-y-8" class:opacity-40={prEnabled && reviewOff} inert={reviewOff}>
                    <!-- Skip opacity when reviewOff already dims the whole section -->
                    <div
                        class="flex items-center justify-between gap-2"
                        class:opacity-40={prEnabled && prReviewOnPush === "off" && !reviewOff}
                        inert={prReviewOnPush === "off"}>
                        <div>
                            <FieldTitle class="ml-1">Ignore draft pull requests</FieldTitle>
                            <Description class="mb-0 ml-1">
                                Pushes to a draft pull request do not start an auto review
                            </Description>
                        </div>
                        <ToggleSwitch bind:checked={prIgnoreDraft} />
                    </div>
                    <Select
                        label="When a pull request is merged or closed"
                        description="What happens to a review that is still running"
                        upper
                        bind:value={prReviewOnClose}
                        options={reviewOnCloseOptionList} />
                    <div class="flex items-center justify-between gap-2">
                        <div>
                            <FieldTitle class="ml-1">Skip review for light changes</FieldTitle>
                            <Description class="mb-0 ml-1">For docs, tests, or small changes</Description>
                        </div>
                        <ToggleSwitch bind:checked={prTriageEnabled} />
                    </div>
                    <FormField
                        label="Allowed target branches"
                        description="Comma separated branch names. Leave empty to review every target branch"
                        upper>
                        {#snippet children({ id })}
                            <InputText {id} bind:value={allowedTargetBranchText} placeholder="main, dev" />
                        {/snippet}
                    </FormField>
                </div>
            </details>
        </div>
    </Card>
    <Card spaceY>
        <div class="flex items-center justify-between gap-2">
            <h3 class="text-base font-medium text-foreground">Issue</h3>
            <ToggleSwitch bind:checked={issueEnabled} />
        </div>
        <div class="space-y-10" class:opacity-40={!issueEnabled} inert={!issueEnabled}>
            <div class="space-y-6">
                <p class={sectionTitleClass}>Open</p>
                <div class="ml-3 space-y-8 border-l border-border pl-3">
                    <div class="flex items-center justify-between gap-2">
                        <FieldTitle>Comment when issue opens</FieldTitle>
                        <ToggleSwitch bind:checked={issueCommentOnOpenEnabled} />
                    </div>
                    <div class="flex items-center justify-between gap-2">
                        <div>
                            <FieldTitle>Set labels when issue opens</FieldTitle>
                            <Description class="mb-0">
                                When on, the agent sets labels automatically when an issue opens
                            </Description>
                        </div>
                        <ToggleSwitch bind:checked={issueLabelOnOpenEnabled} />
                    </div>
                </div>
            </div>

            <div class="space-y-6">
                <p class={sectionTitleClass}>Reply</p>
                <div class="ml-3 space-y-8 border-l border-border pl-3">
                    <div class="flex items-center justify-between gap-2">
                        <FieldTitle>Reply to comments</FieldTitle>
                        <ToggleSwitch bind:checked={issueReplyEnabled} />
                    </div>
                    <div
                        class="flex items-center justify-between gap-2"
                        class:opacity-40={issueEnabled && !issueReplyEnabled}
                        inert={!issueReplyEnabled}>
                        <div>
                            <FieldTitle>Mentioned only</FieldTitle>
                            <Description class="mb-0">
                                Reply only when someone at or above minimum access @mentions the bot
                            </Description>
                        </div>
                        <ToggleSwitch bind:checked={issueMentionOnly} />
                    </div>
                </div>
            </div>

            <div class="space-y-6">
                <p class={sectionTitleClass}>Permission</p>
                <div class="ml-3 border-l border-border pl-3">
                    <Select
                        label="Minimum access"
                        description="Lowest repository role that can trigger issue comments and replies"
                        upper
                        bind:value={issueMinAccessLevel}
                        options={visibleAccessLevelOptionList} />
                </div>
            </div>
        </div>
    </Card>

    <Card spaceY>
        <div class="flex items-center justify-between gap-2">
            <div>
                <h3 class="text-base font-medium text-foreground">Knowledge Context</h3>
                <Description class="mb-0">
                    Allow review agents to search indexed Obsidian/Wiki notes and cross project docs
                </Description>
            </div>
            <ToggleSwitch bind:checked={knowledgeEnabled} />
        </div>
        <div class="space-y-6" class:opacity-40={!knowledgeEnabled} inert={!knowledgeEnabled}>
            <div class="grid gap-3 sm:grid-cols-2">
                <div class="rounded-lg border border-border p-3">
                    <Radio
                        name="knowledgeSelectionMode"
                        value="global_default"
                        bind:group={knowledgeSelectionMode}
                        label="Global defaults" />
                    <Description class="mt-1 mb-0 pl-7">
                        Use all enabled knowledge sources marked as global default
                    </Description>
                </div>
                <div class="rounded-lg border border-border p-3">
                    <Radio
                        name="knowledgeSelectionMode"
                        value="selected"
                        bind:group={knowledgeSelectionMode}
                        label="Selected sources" />
                    <Description class="mt-1 mb-0 pl-7">
                        Choose the exact sources this repository can consult
                    </Description>
                </div>
            </div>

            {#if knowledgeSelectionMode === "selected"}
                {#if knowledgeSourceList.length === 0}
                    <Description class="mb-0">
                        No knowledge sources configured yet. Add one under Knowledge in the sidebar.
                    </Description>
                {:else}
                    <div class="space-y-2 rounded-lg border border-border p-3">
                        {#each knowledgeSourceList as source (source.id)}
                            <label class="flex cursor-pointer items-start gap-2.5 text-sm">
                                <input
                                    type="checkbox"
                                    class="mt-0.5 size-4 rounded border-border accent-primary"
                                    checked={knowledgeSourceIdList.includes(source.id)}
                                    onchange={() => toggleKnowledgeSource(source.id)} />
                                <span class="min-w-0 flex-1">
                                    <span class="font-medium text-foreground">{source.name}</span>
                                    <span class="ml-1 text-xs text-muted-foreground">
                                        {#if source.sourceType === "external_rag"}
                                            (external rag)
                                        {:else}
                                            ({source.sourceType === "git_repository" ? "git" : "local"} · {source.noteCount} notes)
                                        {/if}
                                    </span>
                                </span>
                            </label>
                        {/each}
                    </div>
                {/if}
            {/if}

            <div class="grid gap-4 sm:grid-cols-2">
                <FormField label="Max search results override" description="Leave empty to use each source default">
                    {#snippet children({ id })}
                        <InputText
                            {id}
                            numeric
                            bind:value={knowledgeMaxSearchResultText}
                            placeholder="Source default" />
                    {/snippet}
                </FormField>
                <FormField label="Max note characters override" description="Leave empty to use each source default">
                    {#snippet children({ id })}
                        <InputText
                            {id}
                            numeric
                            bind:value={knowledgeMaxNoteCharacterText}
                            placeholder="Source default" />
                    {/snippet}
                </FormField>
            </div>
        </div>
    </Card>

    <div class="flex justify-between gap-3 pt-2">
        <div class="flex gap-3">
            <Button primary type="submit">{editRepositoryId ? "Save" : "Create"}</Button>
            {#if onBack}
                <Button text type="button" onclick={onBack}>Back</Button>
            {/if}
        </div>
        <div>
            {#if editRepositoryId && onDelete}
                <Button text type="button" onclick={() => onDelete(editRepositoryId)}>Remove Repository</Button>
            {:else}
                <Button text onclick={onCancel} type="button">Cancel</Button>
            {/if}
        </div>
    </div>
</form>

{#if editRepositoryId && (provider.type === "gitlab" || provider.type === "forgejo")}
    <Modal bind:open={webhookSecretModalOpen}>
        <PatchSecret
            label="Update Webhook Secret"
            placeholder="secret"
            patchEndpoint={`/repository/${editRepositoryId}/webhook-secret`}
            onSuccess={() => (webhookSecretModalOpen = false)} />
    </Modal>
{/if}

{#if editRepositoryId && provider.type === "gitlab"}
    <Modal bind:open={webhookSigningTokenModalOpen}>
        <PatchSecret
            label="Update Signing Token"
            description="Paste the signing token generated in your GitLab webhook settings"
            placeholder="whsec_..."
            patchEndpoint={`/repository/${editRepositoryId}/webhook-signing-token`}
            onSuccess={() => (webhookSigningTokenModalOpen = false)} />
    </Modal>
{/if}

<Modal bind:open={modelListModalOpen} class="max-w-lg">
    <div class="space-y-4">
        <FieldTitle>Select model</FieldTitle>
        <Description>Type to filter the list, or enter a custom model ID.</Description>
        <InputText
            placeholder="anthropic/claude-sonnet-4.6"
            bind:value={modelNameDraft}
            onkeydown={(e) => {
                if (e.key === "Enter") {
                    e.preventDefault();
                    confirmModelSelection();
                }
            }} />
        {#if isLoadingModels}
            <Description>Loading models...</Description>
        {:else if availableModels.length > 0}
            <div class="h-72 overflow-y-auto rounded-lg border border-border p-1">
                {#if filteredAvailableModels.length === 0}
                    <div class="flex h-full items-center justify-center px-3">
                        <Description class="text-center">
                            No matching models. Confirm to use your custom model ID.
                        </Description>
                    </div>
                {:else}
                    <ul class="space-y-1">
                        {#each filteredAvailableModels as m (m.id)}
                            <li>
                                <button
                                    type="button"
                                    class="w-full cursor-pointer rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-accent {modelNameDraft ===
                                    m.id
                                        ? 'bg-primary/10 text-foreground'
                                        : 'text-foreground'}"
                                    onclick={() => selectModelFromList(m.id)}>
                                    {m.id}
                                </button>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </div>
        {:else}
            <Description>{modelListError || "No models were returned by this provider."}</Description>
        {/if}
        <div class="flex justify-end gap-3 pt-1">
            <Button text type="button" onclick={() => (modelListModalOpen = false)}>Cancel</Button>
            <Button primary type="button" onclick={confirmModelSelection}>Confirm</Button>
        </div>
    </div>
</Modal>
