<script>
    import { isMostlyJapanese } from '$lib/japaneseDetect.js';
    import { lookupAtPosition, lookupExact, findHighlightedWordSpans } from '$lib/lookup.js';
    import { startClipboardListener, stopClipboardListener } from '$lib/clipboardListener.js';
    import { startWebsocketListener, stopWebsocketListener } from '$lib/websocketListener.js';
    import { logLookupEvent } from '$lib/lookupEvents.js';
    import { mineWord, getWordsMineStatuses, getKnownWordsMap, updateWordStatus } from '$lib/dictionary.js';
    import { onMount, tick } from 'svelte';
    
    import LookupTooltip from '$lib/components/LookupTooltip.svelte';
    import Toast from './Toast.svelte';
    import StatusMenu from './StatusMenu.svelte';
    import NameModal from './NameModal.svelte';
    import { getNames, findNameAt, scanNameSpans, nameToEntry } from '$lib/names';

    import { statusLevelColor, resolveStatusLevels } from '$lib/constants';
    import { currentTheme, invertedThemeVars, themeVars } from '$lib/stores/themes.js';

    let { settings, miniMode, session, mediaId, mediaTag, onMined, onDeleted, wordStatusVersion = 0, onStatusChanged, onNameSaved } = $props();

    // Opposite-family chrome for the whole window when the inversion
    // setting is on; empty string otherwise (inherits :root). The
    // lookup tooltip is explicitly excluded: it re-declares the current
    // theme's variables so it always matches the rest of the app.
    let invertedStyle = $derived(
        settings?.sentence_window_inverted ? invertedThemeVars($currentTheme) : ''
    );
    // Mini-mode text override lives on the window itself (not :root, so
    // the rest of the app is untouched); empty when unset or not in mini
    // mode, which preserves theme behaviour.
    let miniTextStyle = $derived(
        miniMode && settings?.mini_mode_text_color
            ? `--theme-text: ${settings.mini_mode_text_color};`
            : ''
    );
    // Tracks whether inversion actually applied (theme pair exists): the
    // window background drops its black-ward mix in that case, so an
    // inverted dark-mode window renders the full light surface.
    let invertedActive = $derived(invertedStyle !== '');
    let tooltipThemeStyle = $derived(
        settings?.sentence_window_inverted ? themeVars($currentTheme) : ''
    );

    let currentText = $derived(session.currentText);
    let historyEntries = $derived(session.historyEntries);
    let historyIndex = $derived(session.historyIndex);

    let displayedText = $derived(session.displayedText);
    let displayedChars = $derived([...displayedText]);
    let viewingHistory = $derived(historyIndex > 0);

    let hoveredSpan = $state(/** @type {any} */ (null));
    let tooltipSpan = $state(/** @type {any} */ (null));
    let tooltipVisible = $state(false);
    let tooltipX = $state(0);
    let tooltipY = $state(0);
    let tooltipMaxHeight = $state(300);
    let tooltipPositionRequestId = 0;
    let hotkeyHeld = $state(false);

    let cycleSkip = 0;
    let hoverRequestId = 0;
    let lastHoverEl = null;
    let sentenceWindowEl = /** @type {any} */ ($state(null));

    // entry.id -> 'new' | 'different' | 'same', for the currently open tooltip's entries
    let mineStatuses = $state({});
    let mineStatusRequestId = 0;

    let lookupsRemaining = $state(null); // null = not tracking (limit disabled or no session)
    let lastHourBucket = -1;

    
    let knownWordsMap = $state(new Map());
    let knownSpans = $state([]);
    let statusMenu = $state(null); // { x, y, wordId, current } | null

    // Custom per-media name dictionary.
    let names = $state(/** @type {Array<Record<string, any>>} */ ([]));
    let namesRequestId = 0;
    let nameSpans = $state(/** @type {Array<{ start: number, end: number, nameId: number }>} */ ([]));

    // Text-selection "Save name" popup.
    let selPopup = $state(/** @type {{ x: number, y: number } | null} */ (null)); // relative to the sentence window
    let selText = $state('');
    // Snapshot of the selection taken while it is guaranteed alive (at
    // mouseup). The click handler must NOT re-read the live selection:
    // WebView2 clears it on button mousedown where WebKitGTK preserves it,
    // which silently broke "Look up selected" on Windows.
    let selRange = $state(/** @type {{ start: number, end: number, text: string } | null} */ (null));
    let suppressClick = false;
    let showNameModal = $state(false);

    $effect(() => {
      if (!session?.running || !settings?.lookup_limit_enabled) {
              lookupsRemaining = null;
              lastHourBucket = -1;
              return;
          }
      
          const hourBucket = Math.floor(session.seconds / 3600);
          if (hourBucket !== lastHourBucket) {
              lastHourBucket = hourBucket;
              lookupsRemaining = settings.lookup_limit_per_hour ?? 30;
          }
    })

    async function handleClipboardChange(text) {
        text = text.replace(/[\r\n]+/g, '');
        if (!isMostlyJapanese(text)) return;

        if (!session?.pushText(text, settings)) return;

        hoveredSpan = null;
        tooltipSpan = null;
        tooltipVisible = false;
        cycleSkip = 0;
    }

    $effect(() => {
        if (session?.running) {
            if (settings?.input_mode === 'websocket') {
                startWebsocketListener(settings.websocket_address, handleClipboardChange);
            } else {
                startClipboardListener(handleClipboardChange);
            }
        } else {
            stopClipboardListener();
            stopWebsocketListener();
        }
    
        return () => {
            stopClipboardListener();
            stopWebsocketListener();
        };
    });

    // Close any open tooltip whenever mini mode toggles — the whole
    // sentence window changes shape/size, so a previously positioned
    // tooltip would otherwise be left stranded at stale coordinates.
    $effect(() => {
        miniMode; // tracked dependency
        tooltipVisible = false;
    });

    function calculateTooltipCoords(targetEl) {
        if (!targetEl || !sentenceWindowEl) return { x: 0, y: 0, maxHeight: 300 };
    
        const charRect = targetEl.getBoundingClientRect();
        const containerRect = sentenceWindowEl.getBoundingClientRect();
    
        const tooltipWidth = miniMode ? 260 : 420;
    
        const rawX = charRect.left - containerRect.left;
        const maxX = containerRect.width - tooltipWidth - 12;
        const x = Math.max(8, Math.min(rawX, maxX));
    
        const y = charRect.bottom - containerRect.top + 6;
    
        const bottomMargin = 16;
        const availableHeight = window.innerHeight - charRect.bottom - 6 - bottomMargin;
        const maxHeight = Math.max(80, availableHeight);
    
        return { x, y, maxHeight };
    }

    /** @param {HTMLElement | null} charEl */
    function positionTooltipUnderChar(charEl) {
        if (miniMode && charEl) {
            const requestId = ++tooltipPositionRequestId;
            const charRect = charEl.getBoundingClientRect();
            const margin = 8;
            const gap = 6;
            const below = Math.max(0, window.innerHeight - charRect.bottom - gap - margin);
            const above = Math.max(0, charRect.top - gap - margin);
            const tooltipWidth = Math.min(560, window.innerWidth - margin * 2);

            tooltipX = Math.max(
                margin,
                Math.min(charRect.left, window.innerWidth - tooltipWidth - margin)
            );
            tooltipY = charRect.bottom + gap;
            tooltipMaxHeight = Math.max(0, Math.max(below, above));

            void positionMiniTooltip(charRect, requestId, below, above, margin, gap);
            return;
        }
        const coords = calculateTooltipCoords(charEl);
        tooltipX = coords.x;
        tooltipY = coords.y;
        tooltipMaxHeight = coords.maxHeight;
    }

    /** @param {DOMRect} charRect @param {number} requestId @param {number} below @param {number} above @param {number} margin @param {number} gap */
    async function positionMiniTooltip(charRect, requestId, below, above, margin, gap) {
        await tick();
        if (requestId !== tooltipPositionRequestId || !tooltipVisible || !miniMode) return;

        const tooltip = sentenceWindowEl?.querySelector('.lookup-tooltip');
        if (!tooltip) return;

        const tooltipRect = tooltip.getBoundingClientRect();
        const useBelow = below >= above;
        tooltipX = Math.max(
            margin,
            Math.min(charRect.left, window.innerWidth - tooltipRect.width - margin)
        );
        tooltipY = useBelow
            ? charRect.bottom + gap
            : charRect.top - tooltipRect.height - gap;
    }

    async function refreshMineStatuses(span) {
        if (!span) return;

        const entries = [...span.entries, ...(settings?.show_related_entries ? span.related_entries : [])].filter(
            (entry) => !entry.customName
        );
        const requestId = ++mineStatusRequestId;

        const statuses = await getWordsMineStatuses({
            dictIds: entries.map((entry) => entry.id),
            sentenceText: displayedText,
            mediaId,
        });

        if (requestId !== mineStatusRequestId) return;
        // Drop results for a tooltip that already moved on or closed:
        // applying them mid-transition reads as flicker on open/close.
        if (span !== tooltipSpan || !tooltipVisible) return;
        mineStatuses = statuses;
    }

    function openTooltipAndLog(span, charEl) {
        if (lookupsRemaining !== null && lookupsRemaining <= 0) {
              return;
        }
      
        tooltipSpan = span;
        tooltipVisible = true;

        if (lookupsRemaining !== null) {
            lookupsRemaining -= 1;
        }

        // Custom name lookups are never logged: names have no lookup
        // counts and must not pollute the frequently-looked-up suggestions.
        if (!span.entries[0]?.customName) {
            logLookupEvent({
                mediaId,
                wordId: span.entries[0]?.id ?? null,
                surfaceText: span.surface,
                sessionId: session?.sessionId ?? null,
            });
        }

        positionTooltipUnderChar(charEl);
        refreshMineStatuses(span);
    }

    function closeHoverTooltip() {
        tooltipVisible = false;
        // Invalidate any in-flight hover lookup: without this, a slow
        // lookupAtPosition resolving after the pointer left reopens the
        // tooltip under a gone cursor (visible as a flicker around close).
        // Callers only run when the pointer leaves the interactive area,
        // so a later mouseenter always issues a fresh request id.
        ++hoverRequestId;
    }

    async function handleCharHover(index, event) {
        const charEl = event.currentTarget;
        lastHoverEl = charEl;

        if (hoveredSpan && index >= hoveredSpan.start && index < hoveredSpan.end) return;

        cycleSkip = 0;
        const requestId = ++hoverRequestId;
        const result = await lookupAtPosition(displayedText, index);
        if (requestId !== hoverRequestId) return;

        hoveredSpan = withCustomName(result, index);
        if (!hoveredSpan) return;

        if (settings?.lookup_mode === 'hover') {
            openTooltipAndLog(hoveredSpan, charEl);
        }
    }

    async function handleCycleShorter() {
        if (!hoveredSpan) return;

        const anchorPos = hoveredSpan.start;
        const nextSkip = cycleSkip + 1;
        const requestId = ++hoverRequestId;
        let result = await lookupAtPosition(displayedText, anchorPos, nextSkip);
        if (requestId !== hoverRequestId) return;

        if (result) {
            cycleSkip = nextSkip;
            hoveredSpan = withCustomName(result, anchorPos);
        } else {
            cycleSkip = 0;
            result = await lookupAtPosition(displayedText, anchorPos, 0);
        if (requestId !== hoverRequestId) return;
            hoveredSpan = withCustomName(result, anchorPos);
        }

        if (hoveredSpan && tooltipVisible) {
            tooltipSpan = hoveredSpan;
            refreshMineStatuses(hoveredSpan);
        }
    }

    function isSameSpan(a, b) {
        return !!a && !!b && a.start === b.start && a.end === b.end && a.surface === b.surface;
    }

    function handleGlobalKeydown(event) {
        if (
            settings?.lookup_mode === 'hotkey' &&
            settings?.lookup_hotkey &&
            event.code === settings.lookup_hotkey &&
            !event.repeat
        ) {
            hotkeyHeld = true;

            if (hoveredSpan && lastHoverEl && lastHoverEl.isConnected) {
                if (tooltipVisible && isSameSpan(tooltipSpan, hoveredSpan)) {
                    tooltipVisible = false;
                } else {
                    openTooltipAndLog(hoveredSpan, lastHoverEl);
                }
            }
        }

        if (settings?.cycle_key && event.code === settings.cycle_key && !event.repeat) {
            event.preventDefault();
            handleCycleShorter();
        }
    }

    function handleGlobalKeyup(event) {
        if (settings?.lookup_mode === 'hotkey' && settings?.lookup_hotkey && event.code === settings.lookup_hotkey) {
            hotkeyHeld = false;
        }
    }

    function handleCharClick(index, event) {
      // A drag-selection ending on a char fires click too — swallow it so
      // selecting text for "Save name" never opens a lookup tooltip, and
      // keep it from reaching the window handler so the popup stays open.
      if (suppressClick) {
          suppressClick = false;
          event.stopPropagation();
          return;
      }
      const knownSpan = getKnownSpanAt(index);
          if (knownSpan && knownSpan.status != null) {
              const rect = event.currentTarget.getBoundingClientRect();
              const clickedNearBottom = event.clientY - rect.top > rect.height - 6;
              if (clickedNearBottom) {
                  event.stopPropagation();
                  openStatusMenuFor(knownSpan, event);
                  return;
              }
          }
          
        if (hoveredSpan && index >= hoveredSpan.start && index < hoveredSpan.end) {
            const clickModeActive = !settings?.lookup_mode || settings.lookup_mode === 'click';

            if (clickModeActive) {
                if (tooltipVisible && isSameSpan(tooltipSpan, hoveredSpan)) {
                    tooltipVisible = false;
                } else {
                    openTooltipAndLog(hoveredSpan, event.currentTarget);
                }
            } else if (tooltipVisible && isSameSpan(tooltipSpan, hoveredSpan)) {
                tooltipVisible = false;
            }
            event.stopPropagation();
        }
    }

    function isRelatedTargetInSentenceArea(relatedTarget) {
        if (!relatedTarget?.closest) return false;
        return relatedTarget.closest('.char-token') || relatedTarget.closest('.lookup-tooltip');
    }

    function handleSentenceLeave(event) {
        hoveredSpan = null;
        cycleSkip = 0;
        lastHoverEl = null;

        if (settings?.lookup_mode === 'hover' && !isRelatedTargetInSentenceArea(event.relatedTarget)) {
            closeHoverTooltip();
        }
    }

    function handleSentenceWheel(e) {
        if (!settings?.history_enabled) return;
        if (historyEntries.length === 0 && historyIndex === 0) return;
        e.preventDefault();

        if (e.deltaY < 0) {
            if (session.historyNext(settings.history_span ?? 50)) {
                hoveredSpan = null;
                tooltipVisible = false;
                cycleSkip = 0;
            }
        } else if (e.deltaY > 0) {
            if (session.historyPrev(settings.history_span ?? 50)) {
                hoveredSpan = null;
                tooltipVisible = false;
                cycleSkip = 0;
            }
        }
    }

    let mineToastMessage = $state(null);
    let mineToastTimeoutId = null;
 
    function showMineToast(text) {
        mineToastMessage = text;
        clearTimeout(mineToastTimeoutId);
        mineToastTimeoutId = setTimeout(() => {
            mineToastMessage = null;
        }, 2200);
    }


    async function handleMineWord(span, entry, spelling) {
        if (!span || !entry) return;

        await mineWord({
            dictId: entry.id,
            spelling: spelling ?? entry.spellings[0] ?? span.surface,
            reading: entry.readings[0] ?? '',
            definitions: entry.definitions,
            wordType: entry.pos.join(', '),
            freqRank: entry.freq_rank ?? null,
            kanaOnly: entry.kana_only ?? false,
            sentenceText: displayedText,
            highlightStart: span.start,
            highlightEnd: span.end,
            mediaId,
            sessionId: session?.sessionId ?? null,
        });

        mineStatuses = { ...mineStatuses, [entry.id]: 'same' };

        const label = spelling ?? entry.spellings[0] ?? span.surface;
        const reading = entry.readings[0];
        showMineToast(reading && reading !== label ? `Mined ${label} (${reading})` : `Mined ${label}`);

        onMined?.(entry.id, label);

        await loadKnownWords();
        await rescanKnownWords();
    }

    async function handleDeleteWord(entry) {
        if (!entry) return;
        mineStatuses = { ...mineStatuses, [entry.id]: 'new' };
        if (statusMenu?.wordId === entry.id) statusMenu = null;
        await loadKnownWords();
        await rescanKnownWords();
        onDeleted?.(entry.id);
    }

    $effect(() => {
        if (settings?.history_span != null) {
            session.pruneHistory(settings.history_span);
        }
    });

    async function loadKnownWords() {
        knownWordsMap = await getKnownWordsMap();
    }
    
    async function rescanKnownWords() {
        const mode = settings?.highlight_mode ?? 'none';
        if (mode === 'none' || !displayedText) {
            knownSpans = [];
            return;
        }
        knownSpans = await splitSpansAtNames(
            await findHighlightedWordSpans(displayedText, knownWordsMap, mode, settings?.treat_new_as_unknown ?? false)
        );
    }

    // A scan span that starts inside a saved name but runs past it (奈緒だった
    // resolving through the name to 尚) would paint the non-name tail with the
    // span's status — usually unknown red. Drop the name-covered head (the
    // name underline already marks it) and re-resolve from the name's end so
    // だった underlines as だった. Runs once per overlapping span, only when
    // names exist, so the common path costs nothing.
    /** @param {any[]} spans */
    async function splitSpansAtNames(spans) {
        if (spans.length === 0 || names.length === 0 || !displayedText) return spans;
        const nspans = scanNameSpans(displayedText, names);
        if (nspans.length === 0) return spans;
        const mode = settings?.highlight_mode ?? 'none';
        const treatNew = settings?.treat_new_as_unknown ?? false;
        const out = [];
        for (const s of spans) {
            let cur = s;
            let guard = 0;
            while (guard++ < 4) {
                const hit = nspans.find((n) => cur.start >= n.start && cur.start < n.end && cur.end > n.end);
                if (!hit) break;
                let tail = null;
                try {
                    tail = await lookupAtPosition(displayedText, hit.end);
                } catch (_) {
                    tail = null;
                }
                if (!tail || (tail.entries ?? []).length === 0) {
                    cur = null;
                    break;
                }
                const entryIds = tail.entries.map((/** @type {any} */ e) => e.id);
                const minedId = entryIds.find((/** @type {any} */ id) => knownWordsMap.has(id));
                if (mode === 'known') {
                    if (minedId === undefined) {
                        cur = null;
                        break;
                    }
                    cur = { start: tail.start, end: tail.end, entryIds, wordId: minedId, status: knownWordsMap.get(minedId) };
                } else if (mode === 'unknown') {
                    const allUnknown = entryIds.every((/** @type {any} */ id) => {
                        const st = knownWordsMap.get(id);
                        if (st === undefined) return true;
                        if (treatNew && st === 0) return true;
                        return false;
                    });
                    if (!allUnknown) {
                        cur = null;
                        break;
                    }
                    cur = { start: tail.start, end: tail.end, entryIds, wordId: entryIds[0], status: knownWordsMap.get(entryIds[0]) ?? null };
                } else {
                    // all-but-known
                    if (minedId === undefined) {
                        cur = { start: tail.start, end: tail.end, entryIds, wordId: null, status: null };
                    } else if (knownWordsMap.get(minedId) === 4) {
                        cur = null;
                        break;
                    } else {
                        cur = { start: tail.start, end: tail.end, entryIds, wordId: minedId, status: knownWordsMap.get(minedId) };
                    }
                }
            }
            if (cur) out.push(cur);
        }
        return out;
    }

    /** @param {number | null} id */
    async function loadNames(id) {
        const my = ++namesRequestId;
        if (id == null) {
            names = [];
            return;
        }
        const rows = await getNames({ mediaId: id });
        if (namesRequestId !== my) return;
        names = rows;
    }

    function rescanNames() {
        if (!displayedText || names.length === 0) {
            nameSpans = [];
            return;
        }
        // Names underline only while underlines are enabled at all
        // (highlight_mode 'none' disables everything) and the toggle is on.
        if ((settings?.highlight_mode ?? 'none') === 'none' || settings?.underline_names === false) {
            nameSpans = [];
            return;
        }
        nameSpans = scanNameSpans(displayedText, names);
    }

    /** @param {number} index */
    function getNameSpanAt(index) {
        return nameSpans.find((s) => index >= s.start && index < s.end) ?? null;
    }

    // Prepends the current media's saved name (if any covers `index`) as a
    // custom first lookup result, widening the span to the whole name.
    /** @param {Record<string, any> | null} span @param {number} index */
    function withCustomName(span, index) {
        if (names.length === 0) return span;
        const hit = findNameAt(names, displayedText, index);
        if (!hit) return span;
        const entry = nameToEntry(hit.row);
        const surface = displayedChars.slice(hit.start, hit.end).join('');
        if (!span) {
            return {
                start: hit.start,
                end: hit.end,
                surface,
                entries: [entry],
                deconjugated_from: null,
                related_entries: [],
            };
        }
        const widened = hit.start !== span.start || hit.end !== span.end;
        return {
            ...span,
            start: Math.min(span.start, hit.start),
            end: Math.max(span.end, hit.end),
            surface: widened ? surface : span.surface,
            entries: [entry, ...span.entries],
            deconjugated_from: widened ? null : span.deconjugated_from,
        };
    }

    /** @param {MouseEvent} event */
    function handleSentenceMouseUp(event) {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
            selPopup = null;
            return;
        }
        const sentenceEl = /** @type {HTMLElement} */ (event.currentTarget);
        if (!sentenceEl.contains(sel.getRangeAt(0).commonAncestorContainer)) {
            selPopup = null;
            return;
        }
        const text = sel.toString().trim();
        if (!text) {
            selPopup = null;
            selRange = null;
            return;
        }
        // Snapshot the range while the selection is guaranteed alive. The
        // popup itself is still gated on text alone (unchanged behavior);
        // a null snapshot just means the click handler falls back to a
        // live read.
        selRange = selectedRange();
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        const containerRect = sentenceWindowEl.getBoundingClientRect();
        selText = text;
        // Swallow the click that follows mouseup so selecting never opens a
        // lookup tooltip.
        suppressClick = true;
        selPopup = {
            x: Math.max(8, Math.min(rect.left - containerRect.left, containerRect.width - 200)),
            y: Math.max(8, rect.top - containerRect.top - 95),
        };
    }

    async function handleNameSaved() {
        window.getSelection()?.removeAllRanges();
        selText = '';
        await loadNames(mediaId);
        rescanNames();
        onNameSaved?.();
    }

    // The current selection as an exact { start, end, text } range within the
    // sentence's char tokens (or null when there is none). Endpoints sitting
    // at a span's end count as the next character (a drag started exactly on
    // a boundary anchors to the previous span's end), and surrounding
    // whitespace is trimmed with the start shifted forward to match.
    function selectedRange() {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !sentenceWindowEl) return null;
        const tokens = sentenceWindowEl.querySelectorAll('.char-token');
        const indexOf = (/** @type {any} */ node, /** @type {number} */ offset) => {
            const el = node?.nodeType === 3 ? node.parentElement : node;
            const token = el?.closest?.('.char-token');
            const i = Array.prototype.indexOf.call(tokens, token);
            if (i === -1) return -1;
            const len = token?.textContent?.length ?? 1;
            return i + (offset >= len ? 1 : 0);
        };
        const a = indexOf(sel.anchorNode, sel.anchorOffset);
        const f = indexOf(sel.focusNode, sel.focusOffset);
        if (a === -1 || f === -1) return null;
        const raw = sel.toString();
        const text = raw.trim();
        if (!text) return null;
        const leading = [...raw].length - [...raw.trimStart()].length;
        const start = Math.min(a, f) + leading;
        return { start, end: start + [...text].length, text };
    }

    // Look up exactly what was selected — no extending, no shortening — and
    // pin its tooltip open, even when nothing resolves (the tooltip then
    // says no entry was found). Uses the snapshot taken at mouseup, never
    // the live selection (see selRange).
    /** @param {MouseEvent} event */
    async function handleLookupSelected(event) {
        event.stopPropagation();
        selPopup = null;
        suppressClick = false;
        const snapshot = selRange ?? selectedRange();
        selRange = null;
        if (!snapshot) {
            console.error('Look up selected has no selection range (snapshot and live read both missing)');
            showMineToast('Lookup failed — no selection found');
            return;
        }
        const textLen = [...displayedText].length;
        const start = Math.max(0, Math.min(snapshot.start, textLen));
        const end = Math.min(snapshot.end, textLen);
        if (start >= end) {
            console.error('Look up selected has an empty range', snapshot);
            showMineToast('Lookup found nothing for the selection');
            return;
        }
        cycleSkip = 0;
        // Explicit clicks win ties: bump the shared counter so stale
        // in-flight hovers can't overwrite the fresh selection tooltip,
        // but never discard our own result for a later hover — a hover
        // that resolves after us still correctly replaces it.
        ++hoverRequestId;
        let result;
        try {
            result = await lookupExact(displayedText, start, end);
        } catch (err) {
            console.error('Look up selected failed:', err);
            showMineToast('Lookup failed — see console for details');
            return;
        }
        if (!result) {
            console.error('Look up selected returned nothing for range', { start, end });
            showMineToast('Lookup found nothing for the selection');
            return;
        }
        // A selection exactly covering a saved name shows the name entry
        // first, without widening (the surface stays what was selected).
        const hit = findNameAt(names, displayedText, start);
        let span = result;
        if (hit && hit.start === start && hit.end === end) {
            span = { ...result, entries: [nameToEntry(hit.row), ...(result.entries ?? [])] };
        }
        hoveredSpan = span;
        const charEl = sentenceWindowEl.querySelectorAll('.char-token')[start];
        if (!charEl) {
            console.error('Look up selected could not find the starting character element', { start });
            showMineToast('Lookup failed — could not position the tooltip');
            return;
        }
        lastHoverEl = charEl;
        openTooltipAndLog(hoveredSpan, charEl);
    }

    $effect(() => {
        loadNames(mediaId);
    });

    $effect(() => {
        displayedText;
        selPopup = null;
        selRange = null;
    });

    $effect(() => {
        displayedText;
        settings?.highlight_mode;
        settings?.treat_new_as_unknown;
        settings?.underline_names;
        names;
        rescanKnownWords();
        rescanNames();
    });
    
    onMount(() => {
        loadKnownWords();
    });

    // Reload known-word statuses when the page reports a status change
    // (e.g. via the mined-word cards' status bars).
    $effect(() => {
        wordStatusVersion;
        loadKnownWords();
    });
    
    function getKnownSpanAt(index) {
        return knownSpans.find((s) => index >= s.start && index < s.end) ?? null;
    }
    
    function openStatusMenuFor(span, event) {
        const rect = event.currentTarget.getBoundingClientRect();
        statusMenu = { x: rect.left, y: rect.bottom + 4, wordId: span.wordId, current: span.status };
    }
    
    async function handleStatusSelect(newStatus) {
        if (!statusMenu) return;
        await updateWordStatus({ wordId: statusMenu.wordId, status: newStatus });
        knownWordsMap.set(statusMenu.wordId, newStatus);
        knownSpans = knownSpans.map((s) =>
            s.wordId === statusMenu.wordId ? { ...s, status: newStatus } : s
        );
        statusMenu = null;
        onStatusChanged?.();
    }
    
    function closeStatusMenu() {
        statusMenu = null;
    }
