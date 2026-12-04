/**
 * Skin-tone preference, 0 (default/neutral) through 5 (dark).
 *
 * A DEVICE preference, like the DM sort order: it says nothing about the
 * account, so it lives under its own key and is never cleared on logout. A
 * shared machine should not inherit it from the last sign-in either.
 */
export const SKIN_TONE_KEY = "tumult.emoji.skinTone";

const MIN_TONE = 0;
const MAX_TONE = 5;

/** Clamp anything storage hands back (a string, a stale number) to a tone. */
export function clampTone(value: unknown): number {
    const tone = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(tone)) return 0;
    return Math.min(MAX_TONE, Math.max(MIN_TONE, Math.round(tone)));
}

/** The stored tone, or 0 (neutral) when storage is blocked or empty. */
export function readSkinTone(): number {
    try {
        return clampTone(globalThis.localStorage?.getItem(SKIN_TONE_KEY) ?? 0);
    } catch {
        // Storage can throw (private mode, blocked cookies): neutral is honest.
        return 0;
    }
}

/** Persist a tone; a blocked store leaves the caller's in-memory choice alone. */
export function writeSkinTone(tone: number): void {
    try {
        globalThis.localStorage?.setItem(SKIN_TONE_KEY, String(clampTone(tone)));
    } catch {
        // The picker keeps its own ref, so the session still works.
    }
}

/**
 * Recently picked emoji, newest first, as keys: `u:<hexcode>` for Unicode and
 * `c:<shortcode>` for a custom emote. A device preference like the skin tone.
 * A custom key is resolved against the current room's packs on read, so an
 * emote from a pack this room lacks simply does not show.
 */
export const RECENT_KEY = "tumult.emoji.recent";
export const RECENT_LIMIT = 24;

/** Pure: put `key` first, drop its older copy, cap the list. */
export function pushRecent(list: readonly string[], key: string, limit = RECENT_LIMIT): string[] {
    return [key, ...list.filter((item) => item !== key)].slice(0, limit);
}

export function readRecent(): string[] {
    try {
        const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(RECENT_KEY) ?? "[]");
        return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string").slice(0, RECENT_LIMIT) : [];
    } catch {
        return [];
    }
}

export function writeRecent(list: readonly string[]): void {
    try {
        globalThis.localStorage?.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
        // Blocked storage: recents last for this session only.
    }
}

/** The recent-list key of one pick. */
export function recentKey(pick: { kind: "unicode"; entry: { hexcode: string } } | { kind: "custom"; shortcode: string }): string {
    return pick.kind === "unicode" ? `u:${pick.entry.hexcode}` : `c:${pick.shortcode}`;
}

/** Record a pick from the picker or the composer's autocomplete. */
export function recordRecent(pick: Parameters<typeof recentKey>[0]): void {
    writeRecent(pushRecent(readRecent(), recentKey(pick)));
}

/**
 * The quick-reaction bar: the four emoji the message context menu (and the
 * reaction popover's quick row) offer in one click. A device preference like
 * the recents, under its own key.
 *
 * - `custom` (the default): four emoji the user picked, starting from
 *   {@link DEFAULT_QUICK_REACTIONS} — today's look.
 * - `recent`: the four most recently picked Unicode emoji (`tumult.emoji.recent`),
 *   padded with the defaults. A custom emote in the recents is skipped: its key
 *   needs the current room's packs, and the bar is the same in every room.
 */
export const QUICK_REACTIONS_KEY = "tumult.emoji.quickReactions";
export const QUICK_REACTION_COUNT = 4;
export const DEFAULT_QUICK_REACTIONS: readonly string[] = ["👍", "❤️", "😂", "🎉"];

export type QuickReactionMode = "recent" | "custom";

export interface QuickReactionSetting {
    mode: QuickReactionMode;
    /** Exactly {@link QUICK_REACTION_COUNT} emoji, used in `custom` mode. */
    custom: readonly string[];
}

export const DEFAULT_QUICK_REACTION_SETTING: QuickReactionSetting = {
    mode: "custom",
    custom: DEFAULT_QUICK_REACTIONS,
};

/** Pure: coerce whatever storage held into a valid setting, slot by slot. */
export function normalizeQuickReactionSetting(value: unknown): QuickReactionSetting {
    const raw = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
    const mode: QuickReactionMode = raw.mode === "recent" ? "recent" : "custom";
    const stored = Array.isArray(raw.custom) ? raw.custom : [];
    const custom = DEFAULT_QUICK_REACTIONS.map((fallback, index) => {
        const slot: unknown = stored[index];
        return typeof slot === "string" && slot.length > 0 ? slot : fallback;
    });
    return { mode, custom };
}

export function readQuickReactionSetting(): QuickReactionSetting {
    try {
        const stored = globalThis.localStorage?.getItem(QUICK_REACTIONS_KEY);
        return normalizeQuickReactionSetting(stored ? JSON.parse(stored) : null);
    } catch {
        return DEFAULT_QUICK_REACTION_SETTING;
    }
}

export function writeQuickReactionSetting(setting: QuickReactionSetting): void {
    try {
        globalThis.localStorage?.setItem(QUICK_REACTIONS_KEY, JSON.stringify(normalizeQuickReactionSetting(setting)));
    } catch {
        // Blocked storage: the choice lasts for this session only.
    }
}

/**
 * Pure: the four emoji the bar shows. `recent` is the recents already resolved
 * to characters (newest first); duplicates collapse, and the defaults fill any
 * slot the recents cannot.
 */
export function quickReactionsFor(setting: QuickReactionSetting, recent: readonly string[]): string[] {
    if (setting.mode === "custom") return [...setting.custom].slice(0, QUICK_REACTION_COUNT);
    const out: string[] = [];
    for (const emoji of [...recent, ...DEFAULT_QUICK_REACTIONS]) {
        if (out.length === QUICK_REACTION_COUNT) break;
        if (!out.includes(emoji)) out.push(emoji);
    }
    return out;
}
