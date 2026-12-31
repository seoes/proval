<script lang="ts">
    import SummaryPannel from "$lib/components/molecule/SummaryPannel.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import { UserIcon } from "phosphor-svelte";
    import { openConfirm, openAlert } from "$lib/store/modal";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import { formatLocalDateOnly } from "$lib/utils/date.js";
    import type { UserResponse } from "@proval/types";
    import { SvelteSet } from "svelte/reactivity";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let userList = $derived(data.userList);
    const deletingIdSet = new SvelteSet<string>();
    let selectedUser = $state<UserResponse | null>(null);
    let detailModalOpen = $state(false);

    const adminCount = $derived(userList.filter((user) => user.role === "admin").length);

    function formatJoinedLabel(value: string | Date): string {
        const date = value instanceof Date ? value : new Date(value);
        if (Number.isNaN(date.getTime())) {
            return `Joined ${String(value)}`;
        }
        return `Joined ${formatLocalDateOnly(date)}`;
    }

    function openUserDetail(user: UserResponse) {
        selectedUser = user;
        detailModalOpen = true;
    }

    function closeUserDetail() {
        detailModalOpen = false;
        selectedUser = null;
    }

    function isDeleteDisabled(user: UserResponse): boolean {
        if (user.id === data.auth.user?.id) {
            return true;
        }
        if (user.role === "admin" && adminCount <= 1) {
            return true;
        }
        return false;
    }

    async function onDelete(user: UserResponse) {
        const confirmed = await openConfirm(
            `This permanently removes ${user.email} from this Proval instance. This action cannot be undone.`,
            {
                title: "Remove User",
                confirmText: "Remove",
            },
        );
        if (!confirmed) {
            return;
        }
        deletingIdSet.add(user.id);
        try {
            const response = await fetchApi(`/user/${user.id}`, { method: "DELETE" });
            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                const message = typeof body.error === "string" ? body.error : "Failed to delete user";
                await openAlert(message);
                return;
            }
            userList = userList.filter((row) => row.id !== user.id);
            if (selectedUser?.id === user.id) {
                closeUserDetail();
            }
        } finally {
            deletingIdSet.delete(user.id);
        }
    }
</script>

<div class="mb-4 grid max-w-md gap-3 {data.auth.isSsoConfigured ? 'grid-cols-3' : 'grid-cols-2'}">
    <SummaryPannel label="Total User" value={userList.length} />
    <SummaryPannel label="Admin" value={adminCount} />
    {#if data.auth.isSsoConfigured}
        <SummaryPannel label="SSO" value={userList.filter((user) => user.hasOidc).length} />
    {/if}
</div>

{#if userList.length === 0}
    <div class="surface px-4 py-8 text-center">
        <p class="text-sm text-muted-foreground">No users.</p>
    </div>
{:else}
    <div class="space-y-1 surface">
        {#each userList as user (user.id)}
            <button
                type="button"
                class="flex w-full cursor-pointer items-center gap-2 rounded-lg bg-muted/50 px-4 py-2.5 text-left transition-colors hover:bg-muted"
                onclick={() => openUserDetail(user)}
                aria-label={`View ${user.email}`}>
                <span
                    class="flex size-8 shrink-0 items-center justify-center rounded-full bg-card select-none"
                    aria-hidden="true">
                    <UserIcon class="size-4 text-muted-foreground" weight="fill" />
                </span>
                <span class="min-w-0 truncate text-sm text-foreground">{user.email}</span>
                {#if user.role === "admin"}
                    <Badge class="shrink-0 select-none" variant="primary">admin</Badge>
                {/if}
                {#if data.auth.isSsoConfigured && user.hasOidc}
                    <Badge class="shrink-0 select-none" variant="success">SSO</Badge>
                {/if}
            </button>
        {/each}
    </div>
{/if}

{#if selectedUser}
    <Modal bind:open={detailModalOpen} onclose={() => (selectedUser = null)} class="max-w-md">
        <h3 class="mb-4 text-lg font-semibold tracking-tight text-foreground">User</h3>
        <div class="space-y-3">
            <div class="flex min-w-0 items-center gap-2">
                <span
                    class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted"
                    aria-hidden="true">
                    <UserIcon class="size-5 text-muted-foreground" weight="fill" />
                </span>
                <p class="min-w-0 truncate text-base font-medium text-foreground">{selectedUser.email}</p>
                {#if selectedUser.role === "admin"}
                    <Badge class="shrink-0" variant="primary">admin</Badge>
                {/if}
                {#if data.auth.isSsoConfigured && selectedUser.hasOidc}
                    <Badge class="shrink-0" variant="success">SSO</Badge>
                {/if}
            </div>

            <p class="text-sm text-muted-foreground">{formatJoinedLabel(selectedUser.createdAt)}</p>
            <p class="text-sm text-muted-foreground">
                Last active {selectedUser.lastActiveAt
                    ? `${formatTimeAgo(new Date(selectedUser.lastActiveAt))}`
                    : "unknown"}
            </p>
        </div>

        <div class="mt-6 flex items-center justify-between gap-3">
            <Button
                text
                type="button"
                class="disabled:cursor-not-allowed"
                disabled={isDeleteDisabled(selectedUser) || deletingIdSet.has(selectedUser.id)}
                onclick={() => {
                    if (selectedUser) {
                        void onDelete(selectedUser);
                    }
                }}>
                Remove User
            </Button>
            <Button primary type="button" onclick={closeUserDetail}>Close</Button>
        </div>
    </Modal>
{/if}
