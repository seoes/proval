<script lang="ts">
    interface Props {
        label?: string;
        checked?: boolean;
        disabled?: boolean;
        onchange?: (event: Event) => void;
    }
    let { label, checked = $bindable(false), disabled = false, onchange }: Props = $props();

    const classList =
        "h-5 w-9 rounded-full bg-switch-track transition-colors duration-300 ease-in-out peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-card after:absolute after:top-[2px] after:left-[2px] after:h-4 after:w-4 after:rounded-full after:bg-switch-thumb after:shadow after:transition-transform after:duration-300 after:ease-[cubic-bezier(0.34,1.56,0.64,1)] after:content-[''] peer-checked:after:translate-x-4";
</script>

<label
    class="relative inline-flex cursor-pointer items-center"
    class:cursor-not-allowed={disabled}
    class:opacity-40={disabled}>
    <input type="checkbox" class="peer sr-only" aria-label={label} bind:checked {disabled} {onchange} />
    <div class={classList}></div>
</label>
