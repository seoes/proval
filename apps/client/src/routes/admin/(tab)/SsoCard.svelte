<script lang="ts">
    import { tick } from "svelte";
    import { invalidateAll } from "$app/navigation";
    import Card from "$lib/components/layout/Card.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import fetchApi from "$lib/utils";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import type {
        InstanceSettingResponse,
        RecoveryKeyResponse,
        SsoOptionUpdateInput,
        UserResponse,
    } from "@proval/types";

    interface Props {
        setting: InstanceSettingResponse;
        user: UserResponse;
        userList: UserResponse[];
    }

    let { setting, user, userList }: Props = $props();

    let isRequired = $state(setting.isSsoRequired);
    let isRegistrationEnabled = $state(setting.isSsoRegistrationEnabled);
    let recoveryKey = $state<string | null>(null);
    let isSaving = $state(false);

    $effect(() => {
        isRequired = setting.isSsoRequired;
        isRegistrationEnabled = setting.isSsoRegistrationEnabled;
    });

    async function request(path: string, method: string, body?: SsoOptionUpdateInput): Promise<Response | null> {
        isSaving = true;
        try {
            let response: Response;
            try {
                response = await fetchApi(path, {
                    method,
                    headers: { "Content-Type": "application/json" },
                    body: body && JSON.stringify(body),
                });
            } catch {
                await openAlert("Could not reach the server. Please try again.");
                return null;
            }
            if (!response.ok) {
                const errorBody = await response.json().catch(() => ({}));
                await openAlert(errorBody.error ?? "Failed to update SSO");
                return null;
            }
            // Keep the controls disabled until the reload ends, because they send values from setting.
            // A new recovery key changes nothing on the page and must not depend on a reload.
            if (method !== "POST") {
                await invalidateAll();
            }
            return response;
        } finally {
            isSaving = false;
        }
    }

    async function saveOption(option: SsoOptionUpdateInput) {
        await request("/settings/sso", "PUT", option);
        isRequired = setting.isSsoRequired;
        isRegistrationEnabled = setting.isSsoRegistrationEnabled;
    }

    async function createRecoveryKey() {
        const response = await request("/settings/recovery-key", "POST");
        if (response) {
            recoveryKey = ((await response.json()) as RecoveryKeyResponse).recoveryKey;
        }
    }

    async function onRequiredToggle() {
        const isTurningOn = isRequired;
        // The switch moves only after the server accepts the change. Let it render once so the reset reaches the DOM.
        await tick();
        isRequired = setting.isSsoRequired;
        if (!isTurningOn) {
            const confirmed = await openConfirm(
                "Everyone can sign in with a password again and the recovery key stops working. Continue?",
                { title: "Turn off Require SSO", confirmText: "Turn off" },
            );
            if (confirmed) {
                await saveOption({ isSsoRequired: false, isSsoRegistrationEnabled: setting.isSsoRegistrationEnabled });
            }
            return;
        }
        if (!user.hasOidc) {
            await openAlert("Connect your own account to SSO in Settings first.");
            return;
        }
        const unlinkedCount = userList.filter((row) => !row.hasOidc).length;
        const confirmed = await openConfirm(
            `Passwords stop working and everyone else is signed out. ${
                unlinkedCount > 0
                    ? `${unlinkedCount} user(s) have not connected SSO. They can sign in only if your provider sends their verified email, and their password and API tokens are removed when they do. Admins must connect before this. `
                    : ""
            }You get a recovery key to save first.`,
            { title: "Require SSO", confirmText: "Create recovery key" },
        );
        if (confirmed) {
            await createRecoveryKey();
        }
    }

    async function onRecoveryKeySaved() {
        if (!setting.isSsoRequired) {
            await saveOption({ isSsoRequired: true, isSsoRegistrationEnabled: setting.isSsoRegistrationEnabled });
        }
        // This is the only copy of the key, so keep it on screen when the save failed.
        if (setting.isSsoRequired) {
            recoveryKey = null;
        }
    }

    async function onRegenerate() {
        const confirmed = await openConfirm("The current recovery key stops working. Continue?", {
            title: "Regenerate recovery key",
            confirmText: "Regenerate",
        });
        if (confirmed) {
            await createRecoveryKey();
        }
    }

    async function onRemove() {
        const ssoOnlyCount = userList.filter((row) => !row.hasPassword).length;
        const confirmed = await openConfirm(
            ssoOnlyCount > 0
                ? `${ssoOnlyCount} user(s) have no password and cannot sign in after this. Ask them to set a password in Settings first. Continue?`
                : "Nobody can sign in with SSO after this. Continue?",
            { title: "Remove SSO", confirmText: "Remove" },
        );
        if (confirmed) {
            await request("/settings/sso", "DELETE");
        }
    }

    async function onCopy() {
        try {
            await navigator.clipboard.writeText(recoveryKey ?? "");
        } catch {
            await openAlert("Could not copy. Select the key and copy it by hand.");
        }
    }
