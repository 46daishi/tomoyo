<script>
    import { lookupKanji } from '$lib/lookup.js';
    import { distributeFurigana } from '$lib/furigana.js';

    /** @typedef {{ character: string, frequency: number | null, meanings: string[], on: string[], kun: string[], components: { text: string, meanings: string[] }[], examples: { spelling: string, reading: string, definitions: string[] }[] }} KanjiInfo */

    /** @type {{ text?: string, items?: KanjiInfo[] | null, variant?: 'tooltip' | 'page' }} */
    let { text = '', items = null, variant = 'tooltip' } = $props();

    // The tooltip lets the panel load from the hovered surface; the lookup
    // page searches KANJIDIC alongside the word search and passes `items`.
    let loadedKanjiInfo = $state(/** @type {KanjiInfo[]} */ ([]));
    let loadedKanjiLoading = $state(true);
    let kanjiInfo = $derived(items ?? loadedKanjiInfo);
    let kanjiLoading = $derived(items === null ? loadedKanjiLoading : false);
    let kanjiRequestId = 0;

    // Loaded on mount, so the parent can render the panel lazily (only when
    // the Kanji tab is actually open) without duplicating loading logic.
    // The request id guards against a slow response landing after the text
    // changed or the panel was unmounted.
    $effect(() => {
        if (items !== null) return;
        const surface = text;
        const requestId = ++kanjiRequestId;
        loadedKanjiLoading = true;
        loadedKanjiInfo = [];
        lookupKanji(surface)
            .then((rows) => {
                if (requestId !== kanjiRequestId) return;
                loadedKanjiInfo = rows;
            })
            .catch(() => {
                if (requestId !== kanjiRequestId) return;
                loadedKanjiInfo = [];
            })
            .finally(() => {
                if (requestId !== kanjiRequestId) return;
                loadedKanjiLoading = false;
            });
        return () => {
            if (requestId === kanjiRequestId) kanjiRequestId++;
        };
    });

    // KANJIDIC writes okurigana as a dot (く.う); dictionaries print the
    // stem with the inflecting tail in parentheses (く(う)).
    /**
     * @param {string} reading
     */
    function formatKunReading(reading) {
        const dot = reading.indexOf('.');
        return dot === -1 ? reading : `${reading.slice(0, dot)}(${reading.slice(dot + 1)})`;
    }
</script>

