<script>
    import { untrack } from 'svelte';
    import { portal } from '$lib/actions/portal.js';
    import { ICONS } from '$lib/icons';
    import {
        addCustomTagToWord,
        createCustomTag,
        getCustomTags,
        getCustomTagsForWord,
        removeCustomTagFromWord,
    } from '$lib/customTags.js';

    let {
        show = $bindable(false),
        wordId = null,
        wordLabel = '',
        selectionOnly = false,
        selectedTagIds = [],
        x = 0,
        y = 0,
        onChange = () => {},
    } = $props();

    let allTags = $state(/** @type {Array<{ id: number, name: string, color: string, sort_order: number }>} */ ([]));
    let selectedIds = $state(new Set());
    let query = $state('');
    let newName = $state('');
    let newColor = $state('#89b4fa');
    let creatingTag = $state(false);
    let error = $state('');
    let loading = $state(true);
    let creating = $state(false);
    let menuEl = $state(/** @type {HTMLElement | null} */ (null));
    let searchInput = $state(/** @type {HTMLInputElement | null} */ (null));
    let style = $state('');
    let requestId = 0;

    let searchName = $derived(query.trim().replace(/^#+/, ''));
    let searchTerm = $derived(searchName.toLowerCase());

    let filteredTags = $derived(
        searchTerm
            ? allTags.filter((tag) => tag.name.toLowerCase().includes(searchTerm))
            : allTags
    );

    /** @param {number | null} id @param {boolean} selectOnly @param {number[]} initialSelectedIds */
    async function load(id, selectOnly, initialSelectedIds) {
        const request = ++requestId;
        loading = true;
        error = '';
        try {
            const [tags, wordTags] = await Promise.all([
                getCustomTags(),
                selectOnly || id === null ? Promise.resolve([]) : getCustomTagsForWord(id),
            ]);
            if (request !== requestId) return;
            allTags = tags;
            const existingIds = new Set(tags.map((tag) => tag.id));
            selectedIds = new Set(
                selectOnly
                    ? initialSelectedIds.filter((/** @type {number} */ tagId) => existingIds.has(tagId))
                    : wordTags.map((tag) => tag.id)
            );
            query = '';
            newName = '';
            newColor = '#89b4fa';
            creatingTag = false;
        } catch (e) {
            if (request !== requestId) return;
            error = 'Could not load tags.';
        } finally {
            if (request === requestId) loading = false;
        }
    }

    $effect(() => {
        const id = wordId;
        const selectOnly = selectionOnly;
        const initialSelectedIds = untrack(() => selectedTagIds);
        if (show) {
            style = `left: ${x}px; top: ${y}px;`;
            load(id, selectOnly, initialSelectedIds);
        }
    });

    // Clamp into the viewport once the popup's real size is known. A
    // ResizeObserver keeps the position correct as the tag list loads or the
    // search narrows it, since the initial loading state is much shorter.
    $effect(() => {
        if (!show || !menuEl) return;
        const el = menuEl;

        const clamp = () => {
            const rect = el.getBoundingClientRect();
            const padding = 8;
            let left = x;
            let top = y;

            if (left + rect.width > window.innerWidth - padding) {
                left = Math.max(padding, window.innerWidth - rect.width - padding);
            }
            if (top + rect.height > window.innerHeight - padding) {
                top = Math.max(padding, y - rect.height - 28);
            }
            style = `left: ${left}px; top: ${top}px;`;
        };

        clamp();
        const observer = new ResizeObserver(clamp);
        observer.observe(el);
        searchInput?.focus();

        return () => observer.disconnect();
    });

    function close() {
        show = false;
    }

    /** @param {PointerEvent} event */
    function handlePointerDown(event) {
        const target = /** @type {HTMLElement | null} */ (event.target);
        if (menuEl && !menuEl.contains(target)) close();
    }

    /** @param {KeyboardEvent} event */
    function handleKeydown(event) {
        if (event.key === 'Escape') close();
    }

    /** @param {Set<number>} [ids] */
    function emitChange(ids = selectedIds) {
        onChange(allTags.filter((tag) => ids.has(tag.id)));
    }

    // Tag writes are queued so rapid clicks cannot land out of order. The UI
    // updates optimistically and the affected tag is reverted on failure.
    let mutationQueue = Promise.resolve();

    /** @param {any} tag */
    function toggleTag(tag) {
        error = '';
        const wasSelected = selectedIds.has(tag.id);
        const next = new Set(selectedIds);
        if (wasSelected) next.delete(tag.id);
        else next.add(tag.id);
        selectedIds = next;
        emitChange(next);

        if (selectionOnly) return;

        mutationQueue = mutationQueue.then(async () => {
            try {
                if (wasSelected && wordId !== null) {
                    await removeCustomTagFromWord({ wordId, tagId: tag.id });
                } else if (wordId !== null) {
                    await addCustomTagToWord({ wordId, tagId: tag.id });
                }
            } catch (e) {
                error = 'Could not update the tag.';
                const current = new Set(selectedIds);
                if (wasSelected) current.add(tag.id);
                else current.delete(tag.id);
                selectedIds = current;
                emitChange(current);
            }
        });
    }

    function startCreatingTag() {
        newName = searchName;
        newColor = '#89b4fa';
        creatingTag = true;
    }

    async function createAndAdd() {
        const name = newName.trim().replace(/^#+/, '');
        if (!name || creating) return;
        error = '';
        creating = true;
        try {
            const tag = await createCustomTag({ name, color: newColor });
            if (!selectionOnly && wordId !== null) {
                await addCustomTagToWord({ wordId, tagId: tag.id });
            }
            allTags = [...allTags, tag].sort(
                (a, b) =>
                    a.sort_order - b.sort_order ||
                    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
            );
            const next = new Set(selectedIds);
            next.add(tag.id);
            selectedIds = next;
            query = '';
            newName = '';
            newColor = '#89b4fa';
            creatingTag = false;
            emitChange(next);
        } catch (e) {
            error = /unique/i.test(String(e))
                ? 'A tag with that name already exists.'
                : 'Could not create the tag.';
        } finally {
            creating = false;
        }
    }

    /** @param {KeyboardEvent} event */
    function handleCreateKeydown(event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            createAndAdd();
        }
    }
</script>

<svelte:window onpointerdown={handlePointerDown} onkeydown={handleKeydown} />

{#if show}
    <div
        class="tag-picker"
        {style}
        bind:this={menuEl}
        use:portal
        role="dialog"
        aria-label={`Tags for ${wordLabel || 'word'}`}
    >
        <div class="tag-picker-head">
            <span class="tag-picker-title">Tags</span>
            {#if wordLabel}<span class="tag-picker-word">{wordLabel}</span>{/if}
            <button type="button" class="tag-picker-close" title="Close" aria-label="Close" onclick={close}>
                {@html ICONS.close}
            </button>
        </div>

        <div class="tag-picker-search">
            <span class="tag-picker-search-icon">{@html ICONS.magnify}</span>
            <input
                bind:this={searchInput}
                class="tag-picker-input"
                type="text"
                placeholder="Search tags…"
                bind:value={query}
                spellcheck="false"
            />
        </div>

        <div class="tag-picker-list">
            {#if loading}
                <p class="tag-picker-empty">Loading tags…</p>
            {:else if creatingTag}
                <p class="tag-picker-empty">Choose a colour and create your new tag.</p>
            {:else if filteredTags.length === 0}
                <p class="tag-picker-empty">
                    {allTags.length === 0
                        ? 'No tags yet. Search for a tag name to create one.'
                        : 'No tags match your search.'}
                </p>
            {:else}
                {#each filteredTags as tag (tag.id)}
                    {@const selected = selectedIds.has(tag.id)}
                    <button
                        type="button"
                        class="tag-picker-option"
                        class:selected
                        aria-pressed={selected}
                        onclick={() => toggleTag(tag)}
                    >
                        <span class="tag-dot" style={`--tag-color: ${tag.color}`}></span>
                        <span class="tag-option-name">#{tag.name}</span>
                        {#if selected}<span class="tag-option-check">{@html ICONS.check}</span>{/if}
                    </button>
                {/each}
            {/if}
        </div>

        {#if !loading && creatingTag}
            <div class="tag-picker-create">
                <label class="tag-color-picker" title="New tag colour">
                    <input type="color" bind:value={newColor} aria-label="New tag colour" />
                </label>
                <input
                    class="tag-picker-input tag-create-input"
                    type="text"
                    placeholder="New tag name…"
                    bind:value={newName}
                    onkeydown={handleCreateKeydown}
                    spellcheck="false"
                />
                <button
                    type="button"
                    class="tag-create-btn"
                    title="Create tag"
                    aria-label="Create tag"
                    disabled={!newName.trim().replace(/^#+/, '') || creating}
                    onclick={createAndAdd}
                >{@html ICONS.check}</button>
                <button
                    type="button"
                    class="tag-create-cancel"
                    onclick={() => (creatingTag = false)}
                >Cancel</button>
            </div>
        {:else if !loading && searchTerm && filteredTags.length === 0}
            <button type="button" class="tag-create-option" onclick={startCreatingTag}>
                <span class="tag-create-option-icon">{@html ICONS.plus}</span>
                Create #{searchName}
            </button>
        {/if}
        {#if error}<p class="tag-picker-error">{error}</p>{/if}
    </div>
{/if}

<style>
    .tag-picker {
        position: fixed;
        z-index: 1100;
        width: min(320px, calc(100vw - 16px));
        max-height: min(460px, calc(100vh - 16px));
        display: flex;
        flex-direction: column;
        gap: 0.55rem;
        padding: 0.7rem;
        background: var(--theme-surface, #2d2d2d);
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
        box-sizing: border-box;
    }

    .tag-picker-head {
        display: flex;
        align-items: baseline;
        gap: 0.45rem;
        padding: 0 0.15rem;
        min-width: 0;
    }

    .tag-picker-title {
        font-size: 0.9rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
    }

    .tag-picker-word {
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tag-picker-close {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1rem;
        height: 1rem;
        margin-left: auto;
        padding: 0;
        border: none;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        flex-shrink: 0;
    }

    .tag-picker-close:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .tag-picker-close :global(svg),
    .tag-picker-search-icon :global(svg),
    .tag-create-btn :global(svg) {
        width: 100%;
        height: 100%;
    }

    .tag-picker-search {
        position: relative;
        display: flex;
        align-items: center;
    }

    .tag-picker-search-icon {
        font-family: "Symbols Nerd Font";
        position: absolute;
        left: 0.7rem;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 0.8rem;
        height: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
        pointer-events: none;
    }

    .tag-picker-input {
        width: 100%;
        box-sizing: border-box;
        background: color-mix(in srgb, var(--theme-background, #1a1a1a) 92%, #fff 2%);
        border: 1.5px solid var(--theme-border, #404040);
        border-radius: 8px;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.82rem;
        padding: 0.45rem 0.6rem;
        outline: none;
        transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .tag-picker-search .tag-picker-input {
        padding-left: 2rem;
    }

    .tag-picker-input::placeholder {
        color: var(--theme-textSecondary, #b3b3b3);
        opacity: 0.7;
    }

    .tag-picker-input:focus {
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, transparent);
    }

    .tag-picker-list {
        display: flex;
        flex-direction: column;
        gap: 0.15rem;
        overflow-y: auto;
        min-height: 2.5rem;
        max-height: 260px;
        padding-right: 0.1rem;
    }

    .tag-picker-list::-webkit-scrollbar {
        width: 5px;
    }

    .tag-picker-list::-webkit-scrollbar-thumb {
        background: var(--theme-border, #404040);
        border-radius: 3px;
    }

    .tag-picker-option {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        width: 100%;
        padding: 0.45rem 0.55rem;
        border: none;
        border-radius: 7px;
        background: none;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.84rem;
        text-align: left;
        cursor: pointer;
        transition: background 0.12s ease;
    }

    .tag-picker-option:hover {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 12%, transparent);
    }

    .tag-picker-option.selected {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, transparent);
        font-weight: 600;
    }

    .tag-dot {
        width: 0.7rem;
        height: 0.7rem;
        border-radius: 50%;
        background: var(--tag-color, #89b4fa);
        flex-shrink: 0;
    }

    .tag-option-name {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .tag-option-check {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 0.75rem;
        height: 0.75rem;
        color: var(--theme-primary, #36b7bd);
        flex-shrink: 0;
    }

    .tag-option-check :global(svg) {
        width: 100%;
        height: 100%;
    }

    .tag-picker-empty {
        margin: 0;
        padding: 0.65rem 0.35rem;
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
        text-align: center;
    }

    .tag-picker-create {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.4rem;
        padding-top: 0.55rem;
        border-top: 1px solid color-mix(in srgb, var(--theme-border, #404040) 70%, transparent);
    }

    .tag-create-option {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        padding: 0.55rem 0.35rem 0.15rem;
        border: 0;
        border-top: 1px solid color-mix(in srgb, var(--theme-border, #404040) 70%, transparent);
        background: none;
        color: var(--theme-primary, #36b7bd);
        font: inherit;
        font-size: 0.82rem;
        text-align: left;
        cursor: pointer;
    }

    .tag-create-option-icon {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 0.75rem;
        height: 0.75rem;
    }

    .tag-create-option-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .tag-color-picker {
        display: flex;
        flex-shrink: 0;
        cursor: pointer;
    }

    .tag-color-picker input[type="color"] {
        appearance: none;
        -webkit-appearance: none;
        width: 1.55rem;
        height: 1.55rem;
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

    .tag-create-input {
        flex: 1;
        min-width: 0;
    }

    .tag-create-btn {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.85rem;
        height: 1.85rem;
        padding: 0.4rem;
        border: 1px solid var(--theme-primary, #36b7bd);
        border-radius: 8px;
        background: var(--theme-primary, #36b7bd);
        color: #fff;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.15s ease, opacity 0.15s ease;
    }

    .tag-create-btn:hover:not(:disabled) {
        background: var(--theme-primaryHover, #17a4ab);
    }

    .tag-create-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
    }

    .tag-create-cancel {
        border: 0;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        font: inherit;
        font-size: 0.78rem;
        cursor: pointer;
    }

    .tag-create-cancel:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .tag-picker-error {
        margin: 0;
        padding: 0 0.15rem 0.1rem;
        font-size: 0.75rem;
        color: #f38ba8;
    }
</style>
