<script>
    import { tick } from 'svelte';
    import { portal } from '$lib/actions/portal.js';
    import { ICONS } from '$lib/icons.js';
    import {
        TIMEFRAME_OPTIONS,
        allTimeRange,
        dateKeyFromUnix,
        formatRangeLabel,
        resolveTimeRange,
    } from '$lib/statsPage.js';

    /** @typedef {import('$lib/statsPage.js').TimeRange} TimeRange */

    /**
     * @type {{
     *   value?: TimeRange,
     *   label?: string,
     *   onChange?: (range: TimeRange) => void,
     * }}
     */
    let {
        value = allTimeRange(),
        label = 'Date range',
        onChange = () => {},
    } = $props();

    let open = $state(false);
    let triggerEl = $state(/** @type {HTMLButtonElement | null} */ (null));
    let menuEl = $state(/** @type {HTMLDivElement | null} */ (null));
    let menuStyle = $state('');
    let placement = $state('bottom');
    let viewMonth = $state(startOfMonth(new Date()));
    let pendingStart = $state(/** @type {string | null} */ (null));
    let pendingEnd = $state(/** @type {string | null} */ (null));
    let hoverKey = $state(/** @type {string | null} */ (null));
    let focusedKey = $state(dateKey(new Date()));

    const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

    /** @param {Date} date */
    function dateKey(date) {
        const y = date.getFullYear();
        const m = String(date.getMonth() + 1).padStart(2, '0');
        const d = String(date.getDate()).padStart(2, '0');
        return `${y}-${m}-${d}`;
    }

    /** @param {string} key */
    function parseKey(key) {
        const [y, m, d] = key.split('-').map(Number);
        return new Date(y, m - 1, d);
    }

    /** @param {Date} date */
    function startOfMonth(date) {
        return new Date(date.getFullYear(), date.getMonth(), 1);
    }

    /** @param {Date} a @param {Date} b */
    function sameMonth(a, b) {
        return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
    }

    function todayKey() {
        return dateKey(new Date());
    }

    /** @param {string} key @param {number} delta */
    function shiftDay(key, delta) {
        const date = parseKey(key);
        date.setDate(date.getDate() + delta);
        return dateKey(date);
    }

    /** @param {string} key @param {number} delta */
    function shiftMonth(key, delta) {
        const date = parseKey(key);
        const day = date.getDate();
        date.setDate(1);
        date.setMonth(date.getMonth() + delta);
        const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
        date.setDate(Math.min(day, lastDay));
        return dateKey(date);
    }

    let activeStartKey = $derived(value.start ? dateKeyFromUnix(value.start) : null);
    let activeEndKey = $derived(value.preset === 'all' ? null : dateKeyFromUnix(value.end));
    let triggerLabel = $derived(formatRangeLabel(value));
    let monthLabel = $derived(
        viewMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
    );
    let canGoNext = $derived(!sameMonth(viewMonth, new Date()));

    let selectionStart = $derived(pendingStart ?? activeStartKey);
    let selectionEnd = $derived(pendingStart ? pendingEnd ?? hoverKey : activeEndKey);
    let rangeStart = $derived(
        selectionStart && selectionEnd
            ? selectionStart <= selectionEnd
                ? selectionStart
                : selectionEnd
            : selectionStart
    );
    let rangeEnd = $derived(
        selectionStart && selectionEnd
            ? selectionStart <= selectionEnd
                ? selectionEnd
                : selectionStart
            : selectionEnd
    );

    let days = $derived.by(() => {
        const year = viewMonth.getFullYear();
        const month = viewMonth.getMonth();
        const first = new Date(year, month, 1);
        const offset = first.getDay();
        const today = todayKey();
        const cells = [];

        // Always render six rows so the popover height never jumps.
        for (let i = 0; i < 42; i++) {
            const date = new Date(year, month, i - offset + 1);
            const key = dateKey(date);
            cells.push({
                key,
                day: date.getDate(),
                inMonth: date.getMonth() === month,
                isToday: key === today,
                disabled: key > today,
            });
        }
        return cells;
    });

    let hint = $derived(
        pendingStart
            ? 'Select an end date'
            : value.preset === 'custom'
              ? formatRangeLabel(value)
              : 'Pick a start and end date'
    );

    /** @param {string} key */
    function inRange(key) {
        if (!rangeStart || !rangeEnd) return false;
        return key >= rangeStart && key <= rangeEnd;
    }

    /** @param {string} key @param {boolean} [restoreFocus] */
    async function focusDay(key, restoreFocus = true) {
        focusedKey = key;
        await tick();
        if (!restoreFocus) return;
        const target = menuEl?.querySelector(`[data-day="${key}"]`);
        if (target instanceof HTMLElement) target.focus();
    }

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
        menuStyle = `left: ${left}px; top: ${top}px;`;
    }

    function closeMenu(restoreFocus = true) {
        open = false;
        pendingStart = null;
        pendingEnd = null;
        hoverKey = null;
        if (restoreFocus) triggerEl?.focus();
    }

    async function toggleMenu() {
        if (open) {
            closeMenu();
            return;
        }

        const baseKey = activeStartKey ?? todayKey();
        viewMonth = startOfMonth(parseKey(baseKey));
        focusedKey = baseKey;
        pendingStart = null;
        pendingEnd = null;
        hoverKey = null;

        const anchor = triggerEl?.getBoundingClientRect();
        if (anchor) {
            menuStyle = `left: ${anchor.left}px; top: ${anchor.bottom + 6}px;`;
        }
        placement = 'bottom';
        open = true;

        await tick();
        updatePosition();
        const activePreset = menuEl?.querySelector('[data-preset].active');
        if (activePreset instanceof HTMLElement) activePreset.focus();
        else focusDay(focusedKey);
    }

    /** @param {KeyboardEvent} event */
    function handleTriggerKeydown(event) {
        if (open) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            toggleMenu();
        }
    }

    /** @param {string} preset */
    function selectPreset(preset) {
        onChange(resolveTimeRange(preset));
        closeMenu(true);
    }

    /** @param {KeyboardEvent} event */
    function handlePresetKeydown(event) {
        const buttons = [...(menuEl?.querySelectorAll('[data-preset]') ?? [])];
        const index = buttons.indexOf(/** @type {Element} */ (document.activeElement));
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const delta = event.key === 'ArrowDown' ? 1 : -1;
            const next = buttons[(index + delta + buttons.length) % buttons.length];
            if (next instanceof HTMLElement) next.focus();
        } else if (event.key === 'ArrowRight') {
            event.preventDefault();
            focusDay(focusedKey);
        }
    }

    /** @param {string} key @param {{ inMonth: boolean, disabled: boolean }} cell */
    async function selectDay(key, cell) {
        if (cell.disabled) return;

        if (!pendingStart || pendingEnd) {
            pendingStart = key;
            pendingEnd = null;
            hoverKey = key;
            focusedKey = key;
            if (!cell.inMonth) {
                viewMonth = startOfMonth(parseKey(key));
                await focusDay(key);
            }
            return;
        }

        // Clicking before the start restarts the range, which is how most
        // calendar pickers handle a reversed second click.
        if (key < pendingStart) {
            pendingStart = key;
            pendingEnd = null;
            hoverKey = key;
            focusedKey = key;
            if (!cell.inMonth) {
                viewMonth = startOfMonth(parseKey(key));
                await focusDay(key);
            }
            return;
        }

        pendingEnd = key;
        onChange(resolveTimeRange('custom', pendingStart, key));
        closeMenu(true);
    }

    /** @param {string} key @param {{ disabled: boolean }} cell */
    function handleDayHover(key, cell) {
        if (!pendingStart || pendingEnd || cell.disabled) return;
        hoverKey = key;
    }

    /** @param {KeyboardEvent} event @param {{ key: string, disabled: boolean }} cell */
    function handleDayKeydown(event, cell) {
        const day = parseKey(cell.key).getDay();
        /** @type {string | null} */
        let nextKey = null;

        switch (event.key) {
            case 'ArrowLeft':
                nextKey = shiftDay(cell.key, -1);
                break;
            case 'ArrowRight':
                nextKey = shiftDay(cell.key, 1);
                break;
            case 'ArrowUp':
                nextKey = shiftDay(cell.key, -7);
                break;
            case 'ArrowDown':
                nextKey = shiftDay(cell.key, 7);
                break;
            case 'Home':
                nextKey = shiftDay(cell.key, -day);
                break;
            case 'End':
                nextKey = shiftDay(cell.key, 6 - day);
                break;
            case 'PageUp':
                nextKey = shiftMonth(cell.key, -1);
                break;
            case 'PageDown':
                nextKey = shiftMonth(cell.key, 1);
                break;
            default:
                return;
        }

        event.preventDefault();
        if (nextKey > todayKey()) return;

        const nextDate = parseKey(nextKey);
        if (!sameMonth(nextDate, viewMonth)) {
            viewMonth = startOfMonth(nextDate);
        }
        focusDay(nextKey);
    }

    /** @param {number} delta */
    function changeMonth(delta) {
        if (delta > 0 && !canGoNext) return;

        const wasDayFocused = document.activeElement?.hasAttribute('data-day');
        const nextMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + delta, 1);
        viewMonth = nextMonth;

        if (wasDayFocused) {
            const current = parseKey(focusedKey);
            const lastDay = new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate();
            let nextKey = dateKey(
                new Date(nextMonth.getFullYear(), nextMonth.getMonth(), Math.min(current.getDate(), lastDay))
            );
            if (nextKey > todayKey()) nextKey = todayKey();
            focusDay(nextKey);
        }
    }

    /** @param {PointerEvent} event */
    function handlePointerDown(event) {
        if (!open) return;
        const target = /** @type {Node | null} */ (event.target);
        if (target && !menuEl?.contains(target) && !triggerEl?.contains(target)) {
            open = false;
            pendingStart = null;
            pendingEnd = null;
            hoverKey = null;
        }
    }

    /** @param {KeyboardEvent} event */
    function handleWindowKeydown(event) {
        if (open && event.key === 'Escape') {
            event.preventDefault();
            closeMenu(true);
        }
    }

    $effect(() => {
        if (!open || !triggerEl || !menuEl) return;
        updatePosition();

        const observer = new ResizeObserver(updatePosition);
        observer.observe(triggerEl);
        observer.observe(menuEl);
        window.addEventListener('resize', updatePosition);
        window.addEventListener('scroll', updatePosition, true);

        return () => {
            observer.disconnect();
            window.removeEventListener('resize', updatePosition);
            window.removeEventListener('scroll', updatePosition, true);
        };
    });
