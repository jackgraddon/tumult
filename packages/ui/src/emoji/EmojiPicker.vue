<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from "vue";
import type { ImagePackView } from "@tumult/core";
import { reportError } from "@tumult/core/errors";

import Icon from "../icons/Icon.vue";
import EmoteImage from "./EmoteImage.vue";
import { loadEmojiData } from "./data.ts";
import type { EmojiData, EmojiEntry } from "./data.ts";
import { readRecent, readSkinTone, recordRecent, writeSkinTone } from "./preferences.ts";
import { customCandidates, rankSuggestions, tonedUnicode } from "./shortcode.ts";
import type { CustomEmoteCandidate, EmojiSuggestion } from "./shortcode.ts";

/**
 * The full emoji picker: search, a category bar, one continuous scroll of
 * sections (recent, the room's custom packs, then the Unicode groups) and a
 * preview footer naming the highlighted emoji. Panel only — the caller owns
 * the popover it lives in, because the composer and the reaction bar anchor it
 * differently.
 *
 * `mode: "reaction"` hides custom emotes on purpose: custom-emoji REACTIONS are
 * MSC4027, which is not stable, so offering one would send a key other clients
 * do not understand.
 *
 * Every pick is emitted as an {@link EmojiSuggestion}, the same shape the
 * composer's inline autocomplete produces, so both paths insert identically.
 * A unicode pick carries the character at the current skin tone.
 */
const props = defineProps<{
    /** Custom packs for the room; ignored in reaction mode. */
    packs?: readonly ImagePackView[];
    mode?: "composer" | "reaction";
}>();

const emit = defineEmits<{
    pick: [suggestion: EmojiSuggestion];
}>();

/** A raised hand per tone plus the neutral default, keyed by preference value. */
const TONE_SWATCHES = [
    "✋",
    "✋\u{1F3FB}",
    "✋\u{1F3FC}",
    "✋\u{1F3FD}",
    "✋\u{1F3FE}",
    "✋\u{1F3FF}",
] as const;
const TONE_LABELS = ["Default", "Light", "Medium-light", "Medium", "Medium-dark", "Dark"] as const;

/** Category bar icons, by emojibase group key. Icons are names, never glyphs. */
const GROUP_ICONS: Record<string, string> = {
    "smileys-emotion": "emoticon-outline",
    "people-body": "hand-wave-outline",
    "animals-nature": "paw",
    "food-drink": "food-apple-outline",
    "travel-places": "car",
    activities: "soccer",
    objects: "lightbulb-outline",
    symbols: "heart-outline",
    flags: "flag-outline",
};

/** Upper bound on search hits; a grid of more is noise, not help. */
const SEARCH_LIMIT = 240;

interface Section {
    key: string;
    label: string;
    icon: string;
    items: EmojiSuggestion[];
    /** Index of this section's first item in the flat list. */
    offset: number;
}

const data = shallowRef<EmojiData | null>(null);
const loadError = ref<string | null>(null);
const search = ref("");
const searchEl = ref<HTMLInputElement | null>(null);
const scrollEl = ref<HTMLElement | null>(null);
const tone = ref(readSkinTone());
const toneOpen = ref(false);
const recent = ref<string[]>(readRecent());
const selectedIndex = ref(0);
const activeSection = ref<string | null>(null);
/** Unique per instance so two open pickers never share element ids. */
const idBase = `tumult-emoji-${Math.random().toString(36).slice(2, 8)}`;

onMounted(() => {
    searchEl.value?.focus();
    loadEmojiData()
        .then((loaded) => {
            data.value = loaded;
        })
        .catch((error: unknown) => {
            loadError.value = reportError(error, "Couldn't load emoji") || "Couldn't load emoji.";
        });
});

const custom = computed<CustomEmoteCandidate[]>(() =>
    props.mode === "reaction" ? [] : customCandidates(props.packs ?? []),
);

const query = computed(() => search.value.trim().toLowerCase().replace(/^:|:$/g, ""));

function unicodeSuggestion(entry: EmojiEntry): EmojiSuggestion {
    return {
        kind: "unicode",
        shortcode: entry.aliases[0] ?? entry.hexcode.toLowerCase(),
        unicode: entry.unicode,
        label: entry.label,
        entry,
    };
}

