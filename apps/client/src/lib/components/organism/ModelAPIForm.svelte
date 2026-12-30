<script lang="ts">
    import InputText from "../atom/InputText.svelte";
    import { goto } from "$app/navigation";
    import fetchApi from "$lib/utils";
    import FormField from "../molecule/FormField.svelte";
    import ToggleButton from "../atom/ToggleButton.svelte";
    import PatchSecret from "../molecule/PatchSecret.svelte";
    import Card from "../layout/Card.svelte";
    import Modal from "../atom/Modal.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import Button from "../atom/Button.svelte";
    import Description from "../atom/Description.svelte";
    import FieldTitle from "../atom/FieldTitle.svelte";
    import { siAnthropic } from "simple-icons";
    import { OpenAiLogoIcon } from "phosphor-svelte";
    import type { SimpleIcon } from "simple-icons";

    import type { LlmApiProvider, ModelProviderResponse } from "@proval/types";

    interface Props {
        mode: "create" | "edit";
        modelProviderId?: number;
        readOnly?: boolean;
        initialData?: Pick<
            ModelProviderResponse,
            | "provider"
            | "label"
            | "baseUrl"
            | "timeoutSecond"
            | "requestConcurrency"
            | "activityConcurrency"
            | "reviewUnitCap"
            | "earlyLimitFiveHourPercent"
            | "earlyLimitWeeklyPercent"
            | "earlyLimitMonthlyPercent"
        >;
    }

    const { mode, modelProviderId, readOnly = false, initialData }: Props = $props();

    let provider = $state<LlmApiProvider>(initialData?.provider ?? "openai");
    let label = $state(initialData?.label ?? "");
    let baseUrl = $state(initialData?.baseUrl ?? "");
    let timeoutSecond = $state(String(initialData?.timeoutSecond ?? 600));
    let requestConcurrency = $state(
        initialData?.requestConcurrency == null ? "" : String(initialData.requestConcurrency),
    );
    let activityConcurrency = $state(
        initialData?.activityConcurrency == null ? "" : String(initialData.activityConcurrency),
    );
    let reviewUnitCap = $state(initialData?.reviewUnitCap == null ? "" : String(initialData.reviewUnitCap));
    let earlyLimitFiveHourPercent = $state(
        initialData?.earlyLimitFiveHourPercent == null ? "" : String(initialData.earlyLimitFiveHourPercent),
    );
    let earlyLimitWeeklyPercent = $state(
        initialData?.earlyLimitWeeklyPercent == null ? "" : String(initialData.earlyLimitWeeklyPercent),
    );
    let earlyLimitMonthlyPercent = $state(
        initialData?.earlyLimitMonthlyPercent == null ? "" : String(initialData.earlyLimitMonthlyPercent),
    );
    let apiKey = $state("");
    let apiKeyModalOpen = $state(false);
    let testModalOpen = $state(false);
    let testModelNameDraft = $state("");
    let testResult = $state<{ success: boolean; message: string } | null>(null);
    let isTestingConnection = $state(false);

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (readOnly) {
            return;
        }
        if (!label) {
            await openAlert("Display Name is required");
            return;
        }
        if (!baseUrl) {
            await openAlert("Base URL is required");
            return;
        }
        if (!provider) {
            await openAlert("API Provider is required");
            return;
        }
        const timeout = Number(timeoutSecond);
        if (!Number.isInteger(timeout) || timeout < 10 || timeout > 7200) {
            await openAlert("Timeout must be between 10 and 7200 seconds");
            return;
        }
        const requestConcurrencyText = requestConcurrency.trim();
        const requestConcurrencyValue = requestConcurrencyText === "" ? null : Number(requestConcurrencyText);
        if (
            requestConcurrencyValue !== null &&
            (!Number.isInteger(requestConcurrencyValue) || requestConcurrencyValue < 1)
        ) {
            await openAlert("Request concurrency must be an integer of at least 1, or empty for no limit");
            return;
        }
        const activityConcurrencyText = activityConcurrency.trim();
        const activityConcurrencyValue = activityConcurrencyText === "" ? null : Number(activityConcurrencyText);
        if (
            activityConcurrencyValue !== null &&
            (!Number.isInteger(activityConcurrencyValue) || activityConcurrencyValue < 1)
        ) {
            await openAlert("Activity concurrency must be an integer of at least 1, or empty for no limit");
            return;
        }
        const reviewUnitCapText = reviewUnitCap.trim();
        const reviewUnitCapValue = reviewUnitCapText === "" ? null : Number(reviewUnitCapText);
        if (reviewUnitCapValue !== null && (!Number.isInteger(reviewUnitCapValue) || reviewUnitCapValue < 1)) {
            await openAlert("Review unit cap must be an integer of at least 1, or empty for no cap");
            return;
        }
        const [earlyLimitFiveHourPercentValue, earlyLimitWeeklyPercentValue, earlyLimitMonthlyPercentValue] = [
            earlyLimitFiveHourPercent,
            earlyLimitWeeklyPercent,
            earlyLimitMonthlyPercent,
        ].map((text) => (text.trim() === "" ? null : Number(text.trim())));
        if (
            [earlyLimitFiveHourPercentValue, earlyLimitWeeklyPercentValue, earlyLimitMonthlyPercentValue].some(
                (value) => value !== null && (!Number.isInteger(value) || value < 1 || value > 100),
            )
        ) {
            await openAlert("Early limit percent must be an integer between 1 and 100, or empty for off");
            return;
        }
        if (mode === "create") {
            if (!apiKey) {
                await openAlert("API Key is required");
                return;
            }

            const confirm = await openConfirm("Create this model provider?");
            if (!confirm) return;

            const body = {
                provider,
                label,
                baseUrl,
                apiKey,
                timeoutSecond: timeout,
                requestConcurrency: requestConcurrencyValue,
                activityConcurrency: activityConcurrencyValue,
                reviewUnitCap: reviewUnitCapValue,
                earlyLimitFiveHourPercent: earlyLimitFiveHourPercentValue,
                earlyLimitWeeklyPercent: earlyLimitWeeklyPercentValue,
                earlyLimitMonthlyPercent: earlyLimitMonthlyPercentValue,
            };

            const res = await fetchApi("/model-provider", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            if (!res.ok) {
                const errBody = (await res.json().catch(() => ({}))) as { error?: string };
                await openAlert(errBody.error ?? "Failed to create model provider");
                return;
            }
        } else {
            const confirm = await openConfirm("Update this model provider?");
            if (!confirm) return;
            const body = {
                provider,
                label,
                baseUrl,
                timeoutSecond: timeout,
                requestConcurrency: requestConcurrencyValue,
                activityConcurrency: activityConcurrencyValue,
                reviewUnitCap: reviewUnitCapValue,
                earlyLimitFiveHourPercent: earlyLimitFiveHourPercentValue,
                earlyLimitWeeklyPercent: earlyLimitWeeklyPercentValue,
                earlyLimitMonthlyPercent: earlyLimitMonthlyPercentValue,
            };

            const res = await fetchApi(`/model-provider/${modelProviderId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            if (!res.ok) {
                const errBody = (await res.json().catch(() => ({}))) as { error?: string };
                await openAlert(errBody.error ?? "Failed to update model provider");
                return;
            }
        }

        goto("/model-provider");
    }

    async function removeModelProvider(id: number) {
        const confirmed = await openConfirm("Are you sure you want to remove this model provider?");
        if (!confirmed) return;
        const res = await fetchApi(`/model-provider/${id}`, {
            method: "DELETE",
        });
        if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { error?: string };
            await openAlert(errBody.error ?? "Failed to remove model provider");
            return;
        }
        await openAlert("Model provider removed successfully");
        goto("/model-provider");
    }

    const apiProviderToggleButtonValueList: {
        label: string;
        description: string;
        value: LlmApiProvider;
        icon?: SimpleIcon;
    }[] = [
        {
            label: "OpenAI",
            description: "Chat Completions API",
            value: "openai",
        },
        {
            label: "OpenAI",
            description: "Responses API",
            value: "openai_responses",
        },
        {
            label: "Anthropic",
            description: "Messages API",
            value: "anthropic",
            icon: siAnthropic,
        },
    ];

    function openTestModal() {
        if (!baseUrl.trim()) {
            void openAlert("Base URL is required to test");
            return;
        }
        if (!apiKey.trim()) {
            void openAlert("API Key is required to test");
            return;
        }
        testResult = null;
        testModalOpen = true;
    }

    async function testConnection() {
        const modelName = testModelNameDraft.trim();
        if (!modelName) return;

        isTestingConnection = true;
        testResult = null;
        try {
            const response = await fetchApi("/model-provider/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    provider,
                    modelName,
                    baseUrl,
                    apiKey,
                    timeoutSecond: Number(timeoutSecond),
                }),
            });
            const body = (await response.json().catch(() => ({}))) as {
                success?: boolean;
                message?: string;
                error?: string;
            };
            if (response.ok) {
                testResult = {
                    success: true,
                    message: body.message ?? "Connection successful",
                };
            } else {
                testResult = {
                    success: false,
                    message: body.message ?? body.error ?? "Connection failed",
                };
            }
        } catch {
            testResult = { success: false, message: "Request failed" };
        } finally {
            isTestingConnection = false;
        }
    }
</script>

{#snippet openAiIcon()}
    <OpenAiLogoIcon class="size-6" aria-hidden="true" />
{/snippet}

<form onsubmit={handleSubmit} class="space-y-8">
    <Card title="Provider" shadow spaceY>
        <FormField label="Display Name" description="A label for this LLM connection">
            {#snippet children({ id })}
                <InputText {id} name="label" placeholder="OpenRouter Production" bind:value={label} disabled={readOnly} />
            {/snippet}
        </FormField>

        <FormField
            label="API Provider"
            description="LLM API provider (e.g. OpenAI compatible, Ollama)"
            linkLabelToControl={false}
            upper>
            {#snippet children({ id: _id })}
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3" id={_id} role="group">
                    {#each apiProviderToggleButtonValueList as toggleButtonValue}
                        <ToggleButton
                            class="aspect-auto h-full min-h-32 w-full sm:aspect-square"
                            label={toggleButtonValue.label}
                            description={toggleButtonValue.description}
                            icon={toggleButtonValue.icon}
                            children={toggleButtonValue.value === "anthropic" ? undefined : openAiIcon}
                            selected={provider === toggleButtonValue.value}
                            disabled={readOnly}
                            onclick={() => (provider = toggleButtonValue.value)} />
                    {/each}
                </div>
            {/snippet}
        </FormField>

        <FormField label="Base URL" description="Server host for the LLM API">
            {#snippet children({ id })}
                <InputText {id} placeholder="https://openrouter.ai/api/v1" bind:value={baseUrl} disabled={readOnly} />
            {/snippet}
        </FormField>

        {#if mode === "create"}
            <FormField label="API Key" description="Required when creating a model provider">
                {#snippet children({ id })}
                    <InputText {id} placeholder="sk-..." bind:value={apiKey} password disabled={readOnly} />
                {/snippet}
            </FormField>
        {/if}

        <FormField
            label="Response Timeout"
            description="Seconds to wait with no data from the model before the request is stopped and retried. Local models send nothing while reading a long prompt, so keep this generous on slow hardware.">
            {#snippet children({ id })}
                <InputText {id} placeholder="600" bind:value={timeoutSecond} disabled={readOnly} />
            {/snippet}
        </FormField>

        {#if mode === "edit" && modelProviderId && !readOnly}
            <div class="flex justify-end pt-2">
                <Button text onclick={() => (apiKeyModalOpen = true)} type="button" class="w-auto text-xs">
                    Update API Key
                </Button>
            </div>
        {/if}
    </Card>

    <Card title="Rate Limit" shadow spaceY>
        <FormField
            label="Request concurrency"
            description="Maximum concurrent model requests for this provider. Empty means no limit.">
            {#snippet children({ id })}
                <InputText
                    {id}
                    placeholder="Leave empty for unlimited"
                    bind:value={requestConcurrency}
                    numeric
                    disabled={readOnly} />
            {/snippet}
        </FormField>

        <FormField
            label="Activity concurrency"
            description="Maximum activities running at once for this provider. Others wait. Empty means no limit.">
            {#snippet children({ id })}
                <InputText
                    {id}
                    placeholder="Leave empty for unlimited"
                    bind:value={activityConcurrency}
                    numeric
                    disabled={readOnly} />
            {/snippet}
        </FormField>

        <FormField
            label="Review unit cap"
            description="Most review units one pull request review may plan. Lower it when a wide change runs out of steps. Empty lets the planner decide.">
            {#snippet children({ id })}
                <InputText
                    {id}
                    placeholder="Leave empty for no cap"
                    bind:value={reviewUnitCap}
                    numeric
                    disabled={readOnly} />
            {/snippet}
        </FormField>
    </Card>

    <Card title="Early Limit" shadow>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormField label="5 Hour">
                {#snippet children({ id })}
                    <InputText {id} placeholder="Off" bind:value={earlyLimitFiveHourPercent} numeric disabled={readOnly} />
                {/snippet}
            </FormField>
            <FormField label="Weekly">
                {#snippet children({ id })}
                    <InputText {id} placeholder="Off" bind:value={earlyLimitWeeklyPercent} numeric disabled={readOnly} />
                {/snippet}
            </FormField>
            <FormField label="Monthly">
                {#snippet children({ id })}
                    <InputText {id} placeholder="Off" bind:value={earlyLimitMonthlyPercent} numeric disabled={readOnly} />
                {/snippet}
            </FormField>
        </div>
        <div class="mt-4">
            <Description>
                Stop starting new pull request reviews when a quota window reaches this percent. Running reviews
                continue. Works with z.ai and OpenCode Go. Empty means off.
            </Description>
        </div>
    </Card>
    <div class="flex flex-wrap justify-between gap-3 pt-2">
        {#if readOnly}
            <p class="self-center text-sm text-muted-foreground">You have read-only access to this model provider.</p>
            <Button secondary onclick={() => goto("/model-provider")} type="button">Back</Button>
        {:else}
            <div class="flex flex-wrap gap-3 text-sm">
                <Button primary type="submit">{mode === "create" ? "Create" : "Save"}</Button>
                {#if mode === "create"}
                    <Button text class="whitespace-nowrap" onclick={openTestModal} type="button">
                        Test Connection
                    </Button>
                {/if}
            </div>
            <div>
                {#if mode === "edit" && modelProviderId}
                    <Button
                        text
                        onclick={() => {
                            removeModelProvider(modelProviderId);
                        }}
                        type="button">
                        Remove
                    </Button>
                {:else if mode === "create"}
                    <Button text onclick={() => goto("/model-provider")} type="button">Cancel</Button>
                {/if}
            </div>
        {/if}
    </div>
</form>

{#if modelProviderId && mode === "edit" && !readOnly}
    <Modal bind:open={apiKeyModalOpen}>
        <PatchSecret
            label="Update API Key"
            placeholder="sk-..."
            patchEndpoint={`/model-provider/${modelProviderId}/api-key`}
            onSuccess={() => (apiKeyModalOpen = false)} />
    </Modal>
{/if}

{#if mode === "create"}
    <Modal bind:open={testModalOpen} class="max-w-lg">
        <div class="space-y-4">
            <FieldTitle>Test connection</FieldTitle>
            <Description>
                Enter a model ID your API accepts. This is only used for the test and is not saved.
            </Description>
            <InputText
                placeholder="anthropic/claude-sonnet-4.6"
                bind:value={testModelNameDraft}
                onkeydown={(e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        if (!isTestingConnection && testModelNameDraft.trim()) {
                            void testConnection();
                        }
                    }
                }} />
            {#if testResult}
                <div
                    class="flex items-center gap-2 rounded-lg px-3 py-2 text-sm {testResult.success
                        ? 'bg-success-muted text-success'
                        : 'bg-destructive-muted text-destructive'}">
                    <span class="font-medium">{testResult.success ? "Connected" : "Failed"}:</span>
                    {testResult.message}
                </div>
            {/if}
            <div class="flex justify-end gap-3 pt-1">
                <Button text type="button" onclick={() => (testModalOpen = false)}>Cancel</Button>
                <Button
                    primary
                    type="button"
                    onclick={testConnection}
                    disabled={isTestingConnection || !testModelNameDraft.trim()}>
                    {isTestingConnection ? "Testing..." : "Test"}
                </Button>
            </div>
        </div>
    </Modal>
{/if}
