<script lang="ts">
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import SummaryPannel from "$lib/components/molecule/SummaryPannel.svelte";
    import Badge from "$lib/components/atom/Badge.svelte";
    import Button from "$lib/components/atom/Button.svelte";
    import Modal from "$lib/components/atom/Modal.svelte";
    import Select from "$lib/components/atom/Select.svelte";
    import { UserIcon } from "phosphor-svelte";
    import { openConfirm, openAlert } from "$lib/store/modal";
    import fetchApi, { formatTimeAgo } from "$lib/utils";
    import { formatLocalDateOnly } from "$lib/utils/date.js";
    import { userRoleValueList } from "@proval/types";
    import type { UserResponse, UserRole } from "@proval/types";
    import { SvelteSet } from "svelte/reactivity";
    import type { PageProps } from "./$types";

    let { data }: PageProps = $props();

    let userList = $derived(data.userList);
    const deletingIdSet = new SvelteSet<string>();
    let selectedUser = $state<UserResponse | null>(null);
    let detailModalOpen = $state(false);
    let isUpdatingRole = $state(false);

    const roleOptionList = userRoleValueList.map((role) => ({
        value: role,
        label: role.charAt(0).toUpperCase() + role.slice(1),
    }));

    const adminCount = $derived(userList.filter((user) => user.role === "admin").length);
    const maintainerCount = $derived(userList.filter((user) => user.role === "maintainer").length);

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

    async function onRoleChange(user: UserResponse, nextRole: UserRole) {
        if (nextRole === user.role || isUpdatingRole || user.id === data.auth.user?.id) {
            return;
        }
        isUpdatingRole = true;
        try {
            const response = await fetchApi(`/user/${user.id}/role`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: nextRole }),
            });
            if (!response.ok) {
                const body = await response.json().catch(() => ({}));
                const message = typeof body.error === "string" ? body.error : "Failed to update user role";
                await openAlert(message);
                return;
            }
            const updated = (await response.json()) as UserResponse;
            userList = userList.map((row) => (row.id === updated.id ? updated : row));
            if (selectedUser?.id === updated.id) {
                selectedUser = updated;
            }
        } catch {
            await openAlert("Failed to update user role");
        } finally {
            isUpdatingRole = false;
        }
    }

    async function onDelete(user: UserResponse) {
        const confirmed = await openConfirm(
            `This permanently removes ${user.email} from this Signet instance. This action cannot be undone.`,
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

<DefaultLayout title="User">
    <div class="mb-4 grid max-w-xl grid-cols-3 gap-3">
        <SummaryPannel label="Total User" value={userList.length} />
        <SummaryPannel label="Admin" value={adminCount} />
        <SummaryPannel label="Maintainer" value={maintainerCount} />
    </div>

    {#if userList.length === 0}
        <div class="surface px-4 py-8 text-center">
            <p class="text-sm text-muted-foreground">No users.</p>
        </div>
    {:else}
        <div class="space-y-1 surface">
            {#each userList as user (user.id)}
                <div
                    class="flex w-full items-center justify-between gap-3 rounded-lg bg-muted/50 px-4 py-2.5 transition-colors hover:bg-muted">
                    <button
                        type="button"
                        class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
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
                        {:else if user.role === "maintainer"}
                            <Badge class="shrink-0 select-none" variant="warning">maintainer</Badge>
                        {:else}
                            <Badge class="shrink-0 select-none">user</Badge>
                        {/if}
                    </button>
                    <div class="w-36 shrink-0">
                        <Select
                            options={roleOptionList}
                            value={user.role}
                            disabled={user.id === data.auth.user?.id || isUpdatingRole}
                            onValueChange={(nextRole) => {
                                void onRoleChange(user, nextRole);
                            }} />
                    </div>
                </div>
            {/each}
        </div>
    {/if}
</DefaultLayout>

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
                {:else if selectedUser.role === "maintainer"}
                    <Badge class="shrink-0" variant="warning">maintainer</Badge>
                {/if}
            </div>

            <Select
                label="Role"
                options={roleOptionList}
                value={selectedUser.role}
                disabled={selectedUser.id === data.auth.user?.id || isUpdatingRole}
                onValueChange={(nextRole) => {
                    if (selectedUser) {
                        void onRoleChange(selectedUser, nextRole);
                    }
                }} />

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
