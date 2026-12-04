<script module>
    let nextDropdownId = 0;
</script>

<script>
    import { untrack } from 'svelte';
    import { portal } from '$lib/actions/portal.js';
    import { ICONS } from '$lib/icons.js';
    import AppImage from '$lib/components/AppImage.svelte';

    /** @typedef {{ value: string | number, label: string, color?: string, icon?: string, marker?: string, coverPath?: string }} DropdownOption */
    /** @typedef {{ options?: DropdownOption[], value?: string | number, label?: string, searchable?: boolean, searchPlaceholder?: string, disabled?: boolean, icon?: string, onChange?: (value: string | number) => void }} DropdownSelectProps */

    const dropdownId = `dropdown-${++nextDropdownId}`;

    /** @type {DropdownSelectProps} */
    let {
        options = [],
        value = '',
        label = '',
        searchable = false,
        searchPlaceholder = 'Search options…',
        disabled = false,
        icon = '',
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
    let placement = $state('bottom');

    let selectedOption = $derived(options.find((option) => option.value === value) ?? null);
    let filteredOptions = $derived.by(() => {
        const search = query.trim().toLocaleLowerCase();
        return search
            ? options.filter((option) => option.label.toLocaleLowerCase().includes(search))
            : options;
    });
    let triggerStyle = $derived(
        selectedOption?.color ? `--option-color: ${selectedOption.color}` : ''
    );

    function updatePosition() {
        if (!triggerEl || !menuEl) return;
        const anchor = triggerEl.getBoundingClientRect();
        const menu = menuEl.getBoundingClientRect();
        const padding = 8;
        let left = anchor.left;
        let top = anchor.bottom + 6;
        let nextPlacement = 'bottom';

        if (left + menu.width > window.innerWidth - padding) {
            left = Math.max(padding, window.innerWidth - menu.width - padding);
        }
        if (top + menu.height > window.innerHeight - padding) {
            top = Math.max(padding, anchor.top - menu.height - 6);
            nextPlacement = 'top';
        }

        placement = nextPlacement;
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
        if (disabled) return;
        if (open) {
            closeMenu();
            return;
        }
        query = '';
        hasScrollableOptions = false;
        activeIndex = Math.max(0, options.findIndex((option) => option.value === value));

        // Place the menu before it paints so it never flashes at the
        // viewport origin; the effect refines the position once the menu
        // has its real measured size.
        const anchor = triggerEl?.getBoundingClientRect();
        if (anchor) {
            menuStyle = `left: ${anchor.left}px; top: ${anchor.bottom + 6}px; --trigger-width: ${anchor.width}px;`;
        }
        placement = 'bottom';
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
    function handleTriggerKeydown(event) {
        if (open) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            toggleMenu();
        }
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
    class:has-value={selectedOption !== null}
    bind:this={triggerEl}
    aria-label={label || 'Select an option'}
    aria-haspopup="listbox"
    aria-expanded={open}
    aria-controls={`${dropdownId}-list`}
    style={triggerStyle}
    {disabled}
    onclick={toggleMenu}
    onkeydown={handleTriggerKeydown}
>
    {#if selectedOption?.coverPath}
        <AppImage path={selectedOption.coverPath} class="dropdown-cover" alt="" />
    {:else if selectedOption?.color}
        <span class="dropdown-color" class:has-marker={selectedOption.marker}>
            {#if selectedOption.marker}{selectedOption.marker}{/if}
        </span>
    {/if}
    {#if selectedOption?.icon}
        <span class="dropdown-icon" aria-hidden="true">{@html selectedOption.icon}</span>
    {:else if icon && !selectedOption?.color && !selectedOption?.coverPath}
        <span class="dropdown-leading-icon" aria-hidden="true">{@html icon}</span>
    {/if}
    <span class="dropdown-trigger-label">{selectedOption?.label ?? (label || 'Select an option')}</span>
    <span class="dropdown-chevron" aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="none">
            <path
                d="M6 8l4 4 4-4"
                stroke="currentColor"
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.75"
            />
        </svg>
    </span>
</button>

{#if open}
    <div
        class="dropdown-menu"
        class:drop-up={placement === 'top'}
        style={menuStyle}
        bind:this={menuEl}
        use:portal
        role="dialog"
        aria-label={label || 'Select an option'}
    >
        {#if searchable}
            <div class="dropdown-search-wrap">
                <span class="dropdown-search-icon nf" aria-hidden="true">{ICONS.magnify}</span>
                <input
                    bind:this={searchInput}
                    class="dropdown-search"
                    type="search"
                    aria-label={`Search ${label.toLocaleLowerCase() || 'options'}`}
                    placeholder={searchPlaceholder}
                    bind:value={query}
                    oninput={() => (activeIndex = 0)}
                    onkeydown={handleSearchKeydown}
                />
            </div>
        {/if}

        <div
            class="dropdown-options"
            class:has-scrollbar={hasScrollableOptions}
            id={`${dropdownId}-list`}
            bind:this={optionsEl}
            role="listbox"
            aria-label={label || 'Options'}
        >
            {#if filteredOptions.length === 0}
                <p class="dropdown-empty">
                    {searchable && query.trim()
                        ? 'No options match your search.'
                        : 'No options available.'}
                </p>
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
                        style={option.color ? `--option-color: ${option.color}` : ''}
                        onfocus={() => (activeIndex = index)}
                        onkeydown={(event) => handleOptionKeydown(event, index)}
                        onclick={() => selectOption(option)}
                    >
                        {#if option.coverPath}
                            <AppImage path={option.coverPath} class="dropdown-cover" alt="" />
                        {:else if option.color}
                            <span class="dropdown-color" class:has-marker={option.marker}>
                                {#if option.marker}{option.marker}{/if}
                            </span>
                        {/if}
                        {#if option.icon}
                            <span class="dropdown-icon" aria-hidden="true">{@html option.icon}</span>
                        {/if}
                        <span class="dropdown-option-label">{option.label}</span>
                        {#if selected}
                            <span class="dropdown-check" aria-hidden="true">
                                <svg viewBox="0 0 20 20" fill="none">
                                    <path
                                        d="M5 10.5l3.2 3.2L15 7"
                                        stroke="currentColor"
                                        stroke-linecap="round"
                                        stroke-linejoin="round"
                                        stroke-width="2"
                                    />
                                </svg>
                            </span>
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
        max-width: min(18rem, 100%);
        box-sizing: border-box;
        padding: 0.4rem 0.6rem 0.4rem 0.8rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 10px;
        background: var(--theme-surface, #2d2d2d);
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.88rem;
        font-weight: 500;
        text-align: left;
        cursor: pointer;
        box-shadow: none;
        transition:
            border-color 0.16s ease,
            background 0.16s ease,
            box-shadow 0.16s ease,
            color 0.16s ease;
    }

    .dropdown-trigger:hover:not(:disabled) {
        border-color: color-mix(
            in srgb,
            var(--theme-primary, #36b7bd) 55%,
            var(--theme-border, #404040)
        );
        background: color-mix(
            in srgb,
            var(--theme-primary, #36b7bd) 5%,
            var(--theme-surface, #2d2d2d)
        );
    }

    .dropdown-trigger.open {
        border-color: var(--theme-primary, #36b7bd);
        background: color-mix(
            in srgb,
            var(--theme-primary, #36b7bd) 7%,
            var(--theme-surface, #2d2d2d)
        );
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, transparent);
    }

    .dropdown-trigger:focus-visible {
        outline: none;
        border-color: var(--theme-primary, #36b7bd);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 24%, transparent);
    }

    .dropdown-trigger:disabled {
        opacity: 0.55;
        cursor: not-allowed;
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
        width: 0.5rem;
        height: 0.5rem;
        border-radius: 50%;
        background: var(--option-color, #6c7086);
        flex: 0 0 auto;
    }

    /* Numbered status dots need room for their marker. */
    .dropdown-color.has-marker {
        width: 1rem;
        height: 1rem;
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--option-color, #6c7086) 22%, transparent);
        color: #111;
        font-size: 0.6rem;
        font-weight: 800;
        line-height: 1;
    }

    :global(img.dropdown-cover) {
        display: block;
        width: 1rem;
        height: 1.35rem;
        flex: 0 0 auto;
        object-fit: cover;
        border-radius: 3px;
        background: var(--theme-border, #404040);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    }

    .dropdown-icon,
    .dropdown-leading-icon,
    .dropdown-check,
    .dropdown-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex: 0 0 auto;
    }

    .dropdown-icon,
    .dropdown-leading-icon {
        width: 1rem;
        height: 1rem;
        font-family: "Symbols Nerd Font";
        font-size: 0.95rem;
        line-height: 1;
    }

    .dropdown-icon {
        color: var(--option-color, var(--theme-textSecondary, #b3b3b3));
    }

    .dropdown-leading-icon {
        color: var(--theme-textSecondary, #b3b3b3);
        transition: color 0.16s ease;
    }

    .dropdown-trigger:hover:not(:disabled) .dropdown-leading-icon,
    .dropdown-trigger.open .dropdown-leading-icon {
        color: var(--theme-primary, #36b7bd);
    }

    .dropdown-chevron {
        width: 1rem;
        height: 1rem;
        color: var(--theme-textSecondary, #b3b3b3);
        transition:
            transform 0.18s ease,
            color 0.18s ease;
    }

    .dropdown-chevron svg {
        width: 100%;
        height: 100%;
    }

    .dropdown-trigger:hover:not(:disabled) .dropdown-chevron {
        color: var(--theme-text, #f6f6f6);
    }

    .dropdown-trigger.open .dropdown-chevron {
        color: var(--theme-primary, #36b7bd);
        transform: rotate(180deg);
    }

    .dropdown-menu {
        position: fixed;
        z-index: 1200;
        display: flex;
        flex-direction: column;
        gap: 0.3rem;
        width: max-content;
        min-width: max(180px, var(--trigger-width, 180px));
        max-width: min(320px, calc(100vw - 16px));
        max-height: min(420px, calc(100vh - 16px));
        box-sizing: border-box;
        padding: 0.35rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 96%, transparent);
        box-shadow:
            0 14px 30px color-mix(in srgb, var(--theme-shadow, rgba(0, 0, 0, 0.45)) 62%, transparent),
            0 3px 8px color-mix(in srgb, var(--theme-shadow, rgba(0, 0, 0, 0.45)) 38%, transparent);
        -webkit-backdrop-filter: blur(12px);
        backdrop-filter: blur(12px);
        animation: dropdown-pop 0.16s cubic-bezier(0.16, 1, 0.3, 1);
        transform-origin: top center;
    }

    .dropdown-menu.drop-up {
        transform-origin: bottom center;
        animation-name: dropdown-pop-up;
    }

    @keyframes dropdown-pop {
        from {
            opacity: 0;
            transform: translateY(-5px) scale(0.97);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }

    @keyframes dropdown-pop-up {
        from {
            opacity: 0;
            transform: translateY(5px) scale(0.97);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }

    .dropdown-search-wrap {
        position: relative;
        display: flex;
        align-items: center;
    }

    .dropdown-search-icon {
        position: absolute;
        left: 0.55rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.78rem;
        line-height: 1;
        pointer-events: none;
    }

    .dropdown-search {
        width: 100%;
        box-sizing: border-box;
        padding: 0.44rem 0.55rem 0.44rem 1.8rem;
        border: 1px solid transparent;
        border-radius: 8px;
        background: color-mix(
            in srgb,
            var(--theme-background, #1a1a1a) 72%,
            var(--theme-surface, #2d2d2d)
        );
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.84rem;
        outline: none;
        transition:
            border-color 0.15s ease,
            background 0.15s ease,
            box-shadow 0.15s ease;
    }

    .dropdown-search::placeholder {
        color: var(--theme-textSecondary, #b3b3b3);
        opacity: 0.75;
    }

    .dropdown-search:hover {
        background: color-mix(
            in srgb,
            var(--theme-background, #1a1a1a) 54%,
            var(--theme-surface, #2d2d2d)
        );
    }

    .dropdown-search:focus {
        border-color: var(--theme-primary, #36b7bd);
        background: color-mix(
            in srgb,
            var(--theme-background, #1a1a1a) 85%,
            var(--theme-surface, #2d2d2d)
        );
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 14%, transparent);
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
        padding-right: 0.3rem;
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
        box-sizing: border-box;
        padding: 0.44rem 0.55rem;
        border: none;
        border-radius: 8px;
        background: none;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.88rem;
        text-align: left;
        cursor: pointer;
        transition:
            background 0.12s ease,
            color 0.12s ease;
    }

    .dropdown-option:hover {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 8%, transparent);
    }

    .dropdown-option.active {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 9%, transparent);
    }

    .dropdown-option:focus-visible {
        outline: none;
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 11%, transparent);
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-primary, #36b7bd) 35%, transparent);
    }

    .dropdown-option.selected {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 12%, transparent);
        font-weight: 600;
    }

    .dropdown-option.selected:hover {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 16%, transparent);
    }

    .dropdown-option-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .dropdown-check {
        width: 1rem;
        height: 1rem;
        color: var(--theme-primary, #36b7bd);
    }

    .dropdown-check svg {
        width: 100%;
        height: 100%;
    }

    .dropdown-empty {
        margin: 0;
        padding: 0.9rem 0.5rem;
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.82rem;
        text-align: center;
    }
</style>
