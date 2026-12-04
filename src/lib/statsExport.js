import { getDb, loadImageSrc } from '$lib/db.js';
import { loadSettings } from '$lib/settings.js';
import { STATUS_LEVELS, statusLevelColor } from '$lib/constants.js';
import { themes } from '$lib/stores/themes.js';
import {
    TIMEFRAME_OPTIONS,
    getReadingStats,
    getReadingStreak,
    getSessionHighlights,
    getWordStatusCounts,
    getProfileStats,
    getMediaBreakdown,
    allTimeRange,
} from '$lib/statsPage.js';

/**
 * Consistent Japanese date format across tiles, sessions, ranges, and footer.
 * @param {number | null | undefined} unixSeconds
 * @returns {string}
 */
export function formatExportDate(unixSeconds) {
    if (!unixSeconds) return '—';
    return new Date(unixSeconds * 1000).toLocaleDateString('ja-JP', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    });
}

/**
 * @param {number | null | undefined} unixSeconds
 * @returns {string}
 */
export function formatExportDateTime(unixSeconds) {
    if (!unixSeconds) return '—';
    const date = new Date(unixSeconds * 1000);
    return `${date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · ${date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}`;
}

/**
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatExportDuration(totalSeconds) {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * @param {import('$lib/statsPage.js').TimeRange} range
 * @param {number | null} firstRead
 * @param {number | null} lastRead
 * @returns {string}
 */
function periodRangeLabel(range, firstRead, lastRead) {
    if (range.preset === 'all') {
        if (firstRead && lastRead) {
            return formatExportDate(firstRead) === formatExportDate(lastRead)
                ? formatExportDate(lastRead)
                : `${formatExportDate(firstRead)} – ${formatExportDate(lastRead)}`;
        }
        return 'No sessions yet';
    }

    const { start, end } = range;
    if (!start) return 'All time';
    if (formatExportDate(start) === formatExportDate(end)) {
        return formatExportDate(end);
    }
    return `${formatExportDate(start)} – ${formatExportDate(end)}`;
}

/** Longest side (CSS px x2 for the 2x capture) each kind of image is drawn at. */
const IMAGE_SIDE = { avatar: 160, cover: 140, hero: 400, logo: 64 };

/**
 * @param {string} url
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(url) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('image failed to load'));
        img.src = url;
    });
}

/**
 * @param {string | null | undefined} src
 * @param {number} maxSide longest side in pixels
 * @returns {Promise<string | null>}
 */
async function toDataUrl(src, maxSide = 400) {
    if (!src) return null;

    /** @type {string | null} */
    let objectUrl = null;
    /** @type {string} */
    let mime = '';
    /** @type {HTMLImageElement | null} */
    let img = null;

    try {
        const res = await fetch(src);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        mime = blob.type;
        objectUrl = URL.createObjectURL(blob);
        img = await loadImageElement(objectUrl);
    } catch (err) {
        console.warn('[stats export] fetch path failed, trying direct load:', src, err);
        try {
            img = await loadImageElement(src);
        } catch (err2) {
            console.warn('[stats export] image could not be loaded:', src, err2);
        }
    }

    try {
        if (!img || !img.naturalWidth || !img.naturalHeight) return null;
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return mime === 'image/jpeg'
            ? canvas.toDataURL('image/jpeg', 0.92)
            : canvas.toDataURL('image/png');
    } catch (err) {
        console.warn('[stats export] canvas re-encode failed:', src, err);
        return null;
    } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
}

/**
 * Resolve each distinct (path, size) once, one at a time.
 * @param {Array<{ path: string | null | undefined, side: number }>} requests
 * @returns {Promise>}
 */
async function resolveImages(requests) {
    /** @type {Map<string, string | null>} */
    const out = new Map();
    for (const { path, side } of requests) {
        if (!path) continue;
        const key = `${side}|${path}`;
        if (out.has(key)) continue;
        out.set(key, await toDataUrl(await loadImageSrc(path), side));
    }
    return out;
}

/**
 * Collect everything the PNG export needs in one place.
 *
 * @param {{ mediaId?: number | null, range?: import('$lib/statsPage.js').TimeRange }} [args]
 */
