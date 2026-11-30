// src/lib/stores/presence.svelte.js
export const presenceState = $state({
    /** @type {string | null} */
    mediaTitle: null,
    /** @type {string | null} */
    reviewProgress: null,
    /** @type {string | null} */
    reviewMediaTitle: null,
    /** @type {string | null} */
    dictionaryTab: null,
});

/** @param {string | null} title */
export function setMediaTitle(title) {
    presenceState.mediaTitle = title;
}

/** @param {string | null} progress */
export function setReviewProgress(progress) {
    presenceState.reviewProgress = progress;
}

/** @param {string | null} title */
export function setReviewMediaTitle(title) {
    presenceState.reviewMediaTitle = title;
}

/** @param {string | null} tab */
export function setDictionaryTab(tab) {
    presenceState.dictionaryTab = tab;
}