</script>

<Card shadow title="SSO">
    {#if !setting.oidcIssuer}
        <div class="flex items-center justify-between gap-4">
            <Description placement="below">
                Let users sign in through your OpenID Connect provider next to their password.
            </Description>
            <Button secondary class="shrink-0" href="/admin/sso">Set up SSO</Button>
        </div>
    {:else}
        <div class="space-y-6">
            <div class="flex items-center justify-between gap-4">
                <div class="min-w-0">
                    <FieldTitle class="mb-1 ml-1">Identity provider</FieldTitle>
                    <Description placement="below"><span class="break-all">{setting.oidcIssuer}</span></Description>
                </div>
                <Button secondary class="shrink-0" href="/admin/sso">Reconfigure</Button>
            </div>

            <div class="flex items-start justify-between gap-4">
                <div>
                    <FieldTitle class="mb-1 ml-1">Allow new users through SSO</FieldTitle>
                    <Description placement="below">
                        When enabled, anyone your provider lets in gets an account on first sign in.
                    </Description>
                </div>
                <ToggleSwitch
                    bind:checked={isRegistrationEnabled}
                    disabled={isSaving}
                    onchange={() =>
                        saveOption({
                            isSsoRequired: setting.isSsoRequired,
                            isSsoRegistrationEnabled: isRegistrationEnabled,
                        })} />
            </div>

            <div class="flex items-start justify-between gap-4">
                <div>
                    <FieldTitle class="mb-1 ml-1">Require SSO</FieldTitle>
                    <Description placement="below">
                        When enabled, nobody can sign in with a password. A recovery key turns this off if your provider
                        is lost.
                    </Description>
                </div>
                <ToggleSwitch
                    bind:checked={isRequired}
                    disabled={isSaving || !!recoveryKey}
                    onchange={onRequiredToggle} />
            </div>

            {#if recoveryKey}
                <div class="rounded-md border border-warning bg-warning-muted p-4">
                    <FieldTitle class="mb-1 ml-1">Save this recovery key now</FieldTitle>
                    <Description placement="below">
                        If you lose access to SSO, this recovery key turns password sign in back on. It is shown once.
                    </Description>
                    <p class="mt-3 rounded bg-background px-3 py-2 font-mono text-xs break-all text-foreground">
                        {recoveryKey}
                    </p>
                    <div class="mt-3 flex gap-2">
                        <Button secondary size="sm" onclick={onCopy}>Copy</Button>
                        {#if !setting.isSsoRequired}
                            <Button secondary size="sm" disabled={isSaving} onclick={() => (recoveryKey = null)}>
                                Cancel
                            </Button>
                        {/if}
                        <Button primary size="sm" disabled={isSaving} onclick={onRecoveryKeySaved}>
                            {setting.isSsoRequired ? "I saved it" : "I saved it, require SSO"}
                        </Button>
                    </div>
                </div>
            {/if}

            <div class="flex justify-end">
                {#if setting.isSsoRequired}
                    <Button text disabled={isSaving} onclick={onRegenerate}>Regenerate recovery key</Button>
                {:else}
                    <Button text disabled={isSaving} onclick={onRemove}>Remove SSO</Button>
                {/if}
            </div>
        </div>
    {/if}
</Card>
