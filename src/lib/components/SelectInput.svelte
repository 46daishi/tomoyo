<script>
    /**
     * A styled native <select> used for profile switching and time-range
     * selection. Replaces TimeRangeSelector and all .profile-select instances.
     *
     * @type {Array<{ value: string, label: string }>}
     */
    export let options = [];
    /** Currently selected value. */
    export let value = "";
    /** When true, the select is non-interactive and visually dimmed. */
    export let disabled = false;
</script>

<select class="select-input" {value} {disabled} on:change>
    {#each options as opt (opt.value)}
        <option value={opt.value}>{opt.label}</option>
    {/each}
</select>

<style>
    .select-input {
        background-color: var(--theme-surface, #2d2d2d);
        color: var(--theme-text, #f6f6f6);
        border: 1.5px solid color-mix(in srgb, var(--theme-border, #404040) 55%, var(--theme-textSecondary, #b3b3b3));
        border-radius: 8px;
        min-height: 2.5rem;
        box-sizing: border-box;
        padding: 0.45rem 2.4rem 0.45rem 0.8rem;
        font-size: 0.9rem;
        font-weight: 500;
        font-family: inherit;
        cursor: pointer;
        appearance: none;
        min-width: 100px;
        background-image: var(--dropdown-chevron-image);
        background-position: right 0.75rem center;
        background-repeat: no-repeat;
        background-size: 1.25rem 1.25rem;
        transition:
            border-color 0.2s,
            background-color 0.2s,
            box-shadow 0.2s;
    }

    .select-input:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--theme-border, #404040) 25%, var(--theme-textSecondary, #b3b3b3));
        background-color: color-mix(in srgb, var(--theme-surface, #2d2d2d) 94%, var(--theme-text, #f6f6f6));
    }

    .select-input:focus-visible {
        outline: none;
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 24%, transparent);
    }

    .select-input option {
        background: var(--theme-surface, #2d2d2d);
        color: var(--theme-text, #f6f6f6);
    }

    .select-input:disabled {
        opacity: 0.65;
        cursor: not-allowed;
    }
</style>