function customSuggestion(emote: CustomEmoteCandidate): EmojiSuggestion {
    return { kind: "custom", ...emote };
}

/** Recent keys resolved against what this picker can offer right now. */
const recentItems = computed<EmojiSuggestion[]>(() => {
    const loaded = data.value;
    if (!loaded) return [];
    const byHex = new Map(loaded.entries.map((entry) => [entry.hexcode, entry]));
    const byCode = new Map(custom.value.map((emote) => [emote.shortcode, emote]));
    const out: EmojiSuggestion[] = [];
    for (const key of recent.value) {
        const id = key.slice(2);
        if (key.startsWith("u:")) {
            const entry = byHex.get(id);
            if (entry) out.push(unicodeSuggestion(entry));
        } else if (key.startsWith("c:")) {
            const emote = byCode.get(id);
            if (emote) out.push(customSuggestion(emote));
        }
    }
    return out;
});

/** Sections in display order; search collapses them into one result section. */
const sections = computed<Section[]>(() => {
    const loaded = data.value;
    if (!loaded) return [];
    const raw: Omit<Section, "offset">[] = [];
    if (query.value.length > 0) {
        raw.push({
            key: "search",
            label: "Search results",
            icon: "magnify",
            items: rankSuggestions(query.value, loaded, custom.value, SEARCH_LIMIT),
        });
    } else {
        if (recentItems.value.length > 0) {
            raw.push({ key: "recent", label: "Recently used", icon: "clock-outline", items: recentItems.value });
        }
        // One section per pack, so a room with several packs reads as several.
        const packs = props.mode === "reaction" ? [] : (props.packs ?? []);
        const seen = new Set<string>();
        packs.forEach((pack, index) => {
            const items = pack.emotes
                .filter((emote) => !seen.has(emote.shortcode.toLowerCase()))
                .map((emote) => {
                    seen.add(emote.shortcode.toLowerCase());
                    return customSuggestion({ ...emote, shortcode: emote.shortcode.toLowerCase() });
                });
            if (items.length > 0) raw.push({ key: `pack-${index}`, label: pack.displayName, icon: "sticker-emoji", items });
        });
        for (const group of loaded.groups) {
            raw.push({
                key: group.key,
                label: group.label,
                icon: GROUP_ICONS[group.key] ?? "emoticon-outline",
                items: loaded.entries.filter((entry) => entry.group === group.index).map(unicodeSuggestion),
            });
        }
    }
    let offset = 0;
    return raw.map((section) => {
        const placed = { ...section, offset };
        offset += section.items.length;
        return placed;
    });
});

const items = computed<EmojiSuggestion[]>(() => sections.value.flatMap((section) => section.items));

/** The category bar: one icon per section; packs collapse into one "custom" entry. */
const bar = computed(() => {
    const out: { key: string; label: string; icon: string }[] = [];
    let packShown = false;
    for (const section of sections.value) {
        if (section.key === "search") continue;
        if (section.key.startsWith("pack-")) {
            if (packShown) continue;
            packShown = true;
            out.push({ key: section.key, label: "Custom", icon: "sticker-emoji" });
            continue;
        }
        out.push({ key: section.key, label: section.label, icon: section.icon });
    }
    return out;
});

watch(query, () => {
    selectedIndex.value = 0;
    if (scrollEl.value) scrollEl.value.scrollTop = 0;
});
watch(
    sections,
    (list) => {
        if (!list.some((section) => section.key === activeSection.value)) activeSection.value = list[0]?.key ?? null;
    },
    { immediate: true },
);

const highlighted = computed<EmojiSuggestion | null>(() => items.value[selectedIndex.value] ?? null);
const activeId = computed(() => (highlighted.value ? `${idBase}-${selectedIndex.value}` : undefined));

function glyph(item: EmojiSuggestion): string {
    return item.kind === "unicode" ? tonedUnicode(item.entry, tone.value) : "";
}

function label(item: EmojiSuggestion): string {
    return item.kind === "unicode" ? `:${item.shortcode}: ${item.label}` : `:${item.shortcode}: ${item.body}`;
}

function selectTone(next: number): void {
    writeSkinTone(next);
    tone.value = next;
    toneOpen.value = false;
    searchEl.value?.focus();
}

