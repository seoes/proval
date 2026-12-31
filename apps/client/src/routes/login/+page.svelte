<script lang="ts">
    import { goto, invalidateAll } from "$app/navigation";
    import Button from "$lib/components/atom/Button.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import ProvalMark from "$lib/components/atom/ProvalMark.svelte";
    import fetchApi from "$lib/utils";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let email = $state("");
    let password = $state("");
    let errorMessage = $state("");
    let isSubmitting = $state(false);
    let isRecoveryOpen = $state(false);
    let passwordConfirm = $state("");
    let recoveryKey = $state("");
    let noticeMessage = $state("");

    async function onSubmit(event: Event) {
        event.preventDefault();
        errorMessage = "";
        isSubmitting = true;
        try {
            const response = await fetchApi("/auth/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, password }),
            });
            if (!response.ok) {
                const body = await response.json().catch(() => ({ error: "Login failed" }));
                errorMessage = body.error ?? "Login failed";
                return;
            }
            const next = data.nextPath || "/";
            await goto(next, { invalidateAll: true });
        } finally {
            isSubmitting = false;
        }
    }

    async function onRecover(event: Event) {
        event.preventDefault();
        errorMessage = "";
        if (password !== passwordConfirm) {
            errorMessage = "Passwords do not match";
            return;
        }
        isSubmitting = true;
        try {
            const response = await fetchApi("/auth/recovery", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, password, recoveryKey }),
            });
            if (!response.ok) {
                const body = await response.json().catch(() => ({ error: "Recovery failed" }));
                errorMessage = body.error ?? "Recovery failed";
                return;
            }
            isRecoveryOpen = false;
            password = "";
            passwordConfirm = "";
            recoveryKey = "";
            noticeMessage =
                "Recovered. Require SSO is off. Sign in with your new password and connect SSO again in Settings.";
            await invalidateAll();
        } finally {
            isSubmitting = false;
        }
    }
</script>

<svelte:head>
    <title>Login — Proval</title>
</svelte:head>

<div class="w-full">
    <div class="mb-8 flex flex-col items-center text-center">
        <ProvalMark wordmark class="size-10" wordmarkClass="text-3xl font-semibold tracking-tight text-foreground" />
        <p class="mt-3 text-sm text-muted-foreground">Sign in to continue.</p>
    </div>
    {#if isRecoveryOpen}
        <Card shadow title="Recover admin access">
            <form class="space-y-4" onsubmit={onRecover}>
                <p class="text-sm text-muted-foreground">
                    Resets an admin password with the recovery key and turns off Require SSO. The key works once.
                </p>
                <FormField label="Admin email">
                    {#snippet children({ id })}
                        <InputText {id} name="email" bind:value={email} required placeholder="admin@example.com" />
                    {/snippet}
                </FormField>
                <FormField label="New password">
                    {#snippet children({ id })}
                        <InputText
                            {id}
                            name="password"
                            password
                            bind:value={password}
                            required
                            placeholder="At least 8 characters" />
                    {/snippet}
                </FormField>
                <FormField label="Confirm new password">
                    {#snippet children({ id })}
                        <InputText {id} name="password-confirm" password bind:value={passwordConfirm} required />
                    {/snippet}
                </FormField>
                <FormField label="Recovery key">
                    {#snippet children({ id })}
                        <InputText {id} name="recovery-key" password bind:value={recoveryKey} required />
                    {/snippet}
                </FormField>
                {#if errorMessage}
                    <p class="text-sm text-destructive">{errorMessage}</p>
                {/if}
                <Button type="submit" primary class="w-full" disabled={isSubmitting}>
                    {isSubmitting ? "Recovering…" : "Recover access"}
                </Button>
            </form>
            <p class="mt-4 text-center text-sm">
                <button
                    type="button"
                    class="cursor-pointer text-muted-foreground hover:text-foreground"
                    onclick={() => ((isRecoveryOpen = false), (errorMessage = ""))}>
                    Back to sign in
                </button>
            </p>
        </Card>
    {:else}
        <Card shadow title="Login">
            {#if noticeMessage}
                <p class="mb-4 rounded-lg bg-success-muted px-3 py-2 text-sm text-success">{noticeMessage}</p>
            {/if}
            {#if !data.auth.isSsoRequired}
                <form class="space-y-4" onsubmit={onSubmit}>
                    <FormField label="Email">
                        {#snippet children({ id })}
                            <InputText {id} name="email" bind:value={email} required placeholder="you@example.com" />
                        {/snippet}
                    </FormField>
                    <FormField label="Password">
                        {#snippet children({ id })}
                            <InputText {id} name="password" password bind:value={password} required />
                        {/snippet}
                    </FormField>
                    {#if errorMessage}
                        <p class="text-sm text-destructive">{errorMessage}</p>
                    {/if}
                    <Button type="submit" primary class="w-full" disabled={isSubmitting}>
                        {isSubmitting ? "Signing in…" : "Sign in"}
                    </Button>
                </form>
            {/if}
            {#if data.auth.isSsoConfigured}
                <Button
                    primary={data.auth.isSsoRequired}
                    secondary={!data.auth.isSsoRequired}
                    class="w-full {data.auth.isSsoRequired ? '' : 'mt-3'}"
                    rel="external"
                    href={`/api/auth/oidc/start?next=${encodeURIComponent(data.nextPath)}`}>
                    Sign in with SSO
                </Button>
                {#if !data.auth.isSsoRequired}
                    <p class="mt-2 text-xs text-muted-foreground">
                        First time using SSO with an existing account? Sign in with your password and connect SSO in
                        Settings. Otherwise your password and API tokens are removed.
                    </p>
                {/if}
            {/if}
            {#if data.oidcErrorMessage}
                <p class="mt-3 text-sm text-destructive">{data.oidcErrorMessage}</p>
            {/if}
            {#if data.auth.isRegistrationEnabled}
                <p class="mt-4 text-center text-sm text-muted-foreground">
                    No account?
                    <a href="/register" class="font-medium text-primary-text hover:underline">Register</a>
                </p>
            {/if}
            {#if data.auth.isSsoRequired}
                <p class="mt-4 text-center text-sm">
                    <button
                        type="button"
                        class="cursor-pointer text-muted-foreground hover:text-foreground"
                        onclick={() => ((isRecoveryOpen = true), (errorMessage = ""))}>
                        Recover admin access
                    </button>
                </p>
            {/if}
        </Card>
    {/if}
</div>
