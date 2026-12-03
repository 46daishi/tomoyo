<script module>
    let nextPickerInstance = 0;
</script>

<script>
    import { onMount } from 'svelte';
    import { ICONS } from '$lib/icons';
    import WordTagPicker from '$lib/components/WordTagPicker.svelte';

    const pickerInstance = ++nextPickerInstance;

    let {
        wordId,
        tags = [],
        hasAnyTags = false,
        wordLabel = '',
        onChanged = () => {},
    } = $props();

    let localOverride = $state(/** @type {any[] | null} */ (null));
    let localTags = $derived(localOverride ?? tags ?? []);
    let pickerOpen = $state(false);
    let pickerPos = $state({ x: 0, y: 0 });
    let showAddLabel = $derived(localTags.length === 0 && !hasAnyTags);

    // Only one floating picker should be open at a time. The plus button
    // stops pointerdown so its own picker is not closed by the outside-click
    // handler; this event closes pickers belonging to other word cards.
    onMount(() => {
        /** @param {Event} event */
        const handleOtherPicker = (event) => {
            if (/** @type {CustomEvent} */ (event).detail !== pickerInstance) pickerOpen = false;
        };
        window.addEventListener('tomoyo:tag-picker-open', handleOtherPicker);
        return () => window.removeEventListener('tomoyo:tag-picker-open', handleOtherPicker);
    });

    $effect(() => {
        wordId;
        tags;
        localOverride = null;
    });

    /** @param {MouseEvent} event */
    function openPicker(event) {
        if (pickerOpen) {
            pickerOpen = false;
            return;
        }
        window.dispatchEvent(
            new CustomEvent('tomoyo:tag-picker-open', { detail: pickerInstance })
        );
        const rect = /** @type {HTMLElement} */ (event.currentTarget).getBoundingClientRect();
        pickerPos = { x: rect.left, y: rect.bottom + 6 };
        pickerOpen = true;
    }

    /** @param {any[]} next */
    function handlePickerChange(next) {
        localOverride = next;
        onChanged(next);
    }
</script>

<span class="custom-tags">
    {#each localTags as tag (tag.id)}
        <span
            class="custom-tag-pill"
            style={`--tag-color: ${tag.color}`}
            title="Custom tag"
        >
            <span class="custom-tag-name">#{tag.name}</span>
        </span>
    {/each}
    <button
        type="button"
        class="add-tag-btn"
        class:empty={showAddLabel}
        data-tag-toggle
        title="Add tag"
        aria-label="Add tag"
        aria-haspopup="dialog"
        aria-expanded={pickerOpen}
        onclick={openPicker}
        onpointerdown={(event) => event.stopPropagation()}
    >
        <span class="add-tag-icon">{@html ICONS.plus}</span>
        {#if showAddLabel}<span class="add-tag-label">Add tag</span>{/if}
    </button>
</span>

{#if pickerOpen}
    <WordTagPicker
        bind:show={pickerOpen}
        {wordId}
        {wordLabel}
        x={pickerPos.x}
        y={pickerPos.y}
        onChange={handlePickerChange}
    />
{/if}

<style>
    .custom-tags {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.5rem;
    }

    .custom-tag-pill {
        display: inline-flex;
        align-items: center;
        font-size: 0.7rem;
        font-weight: 600;
        color: var(--tag-color, #89b4fa);
        line-height: 1.4;
    }

    .add-tag-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        padding: 0;
        border: none;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        font: inherit;
        font-size: 0.7rem;
        font-weight: 600;
        line-height: 1.4;
        cursor: pointer;
        transition: color 0.15s ease;
    }

    .add-tag-btn:hover {
        color: var(--theme-primary, #36b7bd);
    }

    .add-tag-icon {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 0.65rem;
        height: 0.65rem;
    }

    .add-tag-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .add-tag-btn.empty {
        padding: 0.12rem 0.45rem;
        border: 1px dashed color-mix(in srgb, var(--theme-border, #404040) 80%, transparent);
        border-radius: 999px;
    }

    .add-tag-btn.empty:hover {
        border-color: var(--theme-primary, #36b7bd);
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 8%, transparent);
    }
</style>
