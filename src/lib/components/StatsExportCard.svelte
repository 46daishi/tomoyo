<script>
    import DonutChart from '$lib/components/DonutChart.svelte';
    import { ICONS } from '$lib/icons.js';
    import { STATUS_COLORS } from '$lib/constants.js';
    import { mediaTypeOf } from '$lib/mediaTypes.js';
    import { themeVars } from '$lib/stores/themes.js';
    import {
        formatExportDate,
        formatExportDuration,
    } from '$lib/statsExport.js';

    /** @typedef {Awaited<ReturnType<import('$lib/statsExport.js').buildStatsExportData>>} StatsExportData */
    /** @type {{ data: StatsExportData, simplified?: boolean }} */
    let { data, simplified = false } = $props();

    let breakdownMaxMoji = $derived(
        Math.max(...(data.mediaBreakdown ?? []).map((m) => m.totalMoji ?? 0), 1)
    );
    let topMedia = $derived((data.mediaBreakdown ?? []).slice(0, 5));

    /** @param {number | null | undefined} v */
    function formatMoji(v) {
        return `${Number(v ?? 0).toLocaleString()} 文字`;
    }

    /**
     * @param {number | null | undefined} count
     * @param {string} singular
     * @param {string} plural
     */
    function pluralize(count, singular, plural) {
        const n = Number(count ?? 0);
        return `${n.toLocaleString()} ${n === 1 ? singular : plural}`;
    }

    /** @param {string | null | undefined} color */
    function mediaAccent(color) {
        return color || data.theme?.primary || '#36b7bd';
    }

    let headerSubtitle = $derived(
        data.mode === 'media' && data.media
            ? data.media.title
            : Number(data.profileStats?.mediaCount ?? 0) > 0
              ? `${Number(data.profileStats.mediaCount).toLocaleString()} media tracked`
              : 'Immersion log'
    );
</script>

