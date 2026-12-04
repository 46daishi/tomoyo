<script>
    import { page } from '$app/state';
    import { onMount, onDestroy } from 'svelte';
    import { getWords, getMediaTagColors, getSentencesForWord, getAllSentences, updateSentenceTranslation, getLookupCounts, updateWordStatus, mineWordWithTags, deleteSentence, deleteWord, updateWordNotes, getReviewPool, getSentenceReviewPool, parseDefinitions, clearDictionaryData, getDictionaryWordCount, getKnownWordsMap, getWordImages } from '$lib/dictionary.js';
    import { getFrequentUnknownWords, getMediaTagsForWordIds, getMediaIdsForWordIds, dismissUnknownWords } from '$lib/lookupEvents.js';
    import { getEntryDisplayTags, lookupAtPosition, searchDictionary } from '$lib/lookup.js';
    import { formatPosTags } from '$lib/posLabels.js';
    import { distributeFurigana } from '$lib/furigana.js';
    import { containsKanji } from '$lib/kanji.js';
    import { getDb } from '$lib/db';
    import ActionButton from '$lib/components/ActionButton.svelte';
    import DropdownSelect from '$lib/components/DropdownSelect.svelte';
    import SelectInput from '$lib/components/SelectInput.svelte';
    import StatusMenu from '$lib/components/StatusMenu.svelte';
    import { ICONS } from '$lib/icons';
    import { loadSettings } from '$lib/settings';
    import { setDictionaryTab } from '$lib/stores/presence.svelte.js';
    import { confirm } from '@tauri-apps/plugin-dialog';
    import { getNames, updateName, deleteName } from '$lib/names.js';
    import { getCustomTags, getCustomTagsForWordIds } from '$lib/customTags.js';
    import { STATUS_LEVELS, statusLevelColor, resolveStatusLevels } from '$lib/constants';
    import { getReviewStats, getReviewActivityByDay } from '$lib/reviewStats.js';
    import { goto, afterNavigate } from '$app/navigation';
    import CustomReviewModal from '$lib/components/CustomReviewModal.svelte';
    import WordImportModal from '$lib/components/WordImportModal.svelte';
    import WordImageButton from '$lib/components/WordImageButton.svelte';
    import WordCustomTags from '$lib/components/WordCustomTags.svelte';
    import EntryFrequencyTags from '$lib/components/EntryFrequencyTags.svelte';
    import Toast from '$lib/components/Toast.svelte';
    import HeatMap from '$lib/components/HeatMap.svelte';
    import LookupKanjiPanel from '$lib/components/LookupKanjiPanel.svelte';
    import { getMediaDropdownOptions } from '$lib/mediaDropdownOptions.js';

    const TABS = ['words', 'sentences', 'names', 'frequent'];

    afterNavigate(() => {
        const tabParam = page.url.searchParams.get('tab');
        if (tabParam && TABS.includes(tabParam)) activeTab = tabParam;
    });

    let mediaFilter = $state(
        page.url.searchParams.get('media') ? Number(page.url.searchParams.get('media')) : null
    );
    let dictRequestId = 0;
    let reviewStatsRequestId = 0;
    let reviewActivityRequestId = 0;
    let settings = $state(/** @type {Record<string, any> | null} */ (null));
    let statusFilter = $state(null); // words tab only — null means all statuses
    let sortBy = $state('date'); // words tab only — 'date' | 'lookup' | 'status'
    let searchQuery = $state('');
    let words = $state([]);
    let lookupCounts = $state({});
    let mediaOptions = $state(/** @type {Array<{ value: string, label: string, color?: string, icon?: string }>} */ ([{ value: '', label: 'Media' }]));
    let tagColors = $state({});
    let customTags = $state(/** @type {Array<{ id: number, name: string, color: string }>} */ ([]));
    let tagFilter = $state(/** @type {number | null} */ (null));
    let expandedWords = $state(new Set());
    let sentencesByWord = $state({});

    let activeTab = $state('words'); // 'words' | 'sentences' | 'names' | 'frequent' | 'review'

    // Publish the active tab so Discord Rich Presence can show which view is open.
    $effect(() => {
        setDictionaryTab(activeTab);
    });

    onDestroy(() => setDictionaryTab(null));

    let viewMode = $state('card'); // 'card' | 'grid' | 'list'
    let expandedTranslations = $state(new Set());
    let allSentences = $state([]);
    let sentencesLoaded = $state(false);

    // Client-side pagination: search/sort/filters run over the full arrays
    // (so results stay global), and only the current page renders. This is
    // what makes a few thousand mined words/sentences usable — the SQLite
    // queries are single GROUP BYs, the DOM was the bottleneck. Sentence
    // cards are much heavier (full text + translation inputs), so they page
    // smaller.
    const WORDS_PAGE_SIZE = 100;
    const SENTENCES_PAGE_SIZE = 100;
    const NAMES_PAGE_SIZE = 500;
    const LOOKUP_RESULT_LIMIT = 100;
    let wordsPage = $state(1);
    let sentencesPage = $state(1);
    let namesPage = $state(1);
    let pageEl = $state(/** @type {HTMLElement | null} */ (null));

    let frequentWords = $state([]);
    let frequentLoaded = $state(false);
    let frequentLimit = $state(10);

    let names = $state(/** @type {Array<Record<string, any>>} */ ([]));

    // Lookup tab: dictionary-wide search, independent of the mined-word
    // filters used by the other tabs.
    let lookupQuery = $state('');
    let lookupResults = $state(/** @type {Array<Record<string, any>>} */ ([]));
    let lookupLoading = $state(false);
    let lookupSearched = $state(false);
    let lookupKnownWords = $state(new Map());
    let lookupWordImages = $state(/** @type {Record<number, string | null>} */ ({}));
    let lookupStatusMenu = $state(/** @type {{ x: number, y: number, wordId: number, current: number } | null} */ (null));
    let lookupRequestId = 0;
    let lookupDebounceTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null);

    let showCustomReviewModal = $state(false);
    let showImportModal = $state(false);
    let kanjiSpelling = $state('');

    // Words track the theme primary, sentences the theme accent, so the
    // distinction follows every theme (dark and light) instead of fixed
    // dark-tuned hues. Values feed CSS custom props only, where var()
    // resolves at use. Streak/last-review keep their own accent hues.
    const STAT_COLORS = {
        wordCount: 'var(--theme-primary)',
        sentenceCount: 'var(--theme-accent)',
        wordTime: 'var(--theme-primary)',
        sentenceTime: 'var(--theme-accent)',
        lastReview: '#cba6f7',
        currentStreak: '#fab387',
        longestStreak: '#f38ba8',
    };

    function emptyReviewStats() {
        return {
            wordReviewCount: 0,
            sentenceReviewCount: 0,
            wordTimeSeconds: 0,
            sentenceTimeSeconds: 0,
            lastReviewDate: null,
            currentStreak: 0,
            longestStreak: 0,
        };
    }
    
    let reviewStats = $state(emptyReviewStats());

    let reviewTotals = $derived.by(() => {
        const totalReviews = reviewStats.wordReviewCount + reviewStats.sentenceReviewCount;
        const wordReviewPct = totalReviews > 0 ? (reviewStats.wordReviewCount / totalReviews) * 100 : 0;
        const sentenceReviewPct = totalReviews > 0 ? (reviewStats.sentenceReviewCount / totalReviews) * 100 : 0;
    
        const totalTime = reviewStats.wordTimeSeconds + reviewStats.sentenceTimeSeconds;
        const wordTimePct = totalTime > 0 ? (reviewStats.wordTimeSeconds / totalTime) * 100 : 0;
        const sentenceTimePct = totalTime > 0 ? (reviewStats.sentenceTimeSeconds / totalTime) * 100 : 0;
    
        return { totalReviews, wordReviewPct, sentenceReviewPct, totalTime, wordTimePct, sentenceTimePct };
    });

    async function loadMediaOptions() {
        mediaOptions = await getMediaDropdownOptions();
    }

    async function loadTagColors() {
        tagColors = await getMediaTagColors();
    }

    async function loadCustomTags() {
        customTags = await getCustomTags();
    }

    async function toggleExpand(wordId) {
        const next = new Set(expandedWords);
        if (next.has(wordId)) {
            next.delete(wordId);
            expandedWords = next;
            return;
        }
        next.add(wordId);
        expandedWords = next;

        if (!sentencesByWord[wordId]) {
            const sentences = await getSentencesForWord(wordId);
            sentencesByWord = { ...sentencesByWord, [wordId]: sentences };
        }
    }

    /**
     * Open the kanji detail modal for a word without leaving the dictionary,
     * so the current page, filters, and view mode are preserved.
     * @param {string} spelling
     */
    function openKanjiInfo(spelling) {
        if (!spelling) return;
        kanjiSpelling = spelling;
    }

    function closeKanjiInfo() {
        kanjiSpelling = '';
    }

    $effect(() => {
        if (!kanjiSpelling) return;
        /** @param {KeyboardEvent} event */
        const onKeydown = (event) => {
            if (event.key === 'Escape') closeKanjiInfo();
        };
        window.addEventListener('keydown', onKeydown);
        return () => window.removeEventListener('keydown', onKeydown);
    });

    function splitHighlighted(sentence) {
        const s = sentence?.sentence_text ?? '';
        const start = Number.isFinite(sentence?.highlight_start) ? sentence.highlight_start : -1;
        const end = Number.isFinite(sentence?.highlight_end) ? sentence.highlight_end : -1;
        if (start < 0 || end <= start || start > s.length || end > s.length) return null;
        return {
            before: s.slice(0, start),
            highlight: s.slice(start, end),
            after: s.slice(end),
        };
    }

    function viewFullSentences(word) {
        searchQuery = word.spelling;
        activeTab = 'sentences';
    }

    async function loadWords() {
        const my = ++dictRequestId;
        const mediaId = mediaFilter;
        const [wordRows, counts] = await Promise.all([
            getWords({ mediaId }),
            getLookupCounts({ mediaId }),
        ]);
        const entryTags = await getEntryDisplayTags(
            wordRows.map((/** @type {any} */ word) => word.id)
        );
        const customTagsByWordId = await getCustomTagsForWordIds(
            wordRows.map((/** @type {any} */ word) => word.id)
        );
        if (dictRequestId !== my) return;
        const tagsById = Object.fromEntries(
            entryTags.map((/** @type {any} */ entry) => [entry.id, entry])
        );
        words = wordRows.map((word) => ({
            ...word,
            definitions: parseDefinitions(word.definitions),
            ...(tagsById[word.id] ?? {}),
            customTags: customTagsByWordId[word.id] ?? [],
        }));
        lookupCounts = counts;
    }

    let namesRequestId = 0;

    async function loadNames() {
        const my = ++namesRequestId;
        const mediaId = mediaFilter;
        const rows = await getNames({ mediaId });
        if (namesRequestId !== my) return;
        names = rows;
    }

    async function loadSentences() {
        const my = ++dictRequestId;
        const mediaId = mediaFilter;
        const next = await getAllSentences({ mediaId });
        if (dictRequestId !== my) return;
        allSentences = next;
        sentencesLoaded = true;
    }

    async function loadFrequentWords() {
        const my = ++dictRequestId;
        frequentLimit = settings?.unknown_words_count || 10;
        const minLookups = settings?.unknown_words_min_lookups || 1;
        const mediaId = mediaFilter;
        const rows = await getFrequentUnknownWords(mediaId, minLookups, frequentLimit);
    
        const resolved = (
            await Promise.all(
                rows.map(async (row) => {
                    const span = await lookupAtPosition(row.surface_text, 0, 0);
                    const entry = span?.entries?.[0] ?? null;
                    return entry ? { surfaceText: row.surface_text, count: row.count, entry } : null;
                })
            )
        ).filter(Boolean);
    
        const merged = new Map();
        for (const item of resolved) {
            const key = item.entry.id;
            const existing = merged.get(key);
            if (!existing) {
                merged.set(key, { ...item, _bestCount: item.count, surfaceTexts: [item.surfaceText] });
            } else {
                existing.count += item.count;
                existing.surfaceTexts.push(item.surfaceText);
                if (item.count > existing._bestCount) {
                    existing._bestCount = item.count;
                    existing.surfaceText = item.surfaceText;
                }
            }
        }
        const mergedItems = Array.from(merged.values()).map(({ _bestCount, ...rest }) => rest);
    
        const tagsByWordId = await getMediaTagsForWordIds(mergedItems.map((item) => item.entry.id));
        const mediaIdsByWordId = await getMediaIdsForWordIds(mergedItems.map((item) => item.entry.id));
        
        if (dictRequestId !== my) return;
        frequentWords = mergedItems.map((item) => ({
            ...item,
            tags: tagsByWordId[item.entry.id] ?? [],
            mediaIds: mediaIdsByWordId[item.entry.id] ?? [],
        }));
        frequentLoaded = true;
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
    // (including the first) fires onchange.
    function deselect(node) {
        node.selectedIndex = -1;
    }

    async function mineFrequentWord(item, spelling) {
        const { entry, surfaceText, mediaIds } = item;
        await mineWordWithTags({
            dictId: entry.id,
            spelling: spelling ?? entry.spellings[0] ?? surfaceText,
            reading: entry.readings[0] ?? '',
            definitions: entry.definitions,
            wordType: entry.pos.join(', '),
            mediaIds: mediaIds,
            freqRank: entry.freq_rank ?? null,
            kanaOnly: entry.kana_only ?? false,
        });
    
        await loadWords();
        await loadFrequentWords();
    }

    /** Focus the lookup search field when its tab is opened. */
    function autofocus(node) {
        queueMicrotask(() => node.focus());
    }

    async function loadLookupKnownWords() {
        lookupKnownWords = await getKnownWordsMap();
    }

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
            mediaIds: mediaFilter ? [mediaFilter] : [],
            freqRank: entry.freq_rank ?? null,
            kanaOnly: entry.kana_only ?? false,
        });

        lookupKnownWords = await getKnownWordsMap();
        await loadWords();
        await loadLookupImages(lookupResults);

        const reading = entry.readings[0];
        showToast(reading && reading !== label ? `Mined ${label} (${reading})` : `Mined ${label}`);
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
        await loadWords();
    }

    async function dismissFrequentWord(item) {
        await dismissUnknownWords(item.surfaceTexts);
        await loadFrequentWords();
    }

    async function commitTranslation(sentence, value) {
        const translation = value.trim() || null;
        sentence.translation = translation;
        await updateSentenceTranslation({ sentenceText: sentence.sentence_text, translation });
    }

    /** @param {Record<string, any>} sentence */
    function toggleTranslation(sentence) {
        const key = sentence.id ?? sentence.sentence_text;
        const next = new Set(expandedTranslations);
        if (next.has(key)) {
            next.delete(key);
        } else {
            next.add(key);
        }
        expandedTranslations = next;
    }

    $effect(() => {
        loadWords();
    });

    $effect(() => {
        loadNames();
    });

    $effect(() => {
        if (activeTab === 'sentences') {
            loadSentences();
        }
    });

    $effect(() => {
        if (activeTab === 'frequent') {
            loadFrequentWords();
        }
    });

    $effect(() => {
        if (activeTab === 'lookup') {
            loadLookupKnownWords();
        }
    });

    // Debounced dictionary-wide search. The request id invalidates results
    // from an older query that resolves after a newer one.
    $effect(() => {
        const query = lookupQuery;
        const tab = activeTab;
        const requestId = ++lookupRequestId;

        if (lookupDebounceTimer) {
            clearTimeout(lookupDebounceTimer);
            lookupDebounceTimer = null;
        }

        if (tab !== 'lookup' || !query.trim()) {
            lookupResults = [];
            lookupSearched = false;
            lookupLoading = false;
            lookupWordImages = {};
            lookupStatusMenu = null;
            return;
        }

        lookupLoading = true;
        lookupDebounceTimer = setTimeout(async () => {
            try {
                const results = await searchDictionary(query.trim(), LOOKUP_RESULT_LIMIT);
                if (requestId !== lookupRequestId) return;
                lookupResults = results;
                lookupSearched = true;
                lookupStatusMenu = null;
                await loadLookupImages(results, requestId);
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

    onMount(async () => {
        settings = await loadSettings();
        sortBy = settings?.default_dictionary_sort || 'date';
        loadMediaOptions();
        loadTagColors();
        loadCustomTags();
    });

    let statusOptions = $derived([
        { value: '', label: 'Status' },
        ...resolveStatusLevels(settings).map((level, i) => ({
            value: String(i),
            label: level.label,
            color: level.color,
            marker: String(i),
        })),
    ]);

    const sortOptions = [
        { value: 'date', label: 'Date mined' },
        { value: 'lookup', label: 'Times looked up' },
        { value: 'status', label: 'Status' },
    ];

    let customTagOptions = $derived([
        { value: '', label: 'Tag' },
        ...customTags.map((tag) => ({
            value: String(tag.id),
            label: `#${tag.name}`,
            color: tag.color,
        })),
    ]);

    let statusMenuWordId = $state(null);
    let statusMenuPos = $state({ x: 0, y: 0 });

    function openStatusMenu(word, event) {
        if (statusMenuWordId === word.id) {
            closeStatusMenu();
            return;
        }
        const rect = event.currentTarget.getBoundingClientRect();
        statusMenuPos = { x: rect.right + 8, y: rect.top };
        statusMenuWordId = word.id;
    }

    function closeStatusMenu() {
        statusMenuWordId = null;
    }

    async function selectWordStatus(word, status) {
        word.status = status;
        closeStatusMenu();
        await updateWordStatus({ wordId: word.id, status });
    }

    const FREQUENCY_TIER_COLORS = {
        red: '#FF4F4F',
        orange: '#FFA14F',
        yellow: '#FFED4F',
        green: '#78FF4F',
        blue: '#4FDCFF',
    };

    let lookupFrequencyMeta = $derived.by(() => {
        const ranked = words
            .map((w) => ({ id: w.id, count: lookupCounts[w.id] ?? 0 }))
            .filter((w) => w.count > 0)
            .sort((a, b) => b.count - a.count);

        const total = ranked.length;
        /** @type {Record<number, { count: number, color: string }>} */
        const meta = {};
        if (total === 0) return meta;

        const redCutoff = Math.max(1, Math.ceil(total * 0.1));
        const orangeCutoff = Math.max(redCutoff, Math.ceil(total * 0.3));
        const yellowCutoff = Math.max(orangeCutoff, Math.ceil(total * 0.5));
        const greenCutoff = Math.max(yellowCutoff, Math.ceil(total * 0.75));

        ranked.forEach((w, index) => {
            const rank = index + 1;
            let tier;
            if (rank <= redCutoff) tier = 'red';
            else if (rank <= orangeCutoff) tier = 'orange';
            else if (rank <= yellowCutoff) tier = 'yellow';
            else if (rank <= greenCutoff) tier = 'green';
            else tier = 'blue';

            meta[w.id] = { count: w.count, color: FREQUENCY_TIER_COLORS[tier] };
        });

        return meta;
    });

    const SORT_COMPARATORS = {
        date: (a, b) => (b.created_at ?? 0) - (a.created_at ?? 0),
        lookup: (a, b) => (lookupCounts[b.id] ?? 0) - (lookupCounts[a.id] ?? 0),
        status: (a, b) => (a.status ?? 0) - (b.status ?? 0),
    };

    let filteredWords = $derived(
        words
            .filter((w) =>
                searchQuery.trim()
                    ? w.spelling.includes(searchQuery) ||
                      w.reading.includes(searchQuery) ||
                      (w.definitions ?? []).some((d) =>
                          String(d).toLowerCase().includes(searchQuery.toLowerCase())
                      )
                    : true
            )
            .filter((w) => (statusFilter === null ? true : (w.status ?? 0) === statusFilter))
            .filter((w) =>
                tagFilter === null
                    ? true
                    : (w.customTags ?? []).some(
                          (/** @type {any} */ tag) => tag.id === tagFilter
                      )
            )
            .sort(SORT_COMPARATORS[sortBy])
    );

    function sentenceMatchesQuery(s) {
        const q = searchQuery.trim();
        if (!q) return true;
        const lower = q.toLowerCase();
        if (s.sentence_text.includes(q) || (s.translation ?? '').toLowerCase().includes(lower)) return true;
        const fields = [s.mined_spellings, s.mined_readings, s.mined_definitions];
        return fields.some(
            (field) =>
                field &&
                field.split('\x1f').some((part) => part && part.toLowerCase().includes(lower))
        );
    }

    let filteredSentences = $derived(allSentences.filter(sentenceMatchesQuery));

    let wordsPageCount = $derived(Math.max(1, Math.ceil(filteredWords.length / WORDS_PAGE_SIZE)));
    let sentencesPageCount = $derived(Math.max(1, Math.ceil(filteredSentences.length / SENTENCES_PAGE_SIZE)));
    // Clamp (deletes/filters can strand the page past the end).
    let safeWordsPage = $derived(Math.min(Math.max(1, wordsPage), wordsPageCount));
    let safeSentencesPage = $derived(Math.min(Math.max(1, sentencesPage), sentencesPageCount));
    let pagedWords = $derived(
        filteredWords.slice((safeWordsPage - 1) * WORDS_PAGE_SIZE, safeWordsPage * WORDS_PAGE_SIZE)
    );
    let pagedSentences = $derived(
        filteredSentences.slice((safeSentencesPage - 1) * SENTENCES_PAGE_SIZE, safeSentencesPage * SENTENCES_PAGE_SIZE)
    );

    let filteredNames = $derived(
        searchQuery.trim()
            ? names.filter((n) => {
                  const q = searchQuery.toLowerCase();
                  return (
                      n.name.includes(searchQuery) ||
                      (n.reading ?? '').includes(searchQuery) ||
                      (n.media_label ?? '').toLowerCase().includes(q)
                  );
              })
            : names
    );

    let namesPageCount = $derived(Math.max(1, Math.ceil(filteredNames.length / NAMES_PAGE_SIZE)));
    let safeNamesPage = $derived(Math.min(Math.max(1, namesPage), namesPageCount));
    let pagedNames = $derived(
        filteredNames.slice((safeNamesPage - 1) * NAMES_PAGE_SIZE, safeNamesPage * NAMES_PAGE_SIZE)
    );

    // Reset to page 1 whenever the result set identity changes.
    $effect(() => {
        searchQuery;
        statusFilter;
        sortBy;
        mediaFilter;
        tagFilter;
        activeTab;
        words;
        names;
        wordsPage = 1;
        namesPage = 1;
    });
    $effect(() => {
        searchQuery;
        mediaFilter;
        activeTab;
        allSentences;
        sentencesPage = 1;
    });

    /** @param {number} p */
    function gotoWordsPage(p) {
        wordsPage = Math.min(Math.max(1, p), wordsPageCount);
        pageEl?.scrollTo({ top: 0 });
    }

    /** @param {number} p */
    function gotoSentencesPage(p) {
        sentencesPage = Math.min(Math.max(1, p), sentencesPageCount);
        pageEl?.scrollTo({ top: 0 });
    }

    /** @param {number} p */
    function gotoNamesPage(p) {
        namesPage = Math.min(Math.max(1, p), namesPageCount);
        pageEl?.scrollTo({ top: 0 });
    }

    let sentenceLimit = $derived(settings?.word_sentence_count || 5);

    let filteredFrequentWords = $derived(
        searchQuery.trim()
            ? frequentWords.filter((w) => {
                  const q = searchQuery.toLowerCase();
                  return (
                      w.surfaceText.includes(searchQuery) ||
                      (w.entry.spellings?.[0] ?? '').includes(searchQuery) ||
                      (w.entry.readings?.[0] ?? '').includes(searchQuery) ||
                      (w.entry.definitions ?? []).some((d) => d.toLowerCase().includes(q))
                  );
              })
            : frequentWords
    );

    /** @param {string | number} value */
    function handleMediaFilterChange(value) {
        mediaFilter = value ? Number(value) : null;
    }

    /** @param {string | number} value */
    function handleStatusFilterChange(value) {
        statusFilter = value ? Number(value) : null;
    }

    /** @param {string | number} value */
    function handleTagFilterChange(value) {
        tagFilter = value ? Number(value) : null;
    }

    /** @param {string | number} value */
    function handleSortChange(value) {
        sortBy = String(value);
    }

    async function handleDeleteSentence(sentence) {
        const yes = await confirm(
            'Delete this sentence? This removes it as an example everywhere it appears — mined words themselves are not affected.',
            { title: 'Delete sentence', kind: 'warning' }
        );
        if (!yes) return;
    
        await deleteSentence(sentence.sentence_text);
        await loadSentences();
    }

    async function handleDeleteWord(word) {
        const message = mediaFilter
            ? `Remove "${word.spelling}" from this media? If this is its only source, it will be deleted entirely — otherwise it stays in your dictionary under its other sources.`
            : `Delete "${word.spelling}" completely? This removes it from your dictionary entirely, across all media.`;
    
        const yes = await confirm(message, { title: 'Delete word', kind: 'warning' });
        if (!yes) return;
    
        await deleteWord({ wordId: word.id, mediaId: mediaFilter });
        await loadWords();
    }

    async function commitWordNotes(word, value) {
        const notes = value.trim() || null;
        word.notes = notes;
        await updateWordNotes({ wordId: word.id, notes });
    }

    /**
     * @param {any} word
     * @returns {(next: any[]) => void}
     */
    function wordTagsChanged(word) {
        return (next) => {
            word.customTags = next;
            loadCustomTags();
        };
    }

    async function commitName(entry, value) {
        const name = value.trim();
        if (!name) {
            // Names can't be empty — reload to restore the input.
            await loadNames();
            return;
        }
        if (name === entry.name) return;
        const previous = entry.name;
        entry.name = name;
        try {
            await updateName({ id: entry.id, name, reading: entry.reading ?? '' });
        } catch {
            entry.name = previous;
            showToast('A name with that text already exists.');
            await loadNames();
        }
    }

    async function commitNameReading(entry, value) {
        const reading = value.trim();
        if (reading === (entry.reading ?? '')) return;
        entry.reading = reading;
        await updateName({ id: entry.id, name: entry.name, reading });
    }

    async function handleDeleteName(entry) {
        const yes = await confirm(`Delete the name "${entry.name}"?`, {
            title: 'Delete name',
            kind: 'warning',
        });
        if (!yes) return;

        await deleteName({ id: entry.id });
        await loadNames();
    }

    async function handleClearDictionary() {
        const scopeLabel = mediaFilter
            ? mediaOptions.find((m) => m.value === String(mediaFilter))?.label ?? 'this media'
            : 'all media';
    
        const wordCount = await getDictionaryWordCount({ mediaId: mediaFilter });
    
        const yes = await confirm(
            `Delete all ${wordCount} word${wordCount === 1 ? '' : 's'} and their lookup history for ${scopeLabel}? This cannot be undone.`,
            { title: 'Clear dictionary', kind: 'warning' }
        );
        if (!yes) return;
    
        await clearDictionaryData({ mediaId: mediaFilter });
        await loadWords();
    }

    async function handleImportDone() {
        await loadWords();
    }

    async function loadReviewStats() {
        const my = ++reviewStatsRequestId;
        const next = await getReviewStats(mediaFilter);
        if (reviewStatsRequestId !== my) return;
        reviewStats = next;
    }

    let reviewActivity = $state([]);

    const HEATMAP_WEEKS = 57;
    
    async function loadReviewActivity() {
        const my = ++reviewActivityRequestId;
        const next = await getReviewActivityByDay(HEATMAP_WEEKS);
        if (reviewActivityRequestId !== my) return;
        reviewActivity = next;
    }
    
    $effect(() => {
        if (activeTab === 'review') {
            mediaFilter;
            loadReviewStats();
            loadReviewActivity();
        }
    });

    function formatDuration(seconds) {
        const h = Math.floor(seconds / 3600);
        const m = Math.floor((seconds % 3600) / 60);
        if (h > 0) return `${h}h ${m}m`;
        if (m > 0) return `${m}m`;
        return `${seconds}s`;
    }
    
    function formatReviewDate(dateStr) {
        if (!dateStr) return 'Never';
        const date = new Date(dateStr + 'T00:00:00');
        return date.toLocaleDateString("ja-JP", { month: 'short', day: 'numeric', year: 'numeric' });
    }

    let toastMessage = $state(null);
    
    function showToast(message) {
        toastMessage = message;
        setTimeout(() => (toastMessage = null), 1800);
    }
    
    async function startReview(kind) {
        const settings = await loadSettings();
    
        if (kind === 'word') {
            const statuses = settings.review_statuses ?? [0, 1, 2, 3];
            const pool = await getReviewPool({ mediaId: mediaFilter, statuses });
            if (pool.length === 0) {
                showToast('No words available to review.');
                return;
            }
        } else {
            const pool = await getSentenceReviewPool({ mediaId: mediaFilter, onlyTranslated: settings.only_review_translated ?? false });
            if (pool.length === 0) {
                showToast('No sentences available to review.');
                return;
            }
        }
    
        const url = new URL(window.location.href);
        url.searchParams.set('tab', 'review');
        history.replaceState(history.state, '', url);
        goto(`/review/${kind}${mediaFilter ? '?media=' + mediaFilter : ''}`);
    }
</script>

<main class="page dictionary-page" bind:this={pageEl}>
    <div class="dict-header">
        <ActionButton icon={ICONS.back} variant="primary" size="small" onAction={() => history.back()} />
        <h1>Dictionary</h1>
        <div class="dict-header-filters">
            <DropdownSelect
                options={mediaOptions}
                value={mediaFilter !== null ? String(mediaFilter) : ''}
                label="Media filter"
                icon={ICONS.book_open}
                searchable
                searchPlaceholder="Search media…"
                onChange={handleMediaFilterChange}
            />
            {#if activeTab === 'words'}
                <DropdownSelect
                    options={statusOptions}
                    value={statusFilter === null ? '' : String(statusFilter)}
                    label="Word status filter"
                    icon={ICONS.filter}
                    onChange={handleStatusFilterChange}
                />
                {#if customTags.length > 0}
                    <DropdownSelect
                        options={customTagOptions}
                        value={tagFilter === null ? '' : String(tagFilter)}
                        label="Custom tag filter"
                        icon={ICONS.tag}
                        searchable
                        searchPlaceholder="Search tags…"
                        onChange={handleTagFilterChange}
                    />
                {/if}
            {/if}
        </div>
    </div>

    <div class="dict-toolbar">
        <div class="dict-search-field">
            <span class="dict-search-icon" aria-hidden="true">{@html ICONS.magnify}</span>
            <input
                class="modal-input dict-search-input"
                placeholder="Search words, definitions, or sentences"
                bind:value={searchQuery}
            />
        </div>
        {#if activeTab === 'words'}
            <SelectInput
                options={sortOptions}
                value={sortBy}
                label="Sort by"
                icon={ICONS.sort}
                onChange={handleSortChange}
            />
        {/if}
        <ActionButton
                icon={ICONS.trash}
                variant="danger"
                size="tiny"
                onAction={handleClearDictionary}
            />
    </div>

    <div class="dict-tabs">
        <button
            type="button"
            class="tab-btn"
            class:active={activeTab === 'words'}
            onclick={() => (activeTab = 'words')}
        >
            Words
        </button>
        <button
            type="button"
            class="tab-btn"
            class:active={activeTab === 'sentences'}
            onclick={() => (activeTab = 'sentences')}
        >
            Sentences
        </button>
        <button
            type="button"
            class="tab-btn"
            class:active={activeTab === 'names'}
            onclick={() => (activeTab = 'names')}
        >
            Names
        </button>
        {#if settings?.track_unknown_words}
            <button
                type="button"
                class="tab-btn"
                class:active={activeTab === 'frequent'}
                onclick={() => (activeTab = 'frequent')}
            >
                Frequently looked up
            </button>
        {/if}
        {#if activeTab === 'words'}
            <button type="button" class="tab-btn import-btn" onclick={() => (showImportModal = true)}>
                Import
            </button>
        {/if}
        {#if activeTab === 'words' || activeTab === 'sentences' || activeTab === 'names' || activeTab === 'frequent'}
            <div class="view-toggle">
                <button
                    type="button"
                    class="view-toggle-btn"
                    class:active={viewMode === 'card'}
                    title="Card view"
                    onclick={() => (viewMode = 'card')}
                >{@html ICONS.card}</button>
                <button
                    type="button"
                    class="view-toggle-btn"
                    class:active={viewMode === 'grid'}
                    title="Grid view"
                    onclick={() => (viewMode = 'grid')}
                >{@html ICONS.grid}</button>
                <button
                    type="button"
                    class="view-toggle-btn"
                    class:active={viewMode === 'list'}
                    title="List view"
                    onclick={() => (viewMode = 'list')}
                >{@html ICONS.list}</button>
            </div>
        {/if}
    </div>

    <div class="dict-content">
        {#if activeTab === 'words'}
            {#if filteredWords.length === 0}
            <p class="empty-notice">No words found.</p>
        {:else}
            <div class="word-list" class:word-grid={viewMode === 'grid'} class:word-list-view={viewMode === 'list'}>
                {#each pagedWords as word (word.id)}
                    {@const furigana = distributeFurigana(word.spelling ?? '', word.reading ?? '')}
                    {@const lookupMeta = lookupFrequencyMeta[word.id]}
                    {@const hasKanji = containsKanji(word.spelling ?? '')}
                    <div class="word-card" class:list-view={viewMode === 'list'}>
                        <button
                            type="button"
                            class="status-bar"
                            data-status-toggle
                            style={`--status-color: ${statusLevelColor(settings, word.status ?? 0)}`}
                            title={`Status: ${STATUS_LEVELS[word.status ?? 0].label} — click to change`}
                            aria-haspopup="menu"
                            aria-expanded={statusMenuWordId === word.id}
                            onclick={(e) => openStatusMenu(word, e)}
                        ></button>
                        {#if statusMenuWordId === word.id}
                            <StatusMenu
                                x={statusMenuPos.x}
                                y={statusMenuPos.y}
                                levels={resolveStatusLevels(settings)}
                                current={word.status ?? 0}
                                onSelect={(status) => selectWordStatus(word, status)}
                                onClose={closeStatusMenu}
                            />
                        {/if}
                        {#if lookupMeta || hasKanji}
                            <div class="word-card-actions">
                                {#if lookupMeta}
                                    <div class="lookup-badge" style={`--badge-color: ${lookupMeta.color}`}>
                                        <span class="lookup-badge-count">{lookupMeta.count}</span>
                                        <span class="lookup-badge-icon">{@html ICONS.magnify}</span>
                                    </div>
                                {/if}
                                {#if hasKanji}
                                    <button
                                        type="button"
                                        class="kanji-info-btn"
                                        title={`Kanji in ${word.spelling}`}
                                        aria-label={`Show kanji information for ${word.spelling}`}
                                        onclick={() => openKanjiInfo(word.spelling)}
                                    >漢</button>
                                {/if}
                            </div>
                        {/if}
                        
                        <div class="word-main">
                            <WordImageButton
                                fixedPreview
                                wordId={word.id}
                                imagePath={word.image_path ?? null}
                                onSaved={(path) => (word.image_path = path)}
                            />
                            <div class="word-head">
                                <span class="word-text">
                                    {#if viewMode === 'list' || !furigana.some((s) => s.reading)}
                                        <span class="word-spelling" title={word.spelling}>{word.spelling}</span>
                                        {#if word.reading && word.reading !== word.spelling}
                                            <span class="word-reading" title={word.reading}>{word.reading}</span>
                                        {/if}
                                    {:else}
                                        <span class="word-spelling">{#each furigana as seg}{#if seg.reading}<ruby><rb>{seg.text}</rb><rt class="entry-reading-kana">{seg.reading}</rt></ruby>{:else}{seg.text}{/if}{/each}</span>
                                    {/if}
                                </span>
                                <button
                                    type="button"
                                    class="word-delete-btn"
                                    onclick={() => handleDeleteWord(word)}
                                    title="Delete word"
                                >
                                    {@html ICONS.trash}
                                </button>
                            </div>
                        </div>
                        {#if viewMode !== 'list'}
                            <div class="entry-type-row">
                                <div class="entry-freq">
                                    <EntryFrequencyTags entry={word} />
                                </div>
                                <div class="entry-pos">{word.word_type}</div>
                            </div>
                        {/if}
                        <div class="word-definitions" title={parseDefinitions(word.definitions).join('; ')}>
                            {parseDefinitions(word.definitions).join('; ')}
                        </div>
                        <div class="notes-edit-row">
                            <span class="notes-icon">{@html ICONS.note}</span>
                            <input
                                class="notes-input"
                                type="text"
                                placeholder="..."
                                value={word.notes ?? ''}
                                onblur={(e) => commitWordNotes(word, e.target.value)}
                                onkeydown={(e) => {
                                    if (e.key === 'Enter') e.target.blur();
                                }}
                            />
                        </div>

                        <div class="word-meta">
                            {#if viewMode === 'list'}
                                <div class="entry-freq">
                                    <EntryFrequencyTags entry={word} compact />
                                </div>
                            {/if}
                            {#if word.tags}
                                {#each word.tags.split(',') as tag}
                                    <span
                                        class="tag-pill"
                                        style={tagColors[tag] ? `--tag-color: ${tagColors[tag]}` : ''}
                                    >
                                        #{tag}
                                    </span>
                                {/each}
                            {/if}
                            <WordCustomTags
                                wordId={word.id}
                                tags={word.customTags ?? []}
                                hasAnyTags={Boolean(word.tags)}
                                wordLabel={word.spelling}
                                onChanged={wordTagsChanged(word)}
                            />
                            <button 
                                type="button" 
                                class="sentence-count" 
                                onclick={() => toggleExpand(word.id)}
                            >
                                {word.sentence_count} sentence{word.sentence_count === 1 ? '' : 's'}
                            </button>
                        </div>

                        {#if expandedWords.has(word.id)}
                            <div class="sentences-panel">
                                {#if !sentencesByWord[word.id]}
                                    <div class="sentences-loading">Loading sentences...</div>
                                {:else if sentencesByWord[word.id].length === 0}
                                    <div class="sentences-empty">No sentences found.</div>
                                {:else}
                                    <ul class="sentences-list">
                                        {#each sentencesByWord[word.id].slice(0, sentenceLimit) as sentence (sentence.id ?? sentence.sentence_text)}
                                            <li class="sentence-item">
                                                {#if splitHighlighted(sentence)}
                                                    <p class="sentence-text">
                                                        {splitHighlighted(sentence).before}<mark class="sentence-highlight">{splitHighlighted(sentence).highlight}</mark>{splitHighlighted(sentence).after}
                                                    </p>
                                                {:else}
                                                    <p class="sentence-text">{sentence.sentence_text}</p>
                                                {/if}
                                                {#if sentence.translation}
                                                    <p class="sentence-translation">{sentence.translation}</p>
                                                {/if}
                                            </li>
                                        {/each}
                                    </ul>
                                    {#if sentencesByWord[word.id].length > sentenceLimit}
                                        <button
                                            type="button"
                                            class="view-full-sentences-btn"
                                            onclick={() => viewFullSentences(word)}
                                        >
                                            View all
                                        </button>
                                    {:else}
                                        <button
                                            type="button"
                                            class="view-full-sentences-btn"
                                            onclick={() => viewFullSentences(word)}
                                        >
                                            Show in Sentences tab
                                        </button>
                                    {/if}
                                {/if}
                            </div>
                        {/if}
                    </div>
                {/each}
            </div>
            {#if wordsPageCount > 1}
                <div class="pager">
                    <button type="button" class="pager-btn" disabled={safeWordsPage <= 1} onclick={() => gotoWordsPage(1)} title="First page">«</button>
                    <button type="button" class="pager-btn" disabled={safeWordsPage <= 1} onclick={() => gotoWordsPage(safeWordsPage - 1)} title="Previous page">‹</button>
                    <span class="pager-info">Page {safeWordsPage} of {wordsPageCount} · {filteredWords.length} words</span>
                    <button type="button" class="pager-btn" disabled={safeWordsPage >= wordsPageCount} onclick={() => gotoWordsPage(safeWordsPage + 1)} title="Next page">›</button>
                    <button type="button" class="pager-btn" disabled={safeWordsPage >= wordsPageCount} onclick={() => gotoWordsPage(wordsPageCount)} title="Last page">»</button>
                </div>
            {/if}
        {/if}
    {:else if activeTab === 'sentences'}
        {#if !sentencesLoaded}
            <p class="empty-notice">Loading sentences...</p>
        {:else if filteredSentences.length === 0}
            <p class="empty-notice">
                {allSentences.length === 0 ? 'No sentences found.' : 'No sentences match your search.'}
            </p>
        {:else}
            <div class="word-list" class:word-grid={viewMode === 'grid'} class:word-list-view={viewMode === 'list'}>
                {#each pagedSentences as sentence (sentence.id ?? sentence.sentence_text)}
                    <div class="word-card sentence-card" class:list-view={viewMode === 'list'}>
                        <p class="sentence-text sentence-tab-text" title={sentence.sentence_text}>{sentence.sentence_text}</p>
                        {#if viewMode === 'list' && sentence.translation && expandedTranslations.has(sentence.id ?? sentence.sentence_text)}
                            <p class="sentence-translation list-translation">{sentence.translation}</p>
                        {/if}
                        <div class="translation-edit-row">
                            <span class="translation-icon">{@html ICONS.translate}</span>
                            <input
                                class="translation-input"
                                type="text"
                                placeholder="Add a translation..."
                                value={sentence.translation ?? ''}
                                onblur={(e) => commitTranslation(sentence, e.target.value)}
                                onkeydown={(e) => {
                                    if (e.key === 'Enter') e.target.blur();
                                }}
                            />
                        </div>
                        {#if sentence.tags}
                            <div class="word-meta">
                                {#each sentence.tags.split(',') as tag}
                                    <span class="tag-pill" style={tagColors[tag] ? `--tag-color: ${tagColors[tag]}` : ''}>
                                        #{tag}
                                    </span>
                                {/each}
                            </div>
                        {/if}
                
                        {#if viewMode === 'list' && sentence.translation}
                            <button
                                type="button"
                                class="translation-toggle-btn"
                                class:active={expandedTranslations.has(sentence.id ?? sentence.sentence_text)}
                                onclick={() => toggleTranslation(sentence)}
                                title="Toggle translation"
                            >
                                {@html ICONS.translate}
                            </button>
                        {/if}

                        <button
                            type="button"
                            class="sentence-delete-btn"
                            onclick={() => handleDeleteSentence(sentence)}
                            title="Delete sentence"
                        >
                            {@html ICONS.trash}
                        </button>
                    </div>
                {/each}
            </div>
            {#if sentencesPageCount > 1}
                <div class="pager">
                    <button type="button" class="pager-btn" disabled={safeSentencesPage <= 1} onclick={() => gotoSentencesPage(1)} title="First page">«</button>
                    <button type="button" class="pager-btn" disabled={safeSentencesPage <= 1} onclick={() => gotoSentencesPage(safeSentencesPage - 1)} title="Previous page">‹</button>
                    <span class="pager-info">Page {safeSentencesPage} of {sentencesPageCount} · {filteredSentences.length} sentences</span>
                    <button type="button" class="pager-btn" disabled={safeSentencesPage >= sentencesPageCount} onclick={() => gotoSentencesPage(safeSentencesPage + 1)} title="Next page">›</button>
                    <button type="button" class="pager-btn" disabled={safeSentencesPage >= sentencesPageCount} onclick={() => gotoSentencesPage(sentencesPageCount)} title="Last page">»</button>
                </div>
            {/if}
        {/if}
    {:else if activeTab === 'frequent'}
        {#if !frequentLoaded}
            <p class="empty-notice">Loading frequently looked up words...</p>
        {:else if filteredFrequentWords.length === 0}
            <p class="empty-notice">
                {frequentWords.length === 0
                    ? 'No frequently looked up words outside your dictionary yet.'
                    : 'No results match your search.'}
            </p>
        {:else}
            <div class="word-list" class:word-grid={viewMode === 'grid'} class:word-list-view={viewMode === 'list'}>
                {#each filteredFrequentWords as item (item.entry.id)}
                            {@const forms = spellingChoices(item.entry, item.surfaceText)}
                    {@const fSpelling = item.entry.spellings?.[0] ?? item.surfaceText}
                    {@const fFurigana = distributeFurigana(fSpelling, item.entry.readings?.[0] ?? '')}
                    {@const fHasKanji = containsKanji(fSpelling)}
                    <div class="word-card frequent-card" class:list-view={viewMode === 'list'}>
                        <div class="word-card-actions">
                            <div class="lookup-badge frequent-badge">
                                <span class="lookup-badge-count">{item.count}</span>
                                <span class="lookup-badge-icon">{@html ICONS.magnify}</span>
                            </div>
                            {#if fHasKanji}
                                <button
                                    type="button"
                                    class="kanji-info-btn"
                                    title={`Kanji in ${fSpelling}`}
                                    aria-label={`Show kanji information for ${fSpelling}`}
                                    onclick={() => openKanjiInfo(fSpelling)}
                                >漢</button>
                            {/if}
                        </div>
                        <div class="word-main">
                            {#if viewMode === 'list' || !fFurigana.some((s) => s.reading)}
                                <span class="word-spelling">{fSpelling}</span>
                                {#if item.entry.readings?.[0] && item.entry.readings?.[0] !== fSpelling}
                                    <span class="word-reading">{item.entry.readings[0]}</span>
                                {/if}
                            {:else}
                                <span class="word-spelling">{#each fFurigana as seg}{#if seg.reading}<ruby><rb>{seg.text}</rb><rt class="entry-reading-kana">{seg.reading}</rt></ruby>{:else}{seg.text}{/if}{/each}</span>
                            {/if}
                        </div>
                        {#if viewMode !== 'list'}
                            <div class="entry-type-row">
                                <div class="entry-freq">
                                    <EntryFrequencyTags entry={item.entry} />
                                </div>
                                <div class="entry-pos">{formatPosTags(item.entry.pos)}</div>
                            </div>
                        {/if}
                        <div class="word-definitions">
                            {(item.entry.definitions ?? []).join('; ')}
                        </div>
                        <div class="word-meta">
                            {#if viewMode === 'list'}
                                <div class="entry-freq">
                                    <EntryFrequencyTags entry={item.entry} compact />
                                </div>
                            {/if}
                            {#each item.tags as tag}
                                <span
                                    class="tag-pill"
                                    style={tagColors[tag] ? `--tag-color: ${tagColors[tag]}` : ''}
                                >
                                    #{tag}
                                </span>
                            {/each}
                            <div class="frequent-mine-buttons">
                                <div class="mine-select">
                                    <ActionButton
                                        icon={ICONS.plus}
                                        size="mini"
                                        onAction={() => mineFrequentWord(item, forms[0].value)}
                                    />
                                    {#if forms.length > 1}
                                        <select
                                            class="mine-native"
                                            aria-label="Mine word"
                                            use:deselect
                                            onchange={(e) => {
                                                const value = e.currentTarget.value;
                                                e.currentTarget.selectedIndex = -1;
                                                mineFrequentWord(item, value);
                                            }}
                                        >
                                            {#each forms as form}
                                                <option value={form.value}>{form.label}</option>
                                            {/each}
                                        </select>
                                    {/if}
                                </div>
                            </div>
                            <ActionButton
                                icon={ICONS.minus}
                                variant="secondary"
                                size="mini"
                                onAction={() => dismissFrequentWord(item)}
                            />
                        </div>
                    </div>
                {/each}
            </div>
        {/if}
    {:else if activeTab === 'names'}
        {#if filteredNames.length === 0}
            <p class="empty-notice">No names found.</p>
        {:else}
            <div class="word-list" class:word-grid={viewMode === 'grid'} class:word-list-view={viewMode === 'list'}>
                {#each pagedNames as entry (entry.id)}
                    <div class="word-card name-card" class:list-view={viewMode === 'list'}>
                        <div class="word-main">
                            <input
                                class="name-spelling-input"
                                type="text"
                                value={entry.name}
                                aria-label="Name"
                                onblur={(e) => commitName(entry, e.currentTarget.value)}
                                onkeydown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                            />
                            {#if viewMode !== 'list'}
                                <button
                                    type="button"
                                    class="word-delete-btn"
                                    onclick={() => handleDeleteName(entry)}
                                    title="Delete name"
                                >
                                    {@html ICONS.trash}
                                </button>
                            {/if}
                        </div>
                        <div class="notes-edit-row">
                            <span class="notes-icon">{@html ICONS.translate}</span>
                            <input
                                class="notes-input"
                                type="text"
                                placeholder="Reading..."
                                value={entry.reading ?? ''}
                                onblur={(e) => commitNameReading(entry, e.currentTarget.value)}
                                onkeydown={(e) => {
                                    if (e.key === 'Enter') e.currentTarget.blur();
                                }}
                            />
                        </div>
                        <div class="word-meta">
                            {#if viewMode === 'list'}
                                <button
                                    type="button"
                                    class="word-delete-btn"
                                    onclick={() => handleDeleteName(entry)}
                                    title="Delete name"
                                >
                                    {@html ICONS.trash}
                                </button>
                            {/if}
                            {#if !mediaFilter && entry.media_label}
                                <span
                                    class="tag-pill"
                                    style={entry.media_color ? `--tag-color: ${entry.media_color}` : ''}
                                >#{entry.media_label}</span>
                            {/if}
                        </div>
                    </div>
                {/each}
            </div>
            {#if namesPageCount > 1}
                <div class="pager">
                    <button type="button" class="pager-btn" disabled={safeNamesPage <= 1} onclick={() => gotoNamesPage(1)} title="First page">«</button>
                    <button type="button" class="pager-btn" disabled={safeNamesPage <= 1} onclick={() => gotoNamesPage(safeNamesPage - 1)} title="Previous page">‹</button>
                    <span class="pager-info">Page {safeNamesPage} of {namesPageCount} · {filteredNames.length} names</span>
                    <button type="button" class="pager-btn" disabled={safeNamesPage >= namesPageCount} onclick={() => gotoNamesPage(safeNamesPage + 1)} title="Next page">›</button>
                    <button type="button" class="pager-btn" disabled={safeNamesPage >= namesPageCount} onclick={() => gotoNamesPage(namesPageCount)} title="Last page">»</button>
                </div>
            {/if}
        {/if}
        {/if}
    </div>
    <WordImportModal bind:show={showImportModal} onImported={handleImportDone} />

    {#if kanjiSpelling}
        <div
            class="modal-overlay"
            role="presentation"
            onclick={(e) => {
                if (e.target === e.currentTarget) closeKanjiInfo();
            }}
            onkeydown={(e) => {
                if (e.key === 'Escape') closeKanjiInfo();
            }}
        >
            <div
                class="modal kanji-modal"
                role="dialog"
                aria-modal="true"
                aria-labelledby="kanji-modal-title"
                tabindex="-1"
            >
                <div class="kanji-modal-header">
                    <div>
                        <h2 class="modal-title" id="kanji-modal-title">
                            Kanji in <span class="kanji-modal-word">{kanjiSpelling}</span>
                        </h2>
                    </div>
                    <button
                        type="button"
                        class="kanji-modal-close"
                        aria-label="Close"
                        title="Close"
                        onclick={closeKanjiInfo}
                    >{@html ICONS.close}</button>
                </div>
                <div class="kanji-modal-body">
                    <LookupKanjiPanel text={kanjiSpelling} variant="page" />
                </div>
            </div>
        </div>
    {/if}
</main>

<style>
    .dictionary-page {
        padding: 2rem;
        box-sizing: border-box;
        height: 100vh;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        min-height: 0;
        width: 100%;
        max-width: 1100px;
        margin-inline: auto;
        box-sizing: border-box;
    }

    .dict-content {
        flex: 1;
        min-height: 0;
        overflow-y: scroll;
        padding-right: 1rem;
        padding-top: 0.2rem;
        width: 100%;
        max-width: 1100px;
        margin-inline: auto;
        box-sizing: border-box;
    }

    .dict-content::-webkit-scrollbar {
        width: 6px;
    }

    .dict-content::-webkit-scrollbar-track {
        background: transparent;
    }

    .dict-content::-webkit-scrollbar-thumb {
        background: var(--theme-border, #404040);
        border-radius: 3px;
    }

    .dict-content::-webkit-scrollbar-thumb:hover {
        background: var(--theme-textSecondary, #b3b3b3);
    }

    .dict-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 1rem;
        margin-bottom: 1.5rem;
        flex-shrink: 0;
    }

    .dict-header-filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.6rem;
    }

    .dict-header h1 {
        font-size: 1.5rem;
        margin: 0;
    }

    .dict-toolbar {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        margin-bottom: 1.5rem;
        max-width: 1200px;
        flex-shrink: 0;
    }

    .dict-search-field {
        position: relative;
        display: flex;
        align-items: center;
        flex: 1;
        min-width: 14rem;
    }

    .dict-search-icon {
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

    .dict-search-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .dict-toolbar .dict-search-input {
        width: 100%;
        padding-left: 2.6rem;
    }

    .dict-tabs {
        display: flex;
        gap: 1.5rem;
        margin-bottom: 1.5rem;
        max-width: 1200px;
        border-bottom: 1px solid var(--theme-border, #404040);
        flex-shrink: 0;
    }

    .tab-btn {
        background: none;
        border: none;
        border-bottom: 2px solid transparent;
        padding: 0 0 0.6rem 0;
        font: inherit;
        font-size: 0.9rem;
        font-weight: 600;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        transition: color 0.15s ease, border-color 0.15s ease;
    }

    .tab-btn:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .tab-btn.active {
        color: var(--theme-primary, #36b7bd);
        border-bottom-color: var(--theme-primary, #36b7bd);
    }

    .tab-btn.import-btn {
        color: var(--theme-primary, #36b7bd);
    }

    .word-list {
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
        max-width: 1200px;
    }

    .word-list.word-list-view {
        max-width: none;
        gap: 0.4rem;
    }

    .word-list.word-list-view .word-card {
        display: grid;
        grid-template-columns: 1rem 15rem minmax(0, 1fr) auto;
        align-items: center;
        column-gap: 1rem;
        padding: 0.4rem 0.9rem;
    }

    .word-list.word-list-view .word-card .sentences-panel {
        grid-column: 1 / -1;
        margin-top: 0.3rem;
        padding-top: 0.4rem;
    }

    .word-list.word-list-view .word-card .sentences-list {
        gap: 0.3rem;
    }

    .word-list.word-list-view .word-card .sentence-item {
        padding: 0.25rem 0.5rem;
    }

    .word-list.word-list-view .word-card .sentence-text {
        font-size: 0.9rem;
    }

    .word-list.word-list-view .word-card .sentence-translation {
        margin-top: 0.1rem;
        font-size: 0.72rem;
    }

    .word-list.word-list-view .word-card:hover {
        transform: none;
    }

    .word-list.word-list-view .word-card .status-bar {
        border-top-left-radius: 10px;
        border-bottom-left-radius: 10px;
    }

    .word-list.word-list-view .word-main {
        grid-column: 2;
        min-width: 0;
    }

    .word-list.word-list-view .word-spelling,
    .word-list.word-list-view .word-reading {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .word-list.word-list-view .word-spelling {
        font-size: 1rem;
    }

    .word-list.word-list-view .word-head {
        flex: 1;
        flex-wrap: nowrap;
        min-width: 0;
    }

    .word-list.word-list-view .word-text {
        display: flex;
        align-items: baseline;
        gap: 0.45rem;
        min-width: 0;
    }

    .word-list.word-list-view .word-reading {
        font-size: 0.85rem;
        line-height: 1;
        margin-left: 0;
    }

    .word-list.word-list-view .entry-pos,
    .word-list.word-list-view .notes-edit-row,
    .word-list.word-list-view .view-full-sentences-btn {
        display: none;
    }

    .word-list.word-list-view .word-definitions {
        grid-column: 3;
        min-width: 0;
        margin-top: 0;
        font-size: 0.9rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .word-list.word-list-view .word-meta {
        grid-column: 4;
        flex-wrap: nowrap;
    }

    .word-list.word-list-view .sentence-count {
        margin-left: 0;
    }

    /* Name cards have no status bar or definitions column: name | reading | meta.
       The name column hugs its content so the reading sits right next to it. */
    .word-list.word-list-view .word-card.name-card {
        grid-template-columns: max-content minmax(0, 1fr) auto;
    }

    .word-list.word-list-view .name-card .word-main {
        grid-column: 1;
    }

    .word-list.word-list-view .name-card .notes-edit-row {
        display: flex;
        grid-column: 2;
        min-width: 0;
        margin-top: 0;
    }

    .word-list.word-list-view .name-card .word-meta {
        grid-column: 3;
    }

    .word-list.word-list-view .name-spelling-input {
        font-size: 1rem;
        /* Names rarely exceed a few characters — cap the typing space
           instead of stretching the full column. */
        flex: none;
        width: 8em;
    }

    .word-list.word-list-view .word-card-actions {
        grid-column: 1;
        position: static;
        align-items: center;
        justify-self: start;
        gap: 0.15rem;
    }

    .word-list.word-list-view .kanji-info-btn {
        width: 1rem;
        height: 1rem;
        font-size: 0.8rem;
    }

    .word-list.word-list-view .lookup-badge {
        grid-column: 1;
        position: static;
        justify-self: start;
        padding: 0;
        font-size: 0.78rem;
    }

    .word-list.word-list-view .lookup-badge-icon {
        display: none;
    }

    .word-list.word-list-view .sentence-card {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        align-items: center;
        column-gap: 1rem;
        padding: 0.4rem 0.9rem;
    }

    .word-list.word-list-view .sentence-card .sentence-text {
        grid-column: 1;
        grid-row: 1;
        font-size: 1rem;
        line-height: 1.3rem;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .word-list.word-list-view .sentence-card .list-translation {
        grid-column: 1 / -1;
        grid-row: 2;
        margin-top: 0.2rem;
        font-size: 0.85rem;
        white-space: normal;
    }

    .word-list.word-list-view .sentence-card .translation-toggle-btn {
        font-family: "Symbols Nerd Font";
        grid-column: 2;
        grid-row: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.1rem;
        height: 1.1rem;
        background: none;
        border: none;
        padding: 0;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
    }

    .word-list.word-list-view .sentence-card .translation-toggle-btn:hover,
    .word-list.word-list-view .sentence-card .translation-toggle-btn.active {
        color: var(--theme-primary, #36b7bd);
    }

    .word-list.word-list-view .sentence-card .translation-edit-row,
    .word-list.word-list-view .sentence-card .word-meta {
        display: none;
    }

    .word-list.word-list-view .sentence-card .sentence-delete-btn {
        grid-column: 3;
        grid-row: 1;
        position: static;
        opacity: 1;
    }

    .view-toggle {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        gap: 0.1rem;
        margin-left: auto;
        padding-left: 0.5rem;
    }

    .view-toggle-btn {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 28px;
        border: none;
        background: none;
        cursor: pointer;
        color: var(--theme-textSecondary, #b3b3b3);
        transition: color 0.15s ease;
    }

    .view-toggle-btn :global(svg) {
        width: 15px;
        height: 15px;
    }

    .view-toggle-btn:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .view-toggle-btn.active {
        color: var(--theme-primary, #36b7bd);
    }

    .word-list.word-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        align-items: stretch;
        column-gap: 0.75rem;
        row-gap: 2rem;
    }

    .word-grid .word-card {
        height: 100%;
        padding-bottom: 0;
        display: flex;
        flex-direction: column;
    }

    .word-grid .word-card .word-meta {
        margin-top: auto;
        padding-bottom: 1rem;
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

    /* Hover brightens instead of widening: animating width under the
       cursor makes :hover flap on a 6px target (visible flicker). */
    .status-bar:hover {
        filter: brightness(1.6);
    }

    .word-main {
        display: flex;
        align-items: center;
        gap: 0.6rem;
    }

    .word-main .word-image-wrap {
        align-self: center;
    }

    .word-spelling {
        font-size: 1.4rem;
        font-weight: 700;
        font-family: "Noto Sans JP", Inter, sans-serif;
        color: var(--theme-text, #f6f6f6);
    }

    .word-head {
        display: flex;
        align-items: flex-end;
        gap: 0.5rem;
        flex-wrap: wrap;
        min-width: 0;
    }

    /* Ruby reserves line-box space above the base text; pull ruby
       spellings up slightly so the furigana sits closer to the card
       edge. Plain spellings (list view, kana-only) are untouched. */
    .word-head .word-text:has(ruby),
    .word-main > .word-spelling:has(ruby) {
        margin-top: -0.5rem;
    }

    .name-spelling-input {
        flex: 1;
        min-width: 0;
        font-size: 1.4rem;
        font-weight: 700;
        font-family: "Noto Sans JP", Inter, sans-serif;
        color: var(--theme-text, #f6f6f6);
        background: transparent;
        border: none;
        outline: none;
        padding: 0;
    }

    .name-spelling-input:focus {
        border-bottom: 1px solid var(--theme-primary, #36b7bd);
    }

    .word-reading {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        margin-left: 0.4rem;
    }

    .word-definitions {
        font-size: 1rem;
        color: var(--theme-text, #f6f6f6);
        margin-top: 0.3rem;
    }

    .word-meta {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        flex-wrap: wrap;
    }

    .word-meta > .entry-freq {
        margin-top: 0;
    }

    .entry-type-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 0.45rem;
        margin-top: 0.35rem;
    }

    .entry-type-row > .entry-pos,
    .entry-type-row > .entry-freq {
        margin-top: 0;
    }

    .tag-pill {
        display: inline-flex;
        align-items: center;
        font-size: 0.7rem;
        font-weight: 600;
        color: var(--tag-color, #89b4fa);
        line-height: 1.4;
    }

    .word-card-actions {
        position: absolute;
        top: 0.75rem;
        right: 0.9rem;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 0.3rem;
        z-index: 1;
    }

    .word-card-actions .lookup-badge {
        position: static;
        padding: 0;
    }

    /* Keep the top-right badge/kanji rail from sitting on top of the word,
       part of speech, or the first definition line. */
    .word-card:not(.list-view) .word-card-actions ~ .word-main,
    .word-card:not(.list-view) .word-card-actions ~ .entry-type-row,
    .word-card:not(.list-view) .word-card-actions ~ .entry-pos,
    .word-card:not(.list-view) .word-card-actions ~ .word-definitions {
        padding-right: 2rem;
    }

    .kanji-info-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.2rem;
        height: 1.2rem;
        padding: 0;
        border: none;
        background: none;
        color: var(--theme-text, #f6f6f6);
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.9rem;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
        opacity: 0.9;
        transition: color 0.15s ease, opacity 0.15s ease;
    }

    .kanji-info-btn:hover {
        color: var(--theme-primary, #36b7bd);
        opacity: 1;
    }

    .lookup-badge {
        position: absolute;
        top: 0.75rem;
        right: 0.9rem;
        display: flex;
        align-items: center;
        gap: 0.4rem;
        font-size: 0.85rem;
        font-weight: 700;
        color: var(--badge-color, #89dceb);
        padding: 0em 0.65em;
    }

    .lookup-badge-icon {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        width: 0.6rem;
        height: 0.6rem;
    }

    .lookup-badge-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .sentence-count {
        background: none;
        border: none;
        padding: 0;
        font: inherit;
        font-size: 0.78rem;
        color: var(--theme-textSecondary, #b3b3b3);
        margin-left: auto;
        cursor: pointer;
        text-decoration: underline;
        text-underline-offset: 2px;
        transition: color 0.15s ease;
    }

    .sentence-count:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .view-full-sentences-btn {
        background: none;
        border: none;
        padding: 2;
        font: inherit;
        font-size: 0.78rem;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        text-decoration: underline;
        text-underline-offset: 2px;
        margin-top: 0.5rem;
        transition: color 0.15s ease;
    }

    .view-full-sentences-btn:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .frequent-mine-buttons {
        display: flex;
        align-items: center;
        gap: 0.35rem;
        margin-left: auto;
    }

    .mine-select {
        position: relative;
        display: inline-flex;
        align-items: center;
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

    .sentences-panel {
        margin-top: 0.85rem;
        padding-top: 0.75rem;
        border-top: 1px solid color-mix(in srgb, var(--theme-border, #404040) 50%, transparent);
    }

    .sentences-loading,
    .sentences-empty {
        font-size: 0.82rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-style: italic;
    }

    .sentences-list {
        list-style: none;
        padding: 0;
        margin: 0;
        display: flex;
        flex-direction: column;
        gap: 0.5rem;
    }

    .sentence-item {
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 30%, transparent);
        border: 1px solid color-mix(in srgb, var(--theme-border, #404040) 40%, transparent);
        padding: 0.5rem 0.75rem;
        border-radius: 6px;
    }

    .sentence-text {
        margin: 0;
        font-size: 1.1rem;
        color: var(--theme-text, #f6f6f6);
        font-family: "Noto Sans JP", Inter, sans-serif;
    }

    .sentence-highlight {
        margin: 0;
        padding: 0 0.1em;
        border-radius: 3px;
        background: none;
        color: var(--theme-primary, #f6f6f6);
        font-weight: 600;
    }

    .sentence-tab-text {
        font-size: 1.5rem;
        font-weight: 600;
        line-height: 2rem;
    }

    .sentence-translation {
        margin: 0.25rem 0 0 0;
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .translation-edit-row {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        margin-top: 0.6rem;
        padding: 0.2rem 0.2rem;
        border-radius: 8px;
    }

    .translation-icon {
        font-family: "Symbols Nerd Font";
        font-size: 1.2rem;
        display: flex;
        align-items: center;
        flex-shrink: 0;
        width: 1rem;
        height: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .translation-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .translation-input {
        flex: 1;
        min-width: 0;
        background: none;
        border: none;
        outline: none;
        font: inherit;
        font-size: 1rem;
        color: var(--theme-text, #f6f6f6);
    }

    .translation-input::placeholder {
        color: var(--theme-textSecondary, #b3b3b3);
        opacity: 0.7;
    }

    .empty-notice {
        color: var(--theme-textSecondary, #b3b3b3);
        text-align: center;
        margin-top: 2rem;
    }

    .pager {
        position: sticky;
        bottom: -2px;
        z-index: 5;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.4rem;
        margin: 1rem 0 0;
        padding: 0.6rem 0.5rem;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 92%, #000);
        border-top: 1px solid color-mix(in srgb, var(--theme-border, #404040) 60%, transparent);
    }

    .pager-btn {
        font-family: "Symbols Nerd Font", inherit;
        min-width: 2rem;
        height: 2rem;
        padding: 0 0.5rem;
        border-radius: 8px;
        border: 1px solid var(--theme-border, #404040);
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 70%, #000);
        color: var(--theme-text, #f6f6f6);
        font-size: 1rem;
        cursor: pointer;
        transition: background 0.15s ease;
    }

    .pager-btn:hover:not(:disabled) {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 25%, #000);
    }

    .pager-btn:disabled {
        opacity: 0.35;
        cursor: default;
    }

    .pager-info {
        font-size: 0.85rem;
        color: var(--theme-textSecondary, #b3b3b3);
        margin: 0 0.4rem;
        font-variant-numeric: tabular-nums;
    }

    .sentence-delete-btn {
        font-family: "Symbols Nerd Font";
        position: absolute;
        bottom: 1.2rem;
        right: 0.9rem;
        background: none;
        border: none;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.1rem;
        height: 1.1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        opacity: 0;
        transition: opacity 0.15s ease, color 0.15s ease;
    }
    
    .sentence-delete-btn :global(svg) {
        width: 100%;
        height: 100%;
    }
    
    .sentence-card:hover .sentence-delete-btn {
        opacity: 1;
    }
    
    .sentence-delete-btn:hover {
        color: #f38ba8;
    }

    .word-delete-btn {
        font-family: "Symbols Nerd Font";
        background: none;
        border: none;
        padding: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 0.85rem;
        width: 1rem;
        height: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        opacity: 0;
        transform: translateY(-1px);
        transition: opacity 0.15s ease, color 0.15s ease;
    }

    .word-head .word-delete-btn {
        flex-shrink: 0;
        line-height: 1;
        margin-bottom: 0.2rem;
        transform: none;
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

    .notes-edit-row {
        display: flex;
        align-items: center;
        gap: 0.3rem;
        padding: 0.2rem 0.2rem;
        border-radius: 8px;
    }
    
    .notes-icon {
        font-family: "Symbols Nerd Font";
        font-size: 0.9rem;
        display: flex;
        align-items: center;
        flex-shrink: 0;
        width: 0.85rem;
        height: 0.85rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }
    
    .notes-icon :global(svg) {
        width: 100%;
        height: 100%;
    }
    
    .notes-input {
        flex: 1;
        min-width: 0;
        background: none;
        border: none;
        outline: none;
        font: inherit;
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }
    
    .notes-input::placeholder {
        color: var(--theme-textSecondary, #b3b3b3);
        opacity: 0.6;
    }

    /* ==========================================================================
       LOOKUP TAB STYLES
       ========================================================================== */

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
    }

    .lookup-card .word-definitions {
        line-height: 1.6;
    }

    /* ==========================================================================
       REVIEW TAB STYLES
       ========================================================================== */
    
    .review-tab {
        display: flex;
        flex-direction: column;
        gap: 1rem;
        max-width: 1200px;
        padding-bottom: 2rem;
    }

    /* Action Cards */
    .review-actions-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 1rem;
    }

    .review-action-card {
        display: flex;
        align-items: center;
        gap: 1.2rem;
        color: var(--theme-text, #f6f6f6);
        text-align: left;
        cursor: pointer;
    }

    .review-action-card:hover {
        border-color: var(--theme-primary, #36b7bd);
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 8%, var(--theme-surface, #2d2d2d));
    }

    .action-icon-wrap {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 3rem;
        height: 3rem;
        flex-shrink: 0;
        border-radius: 12px;
        background: color-mix(in srgb, var(--accent-color, #36b7bd) 15%, transparent);
        color: var(--accent-color, #36b7bd);
    }

    .action-icon {
        font-family: "Symbols Nerd Font";
        font-size: 1.6rem;
        display: flex;
        width: 1.32rem;
        height: 1.6rem;
    }

    .action-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .action-details {
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
    }

    .action-title {
        font-size: 1.05rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
    }

    .action-sub {
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    /* Review Stats Heading */
    .review-stats-heading {
        font-size: 1.2rem;
        font-weight: 700;
        margin: 0.5rem 0 0 0;
        color: var(--theme-text, #f6f6f6);
    }

    /* Streak & Last Review Card */
    .streak-review-card {
        display: flex;
        align-items: center;
        justify-content: space-around;
        gap: 1.5rem;
        padding: 1.25rem 2rem;
        flex-wrap: wrap;
    }

    .streak-review-card .streak-stat {
        display: flex;
        align-items: center;
        gap: 1rem;
    }

    .streak-stat .stat-icon {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 2.5rem;
        height: 2.5rem;
        flex-shrink: 0;
        border-radius: 100px;
    }

    .action-icon-wrap :global(svg),
    .metric-icon-box :global(svg),
    .streak-stat .stat-icon :global(svg) {
        width: 1.25rem;
        height: 1.25rem;
    }

    .streak-review-card .stat-icon :global(svg) {
        width: 100%;
        height: 100%;
    }

    .streak-review-card .stat-icon {
        background: color-mix(in srgb, var(--icon-color, #36b7bd) 14%, transparent);
        color: var(--icon-color, #36b7bd);
    }
    
    .streak-review-card .stat-icon.fire-icon {
        font-size: 1.6rem;
        --icon-color: #f38ba8;
    }
    
    .streak-review-card .stat-icon.fire-icon-longest {
        font-size: 1.3rem;
        --icon-color: #fab387;
    }
    
    .streak-review-card .stat-icon.calendar-icon {
        font-size: 1.1rem;
        --icon-color: #cba6f7;
    }

    .streak-review-card .stat-info {
        display: flex;
        flex-direction: column;
    }

    .streak-review-card .stat-value {
        font-size: 1.5rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        line-height: 1.2;
        font-variant-numeric: tabular-nums;
    }

    .streak-review-card .stat-unit {
        font-size: 1rem;
        font-weight: 500;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .streak-review-card .stat-label {
        font-size: 0.65rem;
        font-weight: 600;
        color: var(--theme-textSecondary, #b3b3b3);
        text-transform: uppercase;
        letter-spacing: 0.04em;
    }

    .streak-review-card .stat-divider {
        width: 1px;
        height: 2rem;
        background: color-mix(in srgb, var(--theme-border, #404040) 60%, transparent);
    }

    @media (max-width: 800px) {
        .streak-review-card .stat-divider {
            display: none;
        }
    }

    /* Stats Overview Grid */
    .stats-overview-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 1rem;
    }

    @media (max-width: 900px) {
        .stats-overview-grid {
            grid-template-columns: 1fr;
        }
    }

    /* Breakdown Panel */
    .breakdown-panel {
        display: flex;
        flex-direction: column;
        gap: 1.15rem;

    }

    .panel-title {
        font-size: 01em;
        font-weight: 700;
        margin: 0;
        color: var(--theme-text, #f6f6f6);
    }

    .dist-group {
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
    }

    .dist-meta {
        display: flex;
        justify-content: space-between;
        align-items: center;
        font-size: 0.78rem;
    }

    .dist-name {
        font-weight: 600;
        color: var(--theme-text, #f6f6f6);
    }

    .dist-legend {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.72rem;
    }

    .legend-dot {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        margin-right: 0.2rem;
    }

    .legend-dot.word, .dist-bar-fill.word-fill { background: var(--theme-primary, #36b7bd); }
    .legend-dot.sentence, .dist-bar-fill.sentence-fill { background: var(--theme-accent, #89b4fa); }

    .dist-bar-track {
        display: flex;
        height: 10px;
        width: 100%;
        border-radius: 999px;
        background: color-mix(in srgb, var(--theme-border, #404040) 40%, transparent);
        overflow: hidden;
    }

    .dist-bar-fill {
        height: 100%;
        transition: width 0.3s ease;
    }

    /* Metrics Quad Grid */
    .metrics-quad-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 0.75rem;
    }

    .metric-card {
        display: flex;
        align-items: center;
        gap: 1rem;
    }

    .metric-icon-box {
        font-family: "Symbols Nerd Font";
        display: flex;
        align-items: center;
        justify-content: center;
        width: 2.5rem;
        height: 2.5rem;
        flex-shrink: 0;
        border-radius: 10px;
        background: color-mix(in srgb, var(--icon-color, #36b7bd) 14%, transparent);
        color: var(--icon-color, #36b7bd);
        font-size: 1.2rem;
    }

    .metric-icon-box :global(svg) {
        width: 1.1rem;
        height: 1.1rem;
    }

    .metric-body {
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
    }

    .metric-value {
        font-size: 1.5rem;
        font-weight: 800;
        color: var(--theme-text, #f6f6f6);
        line-height: 1.1;
        font-variant-numeric: tabular-nums;
    }

    .metric-label {
        font-size: 0.72rem;
        font-weight: 600;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .review-heatmap-section {
        display: flex;
        flex-direction: column;
        width: 100%;
        overflow: hidden;
        padding-bottom: 1rem;
    }

    .kanji-modal {
        width: min(980px, 92vw);
        max-width: min(980px, 92vw);
        max-height: 86vh;
        align-items: stretch;
        gap: 1rem;
        padding: 1.5rem;
        overflow: hidden;
    }

    .kanji-modal-header {
        display: flex;
        align-items: center;
        gap: 1rem;
        flex-shrink: 0;
    }

    .kanji-modal-header .modal-title {
        text-align: left;
        font-size: 1.15rem;
    }

    .kanji-modal-word {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-weight: 700;
    }

    .kanji-modal-close {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-left: auto;
        width: 2rem;
        height: 2rem;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: var(--theme-textSecondary, #b3b3b3);
        font-family: "Symbols Nerd Font";
        font-size: 0.85rem;
        line-height: 1;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
    }

    .kanji-modal-close:hover {
        background: color-mix(in srgb, var(--theme-textSecondary, #b3b3b3) 15%, transparent);
        color: var(--theme-text, #f6f6f6);
    }

    .kanji-modal-body {
        min-height: 0;
        overflow-y: auto;
        padding-right: 0.35rem;
    }
</style>