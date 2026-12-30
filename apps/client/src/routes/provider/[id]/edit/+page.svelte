<script lang="ts">
    import Button from "$lib/components/atom/Button.svelte";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import { canManageGitProvider } from "$lib/permission";
    import AccessEditForm from "../../AccessEditForm.svelte";
    import type { PageProps } from "./$types";

    const { data }: PageProps = $props();
    const canManage = $derived(canManageGitProvider(data.auth));
</script>

<DefaultLayout narrow title="Edit connection">
    {#if !canManage}
        <div class="rounded-xl bg-card px-6 py-10 text-center elevated">
            <p class="text-sm text-muted-foreground">You do not have permission to edit Git provider connections.</p>
            <Button secondary href="/provider" size="sm" class="mt-4">Back to Git providers</Button>
        </div>
    {:else}
        <AccessEditForm item={data.access} modelList={data.modelList} />
    {/if}
</DefaultLayout>