<div class="kanji-panel" class:rich={variant === 'page'}>
{#if kanjiLoading}
    <div class="kanji-status">Loading kanji…</div>
{:else if kanjiInfo.length === 0}
    <div class="kanji-status">No kanji found.</div>
{:else}
    {#if variant === 'page'}
        <p class="kanji-count">{kanjiInfo.length} kanji</p>
    {/if}
    <ul class="kanji-list">
        {#each kanjiInfo as kanji (kanji.character)}
            <li>
                <div class="kanji-head">
                    <div class="kanji-glyph-wrap">
                        <span class="kanji-glyph">{kanji.character}</span>
                        <span
                            class="kanji-frequency"
                            title="Frequency rank — lower is more common"
                        >{kanji.frequency != null ? `#${kanji.frequency}` : '—'}</span>
                    </div>

                        <div class="kanji-info">
                            {#if kanji.meanings.length > 0}
                            <div class="kanji-meanings">{kanji.meanings.join('; ')}</div>
                        {/if}
                        {#if kanji.on.length > 0}
                            <div class="kanji-readings">
                                <span class="kanji-reading-label" title="On reading">音</span>
                                <span>{kanji.on.join('、')}</span>
                            </div>
                        {/if}
                        {#if kanji.kun.length > 0}
                            <div class="kanji-readings">
                                <span class="kanji-reading-label" title="Kun reading">訓</span>
                                <span>{kanji.kun.map(formatKunReading).join('、')}</span>
                            </div>
                        {/if}
                        {#if kanji.meanings.length === 0 && kanji.on.length === 0 && kanji.kun.length === 0}
                            <div class="kanji-meanings kanji-missing">No KANJIDIC entry.</div>
                        {/if}
                    </div>
                </div>
                <div class="kanji-components" style="margin-top: 0.2rem; font-size: 0.85rem; color: var(--theme-textSecondary); display: flex; flex-wrap: wrap; gap: 0.2rem;">
                            {#each kanji.components as comp}
                                <span class="kanji-component">{comp.character}</span>
                            {/each}
                        </div>
                {#if kanji.examples.length > 0}
                    {#if variant === 'page'}
                        <div class="kanji-examples-label">Examples</div>
                    {/if}
                    <ul class="kanji-examples">
                        {#each kanji.examples as example (example.spelling)}
                            {@const parts = distributeFurigana(example.spelling, example.reading)}
                            <li class="kanji-example">
                                <span class="kanji-example-word">{#each parts as seg}{#if seg.reading}<ruby><rb>{seg.text}</rb><rt>{seg.reading}</rt></ruby>{:else}{seg.text}{/if}{/each}</span>
                                <span class="kanji-example-meaning">{example.definitions.join('; ')}</span>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </li>
        {/each}
    </ul>
{/if}
</div>

<style>
    /* Match the tooltip, which sets Noto Sans JP on .lookup-tooltip. Without
       this the lookup page's Inter stack falls back for kanji/kana, and
       font-synthesis: none leaves those fallback glyphs regular-weight. */
    .kanji-panel {
        font-family: "Noto Sans JP", Inter, sans-serif;
    }

    .kanji-status {
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .kanji-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 0.8rem;
    }

    .kanji-list > li + li {
        border-top: 1px solid var(--theme-border, #404040);
        padding-top: 0.8rem;
    }

    .kanji-list > li:last-child {
        padding-bottom: 0.5rem;
    }

    .kanji-head {
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
    }

    .kanji-glyph-wrap {
        display: flex;
        flex-direction: column;
        align-items: center;
        flex-shrink: 0;
    }

    .kanji-glyph {
        flex-shrink: 0;
        font-size: 2.1rem;
        font-weight: 600;
        line-height: 1;
        color: var(--theme-text, #f6f6f6);
    }

    .kanji-frequency {
        margin-top: 0.15rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.62rem;
        font-variant-numeric: tabular-nums;
        line-height: 1;
    }

    .kanji-info {
        flex: 1;
        min-width: 0;
    }

    .kanji-meanings {
        color: var(--theme-text, #f6f6f6);
        font-size: 0.9rem;
        line-height: 1.35;
    }

    .kanji-missing {
        color: var(--theme-textSecondary, #b3b3b3);
        font-style: italic;
    }

    .kanji-readings {
        display: flex;
        align-items: baseline;
        gap: 0.45rem;
        margin-top: 0.3rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.95rem;
    }

    .kanji-reading-label {
        flex-shrink: 0;
        color: var(--theme-accent, #b3b3b3);
        font-size: 0.9rem;
        font-weight: 700;
        letter-spacing: 0.04em;
    }

    .kanji-examples {
        list-style: none;
        margin: 0.6rem 0 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 0.4rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.9rem;
        line-height: 1.4;
    }

    .kanji-example {
        margin: 0;
        padding: 0.25rem 0.55rem 0.25rem 0.65rem;
        border-left: 3px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 45%, var(--theme-border, #404040));
        border-radius: 0 4px 4px 0;
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 16%, transparent);
    }

    .kanji-example-word {
        margin-right: 0.5rem;
        color: var(--theme-text, #f6f6f6);
        font-size: 0.95rem;
        white-space: nowrap;
    }

    .kanji-example-meaning {
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .kanji-example rt {
        font-size: 0.65rem;
        font-weight: 500;
        color: var(--theme-accent, #b3b3b3);
        line-height: 1;
    }

    /* Light themes use pastel accents, which wash out against the tinted
       example row. Darken harder than .entry-reading-kana (62%) because
       this furigana is smaller and sits on a coloured background. */
    :global(html[data-theme-mode="light"]) .kanji-example rt {
        color: color-mix(in srgb, var(--theme-accent, #b3b3b3) 50%, black);
    }

    /* Lookup page: cards in the same visual language as the word results.
       The tooltip keeps the compact list; only the example row background
       and frequency line are shared. */
    .kanji-panel.rich .kanji-list {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 1rem;
        align-items: stretch;
    }

    .kanji-panel.rich .kanji-list > li:only-child {
        grid-column: 1 / -1;
    }

    @media (max-width: 720px) {
        .kanji-panel.rich .kanji-list {
            grid-template-columns: minmax(0, 1fr);
        }
    }

    .kanji-panel.rich .kanji-list > li {
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 70%, #000);
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        padding: 1rem 1.25rem;
        transition: box-shadow 0.15s ease, border-color 0.15s ease;
    }

    /* Light themes invert the darkening mix into grey; use the solid card
       surface like the dictionary/lookup word cards instead. */
    :global(html[data-theme-mode="light"]) .kanji-panel.rich .kanji-list > li {
        background: var(--theme-surface);
    }

    .kanji-panel.rich .kanji-list > li:hover {
        box-shadow: 0 10px 22px rgba(0, 0, 0, 0.35);
    }

    :global(html[data-theme-mode="light"]) .kanji-panel.rich .kanji-list > li:hover {
        box-shadow: 0 6px 16px var(--theme-shadow, rgba(30, 40, 60, 0.15));
    }

    .kanji-panel.rich .kanji-status {
        padding: 2rem 0;
        text-align: center;
    }

    .kanji-panel.rich .kanji-count {
        margin: 0 0 0.6rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.82rem;
        font-variant-numeric: tabular-nums;
    }

    .kanji-panel.rich .kanji-head {
        align-items: center;
        gap: 1rem;
    }

    .kanji-panel.rich .kanji-glyph {
        color: var(--theme-text, #f6f6f6);
        font-size: 2.2rem;
        font-weight: 700;
        line-height: 1;
    }

    .kanji-panel.rich .kanji-frequency {
        margin-top: 0.2rem;
        font-size: 0.68rem;
    }

    .kanji-panel.rich .kanji-meanings {
        font-size: 1.05rem;
        font-weight: 600;
        line-height: 1.4;
    }

    .kanji-panel.rich .kanji-readings {
        align-items: baseline;
        gap: 0.5rem;
        margin-top: 0.35rem;
        font-size: 0.95rem;
        line-height: 1.5;
    }

    .kanji-panel.rich .kanji-reading-label {
        color: var(--theme-text, #f6f6f6);
        font-weight: 700;
    }

    .kanji-panel.rich .kanji-examples-label {
        display: flex;
        align-items: center;
        gap: 0.6rem;
        margin-top: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.68rem;
        font-weight: 700;
        letter-spacing: 0.1em;
        text-transform: uppercase;
    }

    .kanji-panel.rich .kanji-examples-label::after {
        content: '';
        flex: 1;
        height: 1px;
        background: var(--theme-border, #404040);
    }

    .kanji-panel.rich .kanji-examples {
        margin-top: 0.55rem;
        gap: 0.45rem;
        font-size: 0.92rem;
    }

    .kanji-panel.rich .kanji-example {
        padding: 0.35rem 0.65rem 0.35rem 0.75rem;
    }

    .kanji-panel.rich .kanji-example-word {
        color: var(--theme-text, #f6f6f6);
        font-size: 1rem;
    }
.kanji-components .kanji-component {
        font-size: 0.85rem;
        color: var(--theme-textSecondary);
        margin-right: 0.1rem;
    }

    .kanji-components .kanji-component:nth-child(3n) {
        margin-right: 0;
        clear: left;
    }

    .kanji-components .kanji-component::after {
        content: ", ";
    }

    .kanji-components .kanji-component:last-child::after {
        content: "";
    }


    .kanji-components {
        clear: both;
        margin-top: 0.2rem;
    }

    .kanji-component {
        display: block;
        font-size: 0.85rem;
        color: var(--theme-textSecondary);
        margin: 0.1rem 0;
    }

    .kanji-component:not(:last-child)::after {
        content: ", ";
    }

    /* Force components to drop below the glyph in kanji head */
    .kanji-head .kanji-components {
        clear: both;
        /* Also ensure it takes full width and drops */
        flex-basis: 100%;
        order: 100;
    }

    /* Make the glyph and frequency stay in their flex positions */
    .kanji-head > *:not(.kanji-components) {
        align-self: auto;
    }

    /* Make components appear below the glyph by using order and negative margin */
    .kanji-head .kanji-components {
        /* This pushes it to the "next line" in flex */
        align-self: stretch;
        margin-top: calc(100% + 4px);  /* Push below the head */
        clear: both;
    }</style>
