<script>
    import { fly } from 'svelte/transition';
    import { confirm } from '@tauri-apps/plugin-dialog';
    import ActionButton from '$lib/components/ActionButton.svelte';
    import StatusMenu from '$lib/components/StatusMenu.svelte';
    import { ICONS } from '$lib/icons';
    import { statusLevelColor, resolveStatusLevels } from '$lib/constants';
    import { getKnownWordsMap, updateWordStatus, getWordImages, deleteWord } from '$lib/dictionary.js';
    import { containsKanji } from '$lib/kanji.js';
    import { distributeFurigana } from '$lib/furigana.js';
    import { formatPosTags } from '$lib/posLabels.js';
    import WordImageButton from '$lib/components/WordImageButton.svelte';
    import EntryFrequencyTags from '$lib/components/EntryFrequencyTags.svelte';
    import LookupTabs from '$lib/components/LookupTabs.svelte';
    import LookupKanjiPanel from '$lib/components/LookupKanjiPanel.svelte';

    let { tooltipSpan, settings, tooltipX = null, tooltipY = null, tooltipMaxHeight = null, onMouseLeave, onMine, mineStatuses = {}, onStatusChanged, onDeleted, themeStyle = '' } = $props();
    
    let positionStyle = $derived(
        (tooltipX !== null && tooltipY !== null ? `left: ${tooltipX}px; top: ${tooltipY}px;` : '') +
        (tooltipMaxHeight !== null ? ` max-height: ${tooltipMaxHeight}px;` : '')
    );

    let knownWordsMap = $state(new Map());
    let statusMenu = $state(null);
    let wordImages = $state({});
    let knownWordsRequestId = 0;
    let activeTab = $state(/** @type {'words' | 'kanji'} */ ('words'));

    let hasWords = $derived(
        tooltipSpan.entries.length > 0 ||
        (tooltipSpan.related_entries.length > 0 && !!settings?.show_related_entries)
    );
    let hasKanji = $derived(containsKanji(tooltipSpan.surface));
    // Tabs only exist when both sides have something to show. A kana-only
    // word stays on Words; a word with no dictionary entry shows Kanji
    // directly instead of a lone, pointless tab.
    let effectiveTab = $derived(hasWords && hasKanji ? activeTab : hasKanji ? 'kanji' : 'words');

    async function loadWordImages() {
        const span = tooltipSpan;
        const ids = [
            ...tooltipSpan.entries,
            ...(tooltipSpan.related_entries ?? []),
        ]
            .filter((e) => !e.customName)
            .map((e) => e.id);
        try {
            const images = await getWordImages(ids);
            // Drop results for a tooltip that already moved on or closed:
            // inserting image buttons mid-transition reads as flicker.
            if (span !== tooltipSpan) return;
            wordImages = images;
        } catch {
            if (span !== tooltipSpan) return;
            wordImages = {};
        }
    }

    $effect(() => {
        tooltipSpan;
        loadWordImages();
    });

    async function loadKnownWords() {
        const span = tooltipSpan;
        const requestId = ++knownWordsRequestId;
        const nextMap = await getKnownWordsMap();
        if (requestId !== knownWordsRequestId || span !== tooltipSpan) return;
        knownWordsMap = nextMap;
    }

    $effect(() => {
        tooltipSpan;
        loadKnownWords();
    });

    // A new lookup starts on Words when both tabs are available; otherwise
    // the single non-empty panel is shown directly.
    $effect(() => {
        tooltipSpan;
        activeTab = 'words';
    });

    function getEntryStatus(entryId) {
        if (!settings?.underline_mined_words) return null;
        return knownWordsMap.get(entryId) ?? null;
    }

    function handleEntryReadingClick(entry, event) {
        if (!settings?.underline_mined_words) return;
        const status = getEntryStatus(entry.id);
        if (status == null) return;
        event.stopPropagation();
        const rect = event.currentTarget.getBoundingClientRect();
        statusMenu = { x: rect.left, y: rect.bottom + 4, wordId: entry.id, current: status };
    }

    async function handleStatusSelect(newStatus) {
        if (!statusMenu) return;
        await updateWordStatus({ wordId: statusMenu.wordId, status: newStatus });
        const nextMap = new Map(knownWordsMap);
        nextMap.set(statusMenu.wordId, newStatus);
        knownWordsMap = nextMap;
        statusMenu = null;
        onStatusChanged?.();
    }

    function closeStatusMenu() {
        statusMenu = null;
    }

    // Maps an entry's mine status to how its action button should look:
    // not mined yet -> primary "add" button
    // mined from a different sentence/media -> secondary, still clickable (adds another example)
    // already mined from this exact sentence/media -> secondary + disabled (nothing new to add)
    function mineButtonState(entryId) {
        const status = mineStatuses[entryId];
        if (status === 'same') return { variant: 'secondary', disabled: true };
        if (status === 'different') return { variant: 'secondary', disabled: false };
        return { variant: 'primary', disabled: false };
    }

    // Mine through the parent, then reload the known-word map so the freshly
    // mined entry underlines right away in this same tooltip. Without the
    // reload the map is only fetched on mount, so the underline would not
    // appear until the tooltip is closed and reopened.
    /**
     * @param {any} entry
     * @param {string} spelling
     */
    async function mineAndRefresh(entry, spelling) {
        await onMine(entry, spelling);
        await loadKnownWords();
    }

    /**
     * @param {any} entry
     */
    async function handleDeleteEntry(entry) {
        const label = entry.spellings?.[0] ?? entry.readings?.[0] ?? '';
        const yes = await confirm(
            `Delete "${label}" completely? This removes it from your dictionary entirely, across all media.`,
            { title: 'Delete word', kind: 'warning' }
        );
        if (!yes) return;

        await deleteWord({ wordId: entry.id });
        const nextMap = new Map(knownWordsMap);
        nextMap.delete(entry.id);
        knownWordsMap = nextMap;
        if (entry.id in wordImages) {
            const nextImages = { ...wordImages };
            delete nextImages[entry.id];
            wordImages = nextImages;
        }
        if (statusMenu?.wordId === entry.id) {
            statusMenu = null;
        }
        await onDeleted?.(entry);
    }

    // Every distinct form a word can be mined as: all listed spellings,
    // then all listed readings (deduped). Falls back to the hovered
    // surface only when the entry lists no forms at all. Collapses to a
    // single choice for pure-kana words.
    function spellingChoices(entry, surface) {
        const choices = [];
        const seen = new Set();
        const forms = [...(entry?.spellings ?? []), ...(entry?.readings ?? [])];
        if (forms.length === 0 && surface) forms.push(surface);
        for (const form of forms) {
            if (form && !seen.has(form)) {
                seen.add(form);
                choices.push({ label: form, value: form });
            }
        }
        return choices;
    }

    // Native <select> preselects its first option, which would swallow the
    // first choice's change event. Deselect everything so picking any option
    // (including the first) fires onchange. This has to be re-applied whenever
    // the option list changes — when the tooltip moves to another word the
    // same <select> element is reused, and the browser silently selects its
    // first option again, making that choice look like a no-op.
    /**
     * @param {HTMLSelectElement} node
     * @param {string} signature
     */
    function deselect(node, signature) {
        node.selectedIndex = -1;
        return {
            /** @param {string} nextSignature */
            update(nextSignature) {
                if (nextSignature === signature) return;
                signature = nextSignature;
                node.selectedIndex = -1;
            },
        };
    }