</script>

<svelte:window onpointerdown={handlePointerDown} onkeydown={handleWindowKeydown} />

<button
    type="button"
    class="range-trigger"
    class:open
    bind:this={triggerEl}
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label={label}
    onclick={toggleMenu}
    onkeydown={handleTriggerKeydown}
>
    <span class="range-trigger-icon nf" aria-hidden="true">{@html ICONS.calendar}</span>
    <span class="range-trigger-label">{triggerLabel}</span>
    <span class="range-chevron" aria-hidden="true">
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
        class="range-menu"
        class:drop-up={placement === 'top'}
        style={menuStyle}
        bind:this={menuEl}
        use:portal
        role="dialog"
        aria-label="Choose date range"
    >
        <div class="range-presets" role="group" aria-label="Preset ranges">
            {#each TIMEFRAME_OPTIONS as preset (preset.value)}
                <button
                    type="button"
                    class="range-preset"
                    class:active={value.preset === preset.value}
                    data-preset
                    aria-pressed={value.preset === preset.value}
                    onclick={() => selectPreset(preset.value)}
                    onkeydown={handlePresetKeydown}
                >
                    <span>{preset.label}</span>
                    {#if value.preset === preset.value}
                        <span class="range-check" aria-hidden="true">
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
        </div>

        <div class="range-calendar">
            <div class="range-cal-head">
                <button
                    type="button"
                    class="range-nav"
                    aria-label="Previous month"
                    onclick={() => changeMonth(-1)}
                >
                    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path
                            d="M12 5l-5 5 5 5"
                            stroke="currentColor"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="1.75"
                        />
                    </svg>
                </button>
                <span class="range-month" aria-live="polite">{monthLabel}</span>
                <button
                    type="button"
                    class="range-nav"
                    aria-label="Next month"
                    disabled={!canGoNext}
                    onclick={() => changeMonth(1)}
                >
                    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                        <path
                            d="M8 5l5 5-5 5"
                            stroke="currentColor"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                            stroke-width="1.75"
                        />
                    </svg>
                </button>
            </div>

            <div class="range-weekdays" aria-hidden="true">
                {#each WEEKDAYS as weekday, index (index)}
                    <span>{weekday}</span>
                {/each}
            </div>

            <div
                class="range-days"
                role="group"
                aria-label={monthLabel}
                onmouseleave={() => {
                    if (pendingStart && !pendingEnd) hoverKey = pendingStart;
                }}
            >
                {#each days as day (day.key)}
                    <button
                        type="button"
                        class="range-day"
                        class:outside={!day.inMonth}
                        class:today={day.isToday}
                        class:in-range={inRange(day.key)}
                        class:range-start={day.key === rangeStart}
                        class:range-end={day.key === rangeEnd}
                        data-day={day.key}
                        tabindex={focusedKey === day.key ? 0 : -1}
                        disabled={day.disabled}
                        aria-label={parseKey(day.key).toLocaleDateString('en-US', {
                            weekday: 'long',
                            month: 'long',
                            day: 'numeric',
                            year: 'numeric',
                        })}
                        onclick={() => selectDay(day.key, day)}
                        onkeydown={(event) => handleDayKeydown(event, day)}
                        onmouseenter={() => handleDayHover(day.key, day)}
                        onfocus={() => (focusedKey = day.key)}
                    >
                        {day.day}
                    </button>
                {/each}
            </div>

            <p class="range-hint">{hint}</p>
        </div>
    </div>
{/if}

<style>
    .range-trigger {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        min-height: 2.5rem;
        max-width: 250px;
        box-sizing: border-box;
        padding: 0 0.8rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 10px;
        background: var(--theme-surface, #2d2d2d);
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.88rem;
        font-weight: 500;
        text-align: left;
        cursor: pointer;
        transition:
            border-color 0.15s ease,
            background 0.15s ease,
            box-shadow 0.15s ease;
    }

    .range-trigger:hover {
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

    .range-trigger.open {
        border-color: var(--theme-primary, #36b7bd);
        background: color-mix(
            in srgb,
            var(--theme-primary, #36b7bd) 7%,
            var(--theme-surface, #2d2d2d)
        );
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--theme-primary, #36b7bd) 18%, transparent);
    }

    .range-trigger-icon {
        flex: 0 0 auto;
        font-size: 0.82rem;
        line-height: 1;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .range-trigger-label {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .range-chevron {
        flex: 0 0 auto;
        display: flex;
        width: 0.85rem;
        height: 0.85rem;
        color: var(--theme-textSecondary, #b3b3b3);
        transition: transform 0.15s ease;
    }

    .range-trigger.open .range-chevron {
        transform: rotate(180deg);
    }

    .range-chevron svg {
        width: 100%;
        height: 100%;
    }

    .range-menu {
        position: fixed;
        z-index: 1200;
        display: flex;
        gap: 0.65rem;
        width: max-content;
        max-width: calc(100vw - 16px);
        max-height: calc(100vh - 16px);
        box-sizing: border-box;
        padding: 0.5rem;
        border: 1px solid var(--theme-border, #404040);
        border-radius: 12px;
        background: color-mix(in srgb, var(--theme-surface, #2d2d2d) 96%, transparent);
        box-shadow:
            0 14px 30px color-mix(in srgb, var(--theme-shadow, rgba(0, 0, 0, 0.45)) 62%, transparent),
            0 3px 8px color-mix(in srgb, var(--theme-shadow, rgba(0, 0, 0, 0.45)) 38%, transparent);
        -webkit-backdrop-filter: blur(12px);
        backdrop-filter: blur(12px);
        animation: range-pop 0.16s cubic-bezier(0.16, 1, 0.3, 1);
        transform-origin: top left;
    }

    .range-menu.drop-up {
        transform-origin: bottom left;
        animation-name: range-pop-up;
    }

    @keyframes range-pop {
        from {
            opacity: 0;
            transform: translateY(-5px) scale(0.98);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }

    @keyframes range-pop-up {
        from {
            opacity: 0;
            transform: translateY(5px) scale(0.98);
        }
        to {
            opacity: 1;
            transform: none;
        }
    }

    .range-presets {
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
        min-width: 138px;
        padding-right: 0.65rem;
        border-right: 1px solid color-mix(in srgb, var(--theme-border, #404040) 70%, transparent);
    }

    .range-preset {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding: 0.42rem 0.5rem;
        border: none;
        border-radius: 8px;
        background: transparent;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.82rem;
        text-align: left;
        white-space: nowrap;
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
    }

    .range-preset:hover {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 9%, transparent);
    }

    .range-preset.active {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 13%, transparent);
        color: var(--theme-primary, #36b7bd);
        font-weight: 600;
    }

    .range-preset:focus-visible {
        outline: 2px solid var(--theme-primary, #36b7bd);
        outline-offset: -2px;
    }

    .range-check {
        display: flex;
        width: 0.9rem;
        height: 0.9rem;
        flex: 0 0 auto;
    }

    .range-check svg {
        width: 100%;
        height: 100%;
    }

    .range-calendar {
        width: 238px;
        padding: 0.1rem 0.15rem;
    }

    .range-cal-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.35rem;
        margin-bottom: 0.35rem;
    }

    .range-month {
        font-size: 0.82rem;
        font-weight: 600;
        color: var(--theme-text, #f6f6f6);
        letter-spacing: -0.01em;
    }

    .range-nav {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 1.6rem;
        height: 1.6rem;
        padding: 0;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: var(--theme-textSecondary, #b3b3b3);
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
    }

    .range-nav svg {
        width: 0.85rem;
        height: 0.85rem;
    }

    .range-nav:hover:not(:disabled) {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 10%, transparent);
        color: var(--theme-text, #f6f6f6);
    }

    .range-nav:disabled {
        opacity: 0.3;
        cursor: default;
    }

    .range-nav:focus-visible {
        outline: 2px solid var(--theme-primary, #36b7bd);
        outline-offset: -2px;
    }

    .range-weekdays,
    .range-days {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
    }

    .range-weekdays {
        margin-bottom: 0.15rem;
    }

    .range-weekdays span {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 1.4rem;
        font-size: 0.65rem;
        font-weight: 600;
        color: var(--theme-textSecondary, #b3b3b3);
    }

    .range-day {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        width: 100%;
        height: 1.85rem;
        padding: 0;
        border: none;
        border-radius: 0;
        background: transparent;
        color: var(--theme-text, #f6f6f6);
        font: inherit;
        font-size: 0.76rem;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        transition: background 0.1s ease, color 0.1s ease;
    }

    .range-day.outside {
        color: var(--theme-textSecondary, #b3b3b3);
        opacity: 0.45;
    }

    .range-day.in-range {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 13%, transparent);
    }

    .range-day.range-start,
    .range-day.range-end {
        background: var(--theme-primary, #36b7bd);
        color: #fff;
    }

    .range-day.range-start {
        border-top-left-radius: 8px;
        border-bottom-left-radius: 8px;
    }

    .range-day.range-end {
        border-top-right-radius: 8px;
        border-bottom-right-radius: 8px;
    }

    .range-day.range-start.range-end {
        border-radius: 8px;
    }

    .range-day.today:not(.range-start):not(.range-end) {
        box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--theme-primary, #36b7bd) 70%, transparent);
        border-radius: 8px;
    }

    .range-day:hover:not(:disabled):not(.range-start):not(.range-end) {
        background: color-mix(in srgb, var(--theme-primary, #36b7bd) 22%, transparent);
        border-radius: 8px;
    }

    .range-day:focus-visible {
        z-index: 1;
        outline: 2px solid var(--theme-primary, #36b7bd);
        outline-offset: -2px;
        border-radius: 8px;
    }

    .range-day:disabled {
        opacity: 0.22;
        cursor: default;
    }

    .range-hint {
        margin: 0.45rem 0 0;
        padding-top: 0.4rem;
        border-top: 1px solid color-mix(in srgb, var(--theme-border, #404040) 60%, transparent);
        color: var(--theme-textSecondary, #b3b3b3);
        font-size: 0.7rem;
        text-align: center;
    }

    @media (max-width: 560px) {
        .range-menu {
            flex-direction: column;
            width: min(92vw, 360px);
        }

        .range-presets {
            flex-direction: row;
            flex-wrap: wrap;
            gap: 0.15rem;
            min-width: 0;
            padding-right: 0;
            padding-bottom: 0.45rem;
            border-right: none;
            border-bottom: 1px solid
                color-mix(in srgb, var(--theme-border, #404040) 70%, transparent);
        }

        .range-preset {
            flex: 1 1 auto;
            justify-content: center;
            padding: 0.38rem 0.45rem;
        }

        .range-check {
            display: none;
        }

        .range-calendar {
            width: 100%;
        }
    }
</style>