export async function buildStatsExportData({ mediaId = null, range = allTimeRange() } = {}) {
    const scopeMediaId = mediaId ?? null;
    const settings = await loadSettings();

    const mediaRowPromise = scopeMediaId
        ? getDb().then((db) =>
              db
                  .select(
                      'SELECT id, title, color, cover_path, status, tag, created_at, media_type FROM media WHERE id = $1',
                      [scopeMediaId]
                  )
                  .then((rows) => (Array.isArray(rows) ? rows[0] ?? null : null))
          )
        : Promise.resolve(null);

    const [mediaRow, stats, streak, highlights, statusCounts, profileStats, breakdown] =
        await Promise.all([
            mediaRowPromise,
            getReadingStats({ mediaId: scopeMediaId, range }),
            getReadingStreak(scopeMediaId, range),
            getSessionHighlights({ mediaId: scopeMediaId, range, limit: 4 }),
            getWordStatusCounts(scopeMediaId),
            scopeMediaId ? Promise.resolve(null) : getProfileStats(),
            scopeMediaId ? Promise.resolve([]) : getMediaBreakdown(range),
        ]);

    const topBreakdown = breakdown.slice(0, 5);
    const sessionRows = [...highlights.longest, ...highlights.recent];

    const images = await resolveImages([
        { path: settings?.profile_picture, side: IMAGE_SIDE.avatar },
        { path: mediaRow?.cover_path, side: IMAGE_SIDE.hero },
        ...topBreakdown.map((m) => ({ path: m.coverPath, side: IMAGE_SIDE.cover })),
        ...sessionRows.map((s) => ({ path: s.mediaCoverPath, side: IMAGE_SIDE.cover })),
    ]);

    /**
     * @param {string | null | undefined} path
     * @param {number} side
     */
    const imageFor = (path, side) => (path ? (images.get(`${side}|${path}`) ?? null) : null);

    const brandLogoUrl = await toDataUrl('/tomoyo_full.png', IMAGE_SIDE.logo);
    const profilePictureUrl = imageFor(settings?.profile_picture, IMAGE_SIDE.avatar);
    const mediaCoverUrl = imageFor(mediaRow?.cover_path, IMAGE_SIDE.hero);
    const breakdownCovers = topBreakdown.map((m) => imageFor(m.coverPath, IMAGE_SIDE.cover));

    /** @param {any} session */
    const withCover = (session) => ({
        ...session,
        coverUrl: imageFor(session.mediaCoverPath, IMAGE_SIDE.cover),
    });

    const storedTheme = settings?.theme;
    const fallbackTheme = (() => {
        try {
            return localStorage.getItem('tomoyo-theme') ?? 'tomoyo';
        } catch {
            return 'tomoyo';
        }
    })();
    const themeKey = storedTheme && themes[storedTheme] ? storedTheme : fallbackTheme;
    const theme = (themes[themeKey] ?? themes.tomoyo).colors;
    const period = TIMEFRAME_OPTIONS.find((o) => o.value === range.preset);
    const firstRead = stats.firstRead ?? null;
    const lastRead = stats.lastRead ?? null;
    const username = (settings?.username ?? 'Reader').trim() || 'Reader';

    return {
        mode: mediaRow ? 'media' : 'general',
        timeframe: range.preset,
        periodLabel: period?.label ?? 'Custom Range',
        periodRange: periodRangeLabel(range, firstRead, lastRead),
        generatedAt: Math.floor(Date.now() / 1000),
        username,
        initials: (username.charAt(0) || 'R').toUpperCase(),
        brandLogoUrl,
        profilePictureUrl,
        themeKey,
        theme,
        media: mediaRow
            ? {
                  id: mediaRow.id,
                  title: mediaRow.title,
                  coverUrl: mediaCoverUrl,
                  color: mediaRow.color,
                  status: mediaRow.status,
                  tag: mediaRow.tag,
                  createdAt: mediaRow.created_at,
                  mediaType: mediaRow.media_type ?? 'visual_novel',
              }
            : null,
        stats: {
            ...stats,
            firstRead,
            lastRead,
        },
        streak,
        dictionary: STATUS_LEVELS.map((level, i) => ({
            label: level.label,
            value: statusCounts.find((entry) => entry.status === i)?.count ?? 0,
            color: statusLevelColor(settings, i),
        })),
        mediaBreakdown: topBreakdown.map((m, i) => ({
            ...m,
            coverUrl: breakdownCovers[i] ?? null,
        })),
        longestSessions: highlights.longest.map(withCover),
        recentSessions: highlights.recent.map(withCover),
        profileStats: profileStats ?? {
            mediaCount: 0,
            firstUsed: null,
            wordCount: 0,
            sentenceCount: 0,
        },
    };
}