<script lang="ts">
    import { navigating } from "$app/state";

    const duration = 300;
    const isNavigating = $derived(navigating.to !== null);
    let bar = $state({ progress: 0, visible: false });

    $effect(() => {
        if (!isNavigating) return;

        // A new bar starts from zero even if the previous one was fading out.
        bar = { progress: 15, visible: true };
        const timer = setInterval(() => {
            bar.progress += 10;
            if (bar.progress >= 85) clearInterval(timer);
        }, 700);

        return () => {
            clearInterval(timer);
            bar.progress = 100;
        };
    });

    $effect(() => {
        if (bar.progress !== 100) return;

        const fade = setTimeout(() => (bar.visible = false), duration);
        const reset = setTimeout(() => (bar.progress = 0), duration * 2);
        return () => {
            clearTimeout(fade);
            clearTimeout(reset);
        };
    });
</script>

{#if bar.progress > 0}
    {#key bar}
        <div
            role="progressbar"
            aria-label="Loading page"
            class="pointer-events-none fixed inset-x-0 top-0 z-60 h-[2px] origin-left scale-x-(--progress) bg-primary transition-[scale,opacity] ease-out motion-reduce:transition-none starting:scale-x-0 starting:opacity-0"
            class:opacity-0={!bar.visible}
            style:--progress={bar.progress / 100}
            style:transition-duration="{duration}ms">
        </div>
    {/key}
{/if}
