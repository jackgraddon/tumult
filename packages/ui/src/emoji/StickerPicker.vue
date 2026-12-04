<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { ImageEmoteView, ImagePackView } from "@tumult/core";

import EmoteImage from "./EmoteImage.vue";

/**
 * Pick a sticker to send: one section per sticker pack, filtered by search.
 * Panel only — the composer owns the popover. A pick SENDS (as Discord and
 * Slack do), so there is no preview step to confirm.
 */
const props = defineProps<{
    packs: readonly ImagePackView[];
}>();

const emit = defineEmits<{
    pick: [sticker: ImageEmoteView];
}>();

const search = ref("");
const searchEl = ref<HTMLInputElement | null>(null);
onMounted(() => searchEl.value?.focus());

const query = computed(() => search.value.trim().toLowerCase().replace(/^:|:$/g, ""));

/** Packs with only the stickers that match, empty packs dropped. */
const sections = computed(() =>
    props.packs
        .map((pack, index) => ({
            key: `${index}`,
            name: pack.displayName,
            stickers: pack.emotes.filter(
                (sticker) =>
                    !query.value ||
                    sticker.shortcode.toLowerCase().includes(query.value) ||
                    sticker.body.toLowerCase().includes(query.value),
            ),
        }))
        .filter((section) => section.stickers.length > 0),
);
</script>

<template>
    <div class="tumult-sticker-picker" role="dialog" aria-label="Stickers">
        <input
            ref="searchEl"
            v-model="search"
            class="tumult-sticker-search"
            type="search"
            placeholder="Search stickers"
            aria-label="Search stickers"
        />
        <div class="tumult-sticker-scroll">
            <section v-for="section in sections" :key="section.key" class="tumult-sticker-section">
                <h4 class="tumult-sticker-title">{{ section.name }}</h4>
                <ul class="tumult-sticker-grid">
                    <li v-for="sticker in section.stickers" :key="sticker.url + sticker.shortcode">
                        <button
                            type="button"
                            class="tumult-sticker-cell"
                            :title="`:${sticker.shortcode}:`"
                            :aria-label="`Send sticker ${sticker.body || sticker.shortcode}`"
                            @click="emit('pick', sticker)"
                        >
                            <EmoteImage :url="sticker.url" :alt="sticker.body" :shortcode="sticker.shortcode" :size="256" />
                        </button>
                    </li>
                </ul>
            </section>
            <p v-if="sections.length === 0" class="tumult-sticker-empty">
                <template v-if="query">No stickers match “{{ search.trim() }}”.</template>
                <template v-else>
                    No stickers here yet. Images in an emoji pack work as stickers too: add a pack in this room's
                    settings, or your own under Settings → Emoji.
                </template>
            </p>
        </div>
    </div>
</template>

<style scoped>
.tumult-sticker-picker {
    display: flex;
    flex-direction: column;
    width: var(--emoji-picker-width);
    height: var(--emoji-picker-height);
    overflow: hidden;
    background: var(--popover-bg);
    border: var(--border-width) solid var(--popover-border);
    border-radius: var(--radius-lg);
    box-shadow: var(--popover-shadow);
}
.tumult-sticker-search {
    margin: var(--space-2);
    padding: var(--space-1-5) var(--space-2);
    color: var(--input-text);
    font: inherit;
    font-size: var(--text-sm);
    background: var(--input-bg);
    border: var(--border-width) solid var(--input-border);
    border-radius: var(--radius-md);
}
.tumult-sticker-search:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-sticker-scroll {
    flex: 1;
    min-height: 0;
    padding: 0 var(--space-2) var(--space-2);
    overflow-y: auto;
}
.tumult-sticker-section + .tumult-sticker-section {
    margin-top: var(--space-2);
}
.tumult-sticker-title {
    margin: 0 0 var(--space-1);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: var(--tracking-wide);
    text-transform: uppercase;
}
.tumult-sticker-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--sticker-picker-cell-size), 1fr));
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    list-style: none;
}
.tumult-sticker-cell {
    --emoji-inline-size: calc(var(--sticker-picker-cell-size) - var(--space-3));
    display: grid;
    place-items: center;
    width: 100%;
    aspect-ratio: 1;
    padding: 0;
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
}
.tumult-sticker-cell:hover {
    background: var(--state-hover);
}
.tumult-sticker-cell:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-sticker-empty {
    margin: var(--space-3) var(--space-1);
    color: var(--text-muted);
    font-size: var(--text-sm);
}
</style>
