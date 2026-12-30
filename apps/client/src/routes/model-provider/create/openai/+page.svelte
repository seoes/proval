<script lang="ts">
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import ModelOAuthForm from "$lib/components/organism/ModelOAuthForm.svelte";
    import { canCreateModelProvider } from "$lib/permission";
    import type { PageProps } from "./$types";

    const { data }: PageProps = $props();
    const canCreate = $derived(canCreateModelProvider(data.auth));
</script>

<DefaultLayout narrow title="Create OpenAI Model Provider">
    {#if !canCreate}
        <div class="rounded-xl bg-card px-6 py-10 text-center elevated">
            <p class="text-sm text-muted-foreground">You do not have permission to create model providers.</p>
            <Button secondary href="/model-provider" size="sm" class="mt-4">Back to model providers</Button>
        </div>
    {:else}
        <ModelOAuthForm authMethod="openai_oauth" mode="create" />
    {/if}
</DefaultLayout>
