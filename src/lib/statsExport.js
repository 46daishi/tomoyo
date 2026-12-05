import { getDb, loadImageSrc } from '$lib/db.js';
import { readFile } from '@tauri-apps/plugin-fs';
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
const IMAGE_SIDE = { avatar: 160, banner: 1600, cover: 140, hero: 800, logo: 64 };
/** @type {Record<string, string>} */
const IMAGE_MIME_TYPES = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
};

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
 * @param {HTMLImageElement | null} img
 * @param {string} mime
 * @param {number} maxSide
 * @param {string} src
 * @returns {string | null}
 */
function reencodeImage(img, mime, maxSide, src) {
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
    }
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
        return reencodeImage(img, mime, maxSide, src);
    } finally {
        if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
}

/**
 * Return image assets as blob URLs so html-to-image waits for their cloned
 * image nodes to load instead of copying an undecoded data URL.
 * @param {string} dataUrl
 * @returns {Promise<string>}
 */
async function dataUrlToObjectUrl(dataUrl) {
    const response = await fetch(dataUrl);
    if (!response.ok) throw new Error(`Could not create image blob: HTTP ${response.status}`);
    return URL.createObjectURL(await response.blob());
}

/**
 * Read stored images directly for exports instead of relying on the UI's
 * object-URL cache, which can retain a transient read failure.
 * @param {string} path
 * @param {number} maxSide
 * @returns {Promise<string | null>} object URL owned by the export data
 */
async function localImageToObjectUrl(path, maxSide) {
    // Remote or already-materialised sources (older records, imports) can't
    // be read as files; let the image loader handle them.
    if (/^(https?:|data:|blob:)/i.test(path)) {
        const dataUrl = await toDataUrl(path, maxSide);
        return dataUrl ? dataUrlToObjectUrl(dataUrl) : null;
    }

    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const mime = IMAGE_MIME_TYPES[ext] ?? 'image/png';

    for (let attempt = 0; attempt < 3; attempt++) {
        /** @type {string | null} */
        let objectUrl = null;
        let keepObjectUrl = false;
        try {
            const bytes = await readFile(path);
            objectUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
            const img = await loadImageElement(objectUrl);
            const dataUrl = reencodeImage(img, mime, maxSide, path);
            if (dataUrl) {
                try {
                    return await dataUrlToObjectUrl(dataUrl);
                } catch (err) {
                    // Re-encoding produced a data URL but converting it back to a
                    // blob failed; the decoded blob we already have is a valid
                    // source, so fall back to it instead of dropping the image.
                    console.warn('[stats export] data url conversion failed, keeping decoded blob:', path, err);
                }
            }

            // Canvas re-encoding can fail on unusual image formats; the
            // original blob still renders, so keep it rather than dropping
            // the image from the export.
            keepObjectUrl = true;
            return objectUrl;
        } catch (err) {
            if (attempt === 2) {
                console.warn('[stats export] local image could not be read:', path, err);
            }
        } finally {
            if (objectUrl && !keepObjectUrl) URL.revokeObjectURL(objectUrl);
        }

        if (attempt < 2) {
            // Back off a little between attempts: the first read of a fresh
            // export can hit a slow/initialising path where a short retry is
            // enough, but a longer one is more forgiving for cold starts.
            await new Promise((resolve) => setTimeout(resolve, 250));
        }
    }

    // The statistics page has usually already loaded the same image. If the
    // direct file read failed, reuse that decoded blob rather than leaving
    // the export with a placeholder.
    try {
        const cachedUrl = await loadImageSrc(path);
        if (cachedUrl) {
            const dataUrl = await toDataUrl(cachedUrl, maxSide);
            if (dataUrl) return await dataUrlToObjectUrl(dataUrl);

            const response = await fetch(cachedUrl);
            if (response.ok) return URL.createObjectURL(await response.blob());
        }
    } catch (err) {
        console.warn('[stats export] cached image fallback failed:', path, err);
    }

    return null;
}

/**
 * Resolve each distinct (path, size) once, retrying transient load failures.
 * @param {Array<{ path: string | null | undefined, side: number }>} requests
 * @returns {Promise<{ images: Map<string, string | null>, objectUrls: string[] }>}
 */
async function resolveImages(requests) {
    /** @type {Map<string, string | null>} */
    const out = new Map();
    /** @type {string[]} */
    const objectUrls = [];
    for (const { path, side } of requests) {
        if (!path) continue;
        const key = `${side}|${path}`;
        if (out.has(key)) continue;
        const objectUrl = await localImageToObjectUrl(path, side);
        if (objectUrl) objectUrls.push(objectUrl);
        else {
            console.warn(`[stats export] image could not be resolved after retry: ${path}`);
        }
        out.set(key, objectUrl);
    }
    return { images: out, objectUrls };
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

    const { images, objectUrls } = await resolveImages([
        { path: settings?.profile_picture, side: IMAGE_SIDE.avatar },
        { path: settings?.profile_banner, side: IMAGE_SIDE.banner },
        { path: mediaRow?.cover_path, side: IMAGE_SIDE.hero },
        ...topBreakdown.map((m) => ({ path: m.coverPath, side: IMAGE_SIDE.cover })),
        ...sessionRows.map((s) => ({ path: s.mediaCoverPath, side: IMAGE_SIDE.cover })),
    ]);

    /**
     * @param {string | null | undefined} path
     * @param {number} side
     */
    const imageFor = (path, side) => (path ? (images.get(`${side}|${path}`) ?? null) : null);

    const brandLogoDataUrl = await toDataUrl('/tomoyo_full.png', IMAGE_SIDE.logo);
    let brandLogoUrl = brandLogoDataUrl;
    if (brandLogoDataUrl) {
        try {
            brandLogoUrl = await dataUrlToObjectUrl(brandLogoDataUrl);
            objectUrls.push(brandLogoUrl);
        } catch (err) {
            console.warn('[stats export] brand logo could not be converted to a blob URL:', err);
        }
    }
    const profilePictureUrl = imageFor(settings?.profile_picture, IMAGE_SIDE.avatar);
    const profileBannerUrl = imageFor(settings?.profile_banner, IMAGE_SIDE.banner);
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
        imageObjectUrls: objectUrls,
        profilePictureUrl,
        profileBannerUrl,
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