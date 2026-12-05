import { getDb } from '$lib/db';

export const TIMEFRAME_OPTIONS = [
    { value: 'today', label: 'Today' },
    { value: '7d', label: 'Last 7 Days' },
    { value: '30d', label: 'Last 30 Days' },
    { value: 'month', label: 'This Month' },
    { value: 'last-month', label: 'Last Month' },
    { value: 'year', label: 'This Year' },
    { value: 'all', label: 'All Time' },
];

/**
 * A resolved stats range. `start` is null for all-time; `end` is inclusive.
 * @typedef {{ preset: string, start: number | null, end: number }} TimeRange
 */

/** @returns {TimeRange} */
export function allTimeRange() {
    return { preset: 'all', start: null, end: Math.floor(Date.now() / 1000) };
}

/**
 * Returns a local-timezone YYYY-MM-DD string for a Date, matching how SQLite's
 * `date(x, 'unixepoch', 'localtime')` buckets rows (so JS-side day keys align
 * with the SQL day buckets even across the local-midnight boundary).
 * @param {Date} date
 * @returns {string}
 */
function localDayKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

/**
 * Local-timezone YYYY-MM-DD key for a unix-second timestamp.
 * @param {number} unixSeconds
 * @returns {string}
 */
export function dateKeyFromUnix(unixSeconds) {
    return localDayKey(new Date(unixSeconds * 1000));
}

/**
 * Resolve a preset (or a custom YYYY-MM-DD start/end pair) into
 * unix-second bounds. Custom end dates are inclusive through 23:59:59.
 *
 * @param {string} preset
 * @param {string | null} [customStart]
 * @param {string | null} [customEnd]
 * @returns {TimeRange}
 */
export function resolveTimeRange(preset, customStart = null, customEnd = null) {
    const now = new Date();
    const nowSeconds = Math.floor(now.getTime() / 1000);

    switch (preset) {
        case 'today':
            return {
                preset,
                start: Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000),
                end: nowSeconds,
            };
        case '7d':
            return { preset, start: nowSeconds - 7 * 86400, end: nowSeconds };
        case '30d':
            return { preset, start: nowSeconds - 30 * 86400, end: nowSeconds };
        case 'month':
            return {
                preset,
                start: Math.floor(new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000),
                end: nowSeconds,
            };
        case 'last-month': {
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
            return {
                preset,
                start: Math.floor(start.getTime() / 1000),
                end: Math.floor(end.getTime() / 1000),
            };
        }
        case 'year':
            return {
                preset,
                start: Math.floor(new Date(now.getFullYear(), 0, 1).getTime() / 1000),
                end: nowSeconds,
            };
        case 'custom': {
            if (customStart && customEnd) {
                const start = new Date(`${customStart}T00:00:00`);
                const end = new Date(`${customEnd}T23:59:59`);
                if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
                    return {
                        preset: 'custom',
                        start: Math.floor(start.getTime() / 1000),
                        end: Math.floor(end.getTime() / 1000),
                    };
                }
            }
            return allTimeRange();
        }
        case 'all':
        default:
            return allTimeRange();
    }
}

/**
 * Human-readable label for a resolved range, used by the stats subtitle
 * and the range picker trigger.
 * @param {TimeRange} range
 * @returns {string}
 */
export function formatRangeLabel(range) {
    if (range.preset !== 'custom') {
        return TIMEFRAME_OPTIONS.find((option) => option.value === range.preset)?.label ?? 'All Time';
    }
    if (!range.start) return 'All Time';

    const start = new Date(range.start * 1000);
    const end = new Date(range.end * 1000);
    const currentYear = new Date().getFullYear();
    const startYear = start.getFullYear();
    const endYear = end.getFullYear();
    const startLabel = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const endLabel = end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

    if (localDayKey(start) === localDayKey(end)) {
        const withYear = startYear === currentYear ? startLabel : `${startLabel}, ${startYear}`;
        return withYear;
    }
    if (startYear === endYear) {
        const withYear = startYear === currentYear ? '' : `, ${startYear}`;
        return `${startLabel} – ${endLabel}${withYear}`;
    }
    return `${startLabel}, ${startYear} – ${endLabel}, ${endYear}`;
}

