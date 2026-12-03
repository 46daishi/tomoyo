import { getDb } from '$lib/db';

/**
 * @typedef {{ id: number, name: string, color: string, sort_order: number }} CustomTag
 */

/** @returns {Promise<CustomTag[]>} */
export async function getCustomTags() {
    const db = await getDb();
    return db.select(
        'SELECT id, name, color, sort_order FROM custom_tags ORDER BY sort_order ASC, name COLLATE NOCASE ASC'
    );
}

/**
 * Creates a tag and returns the stored row. Throws when the name already
 * exists (the column is UNIQUE COLLATE NOCASE).
 * @param {{ name: string, color?: string }} args
 * @returns {Promise<CustomTag>}
 */
export async function createCustomTag({ name, color = '#89b4fa' }) {
    const db = await getDb();
    const trimmed = name.trim().replace(/^#+/, '');
    if (!trimmed) throw new Error('Tag name is required');

    const [next] = await db.select(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS sort_order FROM custom_tags'
    );
    const result = await db.execute(
        'INSERT INTO custom_tags (name, color, sort_order) VALUES ($1, $2, $3)',
        [trimmed, color, next?.sort_order ?? 0]
    );

    const [row] = await db.select(
        'SELECT id, name, color, sort_order FROM custom_tags WHERE id = $1',
        [result.lastInsertId]
    );
    return row;
}

/**
 * @param {{ id: number, name: string, color: string }} args
 */
export async function updateCustomTag({ id, name, color }) {
    const db = await getDb();
    const trimmed = name.trim().replace(/^#+/, '');
    if (!trimmed) throw new Error('Tag name is required');
    await db.execute('UPDATE custom_tags SET name = $1, color = $2 WHERE id = $3', [
        trimmed,
        color,
        id,
    ]);
}

/** @param {number} id */
export async function deleteCustomTag(id) {
    const db = await getDb();
    await db.execute('DELETE FROM word_custom_tags WHERE tag_id = $1', [id]);
    await db.execute('DELETE FROM custom_tags WHERE id = $1', [id]);
}

/**
 * Persists a new display order. `tagIds` is the full list from first to last.
 * @param {number[]} tagIds
 */
export async function saveCustomTagOrder(tagIds) {
    const db = await getDb();
    for (let i = 0; i < tagIds.length; i += 1) {
        await db.execute('UPDATE custom_tags SET sort_order = $1 WHERE id = $2', [
            i,
            tagIds[i],
        ]);
    }
}

/**
 * Batched lookup for word cards and lookup results. IDs are chunked so a
 * large dictionary can never exceed SQLite's bound-parameter limit.
 * @param {number[]} wordIds
 * @returns {Promise<Record<number, CustomTag[]>>}
 */
export async function getCustomTagsForWordIds(wordIds) {
    if (!wordIds || wordIds.length === 0) return {};
    const db = await getDb();
    const uniqueIds = [...new Set(wordIds)];

    /** @type {Record<number, CustomTag[]>} */
    const byWord = {};

    const chunkSize = 500;
    for (let start = 0; start < uniqueIds.length; start += chunkSize) {
        const chunk = uniqueIds.slice(start, start + chunkSize);
        const placeholders = chunk.map((_, i) => `$${i + 1}`).join(', ');
        const rows = await db.select(
            `SELECT wct.word_id, t.id, t.name, t.color, t.sort_order
             FROM word_custom_tags wct
             JOIN custom_tags t ON t.id = wct.tag_id
             WHERE wct.word_id IN (${placeholders})
             ORDER BY t.sort_order ASC, t.name COLLATE NOCASE ASC`,
            chunk
        );

        for (const row of rows) {
            if (!byWord[row.word_id]) byWord[row.word_id] = [];
            byWord[row.word_id].push({
                id: row.id,
                name: row.name,
                color: row.color,
                sort_order: row.sort_order,
            });
        }
    }

    return byWord;
}

/** @param {number} wordId @returns {Promise<CustomTag[]>} */
export async function getCustomTagsForWord(wordId) {
    const byWord = await getCustomTagsForWordIds([wordId]);
    return byWord[wordId] ?? [];
}

/** @param {{ wordId: number, tagId: number }} args */
export async function addCustomTagToWord({ wordId, tagId }) {
    const db = await getDb();
    await db.execute(
        'INSERT OR IGNORE INTO word_custom_tags (word_id, tag_id) VALUES ($1, $2)',
        [wordId, tagId]
    );
}

/** @param {{ wordId: number, tagId: number }} args */
export async function removeCustomTagFromWord({ wordId, tagId }) {
    const db = await getDb();
    await db.execute('DELETE FROM word_custom_tags WHERE word_id = $1 AND tag_id = $2', [
        wordId,
        tagId,
    ]);
}
