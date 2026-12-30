<script lang="ts">
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import Card from "$lib/components/layout/Card.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import AccessItem from "./AccessItem.svelte";
    import AccessForm from "./AccessForm.svelte";
    import GitHubCard from "./GitHubCard.svelte";
    import { canManageGitProvider } from "$lib/permission";
    import fetchApi from "$lib/utils";
    import PatchSecret from "$lib/components/molecule/PatchSecret.svelte";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import type { PageProps } from "./$types";
    import type { AccessProvider, AccessResponse } from "@proval/types";
    import { onMount } from "svelte";
    import { replaceState } from "$app/navigation";
    import { page } from "$app/state";

    const FLASH_SUCCESS_MESSAGES: Record<string, string> = {
        installation_added: "GitHub account connected.",
    };

    const FLASH_ERROR_MESSAGES: Record<string, string> = {
        missing_code: "GitHub authorization code was missing.",
        missing_slug: "GitHub App registration completed without an app slug.",
        missing_installation_id: "GitHub account connection was incomplete.",
        invalid_setup_action: "Invalid GitHub account connection action.",
        app_creation_failed: "Failed to register the GitHub App.",
        installation_failed: "Failed to connect the GitHub account.",
    };

    let { data }: PageProps = $props();
    const canManage = $derived(canManageGitProvider(data.auth));

    let accessList = $state<AccessResponse[]>(data.accessList);
    let showModal = $state(false);
    let accessFormKey = $state(0);
    let isSavingAccess = $state(false);
    let isTestingId = $state<number | null>(null);
    let testResult = $state<{ id: number; success: boolean; message: string } | null>(null);

    let formProvider = $state<AccessProvider>("gitlab");
    let formName = $state("");
    let formBaseUrl = $state("");
    let formAccessToken = $state("");

    let updateAccessTokenModalOpen = $state(false);
    let selectedAccessId = $state<number | null>(null);
    let selectedAccessProvider = $state<AccessProvider | null>(null);

    onMount(async () => {
        const success = page.url.searchParams.get("success");
        const error = page.url.searchParams.get("error");
        if (!success && !error) {
            return;
        }

        if (success) {
            await openAlert(FLASH_SUCCESS_MESSAGES[success] ?? "Success.");
        } else if (error) {
            await openAlert(FLASH_ERROR_MESSAGES[error] ?? error);
        }

        replaceState("/provider", {});
    });

    function openAddModal(provider: AccessProvider) {
        accessFormKey += 1;
        formProvider = provider;
        formName = "";
        formBaseUrl = "";
        formAccessToken = "";
        testResult = null;
        showModal = true;
    }

    function closeAccessModal() {
        showModal = false;
        testResult = null;
    }

    async function saveAccess() {
        if (!formName.trim() || !formBaseUrl.trim()) {
            await openAlert("Name and base URL are required");
            return;
        }
        if (!formAccessToken.trim()) {
            await openAlert("Access token is required");
            return;
        }
        isSavingAccess = true;
        try {
            const payload = {
                provider: formProvider,
                name: formName.trim(),
                baseUrl: formBaseUrl.trim(),
                accessToken: formAccessToken,
            };
            const res = await fetchApi("/access", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
            if (!res.ok) {
                const body = await res.json().catch(() => ({}));
                await openAlert(body.error || "Failed to create access");
                return;
            }
            const result = await res.json();
            accessList.push(result);
            closeAccessModal();
        } catch {
            await openAlert("Failed to save access");
        } finally {
            isSavingAccess = false;
        }
    }

    async function deleteAccess(id: number) {
        if (!(await openConfirm("Delete this access configuration? Repositories using it may break."))) {
            return;
        }
        try {
            const res = await fetchApi(`/access/${id}`, { method: "DELETE" });
            if (res.ok) {
                accessList = accessList.filter((a) => a.id !== id);
            } else {
                const body = await res.json().catch(() => ({}));
                await openAlert(body.error || "Failed to delete access");
            }
        } catch {
            await openAlert("Failed to delete access");
        }
    }

    async function testAccess(id: number) {
        isTestingId = id;
        testResult = null;
        try {
            const res = await fetchApi(`/access/${id}/test`, { method: "POST" });
            const body = await res.json().catch(() => ({ success: false, message: "Unknown error" }));
            testResult = { id, success: body.success, message: body.message };
        } catch {
            testResult = { id, success: false, message: "Request failed" };
        } finally {
            isTestingId = null;
        }
    }

    const gitlabList = $derived(accessList.filter((a) => a.provider === "gitlab"));
    const forgejoList = $derived(accessList.filter((a) => a.provider === "forgejo"));

    function openUpdateAccessTokenModal(item: AccessResponse) {
        selectedAccessId = item.id;
        selectedAccessProvider = item.provider;
        updateAccessTokenModalOpen = true;
    }

    function closeUpdateAccessTokenModal() {
        updateAccessTokenModalOpen = false;
        selectedAccessId = null;
        selectedAccessProvider = null;
    }

    const patchSecretTokenPlaceholder = $derived(
        selectedAccessProvider === "forgejo" ? "Forgejo personal access token" : "glpat-xxxxxxxxxxxxxxxxxxxx",
    );
    const patchSecretTokenDescription = $derived(
        selectedAccessProvider === "forgejo"
            ? "Personal access token with API scope (e.g. read_api, write_repository)"
            : "Personal access token with api scope (Not project access token)",
    );
</script>

<DefaultLayout title="Git Provider">
    <div class="space-y-6">
        <Card title="GitLab" shadow>
            <div class="space-y-4">
                {#if gitlabList.length > 0}
                    <div class="-mx-3 space-y-1">
                        {#each gitlabList as item (item.id)}
                            <AccessItem
                                {item}
                                {canManage}
                                {testResult}
                                isTesting={isTestingId === item.id}
                                onTest={() => testAccess(item.id)}
                                onUpdateToken={() => openUpdateAccessTokenModal(item)}
                                onDelete={() => deleteAccess(item.id)} />
                        {/each}
                    </div>
                {:else}
                    <div class="flex flex-col items-center py-2 text-center">
                        <p class="text-secondary-foreground">No GitLab access configurations</p>
                        <p class="mt-1 text-sm text-muted-foreground">
                            Add a GitLab access token to connect repositories
                        </p>
                        {#if canManage}
                            <Button primary onclick={() => openAddModal("gitlab")} class="mt-4">
                                Add GitLab connection
                            </Button>
                        {/if}
                    </div>
                {/if}

                {#if canManage && gitlabList.length > 0}
                    <div class="mt-3 flex items-center justify-center">
                        <Button text onclick={() => openAddModal("gitlab")}>Add GitLab connection</Button>
                    </div>
                {/if}
            </div>
        </Card>

        <Card title="Forgejo" shadow>
            <div class="space-y-4">
                {#if forgejoList.length > 0}
                    <div class="-mx-3 space-y-1">
                        {#each forgejoList as item (item.id)}
                            <AccessItem
                                {item}
                                {canManage}
                                {testResult}
                                isTesting={isTestingId === item.id}
                                onTest={() => testAccess(item.id)}
                                onUpdateToken={() => openUpdateAccessTokenModal(item)}
                                onDelete={() => deleteAccess(item.id)} />
                        {/each}
                    </div>
                {:else}
                    <div class="flex flex-col items-center py-2 text-center">
                        <p class="text-secondary-foreground">No Forgejo access configurations</p>
                        <p class="mt-1 text-sm text-muted-foreground">
                            Add a Forgejo access token to connect repositories
                        </p>
                        {#if canManage}
                            <Button primary onclick={() => openAddModal("forgejo")} class="mt-4">
                                Add Forgejo connection
                            </Button>
                        {/if}
                    </div>
                {/if}

                {#if canManage && forgejoList.length > 0}
                    <div class="mt-3 flex items-center justify-center">
                        <Button text onclick={() => openAddModal("forgejo")}>Add Forgejo connection</Button>
                    </div>
                {/if}
            </div>
        </Card>

        <GitHubCard app={data.app} installationList={data.installationList} {canManage} />
    </div>

    <Modal bind:open={showModal} onclose={closeAccessModal} class="max-w-md">
        {#key accessFormKey}
            <AccessForm
                bind:formProvider
                bind:formName
                bind:formBaseUrl
                bind:formAccessToken
                {isSavingAccess}
                onSubmit={saveAccess}
                onCancel={closeAccessModal} />
        {/key}
    </Modal>

    <Modal bind:open={updateAccessTokenModalOpen} onclose={closeUpdateAccessTokenModal}>
        {#if selectedAccessId !== null && selectedAccessProvider !== null}
            <PatchSecret
                label="Update Access Token"
                description={patchSecretTokenDescription}
                placeholder={patchSecretTokenPlaceholder}
                patchEndpoint={`/access/${selectedAccessId}/access-token`}
                onSuccess={closeUpdateAccessTokenModal} />
        {/if}
    </Modal>
</DefaultLayout>
