import type { CompactEmoji, ShortcodesDataset } from "emojibase";

import { canvasProbe } from "./support.ts";
import type { EmojiSupportProbe } from "./support.ts";

/**
 * The emoji dataset, loaded lazily.
 *
 * `emojibase-data` is ~670 KB of JSON. It MUST stay behind a dynamic import:
 * a static import anywhere puts it in the entry chunk (same trap as `@mdi/js`
 * — rollup keeps a module in the static graph once anything imports it
 * statically). `loadEmojiData()` is safe to call from a focus handler; the
 * promise is cached, so only the first caller pays.
 */

/** One emoji, merged across the emojibase preset and the GitHub/IAMCAL aliases. */
export interface EmojiEntry {
    /** Stable id (`1F44D`, `1F44D-1F3FB`), unique per emoji + presentation. */
    hexcode: string;
    /** Rendered character. */
    unicode: string;
    /** Human label, e.g. "thumbs up". */
    label: string;
    /**
     * Lowercase shortcodes, canonical first. `:n:` insertion uses `[0]`;
     * every alias is searchable.
     */
    aliases: string[];
    /** Lowercase label + tags, for search. */
    terms: string[];
    /** Emojibase group index (0 = smileys, 1 = people, …). */
    group: number;
    /** Global sort order, ascending. */
    order: number;
    /** Toned variants by skin-tone index (0 = light … 4 = dark), when any. */
    skins: string[];
}

export interface EmojiGroup {
    /** Stable key, e.g. `smileys-emotion`. */
    key: string;
    label: string;
    /** Group index as used by {@link EmojiEntry.group}. */
    index: number;
}

export interface EmojiData {
    /** Every insertable emoji, in emojibase order, components excluded. */
    entries: EmojiEntry[];
    /** Non-empty groups in display order. */
    groups: EmojiGroup[];
    /** First alias → entry. Built once so shortcode lookup is O(1). */
    byShortcode: Map<string, EmojiEntry>;
}

/** Human labels for emojibase's group keys. */
const GROUP_LABELS: Record<string, string> = {
    "smileys-emotion": "Smileys & emotion",
    "people-body": "People & body",
    "animals-nature": "Animals & nature",
    "food-drink": "Food & drink",
    "travel-places": "Travel & places",
    activities: "Activities",
    objects: "Objects",
    symbols: "Symbols",
    flags: "Flags",
};

/** Emojibase group 2 is "component" (skin tones, hair) — never a grid cell. */
const COMPONENT_GROUP = 2;

/** The compact entry as the JSON stores it. */
type RawCompactEmoji = CompactEmoji;

function shortcodesOf(dataset: ShortcodesDataset | undefined, hexcode: string): string[] {
    const value = dataset?.[hexcode];
    if (typeof value === "string") return [value];
    return Array.isArray(value) ? value : [];
}

function lowerAll(values: readonly string[]): string[] {
    const out: string[] = [];
    for (const value of values) {
        const lower = value.trim().toLowerCase();
        if (lower.length > 0) out.push(lower);
    }
    return out;
}

function unique(values: readonly string[]): string[] {
    return [...new Set(values)];
}

/** Regional indicator A–Z (U+1F1E6–1F1FF) as 0–25, else null. */
function indicatorIndex(hexcode: string): number | null {
    const code = Number.parseInt(hexcode, 16);
    return /^[0-9A-F]+$/i.test(hexcode) && code >= 0x1f1e6 && code <= 0x1f1ff ? code - 0x1f1e6 : null;
}

/** Where the regional indicators go: the Flags group, before its first flag. */
interface FlagsSlot {
    group: number;
    firstOrder: number;
}