</script>

<svelte:window
    onclick={() => {
        tooltipVisible = false;
        // A drag-selection's click lands on the sentence element itself and
        // bubbles here: don't let it dismiss the popup it just created.
        if (suppressClick) {
            suppressClick = false;
        } else {
            selPopup = null;
            selRange = null;
        }
    }}
    onkeydown={handleGlobalKeydown}
    onkeyup={handleGlobalKeyup}
/>

<div class="sentence-window" bind:this={sentenceWindowEl} onwheel={handleSentenceWheel} style={`${invertedStyle} ${miniTextStyle}`} class:inverted={invertedActive}>
    {#if displayedChars.length > 0}
        <p
            class="sentence-text"
            class:history-text={viewingHistory}
            onmouseleave={handleSentenceLeave}
            onmousedown={() => (suppressClick = false)}
            onmouseup={handleSentenceMouseUp}
            style={`--font-size: ${settings?.font_size ?? 30}px; --font-family: '${settings?.font_family ?? 'Noto Sans JP'}'; --status-underline-width: ${settings?.status_underline_width ?? 2}px`}
        >
            {#each displayedChars as char, i}
                <span
                    class="char-token"
                    class:hovered={hoveredSpan && i >= hoveredSpan.start && i < hoveredSpan.end && settings?.word_highlight_enabled}
                    class:span-start={hoveredSpan && i === hoveredSpan.start && settings?.word_highlight_enabled}
                    class:span-end={hoveredSpan && i === hoveredSpan.end - 1 && settings?.word_highlight_enabled}
                    class:known-word={getKnownSpanAt(i) !== null}
                    class:name-word={getNameSpanAt(i) !== null}
                    class:no-match={hoveredSpan && i >= hoveredSpan.start && i < hoveredSpan.end && hoveredSpan.entries.length === 0 && settings?.word_highlight_enabled}
                    onmouseenter={(event) => handleCharHover(i, event)}
                    onclick={(event) => handleCharClick(i, event)}
                    style={getKnownSpanAt(i) ? `--status-color: ${getKnownSpanAt(i).status != null ? statusLevelColor(settings, getKnownSpanAt(i).status) : '#f38ba8'}` : ''}
                >{char}</span>
            {/each}
        </p>

        {#if tooltipVisible && tooltipSpan}
            <LookupTooltip
                {tooltipSpan}
                {settings}
                {tooltipX}
                {tooltipY}
                {tooltipMaxHeight}
                {mineStatuses}
                themeStyle={tooltipThemeStyle}
                onMine={(entry, spelling) => handleMineWord(tooltipSpan, entry, spelling)}
                onDeleted={handleDeleteWord}
                {onStatusChanged}
                onMouseLeave={(e) => {
                    if (settings?.lookup_mode === 'hover' && !isRelatedTargetInSentenceArea(e.relatedTarget)) {
                        closeHoverTooltip();
                    }
                }}
            />
        {/if}
    {:else}
        <p class="sentence-placeholder">Waiting for a sentence…</p>
    {/if}
    {#if lookupsRemaining !== null}
        <div class="lookup-limit-badge" class:depleted={lookupsRemaining <= 0}>
            {lookupsRemaining}
        </div>
    {/if}

    {#if selPopup}
        <div
            class="selection-popup"
            style={`left: ${selPopup.x}px; top: ${selPopup.y}px`}
        >
            <button
                type="button"
                class="selection-save-btn"
                onmousedown={(event) => event.preventDefault()}
                onclick={(event) => {
                    event.stopPropagation();
                    selPopup = null;
                    selRange = null;
                    suppressClick = false;
                    showNameModal = true;
                }}
            >
                Save name
            </button>
            <button
                type="button"
                class="selection-save-btn"
                onmousedown={(event) => event.preventDefault()}
                onclick={(event) => handleLookupSelected(event)}
            >
                Look up selected
            </button>
        </div>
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

<NameModal bind:show={showNameModal} {mediaId} name={selText} onSaved={handleNameSaved} />

<Toast message={mineToastMessage} />

<style>
    .sentence-window {
        position: relative;
        width: 100%;
        max-width: 900px;
        min-height: 200px;
        /* The media page is a flex column capped at 100vh; without this the
           window shrinks below its text and the sentence spills out of the
           box when the app window is resized down. Keep natural height and
           let the page scroll instead. */
        flex-shrink: 0;
        margin-top: 2rem;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 70%, #000);
        border: 1px solid var(--theme-border, #404040);
        border-radius: 16px;
        display: flex;
        align-items: top;
        justify-content: center;
        padding: 2rem 2.5rem;
        box-sizing: border-box;
        container-type: inline-size; /* enables cqw units below, scoped to this element's own width */
    }

    /* Inverted window renders the full surface instead of the black-ward
       mix, so dark-mode inversion reads properly light. */
    .sentence-window.inverted {
        background: var(--theme-surface, #ffffff);
    }
    

    .sentence-text {
        font-family: var(--font-family, "Noto Sans JP"), Inter, sans-serif;
        color: var(--theme-text, #f6f6f6);
        font-size: var(--font-size, 30px);
        font-weight: 700;
        line-height: 1.6;
        text-align: left;
        margin: 0;
        width: 100%;
        transition: color 0.15s ease;
    }

    .sentence-text.history-text {
        color: #ffe14d;
    }

    .sentence-placeholder {
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 1rem;
        text-align: center;
        margin: 0;
    }

    .char-token {
        cursor: pointer;
        margin: 0;
        padding: 0;
        border-radius: 0;
        transition: background 0.1s ease;
    }

    .char-token.hovered {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 25%, transparent);
    }

    .char-token.hovered.no-match {
        background: color-mix(in srgb, var(--theme-textSecondary, #b3b3b3) 20%, transparent);
        cursor: default;
    }

    .char-token.hovered.span-start {
        border-top-left-radius: 4px;
        border-bottom-left-radius: 4px;
    }

    .char-token.hovered.span-end {
        border-top-right-radius: 4px;
        border-bottom-right-radius: 4px;
    }

    :global(body.mini-mode) .sentence-window {
        width: 100vw;
        height: 100vh;
        max-width: none;
        min-height: 0;
        margin: 0;
        border-radius: 0;
        border: none;
        padding: 1.5rem;
        background: color-mix(
            in srgb,
            var(--mini-color, color-mix(in srgb, var(--theme-surface, #1e1e2e) 80%, black 20%)) var(--mini-color-weight, 70%),
            transparent
        );
    }

    .lookup-limit-badge {
        position: absolute;
        bottom: 0.75rem;
        right: 0.9rem;
        min-width: 1.6rem;
        height: 1.6rem;
        border-radius: 999px;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.75rem;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 4;
        font-variant-numeric: tabular-nums;
        transition: color 0.2s ease, border-color 0.2s ease, background 0.2s ease;
    }
    
    .lookup-limit-badge.depleted {
        color: #f38ba8;
    }

    .char-token.known-word {
        border-bottom: var(--status-underline-width, 2px) solid var(--status-color, transparent);
        padding-bottom: 1px;
    }

    /* Custom name dictionary matches underline cyan, winning over the
       known-word color when both apply. */
    .char-token.name-word {
        border-bottom: 2px solid #4FDCFF;
        padding-bottom: 1px;
    }

    .selection-popup {
        position: absolute;
        z-index: 30;
        min-width: 118px;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 95%, #000);
        border: 1px solid var(--theme-border, #404040);
        border-radius: 8px;
        padding: 0.12rem;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        animation: popup-in 0.12s ease-out;
    }

    @keyframes popup-in {
        from {
            opacity: 0;
        }
    }

    .selection-save-btn {
        display: block;
        width: 100%;
        text-align: left;
        background: none;
        border: none;
        border-radius: 6px;
        font: inherit;
        font-size: 0.78rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        padding: 0.28rem 0.6rem;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s ease;
    }

    .selection-save-btn:hover {
        background: color-mix(in srgb, var(--theme-text, #f6f6f6) 8%, transparent);
    }
</style>
