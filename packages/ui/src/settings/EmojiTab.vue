<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui";
import { reportError } from "@tumult/core/errors";
import type { GlobalImagePackView, ImagePackDraft } from "@tumult/core";

import EmojiPicker from "../emoji/EmojiPicker.vue";
import PackEditor from "../emoji/PackEditor.vue";
import type { QuickReactionMode } from "../emoji/preferences.ts";
import { quickReactionSetting, setQuickReactionSetting } from "../emoji/quickReactions.ts";
import type { EmojiSuggestion } from "../emoji/shortcode.ts";
import SegmentedChoice from "./SegmentedChoice.vue";
import { cloneDraft, imageErrors, sameDraft } from "../emoji/packEditor.ts";
import Icon from "../icons/Icon.vue";
import { useSubscribable } from "../subscribable.ts";
import type { SettingsTabProps } from "./tabs.ts";

// Two kinds of pack follow this account into every room:
//
// - Its PERSONAL pack (`m.image_pack` account data), edited right here. Only
//   the user can use it; others see an emote once it is sent.
// - Room packs it enabled everywhere (below).
//
// The packs this account carries into every room (`m.image_pack.rooms`). A
// pack lives in its room, so it is turned ON from that room's settings
// (Emoji → Use everywhere); this page only lists and removes. Removing never
// touches the pack itself, only this account's list.
const props = defineProps<SettingsTabProps>();

// The quick-reaction bar (message context menu + the reaction popover's quick
// row). A device preference, like the recents it can follow.
const quick = quickReactionSetting();
const quickModeOptions = [
    { value: "recent", label: "Most recent" },
    { value: "custom", label: "Custom" },
];
/** Which custom slot's picker is open, or null. */
const slotOpen = ref<number | null>(null);

function setQuickMode(mode: string): void {
    setQuickReactionSetting({ ...quick.value, mode: mode as QuickReactionMode });
}

function pickSlot(index: number, suggestion: EmojiSuggestion): void {
    // The bar is the same in every room, so only Unicode fits a slot.
    if (suggestion.kind !== "unicode") return;
    const custom = [...quick.value.custom];
    custom[index] = suggestion.unicode;
    setQuickReactionSetting({ ...quick.value, custom });
    slotOpen.value = null;
}

const packs = useSubscribable(props.client.globalImagePacks());

const EMPTY: ImagePackDraft = { displayName: "", avatarUrl: null, usage: [], images: [] };
const personal = useSubscribable(props.client.personalImagePack());
const draft = ref<ImagePackDraft>(cloneDraft(personal.value ?? EMPTY));
const uploading = ref(0);
const saving = ref(false);
const personalError = ref<string | null>(null);
const dirty = computed(() => !sameDraft(draft.value, personal.value ?? EMPTY));
const canSave = computed(
    () => dirty.value && !saving.value && uploading.value === 0 && imageErrors(draft.value.images).size === 0,
);

// A save landing (ours, or another device's) while nothing is edited: follow it.
// "Unedited" is judged against the PREVIOUS saved value: against the new one,
// any outside change would look like a local edit.
watch(personal, (saved, previous) => {
    if (saving.value || !sameDraft(draft.value, previous ?? EMPTY)) return;
    draft.value = cloneDraft(saved ?? EMPTY);
});

async function savePersonal(): Promise<void> {
    if (!canSave.value) return;
    saving.value = true;
    personalError.value = null;
    const next = cloneDraft(draft.value);
    try {
        // An emptied pack is removed, not kept as a nameless shell.
        const empty = next.images.length === 0 && !next.displayName.trim();
        // The draft stays as typed: the feed catches up when the server echoes
        // the write, and that is what clears "dirty" (resetting from the feed
        // here would show the OLD pack until then).
        await props.client.savePersonalImagePack(empty ? null : next);
    } catch (cause) {
        personalError.value = reportError(cause, "Couldn't save your emoji");
    } finally {
        saving.value = false;
    }
}

function discardPersonal(): void {
    personalError.value = null;
    draft.value = cloneDraft(personal.value ?? EMPTY);
}
const busy = ref<string | null>(null);
const error = ref<string | null>(null);

function keyOf(pack: GlobalImagePackView): string {
    return `${pack.roomId}\u0000${pack.stateKey}`;
}

function title(pack: GlobalImagePackView): string {
    return pack.displayName || pack.roomName || "Untitled pack";
}

async function remove(pack: GlobalImagePackView): Promise<void> {
    busy.value = keyOf(pack);
    error.value = null;
    try {
        await props.client.setImagePackEverywhere(pack.roomId, pack.stateKey, false);
    } catch (cause) {
        error.value = reportError(cause, `Couldn't remove ${title(pack)}`);
    } finally {
        busy.value = null;
    }
}
</script>