function toEntry(
    raw: RawCompactEmoji,
    github: ShortcodesDataset,
    iamcal: ShortcodesDataset,
    preset: ShortcodesDataset,
    flags: FlagsSlot | null,
): EmojiEntry | null {
    const unicode = raw.unicode;
    if (!unicode) return null;
    if (raw.group === COMPONENT_GROUP) return null;
    // emojibase leaves exactly one set ungrouped: the 26 regional indicator
    // letters (🇦–🇿). People use them on their own (spelling words out in
    // reactions), so — like Discord — they lead the Flags group, ordered A–Z
    // just before the first flag. Anything else ungrouped is not pickable.
    // (Defaulting the group to 0 used to put A–Z at the top of Smileys.)
    let group = raw.group;
    let order = raw.order;
    if (group === undefined || order === undefined) {
        const letter = indicatorIndex(raw.hexcode);
        if (letter === null || flags === null) return null;
        group = flags.group;
        order = flags.firstOrder - 26 + letter;
    }
    /**
     * Alias order is the picker's display order: the emojibase preset is
     * verbose (`thumbs_up`), GitHub is what Discord/Slack fingers type
     * (`thumbsup`), IAMCAL fills gaps. GitHub last would bury the muscle
     * memory, so it goes first.
     */
    const aliases = unique([
        ...lowerAll(raw.shortcodes ?? []),
        ...lowerAll(shortcodesOf(github, raw.hexcode)),
        ...lowerAll(shortcodesOf(iamcal, raw.hexcode)),
        ...lowerAll(shortcodesOf(preset, raw.hexcode)),
    ]);
    if (aliases.length === 0) return null;
    const skins: string[] = [];
    for (const skin of raw.skins ?? []) {
        if (skin.unicode) skins.push(skin.unicode);
    }
    return {
        hexcode: raw.hexcode,
        unicode,
        label: raw.label,
        aliases,
        terms: unique(lowerAll([raw.label, ...(raw.tags ?? [])])),
        group,
        order,
        skins,
    };
}

function buildData(
    compact: readonly RawCompactEmoji[],
    github: ShortcodesDataset,
    iamcal: ShortcodesDataset,
    preset: ShortcodesDataset,
    groupKeys: Record<string, string>,
    supported: EmojiSupportProbe | null = null,
): EmojiData {
    const flagsGroup = Object.entries(groupKeys).find(([, key]) => key === "flags")?.[0];
    let flags: FlagsSlot | null = null;
    if (flagsGroup !== undefined) {
        const group = Number(flagsGroup);
        const orders = compact.filter((raw) => raw.group === group && raw.order !== undefined).map((raw) => raw.order!);
        if (orders.length > 0) flags = { group, firstOrder: Math.min(...orders) };
    }
    const entries: EmojiEntry[] = [];
    for (const raw of compact) {
        const entry = toEntry(raw, github, iamcal, preset, flags);
        if (!entry) continue;
        // Drop what the font would draw as a box; a toned variant it lacks
        // falls back to the base character (see `tonedUnicode`).
        if (supported && !supported(entry.unicode)) continue;
        if (supported) entry.skins = entry.skins.map((skin) => (supported(skin) ? skin : entry.unicode));
        entries.push(entry);
    }
    entries.sort((a, b) => a.order - b.order);
    const byShortcode = new Map<string, EmojiEntry>();
    for (const entry of entries) {
        for (const alias of entry.aliases) {
            if (!byShortcode.has(alias)) byShortcode.set(alias, entry);
        }
    }
    const present = new Set(entries.map((entry) => entry.group));
    const groups: EmojiGroup[] = [];
    for (const [indexText, key] of Object.entries(groupKeys)) {
        const index = Number(indexText);
        if (!present.has(index)) continue;
        const label = GROUP_LABELS[key];
        if (!label) continue;
        groups.push({ key, label, index });
    }
    return { entries, groups, byShortcode };
}

let loading: Promise<EmojiData> | null = null;

/**
 * Load and normalise the dataset once. Every failure is permanent per session:
 * a rejected promise is cleared so a transient chunk failure can be retried.
 */
export function loadEmojiData(): Promise<EmojiData> {
    loading ??= loadNow().catch((error: unknown) => {
        loading = null;
        throw error;
    });
    return loading;
}

async function loadNow(): Promise<EmojiData> {
    const [compact, github, iamcal, preset, meta] = await Promise.all([
        import("emojibase-data/en/compact.json"),
        import("emojibase-data/en/shortcodes/github.json"),
        import("emojibase-data/en/shortcodes/iamcal.json"),
        import("emojibase-data/en/shortcodes/emojibase.json"),
        import("emojibase-data/meta/groups.json"),
    ]);
    const entries = compact.default as RawCompactEmoji[];
    const sample = entries.map((entry) => entry.unicode).join("");
    return buildData(
        entries,
        github.default,
        iamcal.default,
        preset.default,
        meta.default.groups,
        await canvasProbe(sample),
    );
}

/** Test seam: build a dataset from fixtures without touching the JSON chunks. */
export const buildEmojiData = buildData;