/**
 * @param {{ mediaId?: number | null, range?: TimeRange }} args
 */
export async function getReadingStats({ mediaId = null, range = allTimeRange() }) {
    const db = await getDb();

    const [row] = await db.select(
        `SELECT
            COALESCE(SUM(moji_read), 0) as total_moji,
            COALESCE(SUM(sentences_read), 0) as total_sentences,
            COALESCE(SUM(COALESCE(ended_at, last_updated_at) - started_at), 0) as total_seconds,
            MIN(started_at) as first_read,
            MAX(started_at) as last_read,
            COUNT(*) as session_count,
            COUNT(DISTINCT date(started_at, 'unixepoch', 'localtime')) as days_read
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND ($2 IS NULL OR started_at >= $2)
           AND started_at <= $3`,
        [mediaId, range.start, range.end]
    );

    const totalHours = row.total_seconds / 3600;
    return {
        totalMoji: row.total_moji,
        totalSentences: row.total_sentences,
        totalSeconds: row.total_seconds,
        firstRead: row.first_read,
        lastRead: row.last_read,
        sessionCount: row.session_count,
        daysRead: row.days_read ?? 0,
        mojiPerHour: totalHours > 0 ? row.total_moji / totalHours : 0,
        sentencesPerHour: totalHours > 0 ? row.total_sentences / totalHours : 0,
        avgSentenceLength: row.total_sentences > 0 ? row.total_moji / row.total_sentences : 0,
    };
}

/**
 * Distinct words mined inside a timeframe, optionally for one media.
 * Matches `getMediaStats().words_mined` (distinct word ids).
 *
 * @param {{ mediaId?: number | null, range?: TimeRange }} [args]
 * @returns {Promise<number>}
 */
export async function getWordsMinedCount({ mediaId = null, range = allTimeRange() } = {}) {
    const db = await getDb();
    const [row] = await db.select(
        `SELECT COUNT(DISTINCT ws.word_id) as count
         FROM word_sentences ws
         WHERE ($1 IS NULL OR ws.media_id = $1)
           AND ($1 IS NOT NULL OR ws.media_id IS NULL OR ws.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND ($2 IS NULL OR ws.created_at >= $2)
           AND ws.created_at <= $3`,
        [mediaId, range.start, range.end]
    );
    return row?.count ?? 0;
}

/**
 * Session rows for the exported stats card.
 *
 * @param {{ mediaId?: number | null, range?: TimeRange, limit?: number }} [args]
 * @returns {Promise<{
 *   longest: Array<{ id: number, mediaId: number | null, mediaTitle: string | null, mediaColor: string | null, mediaCoverPath: string | null, startedAt: number, durationSeconds: number, moji: number, sentences: number }>,
 *   recent: Array<{ id: number, mediaId: number | null, mediaTitle: string | null, mediaColor: string | null, mediaCoverPath: string | null, startedAt: number, durationSeconds: number, moji: number, sentences: number }>,
 * }>}
 */