<!-- One session row, shared by "Longest" and "Recent". -->
{#snippet sessionRow(/** @type {any} */ session, /** @type {number} */ i)}
    <li class="session-row">
        <span class="session-cover" style="--mb-accent: {mediaAccent(session.mediaColor)}">
            {#if session.coverUrl}
                <img src={session.coverUrl} alt="" />
            {/if}
            <span class="session-rank">{i + 1}</span>
        </span>
        <span class="session-main">
            <span class="session-title">
                {data.mode === 'general'
                    ? session.mediaTitle || 'Unknown media'
                    : formatExportDuration(session.durationSeconds ?? 0)}
            </span>
            <span class="session-date">{formatExportDate(session.startedAt)}</span>
        </span>
        <span class="session-values">
            <span class="session-duration">
                {data.mode === 'general'
                    ? formatExportDuration(session.durationSeconds ?? 0)
                    : pluralize(session.sentences, 'sentence', 'sentences')}
            </span>
            <span class="session-moji">{formatMoji(session.moji)}</span>
        </span>
    </li>
{/snippet}

<!-- Shared cards, arranged differently by the media and general layouts. -->
{#snippet statTiles()}
    <div class="stat-tile" style="--icon-color: #89b4fa">
        <div class="stat-tile-head">
            <span class="stat-icon">{@html ICONS.book_open}</span>
            <span class="stat-kicker">Total volume</span>
        </div>
        <div class="stat-copy">
            <span class="stat-value">{formatMoji(data.stats?.totalMoji)}</span>
            <span class="stat-label">{pluralize(data.stats?.totalSentences, 'sentence', 'sentences')}</span>
        </div>
    </div>

    <div class="stat-tile" style="--icon-color: #89dceb">
        <div class="stat-tile-head">
            <span class="stat-icon">{@html ICONS.clock}</span>
            <span class="stat-kicker">Time spent</span>
        </div>
        <div class="stat-copy">
            <span class="stat-value">{formatExportDuration(data.stats?.totalSeconds ?? 0)}</span>
            <span class="stat-label">{pluralize(data.stats?.sessionCount, 'session', 'sessions')}</span>
        </div>
    </div>

    <div class="stat-tile" style="--icon-color: #cba6f7">
        <div class="stat-tile-head">
            <span class="stat-icon">{@html ICONS.calendar2}</span>
            <span class="stat-kicker">Last read</span>
        </div>
        <div class="stat-copy">
            <span class="stat-value">{formatExportDate(data.stats?.lastRead)}</span>
        </div>
    </div>

    <div class="stat-tile" style="--icon-color: #f38ba8">
        <div class="stat-tile-head">
            <span class="stat-icon">{@html ICONS.fire2}</span>
            <span class="stat-kicker">Days read</span>
        </div>
        <div class="stat-copy">
            <span class="stat-value">{Number(data.stats?.daysRead ?? 0).toLocaleString()}</span>
            <span class="stat-label">best streak  {pluralize(data.streak?.longestStreak, 'day', 'days')}</span>
        </div>
    </div>
{/snippet}

{#snippet pacePanel()}
    <div class="panel pace-panel">
        <div class="panel-head" style="--icon-color: #a6e3a1">
            <span class="panel-icon">{@html ICONS.bolt}</span>
            <h2>Reading pace</h2>
        </div>
        <ul class="pace-list">
            <li>
                <span class="pace-icon" style="--icon-color: #a6e3a1">{@html ICONS.book_open}</span>
                <span class="pace-name">Reading speed</span>
                <span class="pace-value">{Math.round(data.stats?.mojiPerHour ?? 0).toLocaleString()} 文字 <small>/hr</small></span>
            </li>
            <li>
                <span class="pace-icon" style="--icon-color: #89b4fa">{@html ICONS.translate}</span>
                <span class="pace-name">Sentences</span>
                <span class="pace-value">{Number(data.stats?.sentencesPerHour ?? 0).toFixed(1)} <small>/hr</small></span>
            </li>
            <li>
                <span class="pace-icon" style="--icon-color: #cba6f7">{@html ICONS.book}</span>
                <span class="pace-name">Avg sentence length</span>
                <span class="pace-value">{Number(data.stats?.avgSentenceLength ?? 0).toFixed(1)} 文字</span>
            </li>
        </ul>
    </div>
{/snippet}

{#snippet dictionaryPanel()}
    <div class="panel dictionary-panel">
        <div class="panel-head" style="--icon-color: #94e2d5">
            <span class="panel-icon">{@html ICONS.book}</span>
            <h2>Dictionary status</h2>
        </div>
        <div class="dictionary-body">
            <div class="donut-wrap">
                <DonutChart data={data.dictionary} trackColor={data.theme?.border} size={150} />
            </div>
        </div>
    </div>
{/snippet}

<div class="stats-poster" class:has-banner={!!data.profileBannerUrl} style={themeVars(data.themeKey)}>
    <!-- Header -->
    <div class="poster-header-shell">
        {#if data.profileBannerUrl}
            <div class="poster-banner" aria-hidden="true">
                <img src={data.profileBannerUrl} alt="" />
            </div>
        {/if}
        <div
            class="poster-accent"
            style="background: linear-gradient(90deg, {data.theme?.primary ?? '#36b7bd'}, {data.theme?.accent ?? '#89b4fa'});"
        ></div>
        <header class="poster-head">
            <div class="profile">
                <div class="profile-avatar">
                    {#if data.profilePictureUrl}
                        <img src={data.profilePictureUrl} alt="" />
                    {:else}
                        <div class="avatar-placeholder">{data.initials}</div>
                    {/if}
                </div>
                <div class="profile-copy">
                    <h1>{data.username}'s reading stats</h1>
                    <span
                        class="profile-eyebrow"
                        class:media-count={data.mode === 'general' && Number(data.profileStats?.mediaCount ?? 0) > 0}
                        class:media-name={data.mode === 'media'}
                    >{headerSubtitle}</span>
                </div>
            </div>
            <div class="period-badge">
                <span class="period-label">{data.periodLabel}</span>
                <span class="period-range">{data.periodRange}</span>
            </div>
        </header>
    </div>

    {#if data.mode === 'media' && data.media}
        {@const media = data.media}
        <!-- Media mode: cover on the left, title + 2x2 KPI tiles on the right -->
        <section class="media-hero">
            <div class="hero-cover-col">
                <div class="cover-frame" style="--cover-accent: {mediaAccent(media.color)}">
                    {#if media.coverUrl}
                        <img src={media.coverUrl} alt={media.title} />
                    {:else}
                        <div class="cover-placeholder"></div>
                    {/if}
                </div>
            </div>

            <div class="hero-body">
                <div class="media-copy">
                    <span class="eyebrow">
                        <span class="media-type-icon">{@html mediaTypeOf(media.mediaType).icon}</span>
                        {mediaTypeOf(media.mediaType).label}
                    </span>
                    <h2>{media.title}</h2>
                    <div
                        class="media-status"
                        style="--status-color: {STATUS_COLORS[/** @type {'active' | 'planned' | 'paused' | 'dropped' | 'completed'} */ (media.status)] || '#6c7086'}"
                    >
                        <span class="meta-dot"></span>
                        <span>{media.status}</span>
                        {#if media.tag}
                            <span class="tag-pill" style="--tag-color: {mediaAccent(media.color)}">#{media.tag}</span>
                        {/if}
                    </div>
                </div>

                <div class="stat-grid hero-stats">
                    {@render statTiles()}
                </div>
            </div>

            <!-- Both bottom rows start on the same grid line, so their top borders line up. -->
            <div class="hero-total" style="--hero-accent: {mediaAccent(media.color)}">
                <span class="hero-total-label">Total read</span>
                <span class="hero-total-value">{formatMoji(data.stats?.totalMoji)}</span>
                <span class="hero-total-sub">{formatExportDuration(data.stats?.totalSeconds ?? 0)}</span>
            </div>

            <div class="media-facts">
                <div class="media-fact">
                    <span>Added</span>
                    <strong>{formatExportDate(media.createdAt)}</strong>
                </div>
                <div class="media-fact">
                    <span>Sessions</span>
                    <strong>{Number(data.stats?.sessionCount ?? 0).toLocaleString()}</strong>
                </div>
                <div class="media-fact">
                    <span>Avg session</span>
                    <strong>{formatExportDuration(
                        (data.stats?.sessionCount ?? 0) > 0
                            ? (data.stats?.totalSeconds ?? 0) / data.stats.sessionCount
                            : 0
                    )}</strong>
                </div>
            </div>
        </section>

        <!-- Reading pace + dictionary status side by side -->
        <div class="duo-row">
            {@render pacePanel()}
            {@render dictionaryPanel()}
        </div>
    {:else}
        <!-- General mode: KPI row, then breakdown + pace/dictionary -->
        <section class="stat-grid">
            {@render statTiles()}
        </section>

        <div class="middle-row">
            <section class="panel media-breakdown-panel">
                <div class="panel-head" style="--icon-color: #89b4fa">
                    <span class="panel-icon">{@html ICONS.book_open}</span>
                    <h2>By media</h2>
                </div>
                {#if topMedia.length === 0}
                    <p class="empty-note">No reading sessions in this period.</p>
                {:else}
                    <ul class="media-breakdown">
                        {#each topMedia as m (m.id)}
                            <li>
                                <div class="media-breakdown-row">
                                    {#if m.coverUrl}
                                        <span class="mb-cover"><img src={m.coverUrl} alt="" /></span>
                                    {:else}
                                        <span
                                            class="mb-cover mb-cover-placeholder"
                                            style="--mb-accent: {m.color || data.theme?.primary || '#36b7bd'}"
                                        ></span>
                                    {/if}
                                    <span class="mb-body">
                                        <span class="mb-title">{m.title}</span>
                                        <span class="mb-bar-track">
                                            <span
                                                class="mb-bar"
                                                style="width: {Math.max(4, ((m.totalMoji ?? 0) / breakdownMaxMoji) * 100)}%; background: {m.color || data.theme?.primary || '#36b7bd'}"
                                            ></span>
                                        </span>
                                    </span>
                                    <span class="mb-values">
                                        <span class="mb-value">{formatMoji(m.totalMoji)}</span>
                                        <span class="mb-sub">{formatExportDuration(m.totalSeconds ?? 0)}</span>
                                    </span>
                                </div>
                            </li>
                        {/each}
                    </ul>
                {/if}
            </section>

            {@render pacePanel()}
            {@render dictionaryPanel()}
        </div>
    {/if}

    {#if !simplified}
        <!-- Row 3: two equal session cards, 4 rows each -->
        <section class="sessions-grid">
            <div class="panel session-column">
                <div class="session-column-head" style="--icon-color: #f9e2af">
                    <span class="panel-icon">{@html ICONS.trophy}</span>
                    <h2>Longest sessions</h2>
                </div>
                {#if (data.longestSessions ?? []).length === 0}
                    <p class="empty-note">No sessions in this period.</p>
                {:else}
                    <ul class="session-list">
                        {#each data.longestSessions.slice(0, 4) as session, i (session.id)}
                            {@render sessionRow(session, i)}
                        {/each}
                    </ul>
                {/if}
            </div>

            <div class="panel session-column">
                <div class="session-column-head" style="--icon-color: #89dceb">
                    <span class="panel-icon">{@html ICONS.history}</span>
                    <h2>Recent sessions</h2>
                </div>
                {#if (data.recentSessions ?? []).length === 0}
                    <p class="empty-note">No sessions in this period.</p>
                {:else}
                    <ul class="session-list">
                        {#each data.recentSessions.slice(0, 4) as session, i (session.id)}
                            {@render sessionRow(session, i)}
                        {/each}
                    </ul>
                {/if}
            </div>
        </section>
    {/if}

    <footer class="poster-footer">
        <div class="footer-brand">
            <img src={data.brandLogoUrl || '/tomoyo_full.png'} alt="" />
            <span class="footer-name">tomoyo</span>
        </div>
        <span class="footer-generated">Generated {formatExportDate(data.generatedAt)}</span>
    </footer>
</div>

<style>
    .stats-poster {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 20px;
        width: 1080px;
        height: auto;
        padding: 34px 52px 26px;
        box-sizing: border-box;
        overflow: hidden;
        background: var(--theme-background, #16161e);
        color: var(--theme-text, #f6f6f6);
        font-family: Inter, "Noto Sans JP", sans-serif;
        font-size: 16px;
        line-height: 1.35;
        --poster-bg: var(--theme-background, #16161e);
        --card-bg: color-mix(in srgb, var(--theme-surface, #2d2d2d) 70%, #000);
        --card-border: var(--theme-border, #404040);
        --text-muted: color-mix(in srgb, var(--theme-text, #f6f6f6) 80%, var(--theme-background, #16161e));
    }

    .stats-poster.has-banner {
        padding-top: 0;
    }

    /* Light themes give panels/tiles a solid surface in app.css; the
       elements below don't use those classes, so match that surface here. */
    :global(html[data-theme-mode="light"]) .stats-poster {
        --card-bg: var(--theme-surface, #ffffff);
    }

    .poster-accent {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: 5px;
        z-index: 2;
    }

    .stats-poster:not(.has-banner) .poster-accent {
        top: -34px;
        left: -52px;
        right: -52px;
    }

    /* When a banner is present, anchor the accent strip to where the banner
       ends (bottom of the header shell minus the banner's bottom offset)
       instead of the top of the poster. */
    .stats-poster.has-banner .poster-accent {
        top: auto;
        bottom: 20px;
        left: -52px;
        right: -52px;
    }

    .poster-header-shell {
        position: relative;
        z-index: 1;
        padding-bottom: 20px;
        margin-bottom: -20px;
    }

    /* The banner runs behind the header: the shell's top padding gives it
       room above the avatar, and bottom: 20px ends it at the content edge
       where the next section starts. */
    .stats-poster.has-banner .poster-header-shell {
        padding-top: 150px;
    }

    .poster-banner {
        position: absolute;
        top: 0;
        left: -52px;
        right: -52px;
        bottom: 20px;
        overflow: hidden;
        pointer-events: none;
        background: var(--poster-bg);
    }

    .poster-banner img {
        display: block;
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 30%;
    }

    .poster-banner::after {
        position: absolute;
        inset: 0;
        content: "";
        background: linear-gradient(
            to bottom,
            rgba(0, 0, 0, 0.32) 0%,
            rgba(0, 0, 0, 0.52) 45%,
            color-mix(in srgb, var(--poster-bg) 72%, transparent) 90%,
            var(--poster-bg) 100%
        );
    }

    :global(html[data-theme-mode="light"]) .poster-banner::after {
        background: linear-gradient(
            to bottom,
            rgba(255, 255, 255, 0.45) 0%,
            rgba(255, 255, 255, 0.65) 45%,
            color-mix(in srgb, var(--poster-bg) 78%, transparent) 90%,
            var(--poster-bg) 100%
        );
    }

    .poster-head,
    .stat-grid,
    .media-hero,
    .duo-row,
    .middle-row,
    .sessions-grid,
    .poster-footer {
        position: relative;
        z-index: 1;
    }

    /* Header */
    .poster-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1.5rem;
        flex: none;
        padding-bottom: 16px;
    }

    .profile {
        display: flex;
        align-items: center;
        gap: 1.15rem;
        min-width: 0;
    }

    .profile-avatar {
        width: 78px;
        height: 78px;
        flex-shrink: 0;
        border-radius: 50%;
        overflow: hidden;
        border: 2px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 55%, var(--card-border));
        box-sizing: border-box;
        background: var(--card-bg);
    }

    .profile-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }

    .avatar-placeholder {
        width: 100%;
        height: 100%;
        display: flex;
        align-items: center;
        justify-content: center;
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, var(--card-bg));
        color: var(--theme-primary, #36b7bd);
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 1.5rem;
        font-weight: 700;
    }

    .profile-copy {
        min-width: 0;
    }

    .profile-copy h1 {
        margin: 0;
        padding-bottom: 0.08em;
        font-size: 1.8rem;
        font-weight: 700;
        letter-spacing: -0.02em;
        line-height: 1.3;
        color: var(--theme-text, #f6f6f6);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .profile-eyebrow {
        display: block;
        margin-top: 0.2rem;
        font-size: 0.9rem;
        font-weight: 500;
        color: var(--text-muted);
    }

    .profile-eyebrow.media-name,
    .profile-eyebrow.media-count {
        font-size: 1rem;
    }

    .profile-eyebrow.media-name {
        font-weight: 700;
    }

    .profile-eyebrow.media-count {
        color: var(--theme-text, #f6f6f6);
        font-weight: 700;
    }

    .period-badge {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 0.15rem;
        flex-shrink: 0;
    }

    .period-label {
        font-size: 1.8rem;
        font-weight: 700;
        color: var(--theme-primary, #36b7bd);
    }

    .period-range {
        font-size: 1rem;
        font-weight: 700;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
    }

    /* Panels */
    .panel {
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
        overflow: hidden;
        background: var(--card-bg);
        border: 1px solid var(--card-border);
        border-radius: 14px;
        padding: 1.2rem 1.45rem;
        box-sizing: border-box;
    }

    .panel-head {
        display: flex;
        align-items: center;
        gap: 0.65rem;
        flex: none;
        margin: 0 0 0.95rem 0;
        padding-bottom: 0.7rem;
        border-bottom: 1px solid var(--card-border);
    }

    .panel-head h2 {
        font-size: 1rem;
        font-weight: 700;
        margin: 0;
        color: var(--theme-text, #f6f6f6);
        letter-spacing: -0.01em;
    }

    .stats-poster .panel-head h2,
    .stats-poster .session-column-head h2 {
        font-size: 1.3rem;
        color: var(--icon-color, #36b7bd);
    }

    .stats-poster .stat-kicker {
        font-size: 1.2rem;
        color: var(--icon-color, #36b7bd);
    }

    .panel-icon {
        font-family: "Symbols Nerd Font";
        font-weight: normal;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.95rem;
        height: 1.95rem;
        flex-shrink: 0;
        border-radius: 8px;
        background: color-mix(in srgb, var(--icon-color, #36b7bd) 16%, transparent);
        color: var(--icon-color, #36b7bd);
        font-size: 1rem;
    }

    .meta-dot {
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: var(--status-color, #6c7086);
        flex-shrink: 0;
    }

    /* Same tag pill treatment as the media page header. */
    .tag-pill {
        font-size: 0.8rem;
        font-weight: 600;
        padding: 0.01em 0.7em;
        border-radius: 100px;
        color: var(--tag-color, #89b4fa);
        background: color-mix(in srgb, var(--tag-color, #89b4fa) 18%, transparent);
        border: 1px solid color-mix(in srgb, var(--tag-color, #89b4fa) 40%, transparent);
        text-transform: none;
        white-space: nowrap;
    }

    .empty-note {
        margin: 0;
        color: var(--text-muted);
        font-size: 0.9rem;
        text-align: center;
        padding: 1rem 0;
    }

    /* Row 1: compact KPI tiles with icon + label inline */
    .stat-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 18px;
        height: 118px;
        flex: none;
    }

    .stat-tile {
        font-family: "Noto Sans JP", Inter, sans-serif;
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        justify-content: flex-start;
        gap: 0.45rem;
        min-width: 0;
        overflow: hidden;
        background: var(--card-bg);
        border: 1px solid var(--card-border);
        border-radius: 14px;
        padding: 0.85rem 1.15rem;
        box-sizing: border-box;
    }

    .stat-tile-head {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        width: 100%;
        min-width: 0;
    }

    .stat-icon {
        font-family: "Symbols Nerd Font";
        font-weight: normal;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.85rem;
        height: 1.85rem;
        flex-shrink: 0;
        border-radius: 7px;
        background: color-mix(in srgb, var(--icon-color, #36b7bd) 16%, transparent);
        color: var(--icon-color, #36b7bd);
        font-size: 0.98rem;
    }

    .stat-kicker {
        font-family: Inter, "Noto Sans JP", sans-serif;
        font-size: 0.86rem;
        font-weight: 600;
        color: var(--text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .stat-copy {
        display: flex;
        flex-direction: column;
        gap: 0.15rem;
        min-width: 0;
        max-width: 100%;
    }

    .stat-value {
        font-size: 1.42rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        line-height: 1.15;
        letter-spacing: -0.02em;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .stat-label {
        font-size: 0.84rem;
        font-weight: 500;
        line-height: 1.25;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    /* Row 2: tall left card spans both rows */
    .middle-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        grid-template-rows: auto 1fr;
        gap: 20px;
        flex: none;
    }

    .middle-row .media-breakdown-panel {
        grid-column: 1;
        grid-row: 1 / span 2;
    }

    .middle-row .pace-panel {
        grid-column: 2;
        grid-row: 1;
    }

    .middle-row .dictionary-panel {
        grid-column: 2;
        grid-row: 2;
    }

    /* Media mode: pace + dictionary share an equal-width row */
    .duo-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 20px;
        flex: none;
    }

    /* By media: brought closer together vertically */
    .media-breakdown {
        list-style: none;
        margin: 0;
        padding: 0;
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        gap: 0.85rem;
    }

    .media-breakdown-row {
        display: flex;
        align-items: center;
        gap: 0.85rem;
    }

    .mb-cover {
        width: 40px;
        height: 56px;
        flex-shrink: 0;
        border-radius: 6px;
        overflow: hidden;
        border: 1px solid var(--card-border);
        background: var(--card-bg);
    }

    .mb-cover img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }

    .mb-cover-placeholder {
        background: linear-gradient(
            135deg,
            color-mix(in srgb, var(--mb-accent, var(--theme-primary, #36b7bd)) 40%, #000),
            var(--card-bg)
        );
    }

    .mb-body {
        display: flex;
        flex-direction: column;
        gap: 0.42rem;
        min-width: 0;
        flex: 1;
    }

    .mb-title {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.94rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .mb-bar-track {
        display: block;
        height: 6px;
        border-radius: 3px;
        background: color-mix(in srgb, var(--theme-border, #404040) 45%, transparent);
        overflow: hidden;
    }

    .mb-bar {
        display: block;
        height: 100%;
        border-radius: 3px;
    }

    .mb-values {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        gap: 0.14rem;
        flex-shrink: 0;
    }

    .mb-value {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.94rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        font-variant-numeric: tabular-nums;
    }

    .mb-sub {
        font-size: 0.84rem;
        font-weight: 500;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
    }

    /* Media hero (single-media mode): cover left, title + KPI tiles right.
       This is a layout container, not a card — no panel background or border. */
    .media-hero {
        display: grid;
        grid-template-columns: 230px minmax(0, 1fr);
        column-gap: 28px;
        row-gap: 16px;
        min-width: 0;
        box-sizing: border-box;
        background: transparent;
        border: 0;
        padding: 0;
        overflow: visible;
    }

    .hero-cover-col {
        grid-column: 1;
        grid-row: 1;
        min-width: 0;
    }

    .hero-body {
        grid-column: 2;
        grid-row: 1;
        display: flex;
        flex-direction: column;
        gap: 16px;
        min-width: 0;
    }

    .hero-total {
        grid-column: 1;
        grid-row: 2;
    }

    .media-facts {
        grid-column: 2;
        grid-row: 2;
    }

    /* 2x2 KPI tiles beside the cover */
    .hero-stats {
        grid-template-columns: repeat(2, minmax(0, 1fr));
        height: auto;
    }

    .cover-frame {
        position: relative;
        width: 100%;
        height: 345px;
        box-sizing: border-box;
        flex-shrink: 0;
        border-radius: 8px;
        overflow: hidden;
        background: linear-gradient(
            135deg,
            color-mix(in srgb, var(--cover-accent, var(--theme-primary, #36b7bd)) 35%, #000),
            var(--card-bg)
        );
        border: 1px solid var(--card-border);
    }

    .cover-frame img,
    .cover-placeholder {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
        z-index: 1;
    }

    .cover-placeholder {
        background: linear-gradient(
            135deg,
            color-mix(in srgb, var(--cover-accent, var(--theme-primary, #36b7bd)) 35%, #000),
            var(--card-bg)
        );
    }

    .media-copy {
        min-width: 0;
        flex: none;
    }

    .eyebrow {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        font-size: 0.85rem;
        font-weight: 600;
        color: var(--text-muted);
    }

    .media-type-icon {
        display: inline-flex;
        font-family: "Symbols Nerd Font";
        font-size: 0.9rem;
        line-height: 1;
    }

    .media-copy h2 {
        margin: 0.2rem 0 0;
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 1.5rem;
        font-weight: 700;
        line-height: 1.2;
        letter-spacing: -0.02em;
        color: var(--theme-text, #f6f6f6);
        overflow: hidden;
        text-overflow: ellipsis;
        display: -webkit-box;
        -webkit-line-clamp: 3;
        line-clamp: 3;
        -webkit-box-orient: vertical;
    }

    .media-status {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        margin-top: 0.5rem;
        font-size: 0.88rem;
        font-weight: 600;
        color: var(--status-color, var(--text-muted));
        text-transform: capitalize;
    }

    .media-facts {
        display: flex;
        align-items: flex-start;
        gap: 1.75rem;
        margin-top: 0;
        padding-top: 0.8rem;
        border-top: 1px solid var(--card-border);
    }

    .media-fact {
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
        min-width: 0;
    }

    .media-fact span {
        font-size: 0.84rem;
        color: var(--text-muted);
    }

    .media-fact strong {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.98rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .hero-total {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 0.15rem;
        padding-top: 0.8rem;
        border-top: 1px solid color-mix(in srgb, var(--hero-accent, var(--theme-primary, #36b7bd)) 35%, transparent);
    }

    .hero-total-label {
        font-size: 0.85rem;
        font-weight: 600;
        color: var(--text-muted);
    }

    .hero-total-value {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 1.5rem;
        font-weight: 700;
        line-height: 1.1;
        color: var(--hero-accent, var(--theme-primary, #36b7bd));
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .hero-total-sub {
        font-size: 0.88rem;
        font-weight: 500;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
    }

    /* Reading pace: bigger & bright white text */
    .pace-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 0.7rem;
    }

    .pace-list li {
        display: flex;
        align-items: center;
        gap: 0.85rem;
    }

    .pace-icon {
        font-family: "Symbols Nerd Font";
        font-weight: normal;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 2.25rem;
        height: 2.25rem;
        flex-shrink: 0;
        color: var(--icon-color, #36b7bd);
        font-size: 1.08rem;
    }

    .pace-name {
        flex: 1;
        min-width: 0;
        font-size: 0.96rem;
        font-weight: 600;
        color: var(--theme-text, #f6f6f6);
    }

    .pace-value {
        flex-shrink: 0;
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 1.14rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .pace-value small {
        font-weight: 500;
        font-size: 0.86rem;
        color: var(--text-muted);
    }

    /* Dictionary status */
    .dictionary-body {
        display: flex;
        align-items: center;
        justify-content: center;
        flex: 1;
        min-height: 0;
    }

    .donut-wrap {
        width: 100%;
        max-width: 360px;
    }

    .dictionary-body :global(.donut-chart) {
        justify-content: center;
    }

    /* Row 3: fills the remaining height */
    .sessions-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        grid-template-rows: auto;
        gap: 20px;
        flex: none;
        min-height: 0;
    }

    .session-column-head {
        display: flex;
        align-items: center;
        gap: 0.65rem;
        flex: none;
        margin: 0 0 0.95rem 0;
        padding-bottom: 0.7rem;
        border-bottom: 1px solid var(--card-border);
    }

    .session-column-head h2 {
        font-size: 1rem;
        font-weight: 700;
        margin: 0;
        color: var(--theme-text, #f6f6f6);
        letter-spacing: -0.01em;
    }

    .session-list {
        list-style: none;
        margin: 0;
        padding: 0;
        flex: none;
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        gap: 0.6rem;
    }

    .session-row {
        display: flex;
        align-items: center;
        gap: 0.75rem;
    }

    .session-cover {
        position: relative;
        width: 44px;
        height: 64px;
        flex-shrink: 0;
        margin-right: 0.55rem;
        border-radius: 6px;
        border: 1px solid var(--card-border);
        background: linear-gradient(
            135deg,
            color-mix(in srgb, var(--mb-accent, var(--theme-primary, #36b7bd)) 40%, #000),
            var(--card-bg)
        );
    }

    .session-cover img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: 5px;
        display: block;
    }

    .session-rank {
        position: absolute;
        right: -9px;
        bottom: -6px;
        width: 1.5rem;
        height: 1.5rem;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 50%;
        border: 2px solid var(--poster-bg);
        background: var(--card-bg);
        color: var(--theme-primary, #36b7bd);
        font-size: 0.76rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    .session-main {
        display: flex;
        flex-direction: column;
        gap: 0.14rem;
        min-width: 0;
        flex: 1;
    }

    .session-title {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.94rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
    }

    .session-date {
        font-size: 0.84rem;
        font-weight: 500;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .session-values {
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        flex-shrink: 0;
        gap: 0.14rem;
    }

    .session-duration {
        font-family: "Noto Sans JP", Inter, sans-serif;
        font-size: 0.94rem;
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
        font-variant-numeric: tabular-nums;
    }

    .session-moji {
        font-size: 0.84rem;
        font-weight: 500;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
    }

    /* Footer */
    .poster-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 2rem;
        flex: none;
        padding-top: 2px;
    }

    .footer-brand {
        display: flex;
        align-items: center;
        gap: 0.6rem;
    }

    .footer-brand img {
        width: 28px;
        height: 28px;
        object-fit: contain;
        display: block;
    }

    .footer-name {
        font-size: 1.05rem;
        font-weight: 700;
        letter-spacing: -0.015em;
        line-height: 1.1;
        color: var(--theme-text, #f6f6f6);
    }

    .footer-generated {
        font-size: 0.85rem;
        font-weight: 500;
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
    }
</style>