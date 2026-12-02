<script>
    /**
     * @type {{
     *   visible?: boolean,
     *   activeTab?: 'words' | 'kanji',
     *   onSelect?: (tab: 'words' | 'kanji') => void
     * }}
     */
    let { visible = false, activeTab = 'words', onSelect } = $props();
</script>

{#if visible}
    <div class="lookup-tabs" role="tablist" aria-label="Lookup details">
        <button
            type="button"
            role="tab"
            class="lookup-tabs-btn"
            class:active={activeTab === 'words'}
            aria-selected={activeTab === 'words'}
            onclick={() => onSelect?.('words')}
        >Words</button>
        <button
            type="button"
            role="tab"
            class="lookup-tabs-btn"
            class:active={activeTab === 'kanji'}
            aria-selected={activeTab === 'kanji'}
            onclick={() => onSelect?.('kanji')}
        >Kanji</button>
    </div>
{/if}

<style>
    .lookup-tabs {
        display: flex;
        gap: 1.5rem;
        margin: 0 0 0.75rem;
        border-bottom: 1px solid var(--theme-border, #404040);
    }

    .lookup-tabs-btn {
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

    .lookup-tabs-btn:hover {
        color: var(--theme-text, #f6f6f6);
    }

    .lookup-tabs-btn.active {
        color: var(--theme-primary, #36b7bd);
        border-bottom-color: var(--theme-primary, #36b7bd);
    }
</style>
