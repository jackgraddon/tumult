<script setup lang="ts">
import { useSubscribable } from "../subscribable.ts";
import type { SettingsTabProps } from "./tabs.ts";

// Do Not Disturb silences notifications and tells other Tumult users you would
// rather not be reached. With sync on it follows your account on every device;
// with it off, this device keeps its own switch.
const props = defineProps<SettingsTabProps>();

const doNotDisturb = useSubscribable(props.client.doNotDisturb);
const sync = useSubscribable(props.client.doNotDisturbSync);
const notifications = useSubscribable(props.client.notifications);
</script>

<template>
    <section class="tumult-settings-section">
        <h3 class="tumult-settings-heading">System notifications</h3>
        <p v-if="!notifications.supported" class="tumult-settings-note">
            This platform cannot show notifications.
        </p>
        <p v-else-if="notifications.permission === 'granted'" class="tumult-settings-note">
            Notifications are allowed. They appear when a message arrives while Tumult is in the background.
        </p>
        <template v-else>
            <p class="tumult-settings-note">
                {{
                    notifications.permission === "denied"
                        ? "Notifications are blocked. Allow them for Tumult in your system settings, then reopen the app."
                        : "Allow Tumult to show a notification when a message arrives while the app is in the background."
                }}
            </p>
            <button
                v-if="notifications.permission !== 'denied'"
                type="button"
                class="tumult-dialog-button tumult-dialog-primary"
                data-testid="notifications-enable"
                @click="props.client.requestNotificationPermission()"
            >
                Enable notifications
            </button>
        </template>
    </section>

    <section class="tumult-settings-section">
        <h3 class="tumult-settings-heading">Do Not Disturb</h3>
        <p class="tumult-settings-note">
            Silences notifications and shows a red dot to other Tumult users. Other clients see you as usual.
        </p>
        <label class="tumult-dialog-check">
            <input
                type="checkbox"
                data-testid="dnd-enabled"
                :checked="doNotDisturb"
                @change="props.client.setDoNotDisturb(($event.target as HTMLInputElement).checked)"
            />
            Do Not Disturb
        </label>
        <label class="tumult-dialog-check">
            <input
                type="checkbox"
                data-testid="dnd-sync"
                :checked="sync"
                @change="props.client.setDoNotDisturbSync(($event.target as HTMLInputElement).checked)"
            />
            Sync Do Not Disturb across my devices
        </label>
        <p class="tumult-settings-note">
            {{
                sync
                    ? "Turning it on or off here changes it on every device signed in to this account."
                    : "This device keeps its own Do Not Disturb setting."
            }}
        </p>
    </section>
</template>
