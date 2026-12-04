<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import type { ImagePackView } from "@tumult/core";
import { reportError } from "@tumult/core/errors";

import EmoteImage from "./EmoteImage.vue";
import { loadEmojiData, type EmojiData, type EmojiEntry } from "./data.ts";
import { emojiPreferences } from "./preferences.ts";
import {
    customCandidates,
    rankSuggestions,
    tonedUnicode,
    type CustomEmoteCandidate,
    type EmojiSuggestion,
} from "./shortcode.ts";

/**
 * The full emoji picker: search, category tabs, a skin-tone row and the room's
 * custom emotes. Panel only — the caller owns the popover/dialog it lives in,
 * because the composer and the reaction bar anchor it differently.
 *
 * `mode: "reaction"` hides custom emotes on purpose: custom-emoji REACTIONS are
 * MSC4027, which is not stable, so offering one would send a key the server
 * does not understand.
 */
const props = defineProps<{
    /** Custom packs for the room; ignored in reaction mode. */
    packs?: ImagePackView[];
    mode?: "composer" | "reaction";
}>();

const emit = defineEmits<{
    pick: [suggestion: EmojiSuggestion | CustomEmoteCandidate];
}>();

/** One `:wave:` per tone plus the neutral default, keyed by preference value. */
const TONE_SWATCHES = ["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"] as const;

const data = shallowRef<EmojiData | null>(null);
const loadError = ref<string | null>(null);
const search = ref("");
const searchEl = ref<HTMLInputElement | null>(null);
const tone = ref(emojiPreferences.skinTone);

onMounted(() => {
    searchEl.value?.focus();
    loadEmojiData()
        .then((loaded) => {
            data.value = loaded;
            if (!groups.value.some((group) => group.key === active.value)) {
                const first = groups.value[0];
                if (first) active.value = first.key;
            }
        })
        .catch((error: unknown) => {
            loadError.value = reportError(error, "Couldn't load emoji") || "Couldn't load emoji.";
        });
});

const custom = computed<CustomEmoteCandidate[]>(() =>
    props.mode === "reaction" ? [] : customCandidates(props.packs ?? []),
);

const groups = computed(() => data.value?.groups ?? []);
const active = ref("custom");
const selectedIndex = ref(0);

/** Tabs: the room's own emotes first (when it has any), then the categories. */
const tabs = computed(() => {
    const out: { key: string; label: string }[] = [];
    if (custom.value.length > 0) out.push({ key: "custom", label: "Custom" });
    for (const group of groups.value) out.push({ key: group.key, label: group.label });
    return out;
});

const query = computed(() => search.value.trim().toLowerCase());

const results = computed<EmojiSuggestion[]>(() => {
    if (!data.value || query.value.length === 0) return [];
    return rankSuggestions(query.value, data.value, custom.value, 240);
});

const visibleEntries = computed<EmojiEntry[]>(() => {
    if (!data.value || query.value.length > 0 || active.value === "custom") return [];
    const group = groups.value.find((item) => item.key === active.value);
    if (!group) return [];
    return data.value.entries.filter((entry) => entry.group === group.index);
});

const visibleCustom = computed<CustomEmoteCandidate[]>(() => {
    if (query.value.length > 0) return [];
    return active.value === "custom" ? custom.value : [];
});

/** Unifies current list for roving focus. */
const currentItems = computed(() => {
    if (query.value.length > 0) {
        return results.value.map((r) => ({ kind: r.kind, item: r }));
    }
    if (active.value === "custom") {
        return visibleCustom.value.map((c) => ({ kind: "custom", item: c }));
    }
    return visibleEntries.value.map((e) => ({ kind: "unicode", item: e }));
});

watch(currentItems, () => {
    selectedIndex.value = 0;
});

function selectTone(next: number): void {
    emojiPreferences.setSkinTone(next);
    tone.value = next;
}

function chooseEntry(entry: EmojiEntry): void {
    emit("pick", {
        kind: "unicode",
        shortcode: entry.aliases[0] ?? entry.hexcode.toLowerCase(),
        unicode: tonedUnicode(entry, tone.value),
        label: entry.label,
        entry,
    });
}