function choose(item: EmojiSuggestion): void {
    recordRecent(item);
    recent.value = readRecent();
    emit("pick", item.kind === "unicode" ? { ...item, unicode: tonedUnicode(item.entry, tone.value) } : item);
}

/**
 * Jump the scroll to a section. Measured on the `<section>`, never its header:
 * a sticky header reports its STUCK position as `offsetTop`.
 */
function jumpTo(key: string): void {
    const scroller = scrollEl.value;
    const target = document.getElementById(`${idBase}-section-${key}`);
    if (!scroller || !target) return;
    scroller.scrollTop = target.offsetTop;
    activeSection.value = key;
    const section = sections.value.find((candidate) => candidate.key === key);
    if (section) selectedIndex.value = section.offset;
}

/** Scroll spy: the active section is the last one whose top has scrolled past the viewport's. */
function onScroll(): void {
    const scroller = scrollEl.value;
    if (!scroller) return;
    let current = sections.value[0]?.key ?? null;
    for (const section of sections.value) {
        const element = document.getElementById(`${idBase}-section-${section.key}`);
        if (element && element.offsetTop <= scroller.scrollTop + 1) current = section.key;
    }
    activeSection.value = current;
}

/** Cells per row, measured, so Up/Down move by a visual row. */
function columns(): number {
    const grid = scrollEl.value?.querySelector<HTMLElement>(".tumult-emoji-grid");
    const cell = grid?.querySelector<HTMLElement>(".tumult-emoji-cell");
    if (!grid || !cell || cell.offsetWidth === 0) return 1;
    return Math.max(1, Math.round(grid.clientWidth / cell.offsetWidth));
}

function move(next: number): void {
    const count = items.value.length;
    if (count === 0) return;
    selectedIndex.value = Math.min(count - 1, Math.max(0, next));
    void nextTick(() =>
        document.getElementById(`${idBase}-${selectedIndex.value}`)?.scrollIntoView({ block: "nearest" }),
    );
}

function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const inSearch = event.target === searchEl.value;
    switch (event.key) {
        case "ArrowRight":
        case "ArrowLeft":
            // Inside the search box these move the text caret, not the grid.
            if (inSearch && search.value.length > 0) return;
            move(selectedIndex.value + (event.key === "ArrowRight" ? 1 : -1));
            break;
        case "ArrowDown":
            move(selectedIndex.value + columns());
            break;
        case "ArrowUp":
            move(selectedIndex.value - columns());
            break;
        case "Enter": {
            if (!highlighted.value) return;
            choose(highlighted.value);
            break;
        }
        default:
            return;
    }
    event.preventDefault();
}
</script>

