import type { EmojiData, EmojiEntry } from "./data.ts";

/**
 * The `:shortcode:` grammar from MSC2545, minus the colons. Deliberately the
 * same character class everywhere (token detection, expansion, pack parsing),
 * so a token the composer can type is a token the sender can upgrade.
 */
const SHORTCODE_CHARS = /[a-zA-Z0-9_+-]/;

/** A `:partial` token under the caret: `start` is the colon's index. */
export interface ShortcodeToken {
    start: number;
    /** Caret index at detection time (end of the partial shortcode). */
    end: number;
    /** Text between the colon and the caret, lowercased. */
    query: string;
}

/** A custom emote offered by the composer, flattened out of the pack feeds. */
export interface CustomEmoteCandidate {
    shortcode: string;
    url: string;
    body: string;
    packName: string;
}

export type EmojiSuggestion =
    | {
          kind: "unicode";
          shortcode: string;
          unicode: string;
          label: string;
          entry: EmojiEntry;
      }
    | {
          kind: "custom";
          shortcode: string;
          url: string;
          body: string;
          packName: string;
      };

/**
 * Find the shortcode token the caret sits in, or `null`.
 *
 * A colon only starts a token at the start of a line or after whitespace, so
 * `https:` and `10:30` never open the palette. A completed `:smile:` is not a
 * token either: the closing colon leaves an empty query, and an empty query is
 * "not typing a shortcode" — the full picker is how you correct one.
 */
export function findShortcodeToken(text: string, caret: number): ShortcodeToken | null {
    const at = Math.max(0, Math.min(caret, text.length));
    let index = at;
    while (index > 0 && SHORTCODE_CHARS.test(text[index - 1]!)) index--;
    if (index === 0) return null;
    if (text[index - 1] !== ":") return null;
    // The colon itself has to begin a word: `foo:bar` is not a shortcode.
    if (index - 2 >= 0 && !/\s/.test(text[index - 2]!)) return null;
    const query = text.slice(index, at).toLowerCase();
    if (query.length === 0) return null;
    return { start: index - 1, end: at, query };
}

/** Replace a token with `insert`, returning the new text and caret position. */
export function replaceToken(
    text: string,
    token: ShortcodeToken,
    insert: string,
): { text: string; caret: number } {
    return {
        text: text.slice(0, token.start) + insert + text.slice(token.end),
        caret: token.start + insert.length,
    };
}

/**
 * Expand every complete `:name:` in `text` to its Unicode character.
 *
 * Used by search, where the server matches text: `:smile:` has to become the
 * character the message actually contains. Unknown shortcodes are left alone —
 * they are probably user prose, not a typo to correct.
 */
export function expandShortcodes(text: string, data: EmojiData): string {
    return text.replace(/:([a-zA-Z0-9_+-]{1,100}):/g, (whole, name: string) => {
        return data.byShortcode.get(name.toLowerCase())?.unicode ?? whole;
    });
}

/** The character to insert for one entry at the current skin-tone preference. */
export function tonedUnicode(entry: EmojiEntry, tone: number): string {
    if (tone <= 0) return entry.unicode;
    return entry.skins[tone - 1] ?? entry.unicode;
}

/**
 * Rank suggestions for a partial shortcode. Pure and dataset-injected so the
 * ranking rules are unit-tested without loading 670 KB of JSON.
 *
 * Tiers, best first: exact alias, alias prefix, alias substring, label/tag
 * prefix, label/tag substring. Within a tier the dataset order wins (that is
 * emojibase's own order, which is roughly frequency for faces), then custom
 * emotes before Unicode on a tie so a room's pack is never buried.
 */
export function rankSuggestions(
    query: string,
    data: EmojiData,
    custom: readonly CustomEmoteCandidate[],
    limit = 10,
): EmojiSuggestion[] {
    const needle = query.toLowerCase();
    if (needle.length === 0 || limit <= 0) return [];

    const scored: { score: number; suggestion: EmojiSuggestion }[] = [];
    for (const emote of custom) {
        const shortcode = emote.shortcode.toLowerCase();
        const score = shortcode === needle ? 0 : shortcode.startsWith(needle) ? 1 : shortcode.includes(needle) ? 2 : -1;
        if (score < 0) continue;
        scored.push({ score, suggestion: { kind: "custom", ...emote } });
    }
    for (const entry of data.entries) {
        let best = -1;
        for (const alias of entry.aliases) {
            const score = alias === needle ? 0 : alias.startsWith(needle) ? 1 : alias.includes(needle) ? 2 : -1;
            if (score >= 0 && (best < 0 || score < best)) best = score;
        }
        if (best < 0) {
            for (const term of entry.terms) {
                const score = term.startsWith(needle) ? 3 : term.includes(needle) ? 4 : -1;
                if (score >= 0 && (best < 0 || score < best)) best = score;
            }
        }
        if (best < 0) continue;
        scored.push({
            score: best,
            suggestion: {
                kind: "unicode",
                shortcode: entry.aliases[0] ?? entry.hexcode.toLowerCase(),
                unicode: entry.unicode,
                label: entry.label,
                entry,
            },
        });
    }
    // Array.prototype.sort is stable, so equal scores keep dataset/custom order.
    scored.sort((a, b) => a.score - b.score);
    return scored.slice(0, limit).map((item) => item.suggestion);
}

/** Flatten pack snapshots into the composer's candidate list, deduped by name. */
export function customCandidates(
    packs: readonly { emotes: readonly { shortcode: string; url: string; body: string; packName: string }[] }[],
): CustomEmoteCandidate[] {
    const seen = new Set<string>();
    const out: CustomEmoteCandidate[] = [];
    for (const pack of packs) {
        for (const emote of pack.emotes) {
            const shortcode = emote.shortcode.toLowerCase();
            if (seen.has(shortcode)) continue;
            seen.add(shortcode);
            out.push({ ...emote, shortcode });
        }
    }
    return out;
}

/** A regional indicator letter (U+1F1E6–1F1FF). */
function isIndicator(codePoint: number | undefined): boolean {
    return codePoint !== undefined && codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff;
}

/**
 * U+200C ZERO WIDTH NON-JOINER: invisible, and it stops a font from joining
 * two regional indicators into a flag ligature.
 */
export const INDICATOR_SEPARATOR = "\u200C";

/**
 * The text to insert after `before` so a picked regional indicator stays a
 * letter. Two indicators side by side ARE a flag (🇺 + 🇸 = 🇺🇸), so spelling a
 * word out letter by letter would otherwise turn pairs into flags. Inserts
 * the separator only between two indicators; everything else passes through.
 */
export function separateIndicators(before: string, insert: string): string {
    const last = [...before].at(-1)?.codePointAt(0);
    return isIndicator(last) && isIndicator(insert.codePointAt(0)) ? INDICATOR_SEPARATOR + insert : insert;
}
