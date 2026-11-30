<script>
    import "../app.css";
    import { onMount, onDestroy, untrack } from "svelte";
    import { page } from "$app/stores";
    import { initializeTheme } from "$lib/stores/themes.js";
    import { discordRPC } from "$lib/rpc.js";
    import { discordEnabled } from "$lib/stores/discordSettings.js";
    import { loadSettings } from "$lib/settings.js";
    import { presenceState } from "$lib/stores/presence.svelte.js";
    import { session } from "$lib/stores/session.svelte.js";
    import { recoverDanglingSessions } from '$lib/sessions.js';
    import { recoverDanglingReviewSessions } from "$lib/reviewStats";
    import Session from "$lib/components/Session.svelte";
    import {
        PRESENCE_DEFAULTS,
        PRESENCE_DETAILS,
        PRESENCE_DICTIONARY_TABS,
        PRESENCE_ICONS,
    } from "$lib/defaults/discord.js";

    let { children } = $props();
    let isInitialized = $state(false);

    /**
     * @param {string | null} title
     * @param {number | null} mediaId
     */
    function mediaLabel(title, mediaId) {
        if (title) return title;
        return mediaId != null ? `Media #${mediaId}` : null;
    }

    /** @param {string} details */
    function reviewPresence(details) {
        const parts = [presenceState.reviewMediaTitle, presenceState.reviewProgress].filter(Boolean);
        return {
            details,
            ...(parts.length ? { status: parts.join(" · ") } : {}),
            smallImage: PRESENCE_ICONS.immersionIcon,
        };
    }

    /** @param {string} path */
    function routePresence(path) {
        // An active immersion session outranks every page-specific presence.
        if (session.running) {
            return {
                details: PRESENCE_DETAILS.immersionDetails,
                status: mediaLabel(session.mediaTitle, session.mediaId) ?? undefined,
                smallImage: PRESENCE_ICONS.immersionIcon,
                // Re-anchor the timer so Discord shows this session's elapsed time.
                startTimestamp: Math.floor(Date.now() / 1000) - untrack(() => session.seconds),
            };
        }

        if (path.startsWith("/media")) {
            const title = presenceState.mediaTitle;
            return {
                details: PRESENCE_DETAILS.mediaDetails,
                ...(title ? { status: title } : {}),
                smallImage: PRESENCE_ICONS.immersionIcon,
            };
        }
        if (path.startsWith("/settings")) {
            return {
                details: PRESENCE_DETAILS.settingsDetails,
                smallImage: PRESENCE_ICONS.settingsIcon || PRESENCE_ICONS.smallLogo,
            };
        }
        if (path.startsWith("/dictionary")) {
            const tabLabel = presenceState.dictionaryTab
                ? PRESENCE_DICTIONARY_TABS[presenceState.dictionaryTab]
                : null;
            return {
                details: PRESENCE_DETAILS.dictionaryDetails,
                ...(tabLabel ? { status: tabLabel } : {}),
                smallImage: PRESENCE_ICONS.dictionaryIcon,
            };
        }
        if (path.startsWith("/review/sentence")) {
            return reviewPresence(PRESENCE_DETAILS.reviewDetailsSentences);
        }
        if (path.startsWith("/review/word")) {
            return reviewPresence(PRESENCE_DETAILS.reviewDetailsWords);
        }
        if (path.startsWith("/review")) {
            return {
                details: PRESENCE_DETAILS.reviewDashboardDetails,
            };
        }
        if (path.startsWith("/statistics")) {
            return {
                details: PRESENCE_DETAILS.statsDetails,
                smallImage: PRESENCE_ICONS.statsIcon || PRESENCE_ICONS.smallLogo,
            };
        }
        if (path.startsWith("/lookup")) {
            return {
                details: PRESENCE_DETAILS.lookupDetails,
            };
        }
        if (path.startsWith("/log")) {
            return {
                details: PRESENCE_DETAILS.logDetails,
            };
        }
        return {};
    }

    /** @type {Promise<void> | null} */
    let connectPromise = null;

    async function ensureConnected() {
        if (discordRPC.connected) return;

        if (!connectPromise) {
            connectPromise = discordRPC
                .connect()
                .catch((e) => {
                    console.warn("Discord RPC connect failed:", e);
                })
                .finally(() => {
                    connectPromise = null;
                });
        }

        await connectPromise;
    }

    /** @param {Record<string, any> | null} payload */
    async function sendPresence(payload) {
        if (!payload) return;

        try {
            await ensureConnected();
            if (!discordRPC.connected) return;
            await discordRPC.updatePresence(payload);
        } catch (e) {
            console.warn("Discord presence update failed:", e);
            // `updatePresence` marks the socket stale on failure. Retry once so
            // presence recovers immediately after Discord restarts.
            try {
                await ensureConnected();
                if (discordRPC.connected) await discordRPC.updatePresence(payload);
            } catch (retryError) {
                console.warn("Discord presence retry failed:", retryError);
            }
        }
    }

    // Coalesce rapid updates (e.g. dictionary tab hopping) to the latest
    // payload instead of flooding Discord with out-of-order activity writes.
    /** @type {Record<string, any> | null} */
    let pendingPayload = null;
    let sending = false;

    /** @param {Record<string, any> | null} payload */
    function queuePresence(payload) {
        if (!payload) return;
        pendingPayload = payload;
        if (sending) return;

        sending = true;
        (async () => {
            try {
                while (pendingPayload) {
                    const next = pendingPayload;
                    pendingPayload = null;
                    await sendPresence(next);
                }
            } finally {
                sending = false;
            }
        })();
    }

    onMount(async () => {
        initializeTheme();
        await recoverDanglingSessions();
        await recoverDanglingReviewSessions();

        // 1. Fetch settings and update store
        const settings = await loadSettings();
        discordEnabled.set(settings.discord_rpc_enabled);

        // 2. Mark initialized so the reactive effect takes over
        isInitialized = true;
    });

    onDestroy(() => {
        if (discordRPC.connected) {
            discordRPC.disconnect().catch(console.warn);
        }
    });

    // Single reactive driver for startup, navigation, toggles, and dynamic
    // presence values. Building the payload synchronously keeps every input
    // (route, media title, review progress, dictionary tab, session state)
    // subscribed so this effect re-runs when any of them change.
    $effect(() => {
        if (!isInitialized) return;

        const enabled = $discordEnabled;
        const currentPath = $page.url.pathname;

        if (enabled) {
            const payload = {
                ...PRESENCE_DEFAULTS,
                ...routePresence(currentPath),
                endTimestamp: undefined,
            };
            queuePresence(payload);
        } else if (discordRPC.connected) {
            discordRPC.disconnect().catch(console.warn);
        }
    });
</script>

{@render children()}

<Session />