<template>
    <section class="tumult-settings-section" data-testid="quick-reactions">
        <h3 class="tumult-settings-heading">Quick reactions</h3>
        <p class="tumult-settings-note">
            The four reactions a message's right-click menu offers in one click. The button after them opens the full
            picker.
        </p>
        <SegmentedChoice
            name="tumult-quick-reactions"
            label="Quick reactions"
            :options="quickModeOptions"
            :model-value="quick.mode"
            @update:model-value="setQuickMode"
        />
        <p v-if="quick.mode === 'recent'" class="tumult-settings-note">
            Your four most recently used emoji, filled out with 👍 ❤️ 😂 🎉 until you have used four.
        </p>
        <div v-else class="tumult-quick-slots" role="group" aria-label="Custom quick reactions">
            <PopoverRoot
                v-for="(emoji, index) in quick.custom"
                :key="index"
                :open="slotOpen === index"
                @update:open="(open) => (slotOpen = open ? index : null)"
            >
                <PopoverTrigger as-child>
                    <button
                        type="button"
                        class="tumult-quick-slot"
                        :data-testid="`quick-slot-${index}`"
                        :aria-label="`Quick reaction ${index + 1}: ${emoji}. Change`"
                        :title="`Change quick reaction ${index + 1}`"
                    >
                        {{ emoji }}
                    </button>
                </PopoverTrigger>
                <PopoverPortal>
                    <PopoverContent class="tumult-emoji-popover" side="bottom" align="start" :side-offset="8" :collision-padding="8">
                        <EmojiPicker mode="composer" @pick="(pick) => pickSlot(index, pick)" />
                    </PopoverContent>
                </PopoverPortal>
            </PopoverRoot>
        </div>
    </section>

    <section class="tumult-settings-section" data-testid="personal-pack">
        <h3 class="tumult-settings-heading">Your emoji</h3>
        <p class="tumult-settings-note">
            Your own pack, usable in every room. Only you can use these; everyone else sees them in the messages you
            send.
        </p>
        <div class="tumult-emoji-personal">
            <PackEditor
                v-model:uploading="uploading"
                :client="props.client"
                v-model:draft="draft"
                :can-edit="true"
                name-placeholder="Your emoji"
                @error="personalError = $event"
            />
        </div>
        <p v-if="personalError" class="tumult-dialog-error" role="alert">{{ personalError }}</p>
        <div v-if="dirty" class="tumult-emoji-actions">
            <button type="button" class="tumult-dialog-button" :disabled="saving" @click="discardPersonal">Discard</button>
            <button
                type="button"
                class="tumult-dialog-button tumult-dialog-primary"
                :disabled="!canSave"
                @click="savePersonal"
            >
                {{ saving ? "Saving…" : "Save changes" }}
            </button>
        </div>
    </section>

    <section class="tumult-settings-section">
        <h3 class="tumult-settings-heading">Packs you use everywhere</h3>
        <p class="tumult-settings-note">
            Custom emoji packs belong to a room or space. Members can use them there; to use one in every room, open
            that room's settings, choose Manage emoji, and turn on “Use everywhere”.
        </p>
        <ul v-if="packs.length > 0" class="tumult-emoji-packs">
            <li v-for="pack in packs" :key="keyOf(pack)" class="tumult-emoji-pack" :data-testid="`global-pack-${pack.stateKey}`">
                <span class="tumult-emoji-pack-text">
                    <span class="tumult-emoji-pack-name">{{ title(pack) }}</span>
                    <span class="tumult-settings-note">
                        <template v-if="pack.imageCount === null">
                            Not available — you may have left {{ pack.roomName ?? "its room" }}.
                        </template>
                        <template v-else>
                            {{ pack.imageCount }} {{ pack.imageCount === 1 ? "image" : "images" }}
                            <template v-if="pack.roomName && pack.roomName !== title(pack)"> · from {{ pack.roomName }}</template>
                        </template>
                    </span>
                </span>
                <button
                    type="button"
                    class="tumult-dialog-button"
                    :disabled="busy === keyOf(pack)"
                    :aria-label="`Stop using ${title(pack)} everywhere`"
                    @click="remove(pack)"
                >
                    <Icon name="close" /> Remove
                </button>
            </li>
        </ul>
        <p v-else class="tumult-settings-note">You don't use any packs everywhere yet.</p>
        <p v-if="error" class="tumult-dialog-error" role="alert">{{ error }}</p>
    </section>
</template>

<style scoped>
.tumult-quick-slots {
    display: flex;
    gap: var(--space-2);
}
.tumult-quick-slot {
    display: grid;
    place-items: center;
    width: var(--emoji-picker-cell-size);
    height: var(--emoji-picker-cell-size);
    padding: 0;
    font-family: var(--font-emoji);
    font-size: var(--emoji-picker-glyph-size);
    line-height: var(--leading-none);
    background: var(--surface-inset);
    border: var(--border-width) solid var(--border-default);
    border-radius: var(--radius-md);
    cursor: pointer;
}
.tumult-quick-slot:hover {
    border-color: var(--accent);
}
.tumult-quick-slot:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-emoji-personal {
    display: flex;
    min-height: var(--emoji-personal-pack-min-height);
}
.tumult-emoji-actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
}
.tumult-emoji-packs {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
}
.tumult-emoji-pack {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    background: var(--surface-inset);
    border-radius: var(--radius-md);
}
.tumult-emoji-pack-text {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
}
.tumult-emoji-pack-text .tumult-settings-note {
    margin: 0;
}
.tumult-emoji-pack-name {
    font-weight: var(--weight-semibold);
}
.tumult-emoji-pack .tumult-dialog-button {
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
}
</style>
