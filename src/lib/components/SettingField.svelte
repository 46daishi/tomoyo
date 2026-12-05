<script>
    import SelectInput from '$lib/components/SelectInput.svelte';
    import ThemeGrid from '$lib/components/ThemeGrid.svelte';
    import HotkeyInput from '$lib/components/HotkeyInput.svelte';
    import MultiSelectInput from './MultiSelectInput.svelte';
    import AppImage from '$lib/components/AppImage.svelte';
    import CustomTagsSettings from '$lib/components/CustomTagsSettings.svelte';
    import { ICONS } from '$lib/icons.js';
    import { statusLevelColor } from '$lib/constants.js';

    let { option, settings = $bindable(), onChange, onAction } = $props();

    function displayValue(val) {
        if (option.percent) return `${Math.round(val * 100)}%`;
        return `${val}${option.unit ?? ''}`;
    }

    /** @param {{ imageVariant?: string }} opt */
    function imageLabel(opt) {
        return opt.imageVariant === 'banner' ? 'profile banner' : 'profile picture';
    }

    /**
     * Options for the multi-select row. When the schema flags
     * levelColors, dot colours resolve from the customizable word
     * level colours instead of the static built-ins.
     * @returns {Array<{ value: number, label: string, color?: string }>}
     */
    function multiSelectOptions() {
        const opts = option.options ?? [];
        if (!option.levelColors) return opts;
        return opts.map((/** @type {{ value: number, label: string, color?: string }} */ o) => ({
            ...o,
            color: statusLevelColor(settings, o.value),
        }));
    }

    /**
     * @param {number} index
     * @param {string} value
     */
    function updateColor(index, value) {
        const options = option.options ?? [];
        const stored = Array.isArray(settings[option.key]) ? settings[option.key] : [];
        const next = options.map(
            (/** @type {{ color?: string }} */ opt, /** @type {number} */ j) =>
                stored[j] ?? opt.color ?? '#888888'
        );
        next[index] = value;
        onChange(option.key, next);
    }
</script>

