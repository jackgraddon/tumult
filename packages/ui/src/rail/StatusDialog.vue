<script setup lang="ts">
import { reportError } from "@tumult/core/errors";
import { inject, ref, watch } from "vue";
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
import type { ChatClient, OwnPresenceState } from "@tumult/core";

import EmojiPicker from "../emoji/EmojiPicker.vue";
import type { EmojiSuggestion } from "../emoji/shortcode.ts";
import Icon from "../icons/Icon.vue";
import RoomDialog from "../rooms/RoomDialog.vue";
import { ActivityControllerKey } from "../activity/controller.ts";
import { CLEAR_AFTER_OPTIONS, expiryFor, type ClearAfter } from "../activity/statusExpiry.ts";
import { useSubscribable } from "../subscribable.ts";

const props = defineProps<{
    client: ChatClient;
    open: boolean;
}>();

const emit = defineEmits<{
    close: [];
}>();

const ownPresence = useSubscribable(props.client.ownPresence);
const doNotDisturb = useSubscribable(props.client.doNotDisturb);

const activity = inject(ActivityControllerKey, null);
const clearAfter = ref<ClearAfter>("never");
const emojiOpen = ref(false);

/** A status line is plain text, so only Unicode emoji can go in it (no custom emotes). */
function pickEmoji(suggestion: EmojiSuggestion): void {
    if (suggestion.kind !== "unicode") return;
    message.value = `${message.value}${suggestion.unicode}`;
    emojiOpen.value = false;
}
const presence = ref<OwnPresenceState>("online");
const message = ref("");
const busy = ref(false);
const error = ref("");

// The dialog's slot content unmounts on close, but this component's refs
// survive — so seed from the live feed on every open. A first open before the
// server has answered seeds an empty message, which clears nothing by itself.
watch(
    () => props.open,
    (isOpen) => {
        if (!isOpen) return;
        presence.value = ownPresence.value?.presence ?? "online";
        message.value = ownPresence.value?.statusMessage ?? "";
        clearAfter.value = "never";
        busy.value = false;
        error.value = "";
    },
);

function submit(): void {
    if (busy.value) return;
    const text = message.value.trim();
    busy.value = true;
    error.value = "";
    // An empty field clears the status: the contract reads a missing
    // status message as "none", so we omit it rather than sending "".
    props.client
        .setOwnPresence(presence.value, text === "" ? undefined : text)
        .then(() => {
            activity?.setStatusExpiry(text, text === "" ? null : expiryFor(clearAfter.value));
            emit("close");
        })
        .catch((cause: unknown) => {
            error.value = reportError(cause, "Couldn't update your status");
        })
        .finally(() => {
            busy.value = false;
        });
}
</script>

<template>
    <RoomDialog
        :open="props.open"
        title="Set a status"
        description="Your presence and status message are visible to people who share a room with you."
        submit-label="Save"
        :busy="busy"
        :submit-disabled="ownPresence === null"
        :error="error"
        @close="emit('close')"
        @submit="submit"
    >
        <fieldset class="tumult-dialog-group">
            <legend class="tumult-dialog-label">Presence</legend>
            <label class="tumult-dialog-radio">
                <input v-model="presence" type="radio" name="tumult-status-presence" value="online" />
                Online
            </label>
            <label class="tumult-dialog-radio">
                <input v-model="presence" type="radio" name="tumult-status-presence" value="unavailable" />
                Away
            </label>
            <label class="tumult-dialog-radio">
                <input v-model="presence" type="radio" name="tumult-status-presence" value="offline" />
                Invisible
                <span class="tumult-dialog-hint">Others see you as offline while you use the app.</span>
            </label>
        </fieldset>
        <div class="tumult-dialog-field">
            <label class="tumult-dialog-label" for="tumult-status-message">Status message</label>
            <div class="tumult-status-message-row">
                <input
                    id="tumult-status-message"
                    v-model="message"
                    class="tumult-dialog-input"
                    type="text"
                    autocomplete="off"
                    placeholder="What are you up to?"
                />
                <PopoverRoot v-model:open="emojiOpen">
                    <PopoverTrigger as-child>
                        <button type="button" class="tumult-dialog-button" title="Add emoji" aria-label="Add emoji">
                            <Icon name="emoticon-plus-outline" />
                        </button>
                    </PopoverTrigger>
                    <PopoverPortal>
                        <PopoverContent class="tumult-emoji-popover" side="bottom" align="end" :side-offset="8">
                            <EmojiPicker mode="composer" @pick="pickEmoji" />
                        </PopoverContent>
                    </PopoverPortal>
                </PopoverRoot>
            </div>
            <p class="tumult-dialog-hint">Leave empty to clear your status.</p>
        </div>
        <p v-if="ownPresence === null" class="tumult-dialog-hint">
            Waiting for your presence from the server. If it never arrives, presence may be turned off on this
            homeserver, and a status cannot be saved.
        </p>
        <label class="tumult-dialog-radio">
            <input
                type="checkbox"
                :checked="doNotDisturb"
                @change="props.client.setDoNotDisturb(($event.target as HTMLInputElement).checked)"
            />
            Do Not Disturb
            <span class="tumult-dialog-hint">Silences desktop notifications on this device.</span>
        </label>
        <div class="tumult-dialog-field">
            <label class="tumult-dialog-label" for="tumult-status-clear-after">Clear after</label>
            <select id="tumult-status-clear-after" v-model="clearAfter" class="tumult-dialog-input">
                <option v-for="option in CLEAR_AFTER_OPTIONS" :key="option.id" :value="option.id">
                    {{ option.label }}
                </option>
            </select>
        </div>
    </RoomDialog>
</template>

<style scoped>
.tumult-status-message-row {
    display: flex;
    gap: var(--space-2);
    align-items: center;
}
.tumult-status-message-row .tumult-dialog-input {
    flex: 1;
}
</style>
