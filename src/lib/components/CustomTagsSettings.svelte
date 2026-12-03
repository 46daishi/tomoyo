<script>
    import { onMount } from 'svelte';
    import { confirm } from '@tauri-apps/plugin-dialog';
    import { ICONS } from '$lib/icons';
    import {
        createCustomTag,
        deleteCustomTag,
        getCustomTags,
        saveCustomTagOrder,
        updateCustomTag,
    } from '$lib/customTags.js';

    const DEFAULT_COLOR = '#89b4fa';

    let tags = $state(/** @type {any[]} */ ([]));
    let newName = $state('');
    let newColor = $state(DEFAULT_COLOR);
    let error = $state('');
    let loading = $state(true);
    let saving = $state(false);
    let savingOrder = $state(false);
    let draggedTagId = $state(/** @type {number | null} */ (null));
    let dropTargetId = $state(/** @type {number | null} */ (null));

    onMount(async () => {
        await loadTags();
    });

    async function loadTags() {
        loading = true;
        try {
            tags = await getCustomTags();
        } catch (e) {
            error = 'Could not load tags.';
        } finally {
            loading = false;
        }
    }

    async function addTag() {
        const name = newName.trim().replace(/^#+/, '');
        if (!name || saving) return;
        error = '';
        saving = true;
        try {
            const tag = await createCustomTag({ name, color: newColor });
            tags = [...tags, tag];
            newName = '';
            newColor = DEFAULT_COLOR;
        } catch (e) {
            error = /unique/i.test(String(e))
                ? 'A tag with that name already exists.'
                : 'Could not create the tag.';
        } finally {
            saving = false;
        }
    }

    /** @param {any} tag @param {string} value */
    async function commitName(tag, value) {
        const name = value.trim().replace(/^#+/, '');
        if (!name || name === tag.name) {
            if (!name) await loadTags();
            return;
        }
        error = '';
        try {
            await updateCustomTag({ id: tag.id, name, color: tag.color });
            tag.name = name;
        } catch (e) {
            error = /unique/i.test(String(e))
                ? 'A tag with that name already exists.'
                : 'Could not rename the tag.';
            await loadTags();
        }
    }

    /** @param {any} tag @param {string} color */
    async function commitColor(tag, color) {
        error = '';
        const previous = tag.color;
        tag.color = color;
        try {
            await updateCustomTag({ id: tag.id, name: tag.name, color });
        } catch (e) {
            tag.color = previous;
            error = 'Could not update the tag colour.';
        }
    }

    /** @param {DragEvent} event @param {any} tag */
    function startTagDrag(event, tag) {
        draggedTagId = tag.id;
        dropTargetId = null;
        event.dataTransfer?.setData('text/plain', String(tag.id));
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    }

    /** @param {DragEvent} event @param {any} tag */
    function dragOverTag(event, tag) {
        if (draggedTagId === null || draggedTagId === tag.id) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
        dropTargetId = tag.id;
    }

    function endTagDrag() {
        draggedTagId = null;
        dropTargetId = null;
    }

    /** @param {DragEvent} event @param {any} targetTag */
    async function dropTag(event, targetTag) {
        event.preventDefault();
        const from = tags.findIndex((tag) => tag.id === draggedTagId);
        const target = tags.findIndex((tag) => tag.id === targetTag.id);
        endTagDrag();
        if (savingOrder || from < 0 || target < 0 || from === target) return;

        error = '';
        const previous = tags;
        const next = [...tags];
        const [moved] = next.splice(from, 1);
        next.splice(from < target ? target - 1 : target, 0, moved);
        tags = next;
        savingOrder = true;
        try {
            await saveCustomTagOrder(next.map((tag) => tag.id));
        } catch (e) {
            tags = previous;
            error = 'Could not save the tag order.';
        } finally {
            savingOrder = false;
        }
    }

    /** @param {any} tag */
    async function removeTag(tag) {
        const yes = await confirm(
            `Delete the tag "#${tag.name}"? It will be removed from every word using it.`,
            { title: 'Delete tag', kind: 'warning' }
        );
        if (!yes) return;

        error = '';
        try {
            await deleteCustomTag(tag.id);
            tags = tags.filter((t) => t.id !== tag.id);
        } catch (e) {
            error = 'Could not delete the tag.';
        }
    }
</script>

<div class="tag-manager">
    <p class="tag-manager-hint">
        Custom tags are separate from media tags. Use them to group words in the dictionary
        and to build review sets. Drag tags to change their order.
    </p>

    <div class="tag-create-row">
        <label class="tag-color-picker" title="New tag colour">
            <input type="color" bind:value={newColor} aria-label="New tag colour" />
        </label>
        <input
            class="modal-input tag-name-input"
            type="text"
            placeholder="New tag name…"
            bind:value={newName}
            oninput={() => (error = '')}
            onkeydown={(event) => {
                if (event.key === 'Enter') {
                    event.preventDefault();
                    addTag();
                }
            }}
            spellcheck="false"
        />
        <button
            type="button"
            class="modal-btn primary tag-add-btn"
            disabled={!newName.trim().replace(/^#+/, '') || saving}
            onclick={addTag}
        >
            Add tag
        </button>
    </div>

    {#if error}<p class="tag-manager-error">{error}</p>{/if}

    {#if loading}
        <p class="tag-manager-empty">Loading tags…</p>
    {:else if tags.length === 0}
        <p class="tag-manager-empty">No custom tags yet.</p>
    {:else}
        <div class="tag-rows" role="list">
            {#each tags as tag (tag.id)}
                <div
                    class="tag-row"
                    class:dragging={draggedTagId === tag.id}
                    class:drop-target={dropTargetId === tag.id}
                    role="listitem"
                    ondragover={(event) => dragOverTag(event, tag)}
                    ondrop={(event) => dropTag(event, tag)}
                >
                    <button
                        type="button"
                        class="tag-drag-handle"
                        title="Drag to reorder"
                        aria-label={`Reorder #${tag.name}`}
                        draggable={!savingOrder}
                        ondragstart={(event) => startTagDrag(event, tag)}
                        ondragend={endTagDrag}
                    >⠿</button>
                    <label class="tag-color-picker" title={`${tag.name} colour`}>
                        <input
                            type="color"
                            value={tag.color}
                            aria-label={`${tag.name} colour`}
                            onchange={(event) => commitColor(tag, event.currentTarget.value)}
                        />
                    </label>
                    <input
                        class="modal-input tag-name-input"
                        type="text"
                        value={tag.name}
                        aria-label="Tag name"
                        onblur={(event) => commitName(tag, event.currentTarget.value)}
                        onkeydown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        spellcheck="false"
                    />
                    <button
                        type="button"
                        class="tag-delete-btn"
                        title={`Delete #${tag.name}`}
                        aria-label={`Delete #${tag.name}`}
                        onclick={() => removeTag(tag)}
                    >{@html ICONS.trash}</button>
                </div>
            {/each}
        </div>
    {/if}
</div>

<style>
    .tag-manager {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        width: 100%;
        min-width: 0;
    }

    .tag-manager-hint {
        margin: 0;
        font-size: 0.82rem;
        line-height: 1.5;
        color: var(--theme-textSecondary, #b3b3b3);
        max-width: 46rem;
    }

    .tag-create-row {
        display: flex;
        align-items: center;
        gap: 0.55rem;
    }

    .tag-name-input {
        flex: 1;
        min-width: 0;
    }

    .tag-add-btn {
        flex: 0 0 auto;
        padding: 0.6em 1.1em;
    }

    .tag-add-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
        transform: none;
    }

    .tag-rows {
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
    }

    .tag-row {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        padding: 0.45rem 0.55rem;
        border: 1px solid color-mix(in srgb, var(--theme-border, #404040) 70%, transparent);
        border-radius: 10px;
        background: color-mix(in srgb, var(--theme-background, #1a1a1a) 50%, transparent);
    }

    .tag-drag-handle {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.15rem;
        height: 1.5rem;
        padding: 0;
        border: 0;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        font: inherit;
        font-size: 1rem;
        line-height: 1;
        cursor: grab;
        flex-shrink: 0;
    }

    .tag-drag-handle:hover {
        color: var(--theme-primary, #36b7bd);
    }

    .tag-drag-handle:active {
        cursor: grabbing;
    }

    .tag-row.dragging {
        opacity: 0.45;
    }

    .tag-row.drop-target {
        border-color: var(--theme-primary, #36b7bd);
    }

    .tag-color-picker {
        display: flex;
        flex-shrink: 0;
        cursor: pointer;
    }

    .tag-color-picker input[type="color"] {
        appearance: none;
        -webkit-appearance: none;
        width: 1.75rem;
        height: 1.75rem;
        border-radius: 50%;
        border: 2px solid var(--theme-border, #404040);
        background: none;
        padding: 0;
        cursor: pointer;
    }

    .tag-color-picker input[type="color"]::-webkit-color-swatch-wrapper {
        padding: 0;
    }

    .tag-color-picker input[type="color"]::-webkit-color-swatch {
        border: none;
        border-radius: 50%;
    }

    .tag-color-picker input[type="color"]::-moz-color-swatch {
        border: none;
        border-radius: 50%;
    }

    .tag-delete-btn {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1rem;
        height: 1rem;
        padding: 0;
        border: none;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        flex-shrink: 0;
        transition: color 0.15s ease;
    }

    .tag-delete-btn:hover {
        color: #f38ba8;
    }

    .tag-delete-btn :global(svg) {
        width: 100%;
        height: 100%;
    }

    .tag-manager-error {
        margin: 0;
        font-size: 0.8rem;
        color: #f38ba8;
    }

    .tag-manager-empty {
        margin: 0;
        padding: 0.6rem 0;
        font-size: 0.85rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    @media (max-width: 720px) {
        .tag-create-row {
            flex-wrap: wrap;
        }

        .tag-name-input {
            min-width: 10rem;
        }
    }
</style>
