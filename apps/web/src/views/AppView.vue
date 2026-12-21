<script setup lang="ts">
import { reportError } from "@tumult/core/errors";
import { computed, onMounted, provide, ref, shallowRef } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
    PluginInstallKey,
    ThemeKey,
    TumultShell,
    type PluginRegistry,
    type RoomSelection,
} from "@tumult/ui";
import type { ChatClient } from "@tumult/core";

import { decodeGuildId, decodeRoomId, encodeGuildId, encodeRoomId } from "../routing.ts";
import { setMobileBackHandler, setupMobileDeepLinks } from "../mobile.ts";
import { pluginInstallController } from "../plugins/controller.ts";
import { themeController } from "../theme/controller.ts";

/**
 * The shell installs no plugins by default. The fake-mode browser suite opts
 * into the kept reference plugins with a stored flag so every extension point
 * stays covered; a query parameter is handy for a one-off fake-mode inspection.
 * The real build never reads either — the flag is compiled out with the mode.
 */
function wantsReferencePlugins(): boolean {
    if (import.meta.env.MODE !== "fake") return false;
    try {
        return (
            new URLSearchParams(window.location.search).get("reference-plugins") === "1" ||
            window.localStorage.getItem("tumult.referencePlugins") === "1"
        );
    } catch {
        return false;
    }
}

const route = useRoute();
const router = useRouter();

// The theme seam: the app owns storage and the DOM, the UI renders the editor.
// Provided above the shell, so `TumultShell` registers its Appearance tab only
// when a controller exists.
provide(ThemeKey, themeController);

// The plugin-install seam: the app owns GitHub, IndexedDB and the bundle
// imports; the UI renders the Plugins tab's install UI and the consent dialog.
// The controller's registry is attached after `TumultShell` mounts (below),
// because the registry is shell-owned.
provide(PluginInstallKey, pluginInstallController);

/**
 * The concrete client is a dynamic import on purpose: importing it pulls in
 * matrix-js-sdk (about 1 MB). Holding it in a ref lets this view paint a boot
 * state first, then swap in the real shell once the SDK chunk arrives. The
 * router guard already confirmed a session is *persisted*; rehydrating the
 * client — which does need the SDK — is this view's job now.
 */
const chat = shallowRef<ChatClient | null>(null);
const shell = ref<{
    plugins: PluginRegistry;
    hrefFor: (next: RoomSelection) => string;
    handleBack?: () => boolean;
} | null>(null);
const showMembers = ref(true);
const showRoomList = ref(true);
const startError = ref<string | null>(null);

/** A notification tap, as dispatched by the core tracker. */
type NotificationClick = { roomId: string; eventId?: string };

/** Navigate to the room a notification was tapped for. */
function openNotificationRoom(detail: NotificationClick): void {
    const { roomId, eventId } = detail;
    window.tumultDesktop?.show();
    // Prefer a guild route when we know the room's parent space.
    const room = chat.value?.rooms.get().find((r) => r.id === roomId);
    const guildId = room?.parentSpaceIds[0];
    const push = () => {
        if (eventId) {
            // Give the timeline a chance to mount/switch, then ask it to focus/jump.
            setTimeout(() => {
                window.dispatchEvent(new CustomEvent("tumult:jump-to-event", { detail: { roomId, eventId } }));
            }, 150);
        }
    };
    if (guildId) {
        void router.push({ name: "guild", params: { guildId: encodeGuildId(guildId), roomId: encodeRoomId(roomId) } }).then(push);
    } else {
        void router.push({ name: "dms", params: { roomId: encodeRoomId(roomId) } }).then(push);
    }
}

let pendingNotificationClick: NotificationClick | null = null;

