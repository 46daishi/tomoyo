<script>
    import { onMount } from 'svelte';
    import { confirm } from '@tauri-apps/plugin-dialog';
    import { getWords, getKnownWordsMap, getWordImages, getMediaTagColors, updateWordStatus, mineWordWithTags, deleteWord, parseDefinitions } from '$lib/dictionary.js';
    import { getMediaTagsForWordIds } from '$lib/lookupEvents.js';
    import { getCustomTagsForWordIds } from '$lib/customTags.js';
    import { getEntryDisplayTags, searchDictionary, searchKanji } from '$lib/lookup.js';
    import { formatPosTags } from '$lib/posLabels.js';
    import { distributeFurigana } from '$lib/furigana.js';
    import { loadSettings } from '$lib/settings';
    import { ICONS } from '$lib/icons';
    import { STATUS_LEVELS, statusLevelColor, resolveStatusLevels } from '$lib/constants';
    import ActionButton from '$lib/components/ActionButton.svelte';
    import SelectInput from '$lib/components/SelectInput.svelte';
    import StatusMenu from '$lib/components/StatusMenu.svelte';
    import WordImageButton from '$lib/components/WordImageButton.svelte';
    import WordCustomTags from '$lib/components/WordCustomTags.svelte';
    import EntryFrequencyTags from '$lib/components/EntryFrequencyTags.svelte';
    import LookupTabs from '$lib/components/LookupTabs.svelte';
    import LookupKanjiPanel from '$lib/components/LookupKanjiPanel.svelte';
    import Toast from '$lib/components/Toast.svelte';

    /** @typedef {{ character: string, frequency: number | null, meanings: string[], on: string[], kun: string[], examples: { spelling: string, reading: string, definitions: string[] }[] }} KanjiInfo */

    let settings = $state(/** @type {Record<string, any> | null} */ (null));
    let toastMessage = $state(null);

    function showToast(message) {
        toastMessage = message;
        setTimeout(() => (toastMessage = null), 1800);
    }

    let lookupQuery = $state('');
    let lookupResults = $state(/** @type {Array<Record<string, any>>} */ ([]));
    let lookupLoading = $state(false);
    let lookupSearched = $state(false);
    let lookupSearchedQuery = $state('');
    let lookupActiveTab = $state(/** @type {'words' | 'kanji'} */ ('words'));
    let lookupKanjiResults = $state(/** @type {KanjiInfo[]} */ ([]));
    let lookupKnownWords = $state(new Map());
    let lookupWordImages = $state(/** @type {Record<number, string | null>} */ ({}));
    let lookupMediaTags = $state(/** @type {Record<number, string[]>} */ ({}));
    let lookupMediaTagColors = $state(/** @type {Record<string, string>} */ ({}));
    let lookupCustomTags = $state(/** @type {Record<number, any[]>} */ ({}));
    let lookupStatusMenu = $state(/** @type {{ x: number, y: number, wordId: number, current: number } | null} */ (null));
    let lookupRequestId = 0;
    let lookupDebounceTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);
    const LOOKUP_RESULT_LIMIT = 100;
    const LOOKUP_KANJI_LIMIT = 50;

    let lookupHasWords = $derived(lookupResults.length > 0);
    let lookupHasKanji = $derived(lookupKanjiResults.length > 0);
    // Tabs only exist when both sides have something to show; otherwise the
    // single non-empty panel is rendered directly (same rule as the tooltip).
    let lookupEffectiveTab = $derived(
        lookupHasWords && lookupHasKanji ? lookupActiveTab : lookupHasKanji ? 'kanji' : 'words'
    );

    function autofocus(node) {
        queueMicrotask(() => node.focus());
    }

    async function loadLookupKnownWords() {
        lookupKnownWords = await getKnownWordsMap();
    }

    /**
     * @param {any[]} entries
     * @param {number | null} [requestId]
     */
    async function loadLookupImages(entries, requestId = null) {
        const ids = entries.map((entry) => entry.id);
        if (ids.length === 0) {
            lookupWordImages = {};
            return;
        }
        try {
            const images = await getWordImages(ids);
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupWordImages = images;
        } catch {
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupWordImages = {};
        }
    }

    /**
     * @param {any[]} entries
     * @param {number | null} [requestId]
     */
    async function loadLookupCustomTags(entries, requestId = null) {
        const ids = entries.map((entry) => entry.id);
        if (ids.length === 0) {
            lookupCustomTags = {};
            return;
        }
        try {
            const tags = await getCustomTagsForWordIds(ids);
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupCustomTags = tags;
        } catch {
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupCustomTags = {};
        }
    }

    /**
     * @param {any[]} entries
     * @param {number | null} [requestId]
     */
    async function loadLookupMediaTags(entries, requestId = null) {
        const ids = entries.map((entry) => entry.id);
        if (ids.length === 0) {
            lookupMediaTags = {};
            return;
        }
        try {
            const tags = await getMediaTagsForWordIds(ids);
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupMediaTags = tags;
        } catch {
            if (requestId !== null && requestId !== lookupRequestId) return;
            lookupMediaTags = {};
        }
    }

    /**
     * @param {any} entry
     * @returns {(next: any[]) => void}
     */
    function lookupTagsChanged(entry) {
        return (next) => {
            lookupCustomTags = { ...lookupCustomTags, [entry.id]: next };
        };
    }

    function lookupMineButtonState(entryId) {
        return lookupKnownWords.has(entryId)
            ? { variant: 'secondary', disabled: false }
            : { variant: 'primary', disabled: false };
    }

    async function mineLookupEntry(entry, spelling) {
        const label = spelling ?? entry.spellings[0] ?? entry.readings[0] ?? '';
        await mineWordWithTags({
            dictId: entry.id,
            spelling: label,
            reading: entry.readings[0] ?? '',
            definitions: entry.definitions,
            wordType: entry.pos.join(', '),
            mediaIds: [],
            freqRank: entry.freq_rank ?? null,
            kanaOnly: entry.kana_only ?? false,
        });

        lookupKnownWords = await getKnownWordsMap();
        await loadLookupImages(lookupResults);
        await loadLookupCustomTags(lookupResults);
        await loadLookupMediaTags(lookupResults);

        const reading = entry.readings[0];
        showToast(reading && reading !== label ? `Mined ${label} (${reading})` : `Mined ${label}`);
    }

    async function deleteLookupEntry(entry) {
        const label = entry.spellings[0] ?? entry.readings[0] ?? '';
        const yes = await confirm(
            `Delete "${label}" completely? This removes it from your dictionary entirely, across all media.`,
            { title: 'Delete word', kind: 'warning' }
        );
        if (!yes) return;

        await deleteWord({ wordId: entry.id });
        const nextKnown = new Map(lookupKnownWords);
        nextKnown.delete(entry.id);
        lookupKnownWords = nextKnown;
        if (entry.id in lookupWordImages) {
            const nextImages = { ...lookupWordImages };
            delete nextImages[entry.id];
            lookupWordImages = nextImages;
        }
        if (entry.id in lookupCustomTags) {
            const nextTags = { ...lookupCustomTags };
            delete nextTags[entry.id];
            lookupCustomTags = nextTags;
        }
        if (entry.id in lookupMediaTags) {
            const nextTags = { ...lookupMediaTags };
            delete nextTags[entry.id];
            lookupMediaTags = nextTags;
        }
        if (lookupStatusMenu?.wordId === entry.id) {
            lookupStatusMenu = null;
        }
    }

    function openLookupStatusMenu(entry, event) {
        if (!lookupKnownWords.has(entry.id)) return;
        if (lookupStatusMenu?.wordId === entry.id) {
            lookupStatusMenu = null;
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        lookupStatusMenu = {
            x: rect.right + 8,
            y: rect.top,
            wordId: entry.id,
            current: lookupKnownWords.get(entry.id),
        };
    }

    function closeLookupStatusMenu() {
        lookupStatusMenu = null;
    }

    async function selectLookupStatus(status) {
        if (!lookupStatusMenu) return;
        const wordId = lookupStatusMenu.wordId;
        await updateWordStatus({ wordId, status });
        const next = new Map(lookupKnownWords);
        next.set(wordId, status);
        lookupKnownWords = next;
        lookupStatusMenu = null;
    }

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

    function deselect(node) {
        node.selectedIndex = -1;
    }

    onMount(async () => {
        [settings, lookupMediaTagColors] = await Promise.all([
            loadSettings(),
            getMediaTagColors(),
        ]);
        await loadLookupKnownWords();
    });

    $effect(() => {
        const query = lookupQuery;
        const requestId = ++lookupRequestId;
        lookupActiveTab = 'words';

        if (lookupDebounceTimer) {
            clearTimeout(lookupDebounceTimer);
            lookupDebounceTimer = null;
        }

        if (!query.trim()) {
            lookupResults = [];
            lookupKanjiResults = [];
            lookupSearched = false;
            lookupSearchedQuery = '';
            lookupLoading = false;
            lookupWordImages = {};
            lookupMediaTags = {};
            lookupCustomTags = {};
            lookupStatusMenu = null;
            return;
        }

        lookupLoading = true;
        lookupDebounceTimer = setTimeout(async () => {
            try {
                const trimmed = query.trim();
                // The Kanji tab is its own KANJIDIC search, not a view of the
                // word results, so both searches run for every query.
                const [results, kanji] = await Promise.all([
                    searchDictionary(trimmed, LOOKUP_RESULT_LIMIT),
                    searchKanji(trimmed, 3, LOOKUP_KANJI_LIMIT).catch(() => []),
                ]);
                if (requestId !== lookupRequestId) return;
                lookupResults = results;
                lookupKanjiResults = kanji;
                lookupSearchedQuery = trimmed;
                lookupSearched = true;
                lookupStatusMenu = null;
                await Promise.all([
                    loadLookupImages(results, requestId),
                    loadLookupCustomTags(results, requestId),
                    loadLookupMediaTags(results, requestId),
                ]);
            } finally {
                if (requestId === lookupRequestId) {
                    lookupLoading = false;
                }
            }
        }, 200);

        return () => {
            if (lookupDebounceTimer) {
                clearTimeout(lookupDebounceTimer);
                lookupDebounceTimer = null;
            }
        };
    });
</script>

<main class="page lookup-page">
    <div class="dict-header">
        <ActionButton icon={ICONS.back} variant="primary" size="small" onAction={() => history.back()} />
        <h1>Lookup</h1>
    </div>

    <div class="lookup-search-row">
        <div class="lookup-search-field">
            <span class="lookup-search-icon">{@html ICONS.magnify}</span>
            <input
                class="modal-input lookup-search-input"
                type="text"
                placeholder="Search words and kanji — spelling, reading, kanji, or English meaning"
                aria-label="Search words and kanji"
                bind:value={lookupQuery}
                use:autofocus
                spellcheck="false"
            />
        </div>
    </div>

    {#if lookupLoading}
        <p class="empty-notice">Searching…</p>
    {:else if lookupSearched}
        <div class="lookup-tabs-row">
            <LookupTabs
                visible={lookupHasWords && lookupHasKanji}
                activeTab={lookupEffectiveTab}
                onSelect={(tab) => (lookupActiveTab = tab)}
            />
        </div>
        {#if lookupEffectiveTab === 'kanji'}
            <LookupKanjiPanel items={lookupKanjiResults} variant="page" />
        {:else if lookupResults.length === 0}
            <p class="empty-notice">No dictionary entries found for “{lookupSearchedQuery}”.</p>
        {:else}
            <p class="lookup-count">
                {lookupResults.length}{lookupResults.length >= LOOKUP_RESULT_LIMIT ? '+' : ''} result{lookupResults.length === 1 ? '' : 's'}
            </p>
            <div class="word-list">
            {#each lookupResults as entry (entry.id)}
                {@const primarySpelling = entry.spellings[0] ?? entry.readings[0] ?? ''}
                {@const primaryReading = entry.readings[0] ?? ''}
                {@const furigana = distributeFurigana(primarySpelling, primaryReading)}
                {@const forms = spellingChoices(entry, primarySpelling)}
                {@const btnState = lookupMineButtonState(entry.id)}
                {@const knownStatus = lookupKnownWords.get(entry.id)}
                <div class="word-card lookup-card">
                    {#if knownStatus != null}
                        <button
                            type="button"
                            class="status-bar"
                            data-status-toggle
                            style={`--status-color: ${statusLevelColor(settings, knownStatus)}`}
                            title={`Status: ${STATUS_LEVELS[knownStatus]?.label ?? knownStatus} — click to change`}
                            aria-haspopup="menu"
                            aria-expanded={lookupStatusMenu?.wordId === entry.id}
                            onclick={(e) => openLookupStatusMenu(entry, e)}
                        ></button>
                        {#if lookupStatusMenu?.wordId === entry.id}
                            <StatusMenu
                                x={lookupStatusMenu?.x ?? 0}
                                y={lookupStatusMenu?.y ?? 0}
                                levels={resolveStatusLevels(settings)}
                                current={lookupStatusMenu?.current ?? 0}
                                onSelect={selectLookupStatus}
                                onClose={closeLookupStatusMenu}
                            />
                        {/if}
                    {/if}

                    <div class="word-main">
                        {#if entry.id in lookupWordImages}
                            <WordImageButton
                                fixedPreview
                                wordId={entry.id}
                                imagePath={lookupWordImages[entry.id] ?? null}
                                onSaved={(path) => (lookupWordImages[entry.id] = path)}
                            />
                        {/if}
                        <div class="word-head">
                            <span class="word-text">
                                {#if furigana.some((s) => s.reading)}
                                    <span class="word-spelling">{#each furigana as seg}{#if seg.reading}<ruby><rb>{seg.text}</rb><rt class="entry-reading-kana">{seg.reading}</rt></ruby>{:else}{seg.text}{/if}{/each}</span>
                                {:else}
                                    <span class="word-spelling">{primarySpelling}</span>
                                    {#if primaryReading && primaryReading !== primarySpelling}
                                        <span class="word-reading">{primaryReading}</span>
                                    {/if}
                                {/if}
                            </span>
                            {#if knownStatus != null}
                                <button
                                    type="button"
                                    class="word-delete-btn"
                                    onclick={() => deleteLookupEntry(entry)}
                                    title="Delete word"
                                >
                                    {@html ICONS.trash}
                                </button>
                            {/if}
                        </div>

                        <div class="frequent-mine-buttons lookup-mine">
                            <div class="mine-select">
                                <ActionButton
                                    icon={ICONS.plus}
                                    variant={btnState.variant}
                                    size="mini"
                                    onAction={() => mineLookupEntry(entry, forms[0]?.value ?? primarySpelling)}
                                />
                                {#if forms.length > 1}
                                    <select
                                        class="mine-native"
                                        aria-label="Mine word"
                                        use:deselect
                                        onchange={(e) => {
                                            const value = e.currentTarget.value;
                                            e.currentTarget.selectedIndex = -1;
                                            mineLookupEntry(entry, value);
                                        }}
                                    >
                                        {#each forms as form}
                                            <option value={form.value}>{form.label}</option>
                                        {/each}
                                    </select>
                                {/if}
                            </div>
                        </div>
                    </div>

                    <div class="entry-type-row">
                        <div class="entry-freq">
                            <EntryFrequencyTags {entry} />
                        </div>
                        <div class="entry-pos">{formatPosTags(entry.pos)}</div>
                    </div>
                    <div class="entry-meta">
                        {#each lookupMediaTags[entry.id] ?? [] as tag}
                            <span
                                class="tag-pill"
                                style={lookupMediaTagColors[tag] ? `--tag-color: ${lookupMediaTagColors[tag]}` : ''}
                            >#{tag}</span>
                        {/each}
                        {#if knownStatus != null}
                            <WordCustomTags
                                wordId={entry.id}
                                tags={lookupCustomTags[entry.id] ?? []}
                                hasAnyTags={(lookupMediaTags[entry.id] ?? []).length > 0}
                                wordLabel={primarySpelling}
                                onChanged={lookupTagsChanged(entry)}
                            />
                        {/if}
                    </div>
                    <div class="word-definitions">{entry.definitions.join('; ')}</div>
                </div>
            {/each}
            </div>
        {/if}
    {/if}
    <Toast message={toastMessage} />
</main>

<style>
.page.lookup-page {
        padding: 2rem;
        box-sizing: border-box;
        height: 100vh;
        overflow-y: auto;
    }
    .dict-header {
        display: flex;
        align-items: center;
        gap: 1rem;
        margin-bottom: 1rem;
    }
    .dict-header h1 {
        margin: 0;
        font-size: 1.5rem;
    }
    .word-card {
        position: relative;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 70%, #000);
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        padding: 1rem 1.25rem;
        transition: box-shadow 0.15s ease, border-color 0.15s ease, background 0.15s ease;
    }
    .word-card:hover {
        box-shadow: 0 10px 22px rgba(0, 0, 0, 0.35);
    }
    .word-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
    }
    .status-bar {
        position: absolute;
        top: 0;
        left: 0;
        bottom: 0;
        width: 7px;
        border: none;
        padding: 0;
        margin: 0;
        cursor: pointer;
        background: var(--status-color, #6c7086);
        border-top-left-radius: 12px;
        border-bottom-left-radius: 12px;
    }
    .status-bar:hover { filter: brightness(1.6); }
    .word-main {
        display: flex;
        align-items: center;
        gap: 0.6rem;
    }
    .word-main .word-image-wrap { align-self: center; }
    .word-head {
        display: flex;
        align-items: flex-end;
        gap: 0.5rem;
        flex-wrap: wrap;
        flex: 1;
        min-width: 0;
    }
    .word-spelling {
        font-size: 1.4rem;
        font-weight: 700;
        font-family: "Noto Sans JP", Inter, sans-serif;
        color: var(--theme-text, #f6f6f6);
    }
    .word-text:has(ruby) { margin-top: -0.5rem; }
    .word-reading {
        font-size: 0.95rem;
        color: var(--theme-textSecondary, #b3b3b3);
        margin-left: 0.4rem;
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
    .word-card:hover .word-delete-btn {
        opacity: 1;
    }
    .word-delete-btn:hover {
        color: #f38ba8;
    }
    .word-definitions {
        margin-top: 0.5rem;
        color: var(--theme-text, #f6f6f6);
    }
    .frequent-mine-buttons {
        display: flex;
        align-items: center;
        gap: 0.4rem;
    }
    .mine-select {
        position: relative;
        display: inline-flex;
        align-items: center;
    }
    .mine-select:hover :global(.action-button.primary) { filter: brightness(1.15); }
    .mine-select:hover :global(.action-button.secondary) { filter: brightness(1.15); }
    .mine-native {
        position: absolute;
        inset: 0;
        opacity: 0;
        cursor: pointer;
        width: 100%;
    }
    .empty-notice {
        color: var(--theme-textSecondary, #b3b3b3);
        text-align: center;
        margin-top: 2rem;
    }

    .lookup-tab {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        max-width: 1200px;
        padding-bottom: 2rem;
    }

    .lookup-search-row {
        display: flex;
        align-items: center;
        gap: 0.75rem;
    }

    .lookup-tabs-row {
        margin-top: 1.25rem;
    }

    .lookup-search-field {
        position: relative;
        display: flex;
        align-items: center;
        flex: 1;
        min-width: 0;
    }

    .lookup-search-icon {
        font-family: "Symbols Nerd Font";
        position: absolute;
        left: 0.9rem;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1rem;
        height: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        pointer-events: none;
    }

    .lookup-search-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .lookup-search-input {
        width: 100%;
        padding-left: 2.6rem;
        font-size: 1rem;
    }

    .lookup-count {
        margin: 0;
        font-size: 0.82rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-variant-numeric: tabular-nums;
    }

    .lookup-card {
        padding-right: 1.25rem;
    }

    .lookup-card .word-main {
        flex-wrap: wrap;
    }

    .lookup-mine {
        margin-left: auto;
    }

    /* Keep the headword row visually tied to the tooltip: the reading
       chips sit under the spelling, while POS/frequency stay compact. */
    .lookup-card .entry-meta {
        margin-top: 0.45rem;
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.35rem 0.6rem;
    }

    .lookup-card .entry-type-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin-top: 0.35rem;
    }

    .lookup-card .entry-type-row > .entry-pos,
    .lookup-card .entry-type-row > .entry-freq {
        margin-top: 0;
    }

    .lookup-card .tag-pill {
        display: inline-flex;
        align-items: center;
        font-size: 0.7rem;
        font-weight: 600;
        color: var(--tag-color, #89b4fa);
        line-height: 1.4;
    }

    .lookup-card .word-definitions {
        line-height: 1.6;
    }

</style>
