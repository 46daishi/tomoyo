import { invoke } from '@tauri-apps/api/core';

/**
 * Resolves whatever word/phrase starts at `position` (a character index
 * into `text`), the same way JL resolves a click/cursor point: longest
 * dictionary/deconjugation match starting exactly there, nothing else in
 * the text is touched or pre-computed.
 *
 * `skip` selects which match to return counting from longest (0) downward
 * — pass 1, 2, ... to reach shorter candidates a longer match "swallows"
 * (e.g. 今日 or いい when 今日は / いい天気 are found first). Returns
 * `null` if `position` is out of bounds, or if there's no candidate at
 * that skip depth (caller should wrap back to skip = 0).
 *
 * Returns a MatchSpan `{ start, end, surface, entries, deconjugated_from }`.
 */
export async function lookupAtPosition(text, position, skip = 0) {
    return await invoke('lookup_at_position', { text, position, skip });
}

export async function getEntryDisplayTags(ids) {
    return await invoke('entry_display_tags', { ids });
}

/**
 * KANJIDIC entries for every distinct kanji in `surface` (reading order),
 * each with meanings, on/kun readings, and up to `examples` JMdict example
 * words that contain it.
 *
 * @param {string} surface @param {number} [examples]
 */
export async function lookupKanji(surface, examples = 3) {
    return await invoke('lookup_kanji', { surface, examples });
}

/**
 * Searches KANJIDIC independently of the JMdict word search. Kanji queries
 * resolve those characters; kana queries match readings; English queries
 * match whole words in the kanji meanings. Results are ranked best-first.
 *
 * @param {string} query @param {number} [examples] @param {number} [limit]
 */
export async function searchKanji(query, examples = 3, limit = 50) {
    return await invoke('search_kanji', { query, examples, limit });
}

/**
 * Searches the whole JMdict by spelling, reading, or English definition.
 * Returns entry objects shaped like `MatchSpan.entries`, ranked best-first.
 *
 * @param {string} query @param {number} [limit]
 */
export async function searchDictionary(query, limit = 100) {
    return await invoke('search_dictionary', { query, limit });
}

/**
 * Looks up an exact substring (the sentence window's "Look up selected"):
 * `text[start..end]` (character indices) resolves as its own span, with
 * entries when the dictionary reaches it and none (but related entries)
 * when nothing does — never extended or shortened.
 *
 * @param {string} text @param {number} start @param {number} end
 */
export async function lookupExact(text, start, end) {
    return await invoke('lookup_exact', { text, start, end });
}

/**
 * Morphological tokens (MeCab) for a whole sentence: { start, end, surface,
 * base_form, pos, reading } with char offsets.
 */
export async function tokenizeSentence(text) {
    return await invoke('tokenize_sentence', { text });
}

export async function scanSentenceSpans(text) {
    if (!text) return [];
    // Server-side greedy longest-match in one IPC round-trip (shares a single
    // tokenization across the whole scan, unlike per-character invokes).
    const spans = await invoke('scan_sentence', { text });
    return spans.map((s) => ({
        start: s.start,
        end: s.end,
        surface: s.surface,
        // All dictionary entries this span resolves to (may be several
        // homophones). Kept alongside `wordId` (the top-ranked entry) so
        // callers can check whether *any* of them is mined/known.
        entryIds: (s.entries ?? []).map((e) => e.id),
        wordId: s.entries.length > 0 ? s.entries[0].id : null,
    }));
}

export async function scanSentencesSpans(texts) {
    if (!texts || texts.length === 0) return [];
    const result = await invoke('scan_sentences', { texts });
    return result.map((spans) =>
        (spans ?? []).map((s) => ({
            start: s.start,
            end: s.end,
            surface: s.surface,
            entryIds: (s.entries ?? []).map((e) => e.id),
            wordId: s.entries.length > 0 ? s.entries[0].id : null,
        }))
    );
}

export async function coverageScan(texts) {
    if (!texts || texts.length === 0) return [];
    return await invoke('coverage_scan', { texts });
}

export async function findKnownWordSpans(text, knownWordsMap) {
    const allSpans = await scanSentenceSpans(text);
    const spans = [];
    for (const s of allSpans) {
        // Highlight the span if *any* of its entries is a known word, not
        // just the top-ranked one — otherwise mining 前(まえ) while 先(さき)
        // ranks first would leave the word unhighlighted.
        const knownId = (s.entryIds ?? []).find((id) => knownWordsMap.has(id));
        if (knownId !== undefined) {
            spans.push({ ...s, wordId: knownId, status: knownWordsMap.get(knownId) });
        }
    }
    return spans;
}

/**
 * Find word spans to underline based on highlight mode.
 * - "none": return nothing
 * - "known": underline if any entry is in the dictionary (existing behavior)
 * - "unknown": underline only if ALL entries are unknown
 *   (not in dictionary, or in dictionary with status 0 when treatNewAsUnknown)
 * - "all-but-known": underline unless the top MINED entry is Known (status
 *   4) — i.e. the highest-ranked entry the user actually has in their
 *   dictionary decides. An unmined homophone ranking above it must not mark
 *   the span unknown (はいはい known as "yeah yeah" stays clean even with
 *   這い這い on top) — and a still-learning top sense must not be hidden by
 *   a Known homophone further down. Spans with nothing mined render red,
 *   mined ones in their status color (handled by the components'
 *   status-color fallback).
 */
export async function findHighlightedWordSpans(text, knownWordsMap, mode, treatNewAsUnknown) {
    if (mode === 'none' || !text) return [];
    if (mode === 'known') return findKnownWordSpans(text, knownWordsMap);

    // unknown mode
    if (mode === 'unknown') {
        const allSpans = await scanSentenceSpans(text);
        const spans = [];
        for (const s of allSpans) {
            const entryIds = s.entryIds ?? [];
            if (entryIds.length === 0) {
                // No dictionary entries at all — truly unknown
                spans.push({ ...s, wordId: null, status: null });
                continue;
            }
            const allUnknown = entryIds.every((id) => {
                const status = knownWordsMap.get(id);
                if (status === undefined) return true;           // not in dict
                if (treatNewAsUnknown && status === 0) return true; // status NEW
                return false;
            });
            if (allUnknown) {
                spans.push({ ...s, wordId: entryIds[0], status: knownWordsMap.get(entryIds[0]) ?? null });
            }
        }
        return spans;
    }

    // all-but-known mode
    if (mode === 'all-but-known') {
        const allSpans = await scanSentenceSpans(text);
        const spans = [];
        for (const s of allSpans) {
            const entryIds = s.entryIds ?? [];
            if (entryIds.length === 0) {
                // No dictionary entries at all — truly unknown
                spans.push({ ...s, wordId: null, status: null });
                continue;
            }
            // The top mined entry is the sense the user actually learned:
            // unmined homophones above it don't make the span unknown, and
            // a Known homophone below a still-learning top sense doesn't
            // hide it either.
            const minedId = entryIds.find((id) => knownWordsMap.has(id));
            if (minedId === undefined) {
                spans.push({ ...s, wordId: null, status: null });
                continue;
            }
            if (knownWordsMap.get(minedId) !== 4) {
                spans.push({ ...s, wordId: minedId, status: knownWordsMap.get(minedId) });
            }
        }
        return spans;
    }

    return [];
}