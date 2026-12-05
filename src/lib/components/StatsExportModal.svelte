<script>
    import { onMount, tick } from 'svelte';
    import { save } from '@tauri-apps/plugin-dialog';
    import { writeFile } from '@tauri-apps/plugin-fs';
    import { invoke } from '@tauri-apps/api/core';
    import { getFontEmbedCSS, toCanvas } from 'html-to-image';
    import StatsExportCard from '$lib/components/StatsExportCard.svelte';
    import { ICONS } from '$lib/icons.js';
    import { buildStatsExportData } from '$lib/statsExport.js';

    /**
     * @type {{
     *   mediaId?: number | null,
     *   range?: import('$lib/statsPage.js').TimeRange,
     *   onClose?: () => void,
     * }}
     */
    let { mediaId = null, range = undefined, onClose = () => {} } = $props();

    /** @type {HTMLDivElement | null} */
    let cardEl = $state(null);
    let data = $state(/** @type {Awaited<ReturnType<typeof buildStatsExportData>> | null} */ (null));
    let previewUrl = $state(/** @type {string | null} */ (null));
    let pngBlob = $state(/** @type {Blob | null} */ (null));
    let loading = $state(true);
    let error = $state('');
    let notice = $state('');
    let copyState = $state('idle');
    let simplified = $state(false);
    let destroyed = false;
    /** @type {string | null} */
    let previewObjectUrl = null;

    /** @type {string | null} */
    let fontEmbedCSS = null;

    /** @param {Awaited<ReturnType<typeof buildStatsExportData>> | null} exportData */
    function revokeExportImageUrls(exportData) {
        for (const url of exportData?.imageObjectUrls ?? []) {
            URL.revokeObjectURL(url);
        }
    }

    onMount(() => {
        generate();
        return () => {
            destroyed = true;
            revokeExportImageUrls(data);
            if (previewObjectUrl) {
                URL.revokeObjectURL(previewObjectUrl);
                previewObjectUrl = null;
            }
        };
    });

    async function generate() {
        loading = true;
        error = '';
        notice = '';
        try {
            const next = await buildStatsExportData({ mediaId, range });
            if (destroyed) {
                revokeExportImageUrls(next);
                return;
            }
            data = next;
            await tick();
            await renderPoster();
        } catch (err) {
            console.error('Stats export failed:', err);
            if (!destroyed) {
                error = err instanceof Error ? err.message : String(err);
                loading = false;
            }
        }
    }

    async function renderPoster() {
        loading = true;
        try {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            if (destroyed) return;
            if (!cardEl || !data) throw new Error('Stats poster did not render');

            await waitForAssets(cardEl);
            if (destroyed) return;

            if (!fontEmbedCSS) {
                fontEmbedCSS = await getFontEmbedCSS(cardEl);
            }
            if (destroyed) return;

            const backgroundColor = data.theme.background;

            // WebKit can serialise the poster into the SVG foreignObject used
            // for canvas capture before embedded images (blob/data URLs) are
            // fully decoded, which yields a blank capture. Do a throwaway
            // first render and keep the second result.
            await toCanvas(cardEl, {
                pixelRatio: 2,
                backgroundColor,
                fontEmbedCSS,
            });
            if (destroyed) return;

            const canvas = await toCanvas(cardEl, {
                pixelRatio: 2,
                backgroundColor,
                fontEmbedCSS,
            });
            if (destroyed) return;

            const blob = await canvasToBlob(canvas);
            if (destroyed) return;

            pngBlob = blob;
            if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
            previewObjectUrl = URL.createObjectURL(blob);
            previewUrl = previewObjectUrl;
        } catch (err) {
            console.error('Stats export failed:', err);
            if (!destroyed) error = err instanceof Error ? err.message : String(err);
        } finally {
            if (!destroyed) loading = false;
        }
    }

    async function handleSimplifiedChange(/** @type {Event} */ event) {
        const input = /** @type {HTMLInputElement} */ (event.currentTarget);
        simplified = input.checked;
        await tick();
        await renderPoster();
    }

    /**
     * @param {HTMLElement} node
     */
    async function waitForAssets(node) {
        try {
            await Promise.all([
                document.fonts.load('400 16px "Noto Sans JP"'),
                document.fonts.load('700 16px "Noto Sans JP"'),
                document.fonts.load('800 16px "Noto Sans JP"'),
                document.fonts.load('400 16px "Symbols Nerd Font"'),
            ]);
            await document.fonts.ready;
        } catch {
            // Font loading API is best-effort; the capture can still proceed.
        }

        const images = Array.from(node.querySelectorAll('img'));
        await Promise.all(
            images.map(async (img) => {
                if (!img.complete) {
                    await new Promise((resolve) => {
                        const finish = () => {
                            img.removeEventListener('load', finish);
                            img.removeEventListener('error', finish);
                            resolve(undefined);
                        };
                        img.addEventListener('load', finish, { once: true });
                        img.addEventListener('error', finish, { once: true });
                        if (img.complete) finish();
                    });
                }
                if (img.naturalWidth > 0 && typeof img.decode === 'function') {
                    await img.decode().catch(() => {});
                }
            })
        );
    }

    /**
     * @param {HTMLCanvasElement} source
     * @returns {Promise<Blob>}
     */
    function canvasToBlob(source) {
        return new Promise((resolve, reject) => {
            source.toBlob(
                (blob) => (blob ? resolve(blob) : reject(new Error('PNG encoding failed'))),
                'image/png'
            );
        });
    }

    function suggestedFilename() {
        const date = new Date().toISOString().slice(0, 10);
        if (data?.mode === 'media' && data.media) {
            const slug = data.media.title
                .replace(/[^\p{L}\p{N}]+/gu, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 40);
            return `tomoyo-${slug || 'media'}-stats-${data.timeframe}-${date}.png`;
        }
        return `tomoyo-stats-${data?.timeframe ?? 'all'}-${date}.png`;
    }

    async function handleDownload() {
        if (!pngBlob || !data) return;
        try {
            const dest = await save({
                title: 'Export stats as PNG',
                defaultPath: suggestedFilename(),
                filters: [{ name: 'PNG image', extensions: ['png'] }],
            });
            if (!dest) return;
            const bytes = new Uint8Array(await pngBlob.arrayBuffer());
            await writeFile(dest, bytes);
            notice = 'PNG saved';
            setTimeout(() => {
                if (!destroyed) notice = '';
            }, 2500);
        } catch (err) {
            console.error('Saving stats PNG failed:', err);
            error = `Could not save PNG: ${err}`;
        }
    }

    async function handleCopy() {
        if (!pngBlob) return;
        copyState = 'copying';
        error = '';
        try {
            // Send the encoded PNG as a raw IPC body. Rebuilding the image from
            // canvas pixels would push tens of megabytes of RGBA through the
            // JSON IPC bridge on the main thread, freezing the app for seconds.
            const bytes = new Uint8Array(await pngBlob.arrayBuffer());
            await invoke('copy_png_to_clipboard', bytes);
            copyState = 'copied';
            notice = 'PNG copied to clipboard';
            setTimeout(() => {
                if (!destroyed) {
                    copyState = 'idle';
                    notice = '';
                }
            }, 2500);
        } catch (err) {
            console.error('Copying stats PNG failed:', err);
            copyState = 'idle';
            error = `Could not copy PNG: ${err}`;
        }
    }