<div class="setting-row" class:sub-row={option.subRow} class:block-row={option.type === 'custom_tags'}>
    {#if option.type === 'placeholder'}
        <div class="placeholder-tab">
            {#if option.text}<p>{option.text}</p>{/if}
            {#if option.sub}<p class="placeholder-sub">{option.sub}</p>{/if}
        </div>
    {:else}
        <div class="setting-label">
            <span>{option.label}</span>
            {#if option.type === 'slider'}
                <span class="setting-value">{displayValue(settings[option.key])}</span>
            {/if}
        </div>

        {#if option.type === 'theme'}
            <ThemeGrid />
        {:else if option.type === 'select'}
            <SelectInput
                options={option.options}
                value={settings[option.key]}
                label={option.label}
                onChange={(value) => onChange(option.key, value)}
            />
        {:else if option.type === 'slider'}
            <input
                type="range"
                min={option.min}
                max={option.max}
                step={option.step ?? 1}
                bind:value={settings[option.key]}
                oninput={() => onChange(option.key, settings[option.key])}
            />
        {:else if option.type === 'number'}
            <input
                type="number"
                class="modal-input settings-number-input"
                min={option.min}
                max={option.max}
                bind:value={settings[option.key]}
                oninput={() => onChange(option.key, settings[option.key])}
            />
        {:else if option.type === 'text'}
            <input
                class="modal-input"
                placeholder={option.placeholder ?? ''}
                bind:value={settings[option.key]}
                oninput={() => onChange(option.key, settings[option.key])}
            />
        {:else if option.type === 'checkbox'}
            <label class="switch">
                <input
                    type="checkbox"
                    bind:checked={settings[option.key]}
                    onchange={() => onChange(option.key, settings[option.key])}
                />
                <span class="switch-track"></span>
            </label>
        {:else if option.type === 'hotkey'}
            <HotkeyInput
                value={settings[option.key]}
                on:change={(e) => onChange(option.key, e.detail)}
            />
        {:else if option.type === 'actions'}
            <div class="setting-actions">
                {#each option.buttons as btn}
                    <button class="modal-btn" onclick={() => onAction(btn.action)}>{btn.label}</button>
                {/each}
            </div>
        {:else if option.type === 'image'}
            <div class="image-setting">
                <button
                    class="profile-picker"
                    type="button"
                    class:banner-picker={option.imageVariant === 'banner'}
                    class:has-image={!!settings[option.key]}
                    aria-label={`${settings[option.key] ? 'Change' : 'Choose a'} ${imageLabel(option)}`}
                    title={`${settings[option.key] ? 'Change' : 'Choose a'} ${imageLabel(option)}`}
                    onclick={() => onAction(option.imageVariant === 'banner' ? 'pick_profile_banner' : 'pick_profile_picture')}
                >
                    {#if settings[option.key]}
                        <AppImage path={settings[option.key]} alt="" />
                    {:else}
                        <span>{option.imageVariant === 'banner' ? '+ Banner' : '+ Picture'}</span>
                    {/if}
                </button>
                {#if settings[option.key]}
                    <button
                        class="image-clear"
                        type="button"
                        aria-label={`Remove ${imageLabel(option)}`}
                        title={`Remove ${imageLabel(option)}`}
                        onclick={() => onChange(option.key, '')}
                    >
                        {@html ICONS.close}
                    </button>
                {/if}
            </div>
        {:else if option.type === 'multi_select'}
            <MultiSelectInput
                options={multiSelectOptions()}
                values={settings[option.key] ?? []}
                onChange={(next) => onChange(option.key, next)}
            />
        {:else if option.type === 'colors'}
            <div class="color-row" role="group" aria-label={option.label}>
                {#each option.options ?? [] as opt, i}
                    <label class="color-cell" title={opt.label ?? `Level ${i}`}>
                        <input
                            type="color"
                            value={settings?.[option.key]?.[i] ?? opt.color ?? '#888888'}
                            oninput={(e) => updateColor(i, e.currentTarget.value)}
                        />
                        <span class="color-num">{i}</span>
                    </label>
                {/each}
            </div>
        {:else if option.type === 'color'}
            <label class="color-cell" title={option.label}>
                <input
                    type="color"
                    value={settings?.[option.key] || '#1e1e2e'}
                    oninput={(e) => onChange(option.key, e.currentTarget.value)}
                />
            </label>
        {:else if option.type === 'custom_tags'}
            <CustomTagsSettings />
        {/if}
    {/if}
</div>

<style>
    .setting-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1.5rem;
        padding-bottom: 1.1rem;
        border-bottom: 1px solid var(--theme-border, #404040);
    }

    .setting-row.sub-row {
        margin-left: 1.5rem;
        padding: 0.7rem 0.9rem 1.1rem;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 50%, transparent);
        border-radius: 8px;
    }

    .setting-row.block-row {
        flex-direction: column;
        align-items: stretch;
        gap: 0.65rem;
    }

    .setting-label {
        display: flex;
        flex-direction: column;
        gap: 0.2rem;
        font-size: 0.9rem;
        color: var(--theme-text, #f6f6f6);
    }

    .setting-value {
        font-size: 0.78rem;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .setting-actions {
        display: flex;
        align-items: center;
        gap: 0.5rem;
    }

    .profile-picker {
        flex-shrink: 0;
        width: 72px;
        height: 72px;
        border-radius: 50%;
        border: 2px dashed var(--theme-border, #404040);
        background: none;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        overflow: hidden;
        padding: 0;
        color: var(--theme-textSecondary, #b3b3b3);
        font-family: inherit;
        font-size: 0.8rem;
        transition: border-color 0.15s ease, color 0.15s ease;
    }

    .profile-picker:hover {
        border-color: var(--theme-primary, #36b7bd);
        color: var(--theme-primary, #36b7bd);
    }

    .profile-picker:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 60%, transparent);
        outline-offset: 2px;
    }

    .image-setting {
        display: flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 0;
    }

    .profile-picker.banner-picker {
        width: 220px;
        max-width: 100%;
        height: auto;
        aspect-ratio: 16 / 7;
        border-radius: 10px;
        flex-shrink: 1;
    }

    .profile-picker.has-image {
        border-style: solid;
    }

    .profile-picker :global(img) {
        width: 100%;
        height: 100%;
        object-fit: cover;
    }

    .image-clear {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        padding: 0;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 8px;
        background: none;
        color: var(--theme-textSecondary, #b3b3b3);
        font-family: "Symbols Nerd Font";
        font-size: 0.8rem;
        line-height: 1;
        cursor: pointer;
        transition: border-color 0.15s ease, color 0.15s ease;
    }

    .image-clear:hover {
        border-color: var(--theme-primary, #36b7bd);
        color: var(--theme-primary, #36b7bd);
    }

    .image-clear:focus-visible {
        outline: 2px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 60%, transparent);
        outline-offset: 2px;
    }

    .settings-number-input {
        width: 5rem;
        text-align: center;
    }

    /* ── Round colour pickers ── */
    .color-row {
        display: flex;
        gap: 0.75rem;
        align-items: flex-start;
        flex-shrink: 0;
    }

    .color-cell {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.25rem;
        cursor: pointer;
    }

    .color-cell input[type="color"] {
        appearance: none;
        -webkit-appearance: none;
        width: 2.25rem;
        height: 2.25rem;
        border-radius: 50%;
        border: 2px solid var(--theme-border, #404040);
        background: none;
        padding: 0;
        cursor: pointer;
    }

    .color-cell input[type="color"]::-webkit-color-swatch-wrapper {
        padding: 0;
    }

    .color-cell input[type="color"]::-webkit-color-swatch {
        border: none;
        border-radius: 50%;
    }

    .color-cell input[type="color"]::-moz-color-swatch {
        border: none;
        border-radius: 50%;
    }

    .color-num {
        font-size: 0.75rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-variant-numeric: tabular-nums;
        line-height: 1;
    }

    input[type="range"] {
        width: 180px;
        accent-color: var(--theme-primary, #36b7bd);
    }

    /* ── Toggle switch ── */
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

    .placeholder-tab {
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.9rem;
        padding: 1rem 0;
    }

    .placeholder-sub {
        font-size: 0.8rem;
        opacity: 0.7;
    }

    
</style>