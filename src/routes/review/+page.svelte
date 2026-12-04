<script>
    import { page } from '$app/state';
    import { afterNavigate } from '$app/navigation';
    import { onMount } from 'svelte';
    import { goto } from '$app/navigation';
    import { getDb } from '$lib/db';
    import { loadSettings } from '$lib/settings';
    import { getReviewStats, getReviewActivityByDay } from '$lib/reviewStats.js';
    import { getReviewPool, getSentenceReviewPool } from '$lib/dictionary.js';
    import { ICONS } from '$lib/icons';
    import ActionButton from '$lib/components/ActionButton.svelte';
    import DropdownSelect from '$lib/components/DropdownSelect.svelte';
    import CustomReviewModal from '$lib/components/CustomReviewModal.svelte';
    import Toast from '$lib/components/Toast.svelte';
    import HeatMap from '$lib/components/HeatMap.svelte';
    import { getMediaDropdownOptions } from '$lib/mediaDropdownOptions.js';

    let settings = $state(/** @type {Record<string, any> | null} */ (null));
    let mediaFilter = $state(
        page.url.searchParams.get('media') ? Number(page.url.searchParams.get('media')) : null
    );

    afterNavigate(() => {
        const m = page.url.searchParams.get('media');
        mediaFilter = m ? Number(m) : null;
    });
    let mediaOptions = $state(/** @type {Array<{ value: string, label: string, color?: string, icon?: string }>} */ ([{ value: '', label: 'Media' }]));
    let reviewStats = $state(/** @type {any} */ (null));
    let reviewActivity = $state([]);
    let showCustomReviewModal = $state(false);
    let toastMessage = $state(null);

    const HEATMAP_WEEKS = 57;

    const STAT_COLORS = {
        wordCount: 'var(--theme-primary)',
        sentenceCount: 'var(--theme-accent)',
        wordTime: 'var(--theme-primary)',
        sentenceTime: 'var(--theme-accent)',
        lastReview: 'var(--theme-accent)',
    };

    let reviewStatsRequestId = 0;
    let reviewActivityRequestId = 0;

    function emptyReviewStats() {
        return {
            currentStreak: 0,
            longestStreak: 0,
            lastReviewDate: null,
            wordReviewCount: 0,
            sentenceReviewCount: 0,
            wordTimeSeconds: 0,
            sentenceTimeSeconds: 0,
        };
    }

    async function loadMediaOptions() {
        mediaOptions = await getMediaDropdownOptions();
    }

    async function loadReviewStats() {
        const my = ++reviewStatsRequestId;
        const next = await getReviewStats(mediaFilter);
        if (reviewStatsRequestId !== my) return;
        reviewStats = next;
    }

    async function loadReviewActivity() {
        const my = ++reviewActivityRequestId;
        const next = await getReviewActivityByDay(HEATMAP_WEEKS);
        if (reviewActivityRequestId !== my) return;
        reviewActivity = next;
    }

    function showToast(message) {
        toastMessage = message;
        setTimeout(() => (toastMessage = null), 1800);
    }

    async function startReview(kind) {
        const s = await loadSettings();
        settings = s;

        if (kind === 'word') {
            const statuses = s.review_statuses ?? [0, 1, 2, 3];
            const pool = await getReviewPool({ mediaId: mediaFilter, statuses });
            if (pool.length === 0) {
                showToast('No words available to review.');
                return;
            }
        } else {
            const pool = await getSentenceReviewPool({ mediaId: mediaFilter, onlyTranslated: s.only_review_translated ?? false });
            if (pool.length === 0) {
                showToast('No sentences available to review.');
                return;
            }
        }

        goto(`/review/${kind}${mediaFilter ? '?media=' + mediaFilter : ''}`);
    }

    /** @param {string | number} value */
    function handleMediaFilterChange(value) {
        mediaFilter = value ? Number(value) : null;
    }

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
        return date.toLocaleDateString('ja-JP', { month: 'short', day: 'numeric', year: 'numeric' });
    }

    onMount(async () => {
        await loadMediaOptions();
        settings = await loadSettings();
        reviewStats = emptyReviewStats();
    });

    $effect(() => {
        mediaFilter;
        if (!settings) return;
        loadReviewStats();
        loadReviewActivity();
    });
