<script lang="ts">
    import { goto, invalidateAll } from "$app/navigation";
    import { page } from "$app/state";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import ToggleSwitch from "$lib/components/atom/ToggleSwitch.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import { USER_PROMPT_MAX_LENGTH } from "@proval/types";
    import fetchApi from "$lib/utils";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import { findOidcErrorMessage } from "$lib/auth";
    import ApiTokenCard from "./ApiTokenCard.svelte";
    import SsoCard from "./SsoCard.svelte";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let isAuthEnabled = $state(data.setting.isAuthEnabled);
    let isRegistrationEnabled = $state(data.setting.isRegistrationEnabled);
    let isRerunInterruptedActivity = $state(data.setting.isRerunInterruptedActivity);
    let isWaitForRunningActivityOnShutdown = $state(data.setting.isWaitForRunningActivityOnShutdown);
    let userPrompt = $state(data.setting.userPrompt ?? "");
    let savedUserPrompt = $state(data.setting.userPrompt ?? "");
    let isSaving = $state(false);
    let isSavingUserPrompt = $state(false);
    let isLoggingOut = $state(false);
    let newPassword = $state("");
    let isSettingPassword = $state(false);

    const isLoggedIn = $derived(!!data.auth.user);
    const canEditSettings = $derived(data.auth.user?.role === "admin");
    const canEditUserPrompt = $derived(!data.auth.isAuthEnabled || data.auth.user?.role === "admin");
    const trimmedUserPrompt = $derived(userPrompt.trim());
    const userPromptLength = $derived(userPrompt.length);
    const isUserPromptDirty = $derived(trimmedUserPrompt !== savedUserPrompt);
    const isDirty = $derived(
        isAuthEnabled !== data.setting.isAuthEnabled ||
            isRegistrationEnabled !== data.setting.isRegistrationEnabled ||
            isRerunInterruptedActivity !== data.setting.isRerunInterruptedActivity ||
            isWaitForRunningActivityOnShutdown !== data.setting.isWaitForRunningActivityOnShutdown,
    );

    $effect(() => {
        isAuthEnabled = data.setting.isAuthEnabled;
        isRegistrationEnabled = data.setting.isRegistrationEnabled;
        isRerunInterruptedActivity = data.setting.isRerunInterruptedActivity;
        isWaitForRunningActivityOnShutdown = data.setting.isWaitForRunningActivityOnShutdown;
    });

    async function onAuthToggle() {
        if (!canEditSettings) {
            return;
        }
        const nextValue = isAuthEnabled;
        const previous = !nextValue;
        if (previous && !nextValue) {
            const confirmed = await openConfirm(
                "Turning this off lets anyone use the dashboard without signing in. Continue?",
                { title: "Disable authentication", confirmText: "OK" },
            );
            if (!confirmed) {
                isAuthEnabled = true;
                return;
            }
            isRegistrationEnabled = false;
        }
    }

    async function putSettings(path: string, body: Record<string, unknown>) {
        const response = await fetchApi(path, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
        });
        if (response.status === 401) {
            await goto(`/login?next=${encodeURIComponent("/settings")}`, { invalidateAll: true });
            return null;
        }
        if (response.status === 403) {
            await openAlert("You don't have permission to change these settings.");
            return null;
        }
        if (!response.ok) {
            const errorBody = await response.json().catch(() => ({ error: "Failed to update settings" }));
            await openAlert(errorBody.error ?? "Failed to update settings");
            return null;
        }
        return await response.json();
    }

    async function onSave() {
        if (!canEditSettings || !isDirty) {
            return;
        }
        const confirmed = await openConfirm("Save these settings?", {
            title: "Save settings",
            confirmText: "Save",
        });
        if (!confirmed) {
            return;
        }
        isSaving = true;
        try {
            const registrationEnabled = isAuthEnabled ? isRegistrationEnabled : false;
            const updated = await putSettings("/settings", {
                isAuthEnabled,
                isRegistrationEnabled: registrationEnabled,
                isRerunInterruptedActivity,
                isWaitForRunningActivityOnShutdown,
            });
            if (!updated) return;
            isAuthEnabled = updated.isAuthEnabled;
            isRegistrationEnabled = updated.isRegistrationEnabled;
            isRerunInterruptedActivity = updated.isRerunInterruptedActivity;
            isWaitForRunningActivityOnShutdown = updated.isWaitForRunningActivityOnShutdown;
            await invalidateAll();
        } finally {
            isSaving = false;
        }
    }

    async function onSaveUserPrompt() {
        if (!canEditUserPrompt || !isUserPromptDirty || isSavingUserPrompt) {
            return;
        }
        isSavingUserPrompt = true;
        try {
            const updated = await putSettings("/settings/user-prompt", {
                userPrompt: trimmedUserPrompt || null,
            });
            if (!updated) return;
            userPrompt = updated.userPrompt ?? "";
            savedUserPrompt = updated.userPrompt ?? "";
        } finally {
            isSavingUserPrompt = false;
        }
    }

    async function onSetPassword(event: Event) {
        event.preventDefault();
        isSettingPassword = true;
        try {
            const response = await fetchApi("/auth/password", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password: newPassword }),
            });
            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                await openAlert(body.error ?? "Failed to set the password");
                return;
            }
            newPassword = "";
            await invalidateAll();
        } finally {
            isSettingPassword = false;
        }
    }

    async function onLogout() {
        isLoggingOut = true;
        try {
            await fetchApi("/auth/logout", { method: "POST" });
            await goto(isAuthEnabled ? "/login" : "/", { invalidateAll: true });
        } finally {
            isLoggingOut = false;
        }
    }
