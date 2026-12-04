import { getDb } from '$lib/db';
import { mediaTypeOf } from '$lib/mediaTypes.js';

/**
 * @returns {Promise<Array<{ value: string, label: string, color?: string, icon?: string, coverPath?: string }>>}
 */
export async function getMediaDropdownOptions() {
    const db = await getDb();
    const rows = await db.select(
        'SELECT id, title, color, cover_path, media_type FROM media ORDER BY title'
    );

    return [
        { value: '', label: 'All media' },
        ...rows.map((/** @type {{ id: number, title: string, color: string | null, cover_path: string | null, media_type: string | null }} */ media) => ({
            value: String(media.id),
            label: media.title,
            color: media.color ?? undefined,
            icon: mediaTypeOf(media.media_type).icon,
            coverPath: media.cover_path ?? undefined,
        })),
    ];
}
