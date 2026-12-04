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
