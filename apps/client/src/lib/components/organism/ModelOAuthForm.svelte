<script lang="ts">
    import InputText from "../atom/InputText.svelte";
    import { goto } from "$app/navigation";
    import fetchApi from "$lib/utils";
    import FormField from "../molecule/FormField.svelte";
    import Card from "../layout/Card.svelte";
    import Modal from "../atom/Modal.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import Button from "../atom/Button.svelte";
    import Description from "../atom/Description.svelte";
    import FieldTitle from "../atom/FieldTitle.svelte";
    import { onMount } from "svelte";

    import type { ModelProviderResponse, OAuthAttemptResponse } from "@proval/types";

    interface Props {
        authMethod: "xai_oauth" | "openai_oauth";
        mode: "create" | "edit";
        modelProviderId?: number;
        readOnly?: boolean;
        initialData?: Pick<
            ModelProviderResponse,
            "label" | "timeoutSecond" | "requestConcurrency" | "activityConcurrency" | "reviewUnitCap" | "oauthStatus"
        >;
    }

    const { authMethod, mode, modelProviderId, readOnly = false, initialData }: Props = $props();
    const isOpenAi = $derived(authMethod === "openai_oauth");
    const providerName = $derived(isOpenAi ? "OpenAI" : "xAI");

    let label = $state(initialData?.label ?? "");
    let timeoutSecond = $state(String(initialData?.timeoutSecond ?? 600));
    let requestConcurrency = $state(
        initialData?.requestConcurrency == null ? "" : String(initialData.requestConcurrency),
    );
    let activityConcurrency = $state(
        initialData?.activityConcurrency == null ? "" : String(initialData.activityConcurrency),
    );
    let reviewUnitCap = $state(initialData?.reviewUnitCap == null ? "" : String(initialData.reviewUnitCap));
    let testModalOpen = $state(false);
    let testModelNameDraft = $state("");
    let testResult = $state<{ success: boolean; message: string } | null>(null);
    let isTestingConnection = $state(false);
    let oauthAttempt = $state<OAuthAttemptResponse | null>(null);
    let oauthLoading = $state(false);
    let oauthMessage = $state("");
    let copied = $state(false);
    let now = $state(Date.now());
    const oauthPending = $derived(oauthAttempt?.status === "pending");
    const oauthLocked = $derived(readOnly || oauthPending || oauthLoading);
    let oauthTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let oauthVersion = 0;
    const oauthStorageKey = $derived(`proval_${authMethod}_attempt_${modelProviderId ?? "create"}`);
    const oauthHeader = { "Content-Type": "application/json", "X-Proval-OAuth": "1" };
    const oauthPath = "/model-provider/oauth/attempt";

    function rememberAttempt(id: string | null) {
        try {
            if (id) sessionStorage.setItem(oauthStorageKey, id);
            else sessionStorage.removeItem(oauthStorageKey);
        } catch {
            /* Authorization also works without browser storage */
        }
    }

    async function acceptAttempt(attempt: OAuthAttemptResponse) {
        if (disposed) return;
        oauthAttempt = attempt;
        label = attempt.label;
        timeoutSecond = String(attempt.timeoutSecond);
        requestConcurrency = attempt.requestConcurrency == null ? "" : String(attempt.requestConcurrency);
        activityConcurrency = attempt.activityConcurrency == null ? "" : String(attempt.activityConcurrency);
        reviewUnitCap = attempt.reviewUnitCap == null ? "" : String(attempt.reviewUnitCap);
        if (attempt.status === "authorized") {
            rememberAttempt(null);
            await goto("/model-provider", { invalidateAll: true });
        } else if (attempt.status === "pending") {
            rememberAttempt(attempt.id);
            clearTimeout(oauthTimer);
            oauthTimer = setTimeout(() => void pollAuthorization(attempt.id), 2000);
        } else {
            rememberAttempt(null);
            oauthMessage =
                attempt.error ??
                {
                    denied: "Authorization was denied. You can try again.",
                    expired: isOpenAi
                        ? "Authorization expired. Check that device code authorization is turned on in ChatGPT Security settings, then start again."
                        : "Authorization expired. Start again to get a new code.",
                    cancelled: "Authorization cancelled.",
                    failed: "Authorization failed. You can try again.",
                }[attempt.status];
        }
    }

    async function pollAuthorization(id: string) {
        if (disposed) return;
        const version = oauthVersion;
        try {
            const response = await fetchApi(`${oauthPath}/${id}`, { headers: oauthHeader });
            if (disposed || version !== oauthVersion) return;
            if (!response.ok) {
                if ([401, 403, 404].includes(response.status)) {
                    rememberAttempt(null);
                    oauthAttempt = null;
                    oauthMessage = "Authorization is no longer available. Sign in if needed and start again.";
                    return;
                }
                throw new Error("Status unavailable");
            }
            oauthMessage = "";
            const attempt = await response.json();
            if (version === oauthVersion) await acceptAttempt(attempt);
        } catch {
            if (!disposed && version === oauthVersion) {
                oauthMessage = "Unable to check authorization. Retrying shortly.";
                oauthTimer = setTimeout(() => void pollAuthorization(id), 3000);
            }
        }
    }

    async function startAuthorization() {
        if (oauthLocked) return;
        const timeout = Number(timeoutSecond);
        if (!label.trim() || !Number.isInteger(timeout) || timeout < 10 || timeout > 7200) {
            await openAlert("Enter a Display Name and a timeout between 10 and 7200 seconds");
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
        oauthLoading = true;
        oauthVersion++;
        clearTimeout(oauthTimer);
        oauthMessage = "";
        copied = false;
        try {
            const response = await fetchApi(oauthPath, {
                method: "POST",
                headers: oauthHeader,
                body: JSON.stringify({
                    authMethod,
                    label: label.trim(),
                    timeoutSecond: timeout,
                    requestConcurrency: requestConcurrencyValue,
                    activityConcurrency: activityConcurrencyValue,
                    reviewUnitCap: reviewUnitCapValue,
                    modelProviderId,
                }),
            });
            const body = await response.json();
            if (!response.ok) throw new Error(body.error ?? "Unable to start authorization");
            rememberAttempt(body.id);
            await acceptAttempt(body);
        } catch (error) {
            oauthMessage = error instanceof Error ? error.message : "Unable to start authorization";
        } finally {
            oauthLoading = false;
        }
    }

    async function cancelAuthorization() {
        if (!oauthAttempt || !oauthPending) return;
        const id = oauthAttempt.id;
        clearTimeout(oauthTimer);
        oauthVersion++;
        oauthLoading = true;
        try {
            const response = await fetchApi(`${oauthPath}/${id}`, {
                method: "DELETE",
                headers: oauthHeader,
            });
            if (!response.ok) throw new Error("Unable to cancel authorization");
            await acceptAttempt(await response.json());
        } catch {
            oauthMessage = "Unable to cancel authorization. Please try again.";
            oauthTimer = setTimeout(() => void pollAuthorization(id), 3000);
        } finally {
            oauthLoading = false;
        }
    }

    async function copyCode() {
        try {
            await navigator.clipboard.writeText(oauthAttempt?.userCode ?? "");
            copied = true;
        } catch {
            oauthMessage = "Select and copy the code manually.";
        }
    }

    onMount(() => {
        disposed = false;
        try {
            const id = sessionStorage.getItem(oauthStorageKey);
            if (id) {
                oauthLoading = true;
                void pollAuthorization(id).finally(() => {
                    oauthLoading = false;
                });
            }
        } catch {
            /* Browser storage is optional */
        }
        const clock = setInterval(() => {
            now = Date.now();
        }, 1000);
        return () => {
            disposed = true;
            oauthVersion++;
            clearTimeout(oauthTimer);
            clearInterval(clock);
        };
    });

    async function handleSubmit(e: Event) {
        e.preventDefault();
        if (oauthLocked || mode === "create") return;
        if (!label) {
            await openAlert("Display Name is required");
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
        const confirm = await openConfirm("Update this model provider?");
        if (!confirm) return;
        const res = await fetchApi(`/model-provider/${modelProviderId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                label,
                timeoutSecond: timeout,
                requestConcurrency: requestConcurrencyValue,
                activityConcurrency: activityConcurrencyValue,
                reviewUnitCap: reviewUnitCapValue,
            }),
        });
        if (!res.ok) {
            const errBody = (await res.json().catch(() => ({}))) as { error?: string };
            await openAlert(errBody.error ?? "Failed to update model provider");
            return;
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

    function openTestModal() {
        testResult = null;
        testModalOpen = true;
    }

    async function testConnection() {
        const modelName = testModelNameDraft.trim();
        if (!modelName) return;

        isTestingConnection = true;
        testResult = null;
        try {
            const response = await fetchApi(`/model-provider/${modelProviderId}/verify`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ modelName }),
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

<form onsubmit={handleSubmit} class="space-y-8">
    <Card shadow spaceY>
        <FormField label="Display Name" description="A label for this LLM connection">
            {#snippet children({ id })}
                <InputText
                    {id}
                    name="label"
                    disabled={oauthLocked}
                    placeholder={isOpenAi ? "ChatGPT" : "xAI"}
                    bind:value={label} />
            {/snippet}
        </FormField>

        <FormField
            label="Request concurrency"
            description="Maximum concurrent model requests for this provider. Empty means no limit.">
            {#snippet children({ id })}
                <InputText
                    {id}
                    placeholder="Leave empty for unlimited"
                    bind:value={requestConcurrency}
                    disabled={oauthLocked}
                    numeric />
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
                    disabled={oauthLocked}
                    numeric />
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
                    disabled={oauthLocked}
                    numeric />
            {/snippet}
        </FormField>

        <FormField
            label="Response Timeout"
            description="Seconds to wait with no data from the model before the request is stopped and retried. Local models send nothing while reading a long prompt, so keep this generous on slow hardware.">
            {#snippet children({ id })}
                <InputText {id} placeholder="600" bind:value={timeoutSecond} disabled={oauthLocked} />
            {/snippet}
        </FormField>

        {#if mode === "edit"}
            <Description>
                {initialData?.oauthStatus === "reauthorization_required"
                    ? `Reconnect your ${providerName} account to continue using this provider.`
                    : `${providerName} account authorized. Model access depends on your subscription.`}
            </Description>
        {/if}
        {#if isOpenAi && !oauthPending}
            <Description>
                Before connecting, open <a
                    class="text-primary underline"
                    href="https://chatgpt.com/#settings/Security"
                    target="_blank"
                    rel="noopener noreferrer">
                    ChatGPT Security Settings
                </a>
                and turn on device code authorization for Codex.
            </Description>
        {/if}
        {#if oauthAttempt && oauthPending}
            <div class="space-y-3 rounded-lg border border-border p-4" aria-live="polite">
                <FieldTitle>Authorize with {providerName}</FieldTitle>
                <Description>Open {providerName} and approve this connection using the code below.</Description>
                <div class="flex items-center gap-3">
                    <code class="text-xl font-semibold tracking-wider select-all">{oauthAttempt.userCode}</code>
                    <Button text onclick={copyCode}>{copied ? "Copied" : "Copy code"}</Button>
                </div>
                <Description>
                    Expires in {Math.max(0, Math.ceil((oauthAttempt.expiresAt - now) / 1000))} seconds
                </Description>
                {#if isOpenAi}
                    <Description>
                        If approval does not finish, turn on device code authorization in ChatGPT Security settings and
                        start again.
                    </Description>
                {/if}
                <div class="flex gap-3">
                    <Button primary href={oauthAttempt.verificationUri} target="_blank" rel="noopener noreferrer">
                        Open {providerName}
                    </Button>
                    <Button text onclick={cancelAuthorization} disabled={oauthLoading}>Cancel authorization</Button>
                </div>
            </div>
        {/if}
        {#if oauthMessage}<p role="status" class="text-sm text-muted-foreground">{oauthMessage}</p>{/if}
    </Card>
    <div class="flex flex-wrap justify-between gap-3 pt-2">
        {#if readOnly}
            <p class="self-center text-sm text-muted-foreground">You have read-only access to this model provider.</p>
            <Button secondary onclick={() => goto("/model-provider")} type="button">Back</Button>
        {:else}
            <div class="flex flex-wrap gap-3 text-sm">
                {#if mode === "edit"}<Button primary type="submit" disabled={oauthLocked}>Save</Button>{/if}
                <Button
                    primary={mode === "create"}
                    secondary={mode === "edit"}
                    type="button"
                    onclick={startAuthorization}
                    disabled={oauthLocked}>
                    {oauthLoading
                        ? "Connecting..."
                        : mode === "edit"
                          ? `Reconnect ${providerName}`
                          : `Connect to ${providerName}`}
                </Button>
                {#if mode === "edit"}<Button text onclick={openTestModal} disabled={oauthLocked}>
                        Test Connection
                    </Button>{/if}
            </div>
            <div>
                {#if mode === "edit" && modelProviderId}
                    <Button
                        text
                        disabled={oauthLocked}
                        onclick={() => {
                            removeModelProvider(modelProviderId);
                        }}
                        type="button">
                        Remove
                    </Button>
                {:else if mode === "create"}
                    <Button text onclick={() => goto("/model-provider")} type="button" disabled={oauthLocked}>
                        Cancel
                    </Button>
                {/if}
            </div>
        {/if}
    </div>
</form>

{#if mode === "edit"}
    <Modal bind:open={testModalOpen} class="max-w-lg">
        <div class="space-y-4">
            <FieldTitle>Test connection</FieldTitle>
            <Description>
                Enter a model ID your API accepts. This is only used for the test and is not saved.
            </Description>
            <InputText
                placeholder={isOpenAi ? "gpt-5.5" : "grok-4.7"}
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
