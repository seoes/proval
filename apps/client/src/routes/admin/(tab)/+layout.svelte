<script lang="ts">
    import { page } from "$app/state";
    import DefaultLayout from "$lib/components/layout/DefaultLayout.svelte";
    import type { LayoutProps } from "./$types";

    let { data, children }: LayoutProps = $props();

    const tabList = [
        { label: "Instance", href: "/admin" },
        { label: "Users", href: "/admin/user" },
    ];
</script>

<DefaultLayout title="Admin" narrow>
    {#if data.auth.user?.role === "admin"}
        <nav class="mb-6 inline-flex gap-0.5 rounded-lg bg-card p-1 elevated" aria-label="Admin">
            {#each tabList as tab (tab.href)}
                <a
                    href={tab.href}
                    aria-current={page.url.pathname === tab.href ? "page" : undefined}
                    class="rounded-md px-3 py-1.5 text-sm font-medium transition-colors {page.url.pathname === tab.href
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground'}">
                    {tab.label}
                </a>
            {/each}
        </nav>
    {/if}
    {@render children()}
</DefaultLayout>
