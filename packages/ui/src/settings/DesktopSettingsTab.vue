<script setup lang="ts">
import { reportError } from "@tumult/core/errors";
import { computed, inject, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";

import { DesktopSettingsKey, type DesktopSettings } from "../desktop/bridge.ts";
import type { SettingsTabProps } from "./tabs.ts";

defineProps<SettingsTabProps>();
const desktop = inject(DesktopSettingsKey, null);

const snapshot = shallowRef<DesktopSettings>(
    desktop?.snapshot() ?? {
        closeToTray: false,
        startOnLogin: false,
        startMinimized: false,
        notificationsEnabled: true,
        notifyMentionsOnly: false,
        notifyShowPreview: true,
        notifySuppressWhenFocused: true,
        notifySuppressActiveRoom: true,
    },
);
const localError = ref<string | null>(null);
const busy = ref(false);

let unsubscribe: (() => void) | null = null;
onMounted(() => {
    unsubscribe = desktop?.onUpdate((next) => {
        snapshot.value = next;
    }) ?? null;
});
onBeforeUnmount(() => unsubscribe?.());

const available = computed(() => desktop !== null);

async function set(patch: Partial<DesktopSettings>): Promise<void> {
    if (!desktop || busy.value) return;
    localError.value = null;
    busy.value = true;
    try {
        snapshot.value = await desktop.set(patch);
    } catch (cause) {
        localError.value = reportError(cause, "Couldn't save desktop settings");
    } finally {
        busy.value = false;
    }
}
</script>

<template>
    <section class="tumult-settings-section">
        <h3 class="tumult-settings-heading">System</h3>
        <p class="tumult-settings-note">
            These options control how the desktop app behaves on your device.
        </p>

        <p v-if="!available" class="tumult-settings-note" role="status">
            Desktop settings are available in the Tumult desktop app.
        </p>

        <template v-else>
            <label class="tumult-desktop-setting">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Close to tray</span>
                    <span class="tumult-settings-note">Keep Tumult running in the system tray when the window is closed.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-close-to-tray"
                    :checked="snapshot.closeToTray"
                    :disabled="busy"
                    @change="set({ closeToTray: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Start on login</span>
                    <span class="tumult-settings-note">Open Tumult automatically when you sign in to your computer.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-start-on-login"
                    :checked="snapshot.startOnLogin"
                    :disabled="busy"
                    @change="set({ startOnLogin: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting" :data-disabled="!snapshot.startOnLogin || undefined">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Start minimized</span>
                    <span class="tumult-settings-note">Start in the background without opening the window.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-start-minimized"
                    :checked="snapshot.startMinimized"
                    :disabled="busy || !snapshot.startOnLogin"
                    @change="set({ startMinimized: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <h3 class="tumult-settings-heading tumult-desktop-subheading">Notifications</h3>

            <label class="tumult-desktop-setting">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Enable notifications</span>
                    <span class="tumult-settings-note">Show desktop notifications for new messages.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-notifications-enabled"
                    :checked="snapshot.notificationsEnabled"
                    :disabled="busy"
                    @change="set({ notificationsEnabled: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting" :data-disabled="!snapshot.notificationsEnabled || undefined">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Mentions and highlights only</span>
                    <span class="tumult-settings-note">Only notify when you are mentioned or a highlight rule matches.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-notify-mentions-only"
                    :checked="snapshot.notifyMentionsOnly"
                    :disabled="busy || !snapshot.notificationsEnabled"
                    @change="set({ notifyMentionsOnly: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting" :data-disabled="!snapshot.notificationsEnabled || undefined">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Show message preview</span>
                    <span class="tumult-settings-note">Include the message text in the notification.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-notify-preview"
                    :checked="snapshot.notifyShowPreview"
                    :disabled="busy || !snapshot.notificationsEnabled"
                    @change="set({ notifyShowPreview: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting" :data-disabled="!snapshot.notificationsEnabled || undefined">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Mute while focused</span>
                    <span class="tumult-settings-note">Don't notify while the Tumult window is focused.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-notify-suppress-focused"
                    :checked="snapshot.notifySuppressWhenFocused"
                    :disabled="busy || !snapshot.notificationsEnabled"
                    @change="set({ notifySuppressWhenFocused: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <label class="tumult-desktop-setting" :data-disabled="!snapshot.notificationsEnabled || undefined">
                <span class="tumult-desktop-setting-text">
                    <span class="tumult-desktop-setting-title">Mute active room</span>
                    <span class="tumult-settings-note">Don't notify for the room you're currently viewing.</span>
                </span>
                <input
                    type="checkbox"
                    class="tumult-desktop-toggle"
                    data-testid="desktop-notify-suppress-active-room"
                    :checked="snapshot.notifySuppressActiveRoom"
                    :disabled="busy || !snapshot.notificationsEnabled"
                    @change="set({ notifySuppressActiveRoom: ($event.target as HTMLInputElement).checked })"
                >
            </label>

            <p v-if="localError" class="tumult-desktop-error" role="alert">{{ localError }}</p>
        </template>
    </section>
</template>

<style scoped>
.tumult-desktop-setting {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
    padding: var(--space-3) 0;
    border-bottom: var(--border-width) solid var(--border-default);
    cursor: pointer;
}
.tumult-desktop-setting[data-disabled] {
    opacity: 0.6;
}
.tumult-desktop-setting-text {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    min-width: 0;
}
.tumult-desktop-setting-title {
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
}
.tumult-desktop-toggle {
    flex: 0 0 auto;
    margin-top: var(--space-1);
    accent-color: var(--accent);
}
.tumult-desktop-error {
    margin: var(--space-3) 0 0;
    color: var(--danger);
    font-size: var(--text-sm);
}
.tumult-desktop-subheading {
    margin-top: var(--space-4);
}
</style>