function chooseCustom(emote: CustomEmoteCandidate): void {
    emit("pick", { kind: "custom", ...emote });
}

function handleKeyDown(event: KeyboardEvent): void {
    const len = currentItems.value.length;
    if (len === 0) return;

    if (event.key === "ArrowDown") {
        event.preventDefault();
        selectedIndex.value = (selectedIndex.value + 1) % len;
    } else if (event.key === "ArrowUp") {
        event.preventDefault();
        selectedIndex.value = (selectedIndex.value - 1 + len) % len;
    } else if (event.key === "Enter") {
        event.preventDefault();
        const item = currentItems.value[selectedIndex.value];
        if (!item) return;
        if (item.kind === "custom") {
            chooseCustom(item.item as CustomEmoteCandidate);
        } else {
            chooseEntry(item.item as EmojiEntry);
        }
    }
}

function setTab(key: string): void {
    active.value = key;
    selectedIndex.value = 0;
}
</script>

<template>
    <div
        class="tumult-emoji-picker"
        role="dialog"
        aria-label="Emoji picker"
        @keydown="handleKeyDown"
    >
        <div class="tumult-emoji-picker-top">
            <input
                ref="searchEl"
                v-model="search"
                class="tumult-emoji-search"
                type="search"
                placeholder="Search emoji…"
                aria-label="Search emoji"
                autocomplete="off"
            />
            <div class="tumult-emoji-tones" role="group" aria-label="Skin tone">
                <button
                    v-for="(swatch, index) in TONE_SWATCHES"
                    :key="index"
                    type="button"
                    class="tumult-emoji-tone"
                    :class="{ 'is-active': tone === index }"
                    :aria-pressed="tone === index"
                    :aria-label="index === 0 ? 'Default skin tone' : `Skin tone ${index}`"
                    @click="selectTone(index)"
                >
                    {{ swatch }}
                </button>
            </div>
        </div>

        <div
            v-if="!query"
            class="tumult-emoji-tabs"
            role="tablist"
            aria-label="Emoji categories"
        >
            <button
                v-for="tab in tabs"
                :key="tab.key"
                type="button"
                role="tab"
                class="tumult-emoji-tab"
                :class="{ 'is-active': active === tab.key }"
                :aria-selected="active === tab.key"
                @click="setTab(tab.key)"
            >
                {{ tab.label }}
            </button>
        </div>

        <p v-if="loadError" class="tumult-emoji-note" role="alert">
            {{ loadError }}
        </p>
        <p v-else-if="!data" class="tumult-emoji-note" role="status">
            Loading emoji…
        </p>

        <div v-else class="tumult-emoji-scroll">
            <p
                v-if="query && results.length === 0"
                class="tumult-emoji-note"
                role="status"
            >
                No emoji match “{{ search.trim() }}”.
            </p>

            <div v-if="visibleCustom.length > 0" class="tumult-emoji-section">
                <h3 class="tumult-emoji-section-title">Custom</h3>
                <div class="tumult-emoji-grid">
                    <button
                        v-for="(emote, i) in visibleCustom"
                        :key="emote.shortcode"
                        type="button"
                        class="tumult-emoji-cell"
                        :class="{ 'is-selected': i === selectedIndex }"
                        :aria-selected="i === selectedIndex"
                        :aria-label="`:${emote.shortcode}:`"
                        :title="emote.body"
                        @click="chooseCustom(emote)"
                    >
                        <EmoteImage
                            :url="emote.url"
                            :alt="emote.body"
                            :shortcode="emote.shortcode"
                        />
                    </button>
                </div>
            </div>

            <div
                v-if="!query && visibleEntries.length > 0"
                class="tumult-emoji-section"
            >
                <div class="tumult-emoji-grid">
                    <button
                        v-for="(entry, i) in visibleEntries"
                        :key="entry.hexcode"
                        type="button"
                        class="tumult-emoji-cell"
                        :class="{ 'is-selected': i === selectedIndex }"
                        :aria-selected="i === selectedIndex"
                        :aria-label="`:${entry.aliases[0]}: ${entry.label}`"
                        :title="`:${entry.aliases[0]}: ${entry.label}`"
                        @click="chooseEntry(entry)"
                    >
                        {{ tonedUnicode(entry, tone) }}
                    </button>
                </div>
            </div>

            <div v-if="query && results.length > 0" class="tumult-emoji-section">
                <div class="tumult-emoji-grid">
                    <template v-for="(res, i) in results" :key="`${res.kind}:${res.shortcode}`">
                        <button
                            v-if="res.kind === 'custom'"
                            type="button"
                            class="tumult-emoji-cell"
                            :class="{ 'is-selected': i === selectedIndex }"
                            :aria-selected="i === selectedIndex"
                            :aria-label="`:${res.shortcode}:`"
                            :title="`${res.body} — ${res.packName}`"
                            @click="chooseCustom(res.item as CustomEmoteCandidate)"
                        >
                            <EmoteImage
                                :url="res.item.url"
                                :alt="res.item.body"
                                :shortcode="res.item.shortcode"
                            />
                        </button>
                        <button
                            v-else
                            type="button"
                            class="tumult-emoji-cell"
                            :class="{ 'is-selected': i === selectedIndex }"
                            :aria-selected="i === selectedIndex"
                            :aria-label="`:${res.item.shortcode}: ${res.item.label}`"
                            :title="`:${res.item.shortcode}: ${res.item.label}`"
                            @click="chooseEntry(res.item as EmojiEntry)"
                        >
                            {{ tonedUnicode(res.item.entry, tone) }}
                        </button>
                    </template>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.tumult-emoji-picker {
    display: flex;
    flex-direction: column;
    width: var(--emoji-picker-width);
    height: var(--emoji-picker-height);
    background: var(--popover-bg);
    border: var(--border-width) solid var(--popover-border);
    border-radius: var(--control-radius);
    box-shadow: var(--popover-shadow);
}
.tumult-emoji-picker-top {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2);
    border-bottom: var(--border-width) solid var(--border-default);
}
.tumult-emoji-search {
    flex: 1;
    min-width: 0;
    padding: var(--space-1) var(--space-2);
    color: var(--input-text);
    background: var(--input-bg);
    border: var(--border-width) solid var(--input-border);
    border-radius: var(--control-radius);
}
.tumult-emoji-tones {
    display: flex;
    gap: var(--space-0-5);
}
.tumult-emoji-tone {
    padding: 0;
    font-size: var(--font-size-md);
    line-height: 1;
    background: none;
    border: var(--border-width) solid transparent;
    border-radius: var(--control-radius);
    cursor: pointer;
}
.tumult-emoji-tone.is-active {
    border-color: var(--accent);
}
.tumult-emoji-tabs {
    display: flex;
    gap: var(--space-1);
    padding: var(--space-1) var(--space-2);
    overflow-x: auto;
    border-bottom: var(--border-width) solid var(--border-default);
}
.tumult-emoji-tab {
    flex-shrink: 0;
    padding: var(--space-0-5) var(--space-1);
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
    background: none;
    border: none;
    border-radius: var(--control-radius);
    cursor: pointer;
}
.tumult-emoji-tab:hover {
    background: var(--state-hover);
}
.tumult-emoji-tab.is-active {
    color: var(--text-primary);
    background: var(--state-selected);
}
.tumult-emoji-scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: var(--space-1) var(--space-2) var(--space-2);
}
.tumult-emoji-section-title {
    margin: var(--space-1) 0;
    color: var(--text-secondary);
    font-size: var(--font-size-sm);
    font-weight: 600;
}
.tumult-emoji-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--emoji-picker-cell-size), 1fr));
    gap: var(--space-0-5);
}
.tumult-emoji-cell {
    display: grid;
    place-items: center;
    min-width: 0;
    padding: var(--space-1);
    font-size: var(--font-size-lg);
    line-height: 1;
    background: none;
    border: none;
    border-radius: var(--control-radius);
    cursor: pointer;
}
.tumult-emoji-cell:hover,
.tumult-emoji-cell:focus-visible {
    background: var(--state-hover);
}
.tumult-emoji-cell.is-selected {
    background: var(--state-selected);
    outline: 2px solid var(--accent);
}
.tumult-emoji-note {
    margin: var(--space-2);
    color: var(--text-muted);
    font-size: var(--font-size-sm);
}
</style>