</script>

<main class="page review-page">
    <div class="dict-header">
        <ActionButton icon={ICONS.back} variant="primary" size="small" onAction={() => history.back()} />
        <h1>Review</h1>
    </div>

    <div class="dict-toolbar">
        <DropdownSelect
            options={mediaOptions}
            value={mediaFilter !== null ? String(mediaFilter) : ''}
            label="Media filter"
            icon={ICONS.book_open}
            searchable
            searchPlaceholder="Search media…"
            onChange={handleMediaFilterChange}
        />
    </div>

    <div class="review-tab">
        <div class="review-actions-grid">
            <button type="button" class="word-card review-action-card" onclick={() => startReview('word')}>
                <div class="action-icon-wrap" style="--accent-color: {STAT_COLORS.wordCount}">
                    <span class="action-icon">{@html ICONS.book}</span>
                </div>
                <div class="action-details">
                    <span class="action-title">Word Review</span>
                    <span class="action-sub">Review words in dictionary</span>
                </div>
            </button>

            <button type="button" class="word-card review-action-card" onclick={() => startReview('sentence')}>
                <div class="action-icon-wrap" style="--accent-color: {STAT_COLORS.sentenceCount}">
                    <span class="action-icon">{@html ICONS.translate}</span>
                </div>
                <div class="action-details">
                    <span class="action-title">Sentence Review</span>
                    <span class="action-sub">Review full sentences</span>
                </div>
            </button>

            <button type="button" class="word-card review-action-card" onclick={() => (showCustomReviewModal = true)}>
                <div class="action-icon-wrap" style="--accent-color: {STAT_COLORS.lastReview}">
                    <span class="action-icon">{@html ICONS.settings}</span>
                </div>
                <div class="action-details">
                    <span class="action-title">Custom Review</span>
                    <span class="action-sub">Override default review settings</span>
                </div>
            </button>
        </div>

        <h2 class="review-stats-heading">
            {mediaFilter
                ? `Review stats for ${mediaOptions.find((m) => m.value === String(mediaFilter))?.label ?? 'this media'}`
                : 'Review stats for all media'}
        </h2>

        <div class="word-card streak-review-card">
            <div class="streak-stat">
                <span class="stat-icon fire-icon">{@html ICONS.fire}</span>
                <div class="stat-info">
                    <span class="stat-value">{reviewStats?.currentStreak ?? 0} <span class="stat-unit">日</span></span>
                    <span class="stat-label">Current Streak</span>
                </div>
            </div>

            <div class="stat-divider"></div>

            <div class="streak-stat">
                <span class="stat-icon fire-icon-longest">{@html ICONS.trophy}</span>
                <div class="stat-info">
                    <span class="stat-value">{reviewStats?.longestStreak ?? 0} <span class="stat-unit">日</span></span>
                    <span class="stat-label">Longest Streak</span>
                </div>
            </div>

            <div class="stat-divider"></div>

            <div class="streak-stat">
                <span class="stat-icon calendar-icon">{@html ICONS.calendar ?? ICONS.book}</span>
                <div class="stat-info">
                    <span class="stat-value">{formatReviewDate(reviewStats?.lastReviewDate)}</span>
                    <span class="stat-label">Last Reviewed</span>
                </div>
            </div>
        </div>

        {#if reviewStats}
        {@const totalReviews = reviewStats.wordReviewCount + reviewStats.sentenceReviewCount}
        {@const wordReviewPct = totalReviews > 0 ? (reviewStats.wordReviewCount / totalReviews) * 100 : 0}
        {@const sentenceReviewPct = totalReviews > 0 ? (reviewStats.sentenceReviewCount / totalReviews) * 100 : 0}
        {@const totalTime = reviewStats.wordTimeSeconds + reviewStats.sentenceTimeSeconds}
        {@const wordTimePct = totalTime > 0 ? (reviewStats.wordTimeSeconds / totalTime) * 100 : 0}
        {@const sentenceTimePct = totalTime > 0 ? (reviewStats.sentenceTimeSeconds / totalTime) * 100 : 0}

        <div class="stats-overview-grid">
            <div class="word-card breakdown-panel">
                <h3 class="panel-title">Review Breakdown</h3>

                <div class="dist-group">
                    <div class="dist-meta">
                        <span class="dist-name">Total Reviews ({totalReviews})</span>
                        <span class="dist-legend">
                            <span class="legend-dot word"></span> Words ({Math.round(wordReviewPct)}%)
                            <span class="legend-dot sentence"></span> Sentences ({Math.round(sentenceReviewPct)}%)
                        </span>
                    </div>
                    <div class="dist-bar-track">
                        <div class="dist-bar-fill word-fill" style="width: {wordReviewPct}%"></div>
                        <div class="dist-bar-fill sentence-fill" style="width: {sentenceReviewPct}%"></div>
                    </div>
                </div>

                <div class="dist-group">
                    <div class="dist-meta">
                        <span class="dist-name">Time Spent ({formatDuration(totalTime)})</span>
                        <span class="dist-legend">
                            <span class="legend-dot word"></span> Words ({Math.round(wordTimePct)}%)
                            <span class="legend-dot sentence"></span> Sentences ({Math.round(sentenceTimePct)}%)
                        </span>
                    </div>
                    <div class="dist-bar-track">
                        <div class="dist-bar-fill word-fill" style="width: {wordTimePct}%"></div>
                        <div class="dist-bar-fill sentence-fill" style="width: {sentenceTimePct}%"></div>
                    </div>
                </div>
            </div>

            <div class="metrics-quad-grid">
                <div class="word-card metric-card">
                    <div class="metric-icon-box" style="--icon-color: {STAT_COLORS.wordCount}">
                        {@html ICONS.book}
                    </div>
                    <div class="metric-body">
                        <span class="metric-value">{reviewStats.wordReviewCount}</span>
                        <span class="metric-label">Words Reviewed</span>
                    </div>
                </div>

                <div class="word-card metric-card">
                    <div class="metric-icon-box" style="--icon-color: {STAT_COLORS.sentenceCount}">
                        {@html ICONS.translate}
                    </div>
                    <div class="metric-body">
                        <span class="metric-value">{reviewStats.sentenceReviewCount}</span>
                        <span class="metric-label">Sentences Reviewed</span>
                    </div>
                </div>

                <div class="word-card metric-card">
                    <div class="metric-icon-box" style="--icon-color: {STAT_COLORS.wordTime}">
                        {@html ICONS.hourglass ?? ICONS.stats}
                    </div>
                    <div class="metric-body">
                        <span class="metric-value">{formatDuration(reviewStats.wordTimeSeconds)}</span>
                        <span class="metric-label">Time on Words</span>
                    </div>
                </div>

                <div class="word-card metric-card">
                    <div class="metric-icon-box" style="--icon-color: {STAT_COLORS.sentenceTime}">
                        {@html ICONS.hourglass ?? ICONS.stats}
                    </div>
                    <div class="metric-body">
                        <span class="metric-value">{formatDuration(reviewStats.sentenceTimeSeconds)}</span>
                        <span class="metric-label">Time on Sentences</span>
                    </div>
                </div>
            </div>
        </div>
        {/if}

        <div class="word-card breakdown-panel">
            <h3 class="panel-title">Review Activity</h3>
            <div class="review-heatmap-section">
                <HeatMap
                    data={reviewActivity}
                    primaryColor="var(--theme-primary, #36b7bd)"
                    weeks={HEATMAP_WEEKS}
                    formatValue={(count) => `${count} review${count === 1 ? '' : 's'}`}
                />
            </div>
        </div>

        <CustomReviewModal bind:show={showCustomReviewModal} {mediaFilter} {settings} onEmptyPool={showToast} />
        <Toast message={toastMessage} />
    </div>
</main>

<style>
    .page.review-page {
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
    .dict-toolbar {
        display: flex;
        align-items: center;
        gap: 0.75rem;
        margin-bottom: 1rem;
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
</style>