<script module>
    let nextDropdownId = 0;
</script>

<script>
    import { untrack } from 'svelte';
    import { portal } from '$lib/actions/portal.js';
    import { ICONS } from '$lib/icons.js';
    import AppImage from '$lib/components/AppImage.svelte';

    /** @typedef {{ value: string, label: string, color?: string, icon?: string, marker?: string, coverPath?: string }} DropdownOption */
    /** @typedef {{ options?: DropdownOption[], value?: string, label?: string, searchable?: boolean, searchPlaceholder?: string, onChange?: (value: string) => void }} DropdownSelectProps */

    const dropdownId = `dropdown-${++nextDropdownId}`;

    /** @type {DropdownSelectProps} */
    let {
        options = [],
        value = '',
        label = 'Select an option',
        searchable = false,
        searchPlaceholder = 'Search options…',
        onChange = () => {},
    } = $props();

    let open = $state(false);
    let query = $state('');
    let activeIndex = $state(0);
    let triggerEl = $state(/** @type {HTMLButtonElement | null} */ (null));
    let menuEl = $state(/** @type {HTMLElement | null} */ (null));
    let optionsEl = $state(/** @type {HTMLDivElement | null} */ (null));
    let searchInput = $state(/** @type {HTMLInputElement | null} */ (null));
    let hasScrollableOptions = $state(false);
    let menuStyle = $state('');

    let selectedOption = $derived(options.find((option) => option.value === value) ?? null);
    let filteredOptions = $derived.by(() => {
        const search = query.trim().toLocaleLowerCase();
        return search
            ? options.filter((option) => option.label.toLocaleLowerCase().includes(search))
            : options;
    });

    function updatePosition() {
        if (!triggerEl || !menuEl) return;
        const anchor = triggerEl.getBoundingClientRect();
        const menu = menuEl.getBoundingClientRect();
        const padding = 8;
        let left = anchor.left;
        let top = anchor.bottom + 6;

        if (left + menu.width > window.innerWidth - padding) {
            left = Math.max(padding, window.innerWidth - menu.width - padding);
        }
        if (top + menu.height > window.innerHeight - padding) {
            top = Math.max(padding, anchor.top - menu.height - 6);
        }
        menuStyle = `left: ${left}px; top: ${top}px; --trigger-width: ${anchor.width}px;`;
    }

    $effect(() => {
        if (!open || !triggerEl || !menuEl) return;
        updatePosition();

        const observer = new ResizeObserver(updatePosition);
        observer.observe(triggerEl);
        observer.observe(menuEl);
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);

        const initialIndex = untrack(() => activeIndex);
        queueMicrotask(() => {
            if (searchable) searchInput?.focus();
            else focusOption(initialIndex);
        });

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    });

    $effect(() => {
        if (!open || !optionsEl) return;
        const element = optionsEl;
        const updateScrollbarSpace = () => {
            hasScrollableOptions = element.scrollHeight > element.clientHeight + 1;
        };
        updateScrollbarSpace();

        const resizeObserver = new ResizeObserver(updateScrollbarSpace);
        resizeObserver.observe(element);
        const mutationObserver = new MutationObserver(updateScrollbarSpace);
        mutationObserver.observe(element, { childList: true, subtree: true, characterData: true });

        return () => {
            resizeObserver.disconnect();
            mutationObserver.disconnect();
        };
    });

    function toggleMenu() {
        if (open) {
            closeMenu();
            return;
        }
        query = '';
        hasScrollableOptions = false;
        activeIndex = Math.max(0, options.findIndex((option) => option.value === value));
        open = true;
    }

    function closeMenu() {
        open = false;
        query = '';
        triggerEl?.focus();
    }

    /** @param {number} index */
    function focusOption(index) {
        const items = menuEl?.querySelectorAll('button');
        if (!items?.length) return;
        activeIndex = Math.max(0, Math.min(index, items.length - 1));
        items[activeIndex]?.focus();
    }

    /** @param {DropdownOption} option */
    function selectOption(option) {
        onChange(option.value);
        closeMenu();
    }

    /** @param {KeyboardEvent} event */
    function handleSearchKeydown(event) {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusOption(0);
        } else if (event.key === 'Enter' && filteredOptions.length > 0) {
            event.preventDefault();
            selectOption(filteredOptions[Math.min(activeIndex, filteredOptions.length - 1)]);
        }
    }

    /** @param {KeyboardEvent} event @param {number} index */
    function handleOptionKeydown(event, index) {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            focusOption((index + 1) % filteredOptions.length);
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (index === 0 && searchable) searchInput?.focus();
            else focusOption((index - 1 + filteredOptions.length) % filteredOptions.length);
        } else if (event.key === 'Home') {
            event.preventDefault();
            focusOption(0);
        } else if (event.key === 'End') {
            event.preventDefault();
            focusOption(filteredOptions.length - 1);
        }
    }

    /** @param {PointerEvent} event */
    function handlePointerDown(event) {
        if (!open) return;
        const target = /** @type {Node | null} */ (event.target);
        if (target && !menuEl?.contains(target) && !triggerEl?.contains(target)) {
            open = false;
            query = '';
        }
    }

    /** @param {KeyboardEvent} event */
    function handleWindowKeydown(event) {
        if (open && event.key === 'Escape') closeMenu();
    }