</script>

<svelte:window
    onkeydown={(event) => {
        if (event.key === 'Escape') onClose();
    }}
/>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<div
    class="modal-overlay stats-export-overlay"
    role="presentation"
    onclick={(event) => {
        if (event.target === event.currentTarget) onClose();
    }}
    onkeydown={(event) => {
        if (event.key === 'Escape') onClose();
    }}
>
    <div class="modal stats-export-modal" role="dialog" aria-modal="true" aria-labelledby="stats-export-title">
        <div class="export-header">
            <div>
                <h2 class="modal-title" id="stats-export-title">Export stats</h2>
                <p class="export-subtitle">
                    {#if data}
                        <span class="export-subtitle-name"
                            >{data.mode === 'media' ? data.media?.title : 'All media'}</span
                        >
                        <span class="export-subtitle-range">{data.periodLabel} · {data.periodRange}</span>
                    {:else}
                        <span class="export-subtitle-name">Preparing your PNG…</span>
                    {/if}
                </p>
            </div>
            <button class="modal-close" type="button" aria-label="Close" title="Close" onclick={onClose}>
                {@html ICONS.close}
            </button>
        </div>

        {#if error}
            <div class="export-error">{error}</div>
        {/if}

        <div class="export-preview">
            {#if loading}
                <div class="export-loading">
                    <span class="spinner" aria-hidden="true"></span>
                    <span>Rendering PNG…</span>
                    <small>First export can take a moment while fonts are prepared.</small>
                </div>
            {:else if previewUrl}
                <img src={previewUrl} alt="Stats export preview" />
            {/if}
        </div>

        <label class="toggle-option">
            <span class="toggle-option-text">Simplified (hide session cards)</span>
            <span class="switch">
                <input
                    type="checkbox"
                    checked={simplified}
                    onchange={handleSimplifiedChange}
                    disabled={loading}
                />
                <span class="switch-track"></span>
            </span>
        </label>

        <div class="export-actions">
            <button
                class="modal-btn primary"
                type="button"
                onclick={handleDownload}
                disabled={!pngBlob || loading}
            >
                <span class="nf" aria-hidden="true">{@html ICONS.download}</span>
                Download PNG
            </button>
            <button
                class="modal-btn"
                type="button"
                onclick={handleCopy}
                disabled={!pngBlob || loading || copyState === 'copying'}
            >
                <span class="nf" aria-hidden="true">{@html copyState === 'copied' ? ICONS.check : ICONS.copy}</span>
                {copyState === 'copying'
                    ? 'Copying…'
                    : copyState === 'copied'
                      ? 'Copied!'
                      : 'Copy to clipboard'}
            </button>
        </div>

        {#if notice}
            <p class="export-notice">{notice}</p>
        {/if}
    </div>
</div>

<!-- Offscreen full-size poster: html-to-image reads the real rendered layout. -->
<div class="export-stage" aria-hidden="true">
    {#if data}
        <div class="export-stage-card" bind:this={cardEl}>
            <StatsExportCard {data} {simplified} />
        </div>
    {/if}
</div>

<style>
    .stats-export-overlay {
        z-index: 300;
    }

    .modal.stats-export-modal {
        width: min(880px, 92vw);
        max-width: min(880px, 92vw);
        max-height: 92vh;
        align-items: stretch;
        gap: 0.9rem;
        padding: 1.35rem;
        overflow: hidden;
    }

    .export-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 1rem;
    }

    .export-header .modal-title {
        text-align: left;
        font-size: 1.15rem;
    }

    .modal-close {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        margin-left: auto;
        width: 2rem;
        height: 2rem;
        border: none;
        border-radius: 50%;
        background: transparent;
        color: var(--theme-textSecondary, #b3b3b3);
        font-family: "Symbols Nerd Font";
        font-size: 0.85rem;
        line-height: 1;
        cursor: pointer;
        transition: background-color 0.15s ease, color 0.15s ease;
    }

    .modal-close:hover {
        background: color-mix(in srgb, var(--theme-textSecondary, #b3b3b3) 15%, transparent);
        color: var(--theme-text, #f6f6f6);
    }

    .export-subtitle {
        margin: 0.2rem 0 0;
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
        font-size: 0.8rem;
        color: var(--theme-textSecondary, #b3b3b3);
        max-width: 64vw;
    }

    .export-subtitle-name,
    .export-subtitle-range {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .export-subtitle-name {
        font-weight: 700;
        color: var(--theme-text, #f6f6f6);
    }

    .export-subtitle-range {
        font-weight: 400;
    }

    .export-preview {
        flex: 1;
        min-height: 260px;
        max-height: 58vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0.75rem;
        overflow: auto;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        background: color-mix(in srgb, var(--theme-background, #1a1a1a) 78%, #000);
    }

    .export-preview img {
        max-width: 100%;
        max-height: 56vh;
        object-fit: contain;
        display: block;
        border-radius: 8px;
        box-shadow: 0 8px 24px var(--theme-shadow, rgba(0, 0, 0, 0.35));
    }

    .export-loading {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.5rem;
        font-size: 0.9rem;
        color: var(--theme-textSecondary, #b3b3b3);
        text-align: center;
    }

    .export-loading small {
        font-size: 0.72rem;
        opacity: 0.85;
    }

    .spinner {
        width: 28px;
        height: 28px;
        border-radius: 50%;
        border: 3px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 20%, transparent);
        border-top-color: var(--theme-primary, #36b7bd);
        animation: export-spin 0.8s linear infinite;
    }

    @keyframes export-spin {
        to {
            transform: rotate(360deg);
        }
    }

    .toggle-option {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        padding: 0.55rem 0.8rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 10px;
        background: color-mix(in srgb, var(--theme-background, #1a1a1a) 50%, transparent);
        cursor: pointer;
        transition: border-color 0.15s ease, background 0.15s ease;
    }

    .toggle-option:has(input:checked) {
        border-color: color-mix(in srgb, var(--theme-primary, #36b7bd) 50%, transparent);
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 8%, transparent);
    }

    .toggle-option-text {
        font-size: 0.82rem;
        font-weight: 600;
        color: var(--theme-text, #f6f6f6);
    }

    .switch {
        position: relative;
        display: inline-block;
        width: 42px;
        height: 24px;
        flex-shrink: 0;
    }

    .switch input {
        opacity: 0;
        width: 0;
        height: 0;
    }

    .switch-track {
        position: absolute;
        inset: 0;
        background: var(--theme-border, #404040);
        border-radius: 100px;
        cursor: pointer;
        transition: background 0.2s ease;
    }

    .switch-track::before {
        content: "";
        position: absolute;
        width: 18px;
        height: 18px;
        left: 3px;
        top: 3px;
        background: #fff;
        border-radius: 50%;
        transition: transform 0.2s ease;
    }

    .switch input:checked + .switch-track {
        background: var(--theme-primary, #36b7bd);
    }

    .switch input:checked + .switch-track::before {
        transform: translateX(18px);
    }

    .switch input:disabled + .switch-track {
        cursor: not-allowed;
        opacity: 0.5;
    }

    .export-actions {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.75rem;
        flex-wrap: wrap;
    }

    .export-actions .modal-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 0.5rem;
    }

    .export-actions .modal-btn .nf {
        font-size: 0.95rem;
        line-height: 1;
    }

    .export-actions .modal-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
    }

    .export-error {
        padding: 0.6rem 0.8rem;
        border: 1px solid color-mix(in srgb, #f38ba8 45%, transparent);
        border-radius: 8px;
        background: color-mix(in srgb, #f38ba8 14%, transparent);
        color: #f38ba8;
        font-size: 0.8rem;
        line-height: 1.35;
    }

    .export-notice {
        margin: 0;
        text-align: center;
        font-size: 0.78rem;
        font-weight: 600;
        color: var(--theme-primary, #36b7bd);
    }

    .export-stage {
        position: fixed;
        top: 0;
        left: -20000px;
        width: 1080px;
        pointer-events: none;
        z-index: -1;
    }

    .export-stage-card {
        width: 1080px;
    }
</style>