export async function getSessionHighlights({ mediaId = null, range = allTimeRange(), limit = 5 } = {}) {
    const db = await getDb();
    const select = `
        SELECT s.id, s.media_id, s.started_at, s.ended_at, s.last_updated_at,
               s.moji_read, s.sentences_read,
               m.title as media_title, m.color as media_color,
               m.cover_path as media_cover_path
        FROM sessions s
        LEFT JOIN media m ON m.id = s.media_id
        WHERE ($1 IS NULL OR s.media_id = $1)
          AND ($1 IS NOT NULL OR s.media_id IS NULL OR s.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
          AND ($2 IS NULL OR s.started_at >= $2)
          AND s.started_at <= $3
    `;

    const [longestRows, recentRows] = await Promise.all([
        db.select(
            `${select}
             ORDER BY (COALESCE(s.ended_at, s.last_updated_at, s.started_at) - s.started_at) DESC,
                      s.started_at DESC
             LIMIT $4`,
            [mediaId, range.start, range.end, limit]
        ),
        db.select(
            `${select}
             ORDER BY s.started_at DESC
             LIMIT $4`,
            [mediaId, range.start, range.end, limit]
        ),
    ]);

    /** @param {any} r */
    const mapRow = (r) => ({
        id: r.id,
        mediaId: r.media_id ?? null,
        mediaTitle: r.media_title ?? null,
        mediaColor: r.media_color ?? null,
        mediaCoverPath: r.media_cover_path ?? null,
        startedAt: r.started_at,
        durationSeconds: Math.max(0, (r.ended_at ?? r.last_updated_at ?? r.started_at) - r.started_at),
        moji: r.moji_read ?? 0,
        sentences: r.sentences_read ?? 0,
    });

    return {
        longest: longestRows.map(mapRow),
        recent: recentRows.map(mapRow),
    };
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {TimeRange} [range]
 */
export async function getReadingStreak(mediaId = null, range = allTimeRange()) {
    const db = await getDb();
    const dayRows = await db.select(
        `SELECT DISTINCT date(started_at, 'unixepoch', 'localtime') as day
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND ($2 IS NULL OR started_at >= $2)
           AND started_at <= $3
         ORDER BY day DESC`,
        [mediaId, range.start, range.end]
    );
    return computeStreaks(dayRows.map((/** @type {any} */ r) => r.day));
}

/**
 * @param {string[]} days
 */
function computeStreaks(days) {
    if (days.length === 0) return { currentStreak: 0, longestStreak: 0 };
    /** @type {(s: string) => Date} */
    const toDate = (s) => new Date(s + 'T00:00:00');
    const oneDayMs = 86400000;

    let longestStreak = 1;
    let run = 1;
    for (let i = 1; i < days.length; i++) {
        const diff = (toDate(days[i - 1]).getTime() - toDate(days[i]).getTime()) / oneDayMs;
        run = diff === 1 ? run + 1 : 1;
        longestStreak = Math.max(longestStreak, run);
    }

    const todayStr = localDayKey(new Date());
    const yesterdayStr = localDayKey(new Date(Date.now() - oneDayMs));

    let currentStreak = 0;
    if (days[0] === todayStr || days[0] === yesterdayStr) {
        currentStreak = 1;
        for (let i = 1; i < days.length; i++) {
            const diff = (toDate(days[i - 1]).getTime() - toDate(days[i]).getTime()) / oneDayMs;
            if (diff === 1) currentStreak += 1;
            else break;
        }
    }
    return { currentStreak, longestStreak };
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {number} [weeks]
 */
export async function getMojiActivityByDay(mediaId = null, weeks = 52) {
    const db = await getDb();
    const rows = await db.select(
        `SELECT date(started_at, 'unixepoch', 'localtime') as day, SUM(moji_read) as moji
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
         GROUP BY day ORDER BY day DESC LIMIT $2`,
        [mediaId, weeks * 7]
    );
    return rows.map((/** @type {any} */ r) => ({ date: r.day, studyMinutes: r.moji ?? 0 }));
}

/**
 * @param {number | null | undefined} [mediaId]
 * @returns {Promise<number[]>}
 */
export async function getActivityYears(mediaId = null) {
    const db = await getDb();
    const rows = await db.select(
        `SELECT strftime('%Y', started_at, 'unixepoch', 'localtime') as year
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
         GROUP BY year ORDER BY year DESC`,
        [mediaId]
    );
    return rows.map((/** @type {any} */ r) => Number(r.year));
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {number} [year]
 */
export async function getMojiActivityByYear(mediaId = null, year = new Date().getFullYear()) {
    const db = await getDb();
    const start = `${year}-01-01`;
    const end = `${year + 1}-01-01`;
    const rows = await db.select(
        `SELECT date(started_at, 'unixepoch', 'localtime') as day, SUM(moji_read) as moji
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND date(started_at, 'unixepoch', 'localtime') >= $2
           AND date(started_at, 'unixepoch', 'localtime') < $3
         GROUP BY day ORDER BY day ASC`,
        [mediaId, start, end]
    );
    return rows.map((/** @type {any} */ r) => ({ date: r.day, studyMinutes: r.moji ?? 0 }));
}

/**
 * Global profile stats for the analytics sidebar.
 * @returns {Promise<{ mediaCount: number, firstUsed: number | null, wordCount: number, sentenceCount: number }>}
 */
export async function getProfileStats() {
    const db = await getDb();
    const [row] = await db.select(
        `SELECT
            (SELECT COUNT(*) FROM media WHERE stats_excluded = 0) as media_count,
            (SELECT MIN(ts) FROM (
                SELECT MIN(created_at) as ts FROM media WHERE stats_excluded = 0
                UNION ALL
                SELECT MIN(s.started_at) as ts FROM sessions s
                WHERE s.media_id IS NULL OR s.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1)
                UNION ALL
                SELECT MIN(ws.created_at) as ts FROM word_sentences ws
                WHERE ws.media_id IS NULL OR ws.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1)
                UNION ALL
                SELECT MIN(sre.read_at) as ts FROM sentence_read_events sre
                WHERE sre.media_id IS NULL OR sre.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1)
            )) as first_used,
            (SELECT COUNT(*) FROM words) as word_count,
            (SELECT COUNT(DISTINCT ws.sentence_text) FROM word_sentences ws
             WHERE ws.media_id IS NULL OR ws.media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1)) as sentence_count`
    );
    return {
        mediaCount: row.media_count ?? 0,
        firstUsed: row.first_used ?? null,
        wordCount: row.word_count ?? 0,
        sentenceCount: row.sentence_count ?? 0,
    };
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {number} [days]
 * @returns {Promise<Array<{ key: string, mined: number }>>}
 */
export async function getWordsMinedByDay(mediaId = null, days = 30) {
    const db = await getDb();
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
    const rows = await db.select(
        `SELECT date(created_at, 'unixepoch', 'localtime') as day, COUNT(*) as count
         FROM word_sentences
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND created_at >= $2
         GROUP BY day ORDER BY day ASC`,
        [mediaId, cutoff]
    );
    const byDay = Object.fromEntries(rows.map((/** @type {any} */ r) => [r.day, r.count]));
    const result = [];
    for (let i = days - 1; i >= 0; i--) {
        const key = localDayKey(new Date(Date.now() - i * 86400000));
        result.push({ key, mined: byDay[key] ?? 0 });
    }
    return result;
}

/**
 * Counts mined words per status, honoring the media filter exactly like the
 * dictionary's getWords() (a word counts if linked via word_tags or a mined
 * sentence for that media).
 *
 * @param {number | null | undefined} [mediaId]
 * @returns {Promise<Array<{ status: number, count: number }>>}
 */
export async function getWordStatusCounts(mediaId = null) {
    const db = await getDb();
    const rows = await db.select(
        `SELECT w.status, COUNT(DISTINCT w.id) as count
         FROM words w
         LEFT JOIN word_tags wt ON wt.word_id = w.id
         LEFT JOIN word_sentences ws ON ws.word_id = w.id
         WHERE (
             $1 IS NOT NULL AND (wt.media_id = $1 OR ws.media_id = $1)
         ) OR (
             $1 IS NULL AND (
                 (
                     NOT EXISTS (
                         SELECT 1 FROM word_tags excluded_wt
                         JOIN media excluded_m ON excluded_m.id = excluded_wt.media_id
                         WHERE excluded_wt.word_id = w.id AND excluded_m.stats_excluded = 1
                     )
                     AND NOT EXISTS (
                         SELECT 1 FROM word_sentences excluded_ws
                         JOIN media excluded_m ON excluded_m.id = excluded_ws.media_id
                         WHERE excluded_ws.word_id = w.id AND excluded_m.stats_excluded = 1
                     )
                 )
                 OR EXISTS (
                     SELECT 1 FROM word_tags included_wt
                     JOIN media included_m ON included_m.id = included_wt.media_id
                     WHERE included_wt.word_id = w.id AND included_m.stats_excluded = 0
                 )
                 OR EXISTS (
                     SELECT 1 FROM word_sentences included_ws
                     JOIN media included_m ON included_m.id = included_ws.media_id
                     WHERE included_ws.word_id = w.id AND included_m.stats_excluded = 0
                 )
             )
         )
         GROUP BY w.status`,
        [mediaId]
    );
    return rows.map((/** @type {any} */ r) => ({ status: r.status, count: r.count }));
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {number} [days]
 */
export async function getDailyMoji(mediaId = null, days = 30) {    const db = await getDb();
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
    const rows = await db.select(
        `SELECT date(started_at, 'unixepoch', 'localtime') as day,
                SUM(moji_read) as moji,
                SUM(COALESCE(ended_at, last_updated_at) - started_at) as seconds
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND started_at >= $2
         GROUP BY day ORDER BY day ASC`,
        [mediaId, cutoff]
    );
    const byDay = Object.fromEntries(rows.map((/** @type {any} */ r) => [r.day, { moji: r.moji ?? 0, seconds: r.seconds ?? 0 }]));

    const result = [];
    for (let i = days - 1; i >= 0; i--) {
        const key = localDayKey(new Date(Date.now() - i * 86400000));
        const entry = byDay[key] ?? { moji: 0, seconds: 0 };
        result.push({ key, moji: entry.moji, minutes: Math.round(entry.seconds / 60) });
    }
    return result;
}

/**
 * @param {number | null | undefined} [mediaId]
 * @param {number} [months]
 */
export async function getMonthlyMoji(mediaId = null, months = 12) {
    const db = await getDb();
    const cutoff = Math.floor(Date.now() / 1000) - months * 31 * 86400;
    const rows = await db.select(
        `SELECT strftime('%Y-%m', started_at, 'unixepoch', 'localtime') as month,
                SUM(moji_read) as moji,
                SUM(COALESCE(ended_at, last_updated_at) - started_at) as seconds
         FROM sessions
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND started_at >= $2
         GROUP BY month ORDER BY month ASC`,
        [mediaId, cutoff]
    );
    const byMonth = Object.fromEntries(
        rows.map((/** @type {any} */ r) => [r.month, { moji: r.moji ?? 0, minutes: Math.round((r.seconds ?? 0) / 60) }])
    );

    const result = [];
    const now = new Date();
    for (let i = months - 1; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const entry = byMonth[key] ?? { moji: 0, minutes: 0 };
        result.push({ key, moji: entry.moji, minutes: entry.minutes });
    }
    return result;
}

/**
 * Cumulative mined words over time. Uses word_sentences.created_at so the
 * curve reflects vocabulary growth (new words linked to mined sentences).
 *
 * @param {number | null | undefined} [mediaId]
 * @param {number} [days]
 * @returns {Promise<Array<{ key: string, total: number }>>}
 */
export async function getVocabularyGrowth(mediaId = null, days = 365) {
    const db = await getDb();
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
    const rows = await db.select(
        `SELECT date(created_at, 'unixepoch', 'localtime') as day, COUNT(*) as count
         FROM word_sentences
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND created_at >= $2
         GROUP BY day ORDER BY day ASC`,
        [mediaId, cutoff]
    );
    const byDay = Object.fromEntries(rows.map((/** @type {any} */ r) => [r.day, r.count]));

    const result = [];
    let running = 0;
    let started = false;
    for (let i = days - 1; i >= 0; i--) {
        const key = localDayKey(new Date(Date.now() - i * 86400000));
        running += byDay[key] ?? 0;
        if (!started && running === 0) continue;
        started = true;
        result.push({ key, total: running });
    }
    return result;
}

/**
 * Review activity: number of items reviewed per day.
 *
 * @param {number | null | undefined} [mediaId]
 * @param {number} [days]
 * @returns {Promise<Array<{ key: string, reviews: number }>>}
 */
export async function getReviewActivityByDay(mediaId = null, days = 30) {
    const db = await getDb();
    const cutoff = Math.floor(Date.now() / 1000) - days * 86400;
    const rows = await db.select(
        `SELECT date(reviewed_at, 'unixepoch', 'localtime') as day, COUNT(*) as count
         FROM review_log
         WHERE ($1 IS NULL OR media_id = $1)
           AND ($1 IS NOT NULL OR media_id IS NULL OR media_id NOT IN (SELECT id FROM media WHERE stats_excluded = 1))
           AND reviewed_at >= $2
         GROUP BY day ORDER BY day ASC`,
        [mediaId, cutoff]
    );
    const byDay = Object.fromEntries(rows.map((/** @type {any} */ r) => [r.day, r.count]));

    const result = [];
    for (let i = days - 1; i >= 0; i--) {
        const key = localDayKey(new Date(Date.now() - i * 86400000));
        result.push({ key, reviews: byDay[key] ?? 0 });
    }
    return result;
}

/**
 * Per-media reading totals for the "All media" breakdown sidebar panel.
 * Only includes media with at least one session in the range.
 *
 * @param {TimeRange} [range]
 * @returns {Promise<Array<{ id: number, title: string, color: string | null, coverPath: string | null, totalMoji: number, totalSeconds: number, sessionCount: number }>>}
 */
export async function getMediaBreakdown(range = allTimeRange()) {
    const db = await getDb();
    const rows = await db.select(
        `SELECT m.id, m.title, m.color, m.cover_path,
                COALESCE(SUM(s.moji_read), 0) as total_moji,
                COALESCE(SUM(COALESCE(s.ended_at, s.last_updated_at) - s.started_at), 0) as total_seconds,
                COUNT(s.id) as session_count
         FROM media m
         LEFT JOIN sessions s ON s.media_id = m.id
             AND ($1 IS NULL OR s.started_at >= $1)
             AND s.started_at <= $2
         WHERE m.stats_excluded = 0
         GROUP BY m.id
         HAVING COUNT(s.id) > 0
         ORDER BY total_seconds DESC
         LIMIT 5`,
        [range.start, range.end]
    );
    return rows.map((/** @type {any} */ r) => ({
        id: r.id,
        title: r.title,
        color: r.color ?? null,
        coverPath: r.cover_path ?? null,
        totalMoji: r.total_moji ?? 0,
        totalSeconds: r.total_seconds ?? 0,
        sessionCount: r.session_count ?? 0,
    }));
}

/**
 * Wipes all statistics for a media (or every media when mediaId is null):
 * reading sessions, per-sentence read events, review sessions and logs,
 * and dictionary lookup history. Word/status data and media entries are
 * left untouched.
 *
 * @param {number | null} [mediaId]
 */
export async function clearStatistics(mediaId = null) {
    const db = await getDb();
    const scope = mediaId === null
        ? ''
        : ' WHERE media_id = $1';
    const args = mediaId === null ? [] : [mediaId];

    await db.execute(`DELETE FROM sessions${scope}`, args);
    await db.execute(`DELETE FROM sentence_read_events${scope}`, args);
    await db.execute(`DELETE FROM review_sessions${scope}`, args);
    await db.execute(`DELETE FROM review_log${scope}`, args);
    await db.execute(`DELETE FROM lookup_events${scope}`, args);
}