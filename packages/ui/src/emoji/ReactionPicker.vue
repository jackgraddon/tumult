<script setup lang="ts">
import type { ImagePackView } from "@tumult/core";

import EmojiPicker from "./EmojiPicker.vue";
import { quickReactions, refreshQuickReactions } from "./quickReactions.ts";
import type { EmojiSuggestion } from "./shortcode.ts";

/**
 * What a reaction popover shows: the full picker (search, recents, the room's
 * custom packs, every Unicode group) and the quick reactions as one row.
 *
 * The quick row always sits on the edge NEAREST the button that opened it:
 * last in the DOM (bottom) for a popover above its trigger, moved first by
 * CSS when the popover lands below. Reka writes the side it actually used,
 * after collision flipping, as `data-side`, so a flipped popover follows too.
 *
 * The quick row is the user's quick-reaction bar (Settings → Emoji), the same
 * four the message context menu offers; re-read each time the popover mounts.
 *
 * A custom emote reacts with its `mxc://` URI as the key and its shortcode as
 * the label (MSC4027) — what Element, Cinny and Beeper send and render.
 */
const props = defineProps<{
    packs: readonly ImagePackView[];
}>();

const emit = defineEmits<{
    /** `key` is a unicode emoji or an `mxc://` URI; `shortcode` only for the latter. */
    pick: [key: string, shortcode: string | undefined];
}>();

const quick = quickReactions();
refreshQuickReactions();

function onPick(suggestion: EmojiSuggestion): void {
    if (suggestion.kind === "custom") emit("pick", suggestion.url, suggestion.shortcode);
    else emit("pick", suggestion.unicode, undefined);
}
</script>

<template>
    <div class="tumult-reaction-picker">
        <EmojiPicker :packs="props.packs" mode="reaction" @pick="onPick" />
        <div class="tumult-reaction-quick" role="group" aria-label="Quick reactions">
            <button
                v-for="emoji in quick"
                :key="emoji"
                type="button"
                class="tumult-reaction-quick-pick"
                :aria-label="`React with ${emoji}`"
                @click="emit('pick', emoji, undefined)"
            >
                {{ emoji }}
            </button>
        </div>
    </div>
</template>

<style scoped>
.tumult-reaction-picker {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
}
/* Below its trigger: the quick row moves to the top, next to the button. */
[data-side="bottom"] .tumult-reaction-quick {
    order: -1;
}
.tumult-reaction-quick {
    display: flex;
    justify-content: space-between;
    padding: var(--space-1);
    background: var(--popover-bg);
    border: var(--border-width) solid var(--popover-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--popover-shadow);
}
.tumult-reaction-quick-pick {
    display: grid;
    place-items: center;
    width: var(--emoji-picker-cell-size);
    height: var(--emoji-picker-cell-size);
    padding: 0;
    font-family: var(--font-emoji);
    font-size: var(--emoji-picker-glyph-size);
    line-height: var(--leading-none);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
}
.tumult-reaction-quick-pick:hover {
    background: var(--state-hover);
}
.tumult-reaction-quick-pick:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
</style>
