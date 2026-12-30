<script lang="ts">
    import Card from "$lib/components/layout/Card.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import GitProviderIcon from "$lib/components/atom/GitProviderIcon.svelte";
    import GitHubAppForm from "./GitHubAppForm.svelte";
    import GitHubInstallationItem from "./GitHubInstallationItem.svelte";
    import { TrashIcon } from "phosphor-svelte";
    import fetchApi from "$lib/utils";
    import { openAlert, openConfirm } from "$lib/store/modal";
    import type { PageData } from "./$types";

    const {
        app,
        installationList,
        canManage = true,
    }: {
        app: PageData["app"];
        installationList: PageData["installationList"];
        canManage?: boolean;
    } = $props();

    let registerModalOpen = $state(false);
    let registerFormKey = $state(0);
    let isDeletingApp = $state(false);
    let isAddingInstallation = $state(false);

    function openRegisterModal() {
        registerFormKey += 1;
        registerModalOpen = true;
    }

    function closeRegisterModal() {
        registerModalOpen = false;
    }

    function randomUuid() {
        if (typeof crypto.randomUUID === "function") {
            return crypto.randomUUID();
        }
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }

    function postManifestToGitHub(webhookUrl: string) {
        const normalizedWebhookUrl = webhookUrl.trim().replace(/\/$/, "");
        const clientOrigin = window.location.origin;
        const manifest = {
            name: `Signet-${randomUuid().replace(/-/g, "").slice(0, 6)}`,
            url: normalizedWebhookUrl,
            hook_attributes: {
                url: `${normalizedWebhookUrl}/webhook/github`,
                active: true,
            },
            redirect_url: `${clientOrigin}/provider/github/app/callback`,
            setup_url: `${clientOrigin}/provider/github/app/setup`,
            public: false,
            default_permissions: {
                contents: "read",
                metadata: "read",
                pull_requests: "write",
                issues: "write",
                statuses: "write",
            },
            default_events: ["pull_request", "issue_comment", "pull_request_review_comment"],
        };
        const formEl = document.createElement("form");
        formEl.method = "POST";
        formEl.action = "https://github.com/settings/apps/new";
        const manifestInput = document.createElement("input");
        manifestInput.type = "hidden";
        manifestInput.name = "manifest";
        manifestInput.value = JSON.stringify(manifest);
        const stateInput = document.createElement("input");
        stateInput.type = "hidden";
        stateInput.name = "state";
        stateInput.value = randomUuid();
        formEl.append(manifestInput, stateInput);
        document.body.appendChild(formEl);
        formEl.submit();
        formEl.remove();
    }

    function handleQuickSetup(webhookUrl: string) {
        closeRegisterModal();
        postManifestToGitHub(webhookUrl);
    }

    function handleAppSaved() {
        closeRegisterModal();
        window.location.reload();
    }

    async function deleteApp() {
        if (!app) return;
        if (!(await openConfirm("Delete this GitHub App? All connected accounts will be removed."))) {
            return;
        }
        isDeletingApp = true;
        try {
            const res = await fetchApi("/github/app", { method: "DELETE" });
            if (res.ok) {
                window.location.reload();
            } else {
                const err = await res.json();
                await openAlert(err.error || "Failed to delete app");
            }
        } catch {
            await openAlert("Failed to delete app");
        } finally {
            isDeletingApp = false;
        }
    }

    async function deleteInstallation(installationId: number) {
        if (!app) return;
        if (!(await openConfirm("Remove this connected account? This will also remove it from GitHub."))) {
            return;
        }
        try {
            const res = await fetchApi(`/github/app/${app.id}/installation/${installationId}`, {
                method: "DELETE",
            });
            if (res.ok) {
                window.location.reload();
            } else {
                const err = await res.json();
                await openAlert(err.error || "Failed to remove connected account");
            }
        } catch {
            await openAlert("Failed to remove connected account");
        }
    }

    async function getInstallUrl() {
        if (!app) return;
        const newWindow = window.open("", "_blank");
        if (!newWindow) {
            await openAlert("Popup blocked. Please allow popups for this site.");
            return;
        }
        isAddingInstallation = true;
        try {
            const res = await fetchApi(`/github/app/${app.id}/install-url`);
            if (res.ok) {
                const { url } = await res.json();
                newWindow.location.href = url;
            } else {
                const err = await res.json();
                newWindow.close();
                await openAlert(err.error || "Failed to connect GitHub account");
            }
        } catch {
            newWindow.close();
            await openAlert("Failed to connect GitHub account");
        } finally {
            isAddingInstallation = false;
        }
    }
</script>

<Card title="GitHub" shadow>
    {#if app}
        <div class="space-y-5">
            <div class="flex items-center justify-between gap-3">
                <div class="flex min-w-0 items-center gap-2">
                    <GitProviderIcon provider="github" boxed />
                    <div class="ml-1.5 min-w-0">
                        <p class="truncate text-sm font-medium text-foreground">{app.slug}</p>
                        <p class="truncate text-xs text-muted-foreground">App ID: {app.appId}</p>
                    </div>
                </div>
                {#if canManage}
                    <button
                        type="button"
                        class="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive-muted hover:text-destructive disabled:cursor-not-allowed disabled:opacity-50"
                        aria-label="Delete GitHub App"
                        onclick={deleteApp}
                        disabled={isDeletingApp}>
                        <TrashIcon class="size-4" />
                    </button>
                {/if}
            </div>

            <div>
                <h4 class="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Connected Accounts
                </h4>
                {#if installationList.length > 0}
                    <div class="-mx-3 space-y-1">
                        {#each installationList as installation (installation.id)}
                            <GitHubInstallationItem
                                {installation}
                                {canManage}
                                onDelete={() => deleteInstallation(installation.id)} />
                        {/each}
                    </div>
                    {#if canManage}
                        <div class="mt-3 flex items-center justify-center">
                            <Button text onclick={getInstallUrl} disabled={isAddingInstallation}>
                                {isAddingInstallation ? "Opening..." : "Connect GitHub account"}
                            </Button>
                        </div>
                    {/if}
                {:else}
                    <div class="flex flex-col items-center py-2 text-center">
                        <p class="text-secondary-foreground">No connected accounts</p>
                        <p class="mt-1 text-sm text-muted-foreground">Connect a GitHub account or organization</p>
                        {#if canManage}
                            <Button primary onclick={getInstallUrl} disabled={isAddingInstallation} class="mt-4">
                                {isAddingInstallation ? "Opening..." : "Connect GitHub account"}
                            </Button>
                        {/if}
                    </div>
                {/if}
            </div>
        </div>
    {:else}
        <div class="space-y-4">
            <div class="flex flex-col items-center py-2 text-center">
                <p class="text-secondary-foreground">No GitHub App configured</p>
                <p class="mt-1 text-sm text-muted-foreground">Register a GitHub App to connect repositories</p>
                {#if canManage}
                    <Button primary onclick={openRegisterModal} class="mt-4">Connect GitHub App</Button>
                {/if}
            </div>
        </div>
    {/if}
</Card>

<Modal bind:open={registerModalOpen} onclose={closeRegisterModal} class="max-w-md">
    {#key registerFormKey}
        <GitHubAppForm onCancel={closeRegisterModal} onQuickSetup={handleQuickSetup} onSaved={handleAppSaved} />
    {/key}
</Modal>