</script>

<div
    class="lookup-tooltip"
    class:static-position={tooltipX === null}
    style={`${positionStyle} --status-underline-width: ${settings?.status_underline_width ?? 2}px; ${themeStyle}`}
    transition:fly={{ y: 6, duration: 120 }}
    onclick={(event) => event.stopPropagation()}
    onwheel={(event) => event.stopPropagation()}
    onmouseleave={onMouseLeave}
>
    <div class="tooltip-surface">
        {tooltipSpan.surface}
        {#if tooltipSpan.deconjugated_from}
            <span class="tooltip-deconj">({tooltipSpan.deconjugated_from})</span>
        {/if}
    </div>

    <LookupTabs
        visible={hasWords && hasKanji}
        activeTab={effectiveTab}
        onSelect={(tab) => (activeTab = tab)}
    />

    {#if effectiveTab === 'words'}
    {#if tooltipSpan.entries.length > 0 || (tooltipSpan.related_entries.length > 0 && settings?.show_related_entries)}
        <ul class="tooltip-entries">
                        {#each [...tooltipSpan.entries, ...(settings?.show_related_entries ? tooltipSpan.related_entries : [])] as entry}
                            {@const btnState = mineButtonState(entry.id)}
                            {@const forms = spellingChoices(entry, tooltipSpan.surface)}
                            {@const entryStatus = getEntryStatus(entry.id)}
                            {@const furigana = distributeFurigana(entry.spellings[0] ?? '', entry.readings[0] ?? '')}
                            <li>
                                <div class="entry-row">
                                    <div class="entry-body">
                                        {#if entry.customName}
                                            <span class="entry-readings">
                                                <span class="entry-spelling">{entry.spellings[0]}</span>
                                            </span>
                                            <div class="entry-pos">{formatPosTags(entry.pos)}</div>
                                            {#if entry.definitions.length > 0}
                                                <div class="entry-definitions">{entry.definitions.join('; ')}</div>
                                            {/if}
                                        {:else}
                                            <div class="entry-head">
                                                <span class="entry-readings">
                                                    {#if furigana.some((s) => s.reading)}
                                                        <span
                                                            class="entry-spelling"
                                                            class:known-word={entryStatus != null}
                                                            style={entryStatus != null ? `--status-color: ${statusLevelColor(settings, entryStatus)}` : ''}
                                                            onclick={(e) => handleEntryReadingClick(entry, e)}
                                                        >{#each furigana as seg}{#if seg.reading}<ruby><rb>{seg.text}</rb><rt class="entry-reading-kana">{seg.reading}</rt></ruby>{:else}{seg.text}{/if}{/each}</span>
                                                    {:else}
                                                        <span
                                                            class="entry-spelling"
                                                            class:known-word={entryStatus != null}
                                                            style={entryStatus != null ? `--status-color: ${statusLevelColor(settings, entryStatus)}` : ''}
                                                            onclick={(e) => handleEntryReadingClick(entry, e)}
                                                        >{entry.spellings[0] ?? entry.readings[0]}</span>
                                                    {/if}
                                                </span>
                                                {#if knownWordsMap.has(entry.id)}
                                                    <button
                                                        type="button"
                                                        class="word-delete-btn"
                                                        onclick={(e) => {
                                                            e.stopPropagation();
                                                            handleDeleteEntry(entry);
                                                        }}
                                                        title="Delete word"
                                                    >
                                                        {@html ICONS.trash}
                                                    </button>
                                                {/if}
                                            </div>
                                            <div class="entry-meta">
                                                <div class="entry-freq">
                                                    <EntryFrequencyTags {entry} />
                                                </div>
                                                <div class="entry-pos">{formatPosTags(entry.pos)}</div>
                                            </div>
                                            <div class="entry-definitions">{entry.definitions.join('; ')}</div>
                                        {/if}
                                    </div>
                                    {#if entry.id in wordImages}
                                        <WordImageButton
                                            small
                                            fixedPreview
                                            wordId={entry.id}
                                            imagePath={wordImages[entry.id]}
                                            onSaved={(path) => (wordImages[entry.id] = path)}
                                        />
                                    {/if}
                                    {#if !entry.customName}
                                    <div class="mine-select">
                                        <ActionButton
                                            icon={ICONS.plus}
                                            variant={btnState.variant}
                                            disabled={btnState.disabled}
                                            size="mini"
                                            onAction={() => !btnState.disabled && mineAndRefresh(entry, forms[0].value)}
                                        />
                                        {#if forms.length > 1}
                                            <select
                                                class="mine-native"
                                                aria-label="Mine word"
                                                disabled={btnState.disabled}
                                                use:deselect={forms.map((form) => form.value).join('\u0000')}
                                                onchange={(e) => {
                                                    const value = e.currentTarget.value;
                                                    e.currentTarget.selectedIndex = -1;
                                                    mineAndRefresh(entry, value);
                                                }}
                                            >
                                            {#each forms as form}
                                                <option value={form.value}>{form.label}</option>
                                            {/each}
                                        </select>
                                        {/if}
                                    </div>
                                    {/if}
                                </div>
                            </li>
                        {/each}
        </ul>
    {:else}
        <div class="tooltip-no-match">No dictionary entry found.</div>
    {/if}
    {:else}
        <LookupKanjiPanel text={tooltipSpan.surface} />
    {/if}

    {#if statusMenu}
        <StatusMenu
            x={statusMenu.x}
            y={statusMenu.y}
            levels={resolveStatusLevels(settings)}
            current={statusMenu.current}
            onSelect={handleStatusSelect}
            onClose={closeStatusMenu}
        />
    {/if}
</div>

<style>
    .lookup-tooltip {
        font-size: 1rem;
        font-weight: 400;
        text-align: left;
    }
    
    .entry-row {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 0.75rem;
        width: 100%;
    }

    .entry-body {
        flex: 1;
        min-width: 0;
    }

    .entry-head {
        display: flex;
        align-items: flex-end;
        gap: 0.5rem;
        flex-wrap: wrap;
    }

    .word-delete-btn {
        font-family: "Symbols Nerd Font";
        background: none;
        border: none;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        font-size: 0.85rem;
        line-height: 1;
        width: 1rem;
        height: 1rem;
        margin-bottom: 0.2rem;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        opacity: 0;
        transition: opacity 0.15s ease, color 0.15s ease;
    }

    .word-delete-btn :global(svg) {
        width: 100%;
        height: 100%;
    }

    .entry-row:hover .word-delete-btn {
        opacity: 1;
    }

    .word-delete-btn:hover {
        color: #f38ba8;
    }

    .mine-select {
        position: relative;
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
    }

    /* The transparent <select> overlay intercepts pointer events, so the
       button's own :hover never fires; drive the hover from the container.
       :global() is required because .action-button is scoped to ActionButton. */
    .mine-select:hover :global(.action-button.primary) {
        background-color: var(--theme-primaryHover, #17a4ab);
        border-color: var(--theme-primaryHover, #17a4ab);
        box-shadow: 0 4px 12px var(--theme-shadow, rgba(0, 0, 0, 0.3));
    }
    .mine-select:hover :global(.action-button.secondary) {
        background-color: var(--theme-button, #1a1a1a);
    }

    /* Invisible native select overlaying the action button so a click opens
       the system dropdown; onchange fires the mine action. */
    .mine-native {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        opacity: 0;
        cursor: pointer;
        border: none;
        background: transparent;
    }

    .entry-spelling.known-word {
        border-bottom: var(--status-underline-width, 2px) solid var(--status-color, transparent);
        /* Flush against the text: any padding here reads as a gap, and the
           meta row below already carries the spacing. */
        padding-bottom: 0;
    }

    /* Frequency pill and POS share one row — pill leading, vertically
       centered with the POS text. Child margins from the stacked layout
       are zeroed; the row carries the spacing instead. */
    .entry-meta {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        margin-top: 0.5rem;
    }
    .entry-meta > .entry-freq {
        margin-top: 0;
        flex-shrink: 0;
    }
    .entry-meta > .entry-pos {
        margin-top: 0;
        min-width: 0;
    }
</style>