onMounted(async () => {
    // Registered BEFORE `start()`: a cold start from a notification tap delivers
    // the retained native action while the client starts, so a listener added
    // after the await would miss it.
    window.addEventListener("tumult:notification-click", (event: Event) => {
        const detail = (event as CustomEvent<NotificationClick>).detail;
        if (!detail?.roomId) return;
        // The guild route needs the room list, which only exists once the client
        // has started; hold the tap until then.
        if (!chat.value) {
            pendingNotificationClick = detail;
            return;
        }
        openNotificationRoom(detail);
    });

    try {
        const { chat: client } = await import("../chat.ts");
        // Restore before start: `start()` needs a session, and the guard only
        // checked that one is stored, not that it is still loadable.
        if (!(await client.restoreSession())) {
            await router.replace({ name: "login" });
            return;
        }
        chat.value = client;
        await client.start();
    } catch (cause) {
        startError.value = reportError(cause, "Couldn't connect to your homeserver");
    }

    // A tap that arrived while the client was starting (cold start).
    if (pendingNotificationClick) {
        const detail = pendingNotificationClick;
        pendingNotificationClick = null;
        openNotificationRoom(detail);
    }

    // Opt-in only, and dynamically imported so the reference components never
    // enter the normal startup path. See `plugins/reference.ts` for the code.
    if (shell.value && wantsReferencePlugins()) {
        try {
            const { installReferencePlugins } = await import("../plugins/reference.ts");
            installReferencePlugins(shell.value.plugins);
        } catch (cause) {
            console.error("[tumult] Couldn't load the reference plugins:", cause);
        }
    }

    // Third-party installs: hand the controller the shell's registry, then
    // re-hash and load every enabled stored plugin. Failures are reported per
    // plugin (the controller disables a bundle that no longer matches its hash).
    if (shell.value) {
        pluginInstallController.attach(shell.value.plugins);
        const failures = await pluginInstallController.restore();
        for (const failure of failures) {
            console.error("[tumult] plugin restore failed:", failure.error);
        }
    }

    // Desktop badge: report total unread/highlight counts.
    const reportBadge = () => {
        const rooms = chat.value?.rooms.get() ?? [];
        let unreadCount = 0;
        let highlightCount = 0;
        for (const room of rooms) {
            unreadCount += room.unreadCount ?? 0;
            highlightCount += room.highlightCount ?? 0;
        }
        window.tumultDesktop?.setBadge?.({ unreadCount, highlightCount });
    };
    reportBadge();
    chat.value?.rooms.subscribe(() => reportBadge());

    // Apply desktop notification preferences to the core tracker.
    const applyNotificationPrefs = () => {
        const s = window.tumultDesktop?.snapshot?.();
        const sel = selection.value;
        const activeRoomId = sel.roomId ?? null;
        chat.value?.setNotificationPreferences?.({
            enabled: s?.notificationsEnabled ?? true,
            mentionsOnly: s?.notifyMentionsOnly ?? false,
            showPreview: s?.notifyShowPreview ?? true,
            suppressWhenFocused: s?.notifySuppressWhenFocused ?? true,
            suppressActiveRoom: s?.notifySuppressActiveRoom ?? true,
            activeRoomId,
        });
    };
    applyNotificationPrefs();
    window.tumultDesktop?.onUpdate?.(() => applyNotificationPrefs());
    // Update active room for notification suppression when selection changes.
    router.afterEach(() => applyNotificationPrefs());
});

const selection = computed<RoomSelection>(() => {
    if (route.name === "pane") {
        const paneId = typeof route.params["paneId"] === "string" ? route.params["paneId"] : undefined;
        return { view: "pane", paneId };
    }
    if (route.name === "dms") {
        const roomId = typeof route.params["roomId"] === "string" ? decodeRoomId(route.params["roomId"]) : undefined;
        return { view: "dms", roomId };
    }
    const guildId =
        typeof route.params["guildId"] === "string" ? decodeGuildId(route.params["guildId"]) : undefined;
    const roomId =
        typeof route.params["roomId"] === "string" ? decodeRoomId(route.params["roomId"]) : undefined;
    return { view: "guild", guildId, roomId };
});

function onSelect(next: RoomSelection): void {
    if (!shell.value) return;
    void router.push(shell.value.hrefFor(next));
}

async function signOut(): Promise<void> {
    if (!chat.value) return;
    await chat.value.logout();
    await router.replace({ name: "login" });
}

onMounted(() => {
    setupMobileDeepLinks(router);
    setMobileBackHandler(() => shell.value?.handleBack?.() ?? false);
});

</script>

<template>
    <TumultShell
        v-if="chat"
        ref="shell"
        :client="chat"
        :selection="selection"
        :show-members="showMembers"
        :show-room-list="showRoomList"
        @select="onSelect"
        @toggle-members="showMembers = !showMembers"
        @toggle-room-list="showRoomList = !showRoomList"
        @sign-out="signOut"
    />
    <main v-else class="tumult-page" role="status">
        <section class="tumult-page-card">
            <h1 class="tumult-page-title">Tumult</h1>
            <p class="tumult-page-muted">Loading…</p>
        </section>
    </main>
    <p v-if="startError" role="alert" class="tumult-start-error">{{ startError }}</p>
</template>

<style scoped>
.tumult-start-error {
    position: fixed;
    bottom: var(--space-2);
    left: 50%;
    transform: translateX(-50%);
    padding: var(--space-1-5) var(--space-3);
    border-radius: var(--radius-md);
    background: var(--banner-error-bg);
    color: var(--banner-error-text);
    font-size: var(--text-sm);
}
</style>
