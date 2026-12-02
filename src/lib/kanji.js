// Mirrors `is_kanji` in src-tauri/src/kanji.rs so the UI can decide whether
// a query/span will have anything on the Kanji tab before loading it.
const KANJI_PATTERN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}\u{30000}-\u{3134F}]/u;

/**
 * @param {string} text
 * @returns {boolean}
 */
export function containsKanji(text) {
    return KANJI_PATTERN.test(text ?? '');
}
