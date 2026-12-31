<script lang="ts">
    import { page } from "$app/state";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Description from "$lib/components/atom/Description.svelte";
    import FieldTitle from "$lib/components/atom/FieldTitle.svelte";
    import InputText from "$lib/components/atom/InputText.svelte";
    import FormField from "$lib/components/molecule/FormField.svelte";
    import { findOidcErrorMessage } from "$lib/auth";
    import fetchApi from "$lib/utils";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let oidcIssuer = $state(data.setting.oidcIssuer ?? "");
    let oidcClientId = $state(data.setting.oidcClientId ?? "");
    let oidcClientSecret = $state("");
    let errorMessage = $state(findOidcErrorMessage(page.url));
    let isSubmitting = $state(false);

    // The callback saves the setting after the admin signs in with it.
    async function onSubmit(event: Event) {
        event.preventDefault();
        errorMessage = "";
        isSubmitting = true;
        try {
            const response = await fetchApi("/settings/sso", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ oidcIssuer, oidcClientId, oidcClientSecret }),
            });
            const body = await response.json().catch(() => ({ error: "Could not start SSO" }));
            if (!response.ok) {
                errorMessage = body.error ?? "Could not start SSO";
                return;
            }
            window.location.href = body.url;
        } finally {
            isSubmitting = false;
        }
    }
</script>

<DefaultLayout title="Set up SSO" narrow>
    <Card shadow>
        <form class="space-y-4" onsubmit={onSubmit}>
            <Description placement="below">
                Sign in with your identity provider to finish. The setting is saved and your account is connected only
                after that works. Your password keeps working.
            </Description>
            <div>
                <FieldTitle class="mb-1 ml-1">Redirect URI</FieldTitle>
                <Description class="ml-1">Register this exact URL with your identity provider.</Description>
                <code class="block rounded-md bg-gray-200 px-2 py-1.5 text-xs break-all select-all dark:bg-gray-700">
                    {page.url.origin}/api/auth/oidc/callback
                </code>
            </div>
            <FormField label="Issuer URL" description="Discovery is read from /.well-known/openid-configuration">
                {#snippet children({ id })}
                    <InputText
                        {id}
                        bind:value={oidcIssuer}
                        required
                        disabled={isSubmitting}
                        placeholder="https://auth.example.com" />
                {/snippet}
            </FormField>
            <FormField label="Client ID">
                {#snippet children({ id })}
                    <InputText {id} bind:value={oidcClientId} required disabled={isSubmitting} />
                {/snippet}
            </FormField>
            <FormField label="Client secret">
                {#snippet children({ id })}
                    <InputText
                        {id}
                        password
                        bind:value={oidcClientSecret}
                        required={!data.setting.hasOidcClientSecret}
                        disabled={isSubmitting}
                        placeholder={data.setting.hasOidcClientSecret ? "Stored. Leave blank to keep it" : ""} />
                {/snippet}
            </FormField>
            <div>
                <FieldTitle class="mb-1 ml-1">Scopes</FieldTitle>
                <Description class="ml-1">
                    Proval requests these. Allow them if your identity provider asks.
                </Description>
                <ul class="flex flex-wrap gap-2">
                    {#each data.setting.oidcScopes.split(" ") as scope (scope)}
                        <li>
                            <code class="block rounded-md bg-gray-200 px-2 py-1.5 text-xs dark:bg-gray-700">
                                {scope}
                            </code>
                        </li>
                    {/each}
                </ul>
            </div>
            {#if errorMessage}
                <p class="text-sm text-destructive">{errorMessage}</p>
            {/if}
            <div class="flex justify-end gap-4">
                <Button text href="/admin">Cancel</Button>
                <Button type="submit" primary disabled={isSubmitting}>
                    {isSubmitting ? "Connecting…" : "Sign in with SSO to finish"}
                </Button>
            </div>
        </form>
    </Card>
</DefaultLayout>