</script>

<DefaultLayout title="Settings" narrow>
    <div class="space-y-6">
        <Card shadow title="Authentication">
            {#if !isLoggedIn}
                <div class="space-y-4">
                    <Description placement="below">Sign in as an admin to change authentication settings.</Description>
                    <Button primary onclick={() => goto(`/login?next=${encodeURIComponent("/settings")}`)}>
                        Sign in
                    </Button>
                </div>
            {:else}
                <div class="space-y-6">
                    <div class="flex items-start justify-between gap-4">
                        <div>
                            <FieldTitle class="mb-1 ml-1">Require authentication</FieldTitle>
                            <Description placement="below">
                                When enabled, users must sign in to use the dashboard.
                            </Description>
                        </div>
                        <ToggleSwitch
                            bind:checked={isAuthEnabled}
                            disabled={isSaving || !canEditSettings}
                            onchange={onAuthToggle} />
                    </div>

                    {#if isAuthEnabled}
                        <div class="flex items-start justify-between gap-4">
                            <div>
                                <FieldTitle class="mb-1 ml-1">Allow new user registration</FieldTitle>
                                <Description placement="below">
                                    When enabled, anyone can create an account from the register page.
                                </Description>
                            </div>
                            <ToggleSwitch
                                bind:checked={isRegistrationEnabled}
                                disabled={isSaving || !canEditSettings} />
                        </div>
                    {/if}
                </div>
            {/if}
        </Card>

        {#if data.auth.user?.role === "admin"}
            <SsoCard setting={data.setting} user={data.auth.user} userList={data.userList} />
        {/if}

        <Card shadow title="Custom instruction">
            <div class="space-y-3">
                <div>
                    <textarea
                        aria-label="Instance custom prompt"
                        bind:value={userPrompt}
                        maxlength={USER_PROMPT_MAX_LENGTH}
                        disabled={!canEditUserPrompt || isSavingUserPrompt}
                        placeholder="Ignore the lack of test coverage."
                        rows={4}
                        class="w-full resize-y rounded-lg bg-input-background px-4 py-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50">
                    </textarea>
                    <Description>
                        Applied to pull request reviews and to replies on pull requests and issues. Not applied to the
                        initial comment on new issues.
                    </Description>
                </div>
                <div class="mt-2 flex items-center justify-end gap-4">
                    <div>
                        <p class="text-xs text-muted-foreground">
                            {#if !canEditUserPrompt}
                                Only admins can change this.
                            {/if}
                        </p>
                        <p class="text-right text-xs text-muted-foreground">
                            {userPromptLength}/{USER_PROMPT_MAX_LENGTH}
                        </p>
                    </div>
                    <Button
                        primary
                        disabled={!canEditUserPrompt || !isUserPromptDirty || isSavingUserPrompt}
                        onclick={onSaveUserPrompt}>
                        {isSavingUserPrompt ? "Saving…" : "Save"}
                    </Button>
                </div>
                <!-- <div class="flex justify-end"> -->
                <!-- </div> -->
            </div>
        </Card>

        {#if isLoggedIn}
            <Card shadow title="Activities">
                <div class="space-y-6">
                    <div class="flex items-start justify-between gap-4">
                        <div>
                            <FieldTitle class="mb-1 ml-1">Wait for running activities on shutdown</FieldTitle>
                            <Description placement="below">
                                You need to set container's timeout by setting
                                <code class="rounded-md bg-gray-200 px-1 py-0.5 text-xs dark:bg-gray-700">
                                    stop_grace_period: 15m
                                </code>
                                (or any value) on Docker container first.
                            </Description>
                        </div>
                        <ToggleSwitch
                            bind:checked={isWaitForRunningActivityOnShutdown}
                            disabled={isSaving || !canEditSettings} />
                    </div>

                    <div class="flex items-start justify-between gap-4">
                        <div>
                            <FieldTitle class="mb-1 ml-1">Rerun interrupted activities on restart</FieldTitle>
                            <Description placement="below">
                                Activities interrupted by server's shutdown will be queued again on restart
                            </Description>
                        </div>
                        <ToggleSwitch
                            bind:checked={isRerunInterruptedActivity}
                            disabled={isSaving || !canEditSettings} />
                    </div>
                </div>
            </Card>
        {/if}

        {#if data.auth.user}
            <ApiTokenCard tokenList={data.tokenList} />
        {/if}

        {#if data.auth.user}
            <Card shadow title="Session">
                <div class="flex items-center justify-between gap-4">
                    <div>
                        <p class="text-sm text-foreground">{data.auth.user.email}</p>
                        <p class="mt-1 text-xs text-muted-foreground capitalize">{data.auth.user.role}</p>
                    </div>
                    <Button
                        secondary
                        class="border-0 bg-muted hover:bg-neutral-200 dark:hover:bg-neutral-600"
                        disabled={isLoggingOut}
                        onclick={onLogout}>
                        {isLoggingOut ? "Signing out…" : "Sign out"}
                    </Button>
                </div>
                {#if data.auth.isSsoConfigured && !data.auth.user.hasOidc}
                    <div class="mt-6 flex items-center justify-between gap-4">
                        <div>
                            <FieldTitle class="mb-1 ml-1">Connect SSO</FieldTitle>
                            <Description placement="below">
                                Sign in with SSO as this user. Your password keeps working.
                            </Description>
                        </div>
                        <Button secondary class="shrink-0" rel="external" href="/api/auth/oidc/start">Connect</Button>
                    </div>
                {/if}
                {#if findOidcErrorMessage(page.url)}
                    <p class="mt-3 text-sm text-destructive">{findOidcErrorMessage(page.url)}</p>
                {/if}
                {#if !data.auth.user.hasPassword}
                    <form class="mt-6" onsubmit={onSetPassword}>
                        <FieldTitle class="mb-1 ml-1">Set a password</FieldTitle>
                        <Description>
                            {data.auth.isSsoRequired
                                ? "Works once an admin turns off Require SSO."
                                : "Lets you sign in without SSO."}
                        </Description>
                        <div class="flex gap-2">
                            <InputText
                                id="new-password"
                                password
                                bind:value={newPassword}
                                required
                                disabled={isSettingPassword}
                                placeholder="At least 8 characters" />
                            <Button type="submit" secondary class="shrink-0" disabled={isSettingPassword}>Set</Button>
                        </div>
                    </form>
                {/if}
            </Card>
        {/if}

        <div class="flex items-center justify-between">
            <span class="text-xs text-muted-foreground">{__PROVAL_VERSION__}</span>
            {#if canEditSettings && isLoggedIn}
                <Button primary disabled={!isDirty || isSaving} onclick={onSave}>
                    {isSaving ? "Saving…" : "Save"}
                </Button>
            {/if}
        </div>
    </div>
</DefaultLayout>
