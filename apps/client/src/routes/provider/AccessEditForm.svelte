<script lang="ts">
    import Button from "$lib/components/atom/Button.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import InputCombobox from "$lib/components/atom/InputCombobox.svelte";
    import { repositoryLanguageList } from "$lib/repositoryLanguageList";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import Radio from "$lib/components/atom/Radio.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import fetchApi from "$lib/utils";
    import { openAlert } from "$lib/store/modal";
    import { goto } from "$app/navigation";
    import { isValidMaxRetries } from "@proval/types";
    import type {
        AccessResponse,
        AccessUpdateInput,
        ModelProviderModelListResponse,
        ModelProviderResponse,
        PrReviewOnClose,
        PrReviewOnPush,
    } from "@proval/types";

    const {
        item,
        modelList,
    }: {
        item: AccessResponse;
        modelList: ModelProviderResponse[];
    } = $props();

    const webhookPath = $derived(item.provider === "gitlab" ? "/webhook/gitlab" : "/webhook/forgejo");

    let formName = $state("");
    let formBaseUrl = $state("");
    let autoCreateEnabled = $state(false);
    let webhookSecret = $state("");
    let webhookSigningToken = $state("");
    let webhookTokenType = $state<"secret" | "signing">("secret");
    let selectedModelProviderId = $state("");
    let modelName = $state("");
    let language = $state("");

    let autoRetry = $state(false);
    let maxRetryCount = $state<number | undefined>(1);
    let prEnabled = $state(true);
    let prMinAccessLevel = $state("0");
    let prInlineReview = $state(true);
    let prReviewOnPush = $state<PrReviewOnPush>("on_every_push");
    let prReviewOnTrigger = $state(true);
    let prReviewOnReviewer = $state(false);
    const reviewOff = $derived(prReviewOnPush === "off" && !prReviewOnTrigger && !prReviewOnReviewer);
    let prReviewOnClose = $state<PrReviewOnClose>("continue");
    let prIgnoreDraft = $state(true);
    let prReplyEnabled = $state(true);
    let prMentionOnly = $state(false);

    let issueEnabled = $state(true);
    let issueMinAccessLevel = $state("0");
    let issueCommentOnOpenEnabled = $state(true);
    let issueLabelOnOpenEnabled = $state(true);
    let issueReplyEnabled = $state(true);
    let issueMentionOnly = $state(false);
    let knowledgeEnabled = $state(true);

    let modelPickerOpen = $state(false);
    let modelNameDraft = $state("");
    let availableModels = $state<{ id: string }[]>([]);
    let isLoadingModels = $state(false);
    let isSaving = $state(false);

    const accessLevelOptionList = [
        { value: "0", label: "Anyone", description: "Anyone who can see this repository can trigger the bot." },
        { value: "1", label: "Reader", description: "People who can read the repository, and everyone above." },
        {
            value: "2",
            label: "Reviewer",
            description: "People who can manage issues and pull requests without write access, and everyone above.",
            hideOnForgejo: true,
        },
        { value: "3", label: "Developer", description: "People who can push code, and everyone above." },
        {
            value: "4",
            label: "Maintainer",
            description: "People who can manage repository settings, and everyone above.",
        },
        { value: "5", label: "Owner", description: "Owners and admins only." },
    ];

    const visibleAccessLevelOptionList = $derived(
        accessLevelOptionList.filter((option) => item.provider !== "forgejo" || !option.hideOnForgejo),
    );

    const sectionTitleClass = "ml-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase";

    const reviewPushOptionList: { value: PrReviewOnPush; label: string; description: string }[] = [
        { value: "off", label: "Off", description: "Never start a review on push" },
        {
            value: "on_first_push",
            label: "First push",
            description: "Review only the first push",
        },
        { value: "on_every_push", label: "Every push", description: "Review every new push" },
    ];

    const reviewOnCloseOptionList: { value: PrReviewOnClose; label: string; description: string }[] = [
        { value: "continue", label: "Continue", description: "Finish and post the review" },
        {
            value: "continue_if_started",
            label: "Continue if already started",
            description:
                "If a review has started, finish every review for that pull request. Otherwise cancel reviews that are still waiting.",
        },
        { value: "cancel", label: "Cancel", description: "Cancel the review" },
    ];

    const modelProviderSelectOptionList = $derived(
        modelList.map((mp) => ({
            value: mp.id.toString(),
            label: mp.label,
        })),
    );

    const selectClass =
        "h-10 w-full rounded-lg bg-input-background px-4 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50";

    const canSubmit = $derived.by(() => {
        if (!formName.trim() || !formBaseUrl.trim()) {
            return false;
        }
        if (!autoCreateEnabled) {
            return true;
        }
        if (autoRetry && !isValidMaxRetries(maxRetryCount)) {
            return false;
        }
        const useSigningToken = item.provider === "gitlab" && webhookTokenType === "signing";
        const hasCredential = useSigningToken
            ? webhookSigningToken.trim().length > 0 ||
              item.hasDefaultWebhookSigningToken ||
              item.hasDefaultWebhookSecret
            : webhookSecret.trim().length > 0 ||
              item.hasDefaultWebhookSecret ||
              (item.provider === "gitlab" && item.hasDefaultWebhookSigningToken);
        return hasCredential && selectedModelProviderId !== "" && modelName.trim() !== "";
    });

    $effect(() => {
        if (!autoCreateEnabled) {
            modelPickerOpen = false;
        }
    });

    $effect(() => {
        formName = item.name;
        formBaseUrl = item.baseUrl;
        autoCreateEnabled = item.autoCreateEnabled;
        webhookSecret = "";
        webhookSigningToken = "";
        webhookTokenType =
            item.provider === "gitlab" && item.hasDefaultWebhookSigningToken && !item.hasDefaultWebhookSecret
                ? "signing"
                : "secret";
        selectedModelProviderId = item.defaultModelProviderId != null ? String(item.defaultModelProviderId) : "";
        modelName = item.defaultModelName ?? "";
        language = item.defaultLanguage ?? "";
        autoRetry = item.defaultAutoRetry;
        maxRetryCount = item.defaultMaxRetries;
        prEnabled = item.defaultPrEnabled ?? true;
        prMinAccessLevel = String(item.defaultPrMinAccessLevel ?? 0);
        prInlineReview = item.defaultPrInlineReview ?? true;
        prReviewOnPush = item.defaultPrReviewOnPush ?? "on_every_push";
        prReviewOnTrigger = item.defaultPrReviewOnTrigger ?? true;
        prReviewOnReviewer = item.defaultPrReviewOnReviewer;
        prReviewOnClose = item.defaultPrReviewOnClose ?? "continue";
        prIgnoreDraft = item.defaultPrIgnoreDraft ?? true;
        prReplyEnabled = item.defaultPrReplyEnabled ?? true;
        prMentionOnly = item.defaultPrMentionOnly ?? false;
        issueEnabled = item.defaultIssueEnabled ?? true;
        issueMinAccessLevel = String(item.defaultIssueMinAccessLevel ?? 0);
        issueCommentOnOpenEnabled = item.defaultIssueCommentOnOpenEnabled ?? true;
        issueLabelOnOpenEnabled = item.defaultIssueLabelOnOpenEnabled ?? true;
        issueReplyEnabled = item.defaultIssueReplyEnabled ?? true;
        issueMentionOnly = item.defaultIssueMentionOnly ?? false;
        knowledgeEnabled = item.defaultKnowledgeEnabled ?? true;
    });

    async function loadModelList() {
        const id = selectedModelProviderId;
        if (!id) {
            return;
        }
        isLoadingModels = true;
        try {
            const res = await fetchApi(`/model-provider/${id}/model`);
            availableModels = res.ok ? ((await res.json()) as ModelProviderModelListResponse).models : [];
        } catch {
            availableModels = [];
        } finally {
            isLoadingModels = false;
        }
    }

    async function toggleModelPicker() {
        if (!selectedModelProviderId) {
            return;
        }
        modelPickerOpen = !modelPickerOpen;
        if (modelPickerOpen) {
            modelNameDraft = modelName;
            await loadModelList();
        }
    }

    function selectModelFromList(id: string) {
        modelName = id;
        modelPickerOpen = false;
    }

    const filteredAvailableModels = $derived.by(() => {
        const query = modelNameDraft.trim().toLowerCase();
        if (!query) {
            return availableModels;
        }
        return availableModels.filter((m) => m.id.toLowerCase().includes(query));
    });

    async function handleSave() {
        if (!canSubmit) {
            return;
        }
        isSaving = true;
        try {
            const body: AccessUpdateInput = {
                name: formName.trim(),
                baseUrl: formBaseUrl.trim(),
                autoCreateEnabled,
            };
            if (autoCreateEnabled) {
                if (item.provider === "gitlab" && webhookTokenType === "signing") {
                    const token = webhookSigningToken.trim();
                    if (token) body.defaultWebhookSigningToken = token;
                } else {
                    const secretTrimmed = webhookSecret.trim();
                    if (secretTrimmed) body.defaultWebhookSecret = secretTrimmed;
                }
                body.defaultModelProviderId = Number(selectedModelProviderId);
                body.defaultModelName = modelName.trim();
                body.defaultLanguage = language.trim();
                body.defaultAutoRetry = autoRetry;
                body.defaultMaxRetries = isValidMaxRetries(maxRetryCount) ? maxRetryCount : item.defaultMaxRetries;
                body.defaultPrEnabled = prEnabled;
                body.defaultPrMinAccessLevel = Number(prMinAccessLevel);
                body.defaultPrInlineReview = prInlineReview;
                body.defaultPrReviewOnPush = prReviewOnPush;
                body.defaultPrReviewOnTrigger = prReviewOnTrigger;
                body.defaultPrReviewOnReviewer = prReviewOnReviewer;
                body.defaultPrReviewOnClose = prReviewOnClose;
                body.defaultPrIgnoreDraft = prIgnoreDraft;
                body.defaultPrReplyEnabled = prReplyEnabled;
                body.defaultPrMentionOnly = prMentionOnly;
                body.defaultIssueEnabled = issueEnabled;
                body.defaultIssueMinAccessLevel = Number(issueMinAccessLevel);
                body.defaultIssueCommentOnOpenEnabled = issueCommentOnOpenEnabled;
                body.defaultIssueLabelOnOpenEnabled = issueLabelOnOpenEnabled;
                body.defaultIssueReplyEnabled = issueReplyEnabled;
                body.defaultIssueMentionOnly = issueMentionOnly;
                body.defaultKnowledgeEnabled = knowledgeEnabled;
            }
            const res = await fetchApi(`/access/${item.id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            if (!res.ok) {
                const errorBody = await res.json().catch(() => ({}));
                await openAlert(errorBody.error || "Failed to save connection");
                return;
            }
            await goto("/provider");
        } catch {
            await openAlert("Failed to save connection");
        } finally {
            isSaving = false;
        }
    }
</script>

<div class="space-y-6">
    <Card title="Connection" spaceY>
        <FormField label="Name" description="A friendly label for this connection">
            {#snippet children({ id })}
                <InputText {id} bind:value={formName} />
            {/snippet}
        </FormField>
        <FormField
            label="Base URL"
            description={item.provider === "gitlab"
                ? "Root URL of your GitLab instance"
                : "Root URL of your Forgejo instance"}>
            {#snippet children({ id })}
                <InputText {id} bind:value={formBaseUrl} />
            {/snippet}
        </FormField>
    </Card>

    <div class="flex items-center justify-between gap-3">
        <h3 class="text-lg font-semibold tracking-tight text-foreground">Automatic repository registration</h3>
        <ToggleSwitch bind:checked={autoCreateEnabled} />
    </div>

    {#if autoCreateEnabled}
        <Description>
            {item.provider === "gitlab"
                ? "Configure this webhook URL and a matching secret or signing token. Proval registers the project on the first merge request, issue, or comment when this connection token can access the project."
                : "Share this webhook URL and secret. Proval registers the repository on the first pull request, issue, or comment when the webhook is set and this connection token can access the repository."}
        </Description>
        <p class="font-mono text-xs text-secondary-foreground">
            http://&lt;your-server&gt;:7901{webhookPath}
        </p>

        <div class="space-y-6">
            <Card title="Default Config" spaceY>
                {#if item.provider === "gitlab"}
                    <FormField label="Webhook token type" linkLabelToControl={false}>
                        {#snippet children({ id })}
                            <div {id} class="mt-2 ml-1 flex flex-wrap gap-x-8 gap-y-3" role="radiogroup">
                                <Radio
                                    name="{id}-token"
                                    bind:group={webhookTokenType}
                                    value="secret"
                                    label="Secret token" />
                                <Radio
                                    name="{id}-token"
                                    bind:group={webhookTokenType}
                                    value="signing"
                                    label="Signing token" />
                            </div>
                        {/snippet}
                    </FormField>
                {/if}
                {#if item.provider === "gitlab" && webhookTokenType === "signing"}
                    <FormField
                        label="Signing token"
                        description="Paste the signing token generated in GitLab for the webhook used to register projects. Leave blank to keep the saved token.">
                        {#snippet children({ id })}
                            <InputText
                                {id}
                                password
                                placeholder={item.hasDefaultWebhookSigningToken
                                    ? "Leave blank to keep current token"
                                    : "whsec_..."}
                                bind:value={webhookSigningToken} />
                        {/snippet}
                    </FormField>
                {:else}
                    <FormField
                        label="Webhook secret"
                        description="Must match the secret in each project webhook. Leave blank to keep the saved secret.">
                        {#snippet children({ id })}
                            <InputText
                                {id}
                                password
                                placeholder={item.hasDefaultWebhookSecret
                                    ? "Leave blank to keep current secret"
                                    : "secret"}
                                bind:value={webhookSecret} />
                        {/snippet}
                    </FormField>
                {/if}
                <Select
                    label="Model Provider"
                    description="LLM connection for auto registered repositories"
                    bind:value={selectedModelProviderId}
                    placeholder="Select a model provider"
                    options={modelProviderSelectOptionList} />
                <FormField label="Model" description="Model ID sent to the API">
                    {#snippet children({ id })}
                        <button
                            type="button"
                            {id}
                            disabled={!selectedModelProviderId}
                            onclick={toggleModelPicker}
                            class="{selectClass} text-left {selectedModelProviderId ? 'cursor-pointer' : ''} {modelName
                                ? 'text-foreground'
                                : 'text-muted-foreground'}">
                            {modelName || "anthropic/claude-sonnet-4.6"}
                        </button>
                    {/snippet}
                </FormField>
                {#if modelPickerOpen}
                    <div class="space-y-3 rounded-lg border border-border p-4">
                        <InputText placeholder="anthropic/claude-sonnet-4.6" bind:value={modelNameDraft} />
                        {#if isLoadingModels}
                            <Description>Loading models...</Description>
                        {:else if filteredAvailableModels.length > 0}
                            <div class="max-h-72 overflow-y-auto rounded-lg border border-border p-1">
                                <ul class="space-y-1">
                                    {#each filteredAvailableModels as model (model.id)}
                                        <li>
                                            <button
                                                type="button"
                                                class="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent"
                                                onclick={() => selectModelFromList(model.id)}>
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
                                            @&lt;bot&gt; review
                                        </code>
                                        on a pull request to start a review
                                        {#if item.provider === "gitlab"}
                                            <br />
                                            Typing @Proval also finds the bot in GitLab autocomplete
                                        {/if}
                                    </Description>
                                </div>
                                <ToggleSwitch bind:checked={prReviewOnTrigger} />
                            </div>
                            <div class="flex items-center justify-between gap-2">
                                <div>
                                    <FieldTitle>Review when requested as reviewer</FieldTitle>
                                    <Description class="mb-0">
                                        Start a review when the bot is requested as a reviewer on a pull request
                                    </Description>
                                </div>
                                <ToggleSwitch bind:checked={prReviewOnReviewer} />
                            </div>
                            {#if reviewOff}
                                <p class="text-sm text-warning">Reviews will never run with all review triggers off</p>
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
                            Default setting for automatically registered repositories
                        </Description>
                    </div>
                    <ToggleSwitch bind:checked={knowledgeEnabled} />
                </div>
            </Card>
        </div>
    {/if}

    <div class="flex justify-between gap-3 pt-2">
        <Button text onclick={() => goto("/provider")} disabled={isSaving}>Cancel</Button>
        <Button primary onclick={handleSave} disabled={isSaving || !canSubmit}>
            {isSaving ? "Saving..." : "Save"}
        </Button>
    </div>
</div>