</script>

<svelte:window onpointerdown={handlePointerDown} onkeydown={handleWindowKeydown} />

<button
    type="button"
    class="dropdown-trigger"
    class:open
    bind:this={triggerEl}
    aria-label={label}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={`${dropdownId}-list`}
    onclick={toggleMenu}
>
    {#if selectedOption?.coverPath}
        <AppImage path={selectedOption.coverPath} class="dropdown-cover" alt="" />
    {:else if selectedOption?.color}
        <span class="dropdown-color" style={`--option-color: ${selectedOption.color}`}>
            {#if selectedOption.marker}{selectedOption.marker}{/if}
        </span>
    {/if}
    {#if selectedOption?.icon}
        <span class="dropdown-icon" aria-hidden="true">{@html selectedOption.icon}</span>
    {/if}
    <span class="dropdown-trigger-label">{selectedOption?.label ?? label}</span>
    <span class="dropdown-chevron" aria-hidden="true"></span>
</button>

{#if open}
    <div
        class="dropdown-menu"
        style={menuStyle}
        bind:this={menuEl}
        use:portal
        role="dialog"
        aria-label={label}
    >
        {#if searchable}
            <input
                bind:this={searchInput}
                class="dropdown-search"
                type="search"
                aria-label={`Search ${label.toLocaleLowerCase()}`}
                placeholder={searchPlaceholder}
                bind:value={query}
                oninput={() => (activeIndex = 0)}
                onkeydown={handleSearchKeydown}
            />
        {/if}

        <div
            class="dropdown-options"
            class:has-scrollbar={hasScrollableOptions}
            id={`${dropdownId}-list`}
            bind:this={optionsEl}
            role="listbox"
            aria-label={label}
        >
            {#if filteredOptions.length === 0}
                <p class="dropdown-empty">No options match your search.</p>
            {:else}
                {#each filteredOptions as option, index (option.value)}
                    {@const selected = option.value === value}
                    <button
                        type="button"
                        role="option"
                        aria-selected={selected}
                        class="dropdown-option"
                        class:selected
                        class:active={index === activeIndex}
                        onfocus={() => (activeIndex = index)}
                        onkeydown={(event) => handleOptionKeydown(event, index)}
                        onclick={() => selectOption(option)}
                    >
                        {#if option.coverPath}
                            <AppImage path={option.coverPath} class="dropdown-cover" alt="" />
                        {:else if option.color}
                            <span class="dropdown-color" style={`--option-color: ${option.color}`}>
                                {#if option.marker}{option.marker}{/if}
                            </span>
                        {/if}
                        {#if option.icon}
                            <span class="dropdown-icon" aria-hidden="true">{@html option.icon}</span>
                        {/if}
                        <span class="dropdown-option-label">{option.label}</span>
                        {#if selected}
                            <span class="dropdown-check" aria-hidden="true">{@html ICONS.check}</span>
                        {/if}
                    </button>
                {/each}
            {/if}
        </div>
    </div>
{/if}

<style>
    .dropdown-trigger {
        display: inline-flex;
        align-items: center;
        gap: 0.5rem;
        min-width: 9rem;
        min-height: 2.5rem;
        max-width: 100%;
        padding: 0.45rem 0.7rem 0.45rem 0.8rem;
        border: 1.5px solid color-mix(in srgb, var(--theme-border, #404040) 55%, var(--theme-textSecondary, #b3b3b3));
        border-radius: 8px;
        background: var(--theme-surface, #2d2d2d);
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.9rem;
        font-weight: 500;
        text-align: left;
        cursor: pointer;
        transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }

    .dropdown-trigger:hover:not(:disabled) {
        border-color: color-mix(in srgb, var(--theme-border, #404040) 25%, var(--theme-textSecondary, #b3b3b3));
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 94%, var(--theme-text, #f6f6f6));
    }

    .dropdown-trigger.open {
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, transparent);
    }

    .dropdown-trigger:focus-visible {
        outline: none;
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 24%, transparent);
    }

    .dropdown-trigger-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .dropdown-color {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 0.9rem;
        height: 0.9rem;
        border-radius: 50%;
        background: var(--option-color, #6c7086);
        color: #111;
        font-size: 0.58rem;
        font-weight: 800;
        line-height: 1;
        flex: 0 0 auto;
    }

    :global(img.dropdown-cover) {
        display: block;
        width: 1rem;
        height: 1.35rem;
        flex: 0 0 auto;
        object-fit: cover;
        border-radius: 2px;
        background: var(--theme-border, #404040);
    }

    .dropdown-icon,
    .dropdown-check,
    .dropdown-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
    }

    .dropdown-icon {
        width: 1rem;
        height: 1rem;
        color: var(--option-color, var(--theme-textSecondary, #b3b3b3));
        font-family: "Symbols Nerd Font";
    }

    .dropdown-chevron {
        width: 1.25rem;
        height: 1.25rem;
        background: var(--dropdown-chevron-image) center / contain no-repeat;
        transition: transform 0.15s ease;
    }

    .dropdown-trigger.open .dropdown-chevron {
        transform: rotate(180deg);
    }

    .dropdown-menu {
        position: fixed;
        z-index: 1200;
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
        width: max-content;
        min-width: max(220px, var(--trigger-width, 220px));
        max-width: calc(100vw - 16px);
        max-height: min(380px, calc(100vh - 16px));
        box-sizing: border-box;
        padding: 0.45rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 10px;
        background: var(--theme-surface, #2d2d2d);
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.45);
    }

    .dropdown-search {
        width: 100%;
        box-sizing: border-box;
        padding: 0.45rem 0.6rem;
        border: 1px solid color-mix(in srgb, var(--theme-border, #404040) 45%, var(--theme-textSecondary, #b3b3b3));
        border-radius: 7px;
        background: var(--theme-background, #1a1a1a);
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.82rem;
        outline: none;
    }

    .dropdown-search:focus {
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--theme-primary, #36b7bd) 20%, transparent);
    }

    .dropdown-options {
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
        overflow-y: auto;
        overscroll-behavior: contain;
        min-height: 0;
    }

    .dropdown-options.has-scrollbar {
        padding-right: 0.5rem;
    }

    .dropdown-options::-webkit-scrollbar {
        width: 6px;
    }

    .dropdown-options::-webkit-scrollbar-track {
        background: transparent;
    }

    .dropdown-options::-webkit-scrollbar-thumb {
        background: var(--theme-border, #404040);
        border-radius: 3px;
    }

    .dropdown-options::-webkit-scrollbar-thumb:hover,
    .dropdown-options::-webkit-scrollbar-thumb:active {
        background: var(--theme-textSecondary, #b3b3b3);
    }

    .dropdown-option {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        width: 100%;
        padding: 0.48rem 0.55rem;
        border: 0;
        border-radius: 7px;
        background: none;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.9rem;
        text-align: left;
        cursor: pointer;
    }

    .dropdown-option:hover {
        background: color-mix(in srgb, var(--theme-text, #f6f6f6) 9%, var(--theme-surface, #2d2d2d));
    }

    .dropdown-option.active {
        outline: 1px solid color-mix(in srgb, var(--theme-primary, #36b7bd) 75%, transparent);
        outline-offset: -1px;
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 13%, var(--theme-surface, #2d2d2d));
    }

    .dropdown-option.selected {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 24%, var(--theme-surface, #2d2d2d));
        font-weight: 600;
    }

    .dropdown-option-label {
        flex: 1;
        min-width: max-content;
        max-width: calc(100vw - 7.5rem);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .dropdown-check {
        width: 0.8rem;
        height: 0.8rem;
        color: var(--theme-primary, #36b7bd);
        font-family: "Symbols Nerd Font";
        line-height: 1;
    }

    .dropdown-empty {
        margin: 0;
        padding: 0.65rem 0.4rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.8rem;
        text-align: center;
    }
</style>
