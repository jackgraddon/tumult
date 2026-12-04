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