<template>
    <div class="tumult-emoji-picker" @keydown="onKeydown">
        <div class="tumult-emoji-picker-top">
            <div class="tumult-emoji-search-wrap">
                <Icon class="tumult-emoji-search-icon" name="magnify" />
                <input
                    ref="searchEl"
                    v-model="search"
                    class="tumult-emoji-search"
                    type="search"
                    placeholder="Find the perfect emoji"
                    aria-label="Search emoji"
                    autocomplete="off"
                    role="combobox"
                    aria-expanded="true"
                    :aria-controls="`${idBase}-list`"
                    :aria-activedescendant="activeId"
                />
            </div>
            <div class="tumult-emoji-tone-wrap">
                <button
                    type="button"
                    class="tumult-emoji-tone-toggle"
                    :aria-label="`Skin tone: ${TONE_LABELS[tone]}`"
                    :title="`Skin tone: ${TONE_LABELS[tone]}`"
                    :aria-expanded="toneOpen"
                    @click="toneOpen = !toneOpen"
                >
                    {{ TONE_SWATCHES[tone] }}
                </button>
                <div v-if="toneOpen" class="tumult-emoji-tones" role="group" aria-label="Skin tone">
                    <button
                        v-for="(swatch, index) in TONE_SWATCHES"
                        :key="index"
                        type="button"
                        class="tumult-emoji-tone"
                        :aria-pressed="tone === index"
                        :aria-label="`${TONE_LABELS[index]} skin tone`"
                        :title="`${TONE_LABELS[index]} skin tone`"
                        @click="selectTone(index)"
                    >
                        {{ swatch }}
                    </button>
                </div>
            </div>
        </div>

        <nav v-if="!query && bar.length > 0" class="tumult-emoji-bar" aria-label="Emoji categories">
            <button
                v-for="tab in bar"
                :key="tab.key"
                type="button"
                class="tumult-emoji-bar-item"
                :aria-current="activeSection === tab.key || (tab.key.startsWith('pack-') && activeSection?.startsWith('pack-')) ? 'true' : undefined"
                :aria-label="tab.label"
                :title="tab.label"
                @click="jumpTo(tab.key)"
            >
                <Icon :name="tab.icon" />
            </button>
        </nav>

        <p v-if="loadError" class="tumult-emoji-note" role="alert">{{ loadError }}</p>
        <p v-else-if="!data" class="tumult-emoji-note" role="status">Loading emoji…</p>
        <div v-else ref="scrollEl" class="tumult-emoji-scroll" @scroll.passive="onScroll">
            <p v-if="query && items.length === 0" class="tumult-emoji-note" role="status">
                No emoji match “{{ search.trim() }}”.
            </p>
            <div :id="`${idBase}-list`" role="listbox" aria-label="Emoji">
                <section
                    v-for="section in sections"
                    v-show="section.items.length > 0"
                    :id="`${idBase}-section-${section.key}`"
                    :key="section.key"
                    class="tumult-emoji-section"
                    role="group"
                    :aria-labelledby="`${idBase}-title-${section.key}`"
                >
                    <h3 :id="`${idBase}-title-${section.key}`" class="tumult-emoji-section-title">
                        {{ section.label }}
                    </h3>
                    <div class="tumult-emoji-grid">
                        <button
                            v-for="(item, i) in section.items"
                            :id="`${idBase}-${section.offset + i}`"
                            :key="`${item.kind}:${item.shortcode}`"
                            type="button"
                            role="option"
                            tabindex="-1"
                            class="tumult-emoji-cell"
                            :aria-selected="section.offset + i === selectedIndex"
                            :aria-label="label(item)"
                            :data-shortcode="item.shortcode"
                            @click="choose(item)"
                            @mousemove="selectedIndex = section.offset + i"
                        >
                            <EmoteImage
                                v-if="item.kind === 'custom'"
                                :url="item.url"
                                :alt="item.body"
                                :shortcode="item.shortcode"
                            />
                            <template v-else>{{ glyph(item) }}</template>
                        </button>
                    </div>
                </section>
            </div>
        </div>

        <footer class="tumult-emoji-preview" aria-live="polite">
            <template v-if="highlighted">
                <span class="tumult-emoji-preview-glyph" aria-hidden="true">
                    <EmoteImage
                        v-if="highlighted.kind === 'custom'"
                        :url="highlighted.url"
                        :alt="highlighted.body"
                        :shortcode="highlighted.shortcode"
                    />
                    <template v-else>{{ glyph(highlighted) }}</template>
                </span>
                <span class="tumult-emoji-preview-text">
                    <span class="tumult-emoji-preview-code">:{{ highlighted.shortcode }}:</span>
                    <span class="tumult-emoji-preview-label">
                        {{ highlighted.kind === "custom" ? `from ${highlighted.packName}` : highlighted.label }}
                    </span>
                </span>
            </template>
        </footer>
    </div>
</template>

