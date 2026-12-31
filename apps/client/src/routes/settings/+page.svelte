<script lang="ts">
    import { goto, invalidateAll } from "$app/navigation";
    import { page } from "$app/state";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import fetchApi from "$lib/utils";
    import { openAlert } from "$lib/store/modal";
    import { findOidcErrorMessage } from "$lib/auth";
    import ApiTokenCard from "./ApiTokenCard.svelte";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let isLoggingOut = $state(false);
    let newPassword = $state("");
    let isSettingPassword = $state(false);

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
            await goto(data.auth.isAuthEnabled ? "/login" : "/", { invalidateAll: true });
        } finally {
            isLoggingOut = false;
        }
    }
</script>

<DefaultLayout title="Settings" narrow>
    <div class="space-y-6">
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

            {#if data.auth.isSsoConfigured || findOidcErrorMessage(page.url)}
                <Card shadow title="SSO">
                    {#if data.auth.isSsoConfigured}
                        <div class="flex items-center justify-between gap-4">
                            <div class="min-w-0">
                                <div class="mb-1 ml-1 flex items-center gap-2">
                                    <FieldTitle class="mb-0 min-w-0 break-all">{data.oidcIssuer}</FieldTitle>
                                    <Badge class="shrink-0">OIDC</Badge>
                                    {#if data.auth.user.hasOidc}
                                        <Badge class="shrink-0" variant="primary">Connected</Badge>
                                    {/if}
                                </div>
                                <Description placement="below">
                                    {data.auth.user.hasOidc
                                        ? "You can sign in to this account with SSO."
                                        : "Sign in with SSO as this user. Your password keeps working."}
                                </Description>
                            </div>
                            {#if !data.auth.user.hasOidc}
                                <Button secondary class="shrink-0" rel="external" href="/api/auth/oidc/start">
                                    Connect
                                </Button>
                            {/if}
                        </div>
                    {/if}
                    {#if findOidcErrorMessage(page.url)}
                        <p class="mt-3 text-sm text-destructive">{findOidcErrorMessage(page.url)}</p>
                    {/if}
                </Card>
            {/if}

            <ApiTokenCard tokenList={data.tokenList} />
        {:else}
            <Card shadow title="Session">
                <div class="space-y-4">
                    <Description placement="below">Sign in to manage your account and API tokens.</Description>
                    <Button primary onclick={() => goto(`/login?next=${encodeURIComponent("/settings")}`)}>
                        Sign in
                    </Button>
                </div>
            </Card>
        {/if}
    </div>
</DefaultLayout>