<style scoped>
.tumult-emoji-picker {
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

/* Header: search + skin tone ------------------------------------------- */
.tumult-emoji-picker-top {
    position: relative;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-3) var(--space-3) var(--space-2);
}
.tumult-emoji-search-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
}
.tumult-emoji-search-icon {
    position: absolute;
    inset-inline-start: var(--space-2);
    color: var(--text-muted);
    pointer-events: none;
}
.tumult-emoji-search {
    flex: 1;
    min-width: 0;
    height: var(--control-md);
    padding: 0 var(--space-2) 0 var(--space-6);
    color: var(--input-text);
    font: inherit;
    font-size: var(--text-sm);
    background: var(--surface-inset);
    border: var(--border-width) solid transparent;
    border-radius: var(--radius-md);
}
.tumult-emoji-search::placeholder {
    color: var(--input-placeholder);
}
.tumult-emoji-search:focus-visible {
    outline: none;
    border-color: var(--focus-ring-color);
}
.tumult-emoji-tone-wrap {
    position: relative;
    flex-shrink: 0;
}
.tumult-emoji-tone-toggle,
.tumult-emoji-tone {
    display: grid;
    font-family: var(--font-emoji);
    place-items: center;
    width: var(--control-md);
    height: var(--control-md);
    padding: 0;
    font-size: var(--text-lg);
    line-height: var(--leading-none);
    background: transparent;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
    transition: background-color var(--motion-fast) var(--motion-ease);
}
.tumult-emoji-tone-toggle:hover,
.tumult-emoji-tone:hover {
    background: var(--state-hover);
}
.tumult-emoji-tone-toggle:focus-visible,
.tumult-emoji-tone:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
/* The swatches open in a column over the panel, anchored on the toggle. */
.tumult-emoji-tones {
    position: absolute;
    inset-block-start: 0;
    inset-inline-end: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
    padding: var(--space-0-5);
    background: var(--surface-raised);
    border: var(--border-width) solid var(--popover-border);
    border-radius: var(--radius-md);
    box-shadow: var(--popover-shadow);
}
.tumult-emoji-tone[aria-pressed="true"] {
    background: var(--state-selected);
}

/* Category bar: icons, evenly spread, never scrolls ---------------------- */
.tumult-emoji-bar {
    display: flex;
    justify-content: space-between;
    padding: 0 var(--space-2) var(--space-1);
    border-bottom: var(--border-width) solid var(--border-default);
}
.tumult-emoji-bar-item {
    position: relative;
    display: grid;
    place-items: center;
    flex: 1;
    height: var(--control-sm);
    padding: 0;
    color: var(--text-muted);
    font-size: var(--text-md);
    background: transparent;
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
    transition:
        color var(--motion-fast) var(--motion-ease),
        background-color var(--motion-fast) var(--motion-ease);
}
.tumult-emoji-bar-item:hover {
    color: var(--text-primary);
    background: var(--state-hover);
}
.tumult-emoji-bar-item:focus-visible {
    outline: var(--focus-ring-outline) solid var(--focus-ring-color);
}
.tumult-emoji-bar-item[aria-current="true"] {
    color: var(--accent);
}

/* Body: one scroll, sticky section headers ------------------------------ */
.tumult-emoji-scroll {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 var(--space-2) var(--space-2);
    scrollbar-width: thin;
}
.tumult-emoji-section-title {
    position: sticky;
    top: 0;
    z-index: 1;
    margin: 0;
    padding: var(--space-2) var(--space-1) var(--space-1);
    color: var(--text-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-semibold);
    letter-spacing: var(--tracking-wide);
    text-transform: uppercase;
    background: var(--popover-bg);
}
.tumult-emoji-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--emoji-picker-cell-size), 1fr));
}
.tumult-emoji-cell {
    /* Custom emotes in the grid match the Unicode glyphs beside them. */
    --emoji-inline-size: var(--emoji-picker-glyph-size);
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    min-width: 0;
    padding: 0;
    font-family: var(--font-emoji);
    font-size: var(--emoji-picker-glyph-size);
    line-height: var(--leading-none);
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
}
.tumult-emoji-cell[aria-selected="true"] {
    background: var(--state-hover);
}

/* Footer: what the highlighted emoji is --------------------------------- */
.tumult-emoji-preview {
    --emoji-inline-size: var(--emoji-picker-preview-size);
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: calc(var(--emoji-picker-preview-size) + var(--space-4));
    padding: var(--space-2) var(--space-3);
    background: var(--surface-inset);
    border-top: var(--border-width) solid var(--border-default);
}
.tumult-emoji-preview-glyph {
    display: grid;
    place-items: center;
    font-family: var(--font-emoji);
    font-size: var(--emoji-picker-preview-size);
    line-height: var(--leading-none);
}
.tumult-emoji-preview-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
}
.tumult-emoji-preview-code {
    overflow: hidden;
    color: var(--text-primary);
    font-size: var(--text-sm);
    font-weight: var(--weight-semibold);
    text-overflow: ellipsis;
    white-space: nowrap;
}
.tumult-emoji-preview-label {
    overflow: hidden;
    color: var(--text-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
}
.tumult-emoji-note {
    margin: var(--space-3);
    color: var(--text-muted);
    font-size: var(--text-sm);
}
</style>
