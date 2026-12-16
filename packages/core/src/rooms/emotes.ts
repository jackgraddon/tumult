import type { EmoteRef } from "../contract.ts";

/**
 * The shortcode grammar from MSC2545. Read-side parsing tolerates anything a
 * server delivers, but only grammar-valid shortcodes are ever turned into
 * images on send: a token the UI could not have produced is not ours to rewrite.
 */
const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

/** The five characters that matter inside an HTML text node or attribute. */
export function escapeHtml(text: string): string {
    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

/** The five entities this module writes, reversed for a round trip. */
export function unescapeHtml(text: string): string {
    return text
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&");
}

/**
 * Recover the custom emotes already present in a message's `formatted_body`.
 *
 * Used when editing: the editor only knows the plain body, so without this an
 * edit would silently downgrade every custom emote to its `:shortcode:` text.
 * Deliberately parses only what {@link formatEmoteBody} writes — an
 * `img[data-mx-emoticon]` with an `mxc://` src and a shortcode in `title`.
 * Exported for tests.
 */
export function emotesFromContent(content: Readonly<Record<string, unknown>>): EmoteRef[] {
    const formatted = content["formatted_body"];
    if (typeof formatted !== "string") return [];
    const out: EmoteRef[] = [];
    const seen = new Set<string>();
    for (const match of formatted.matchAll(/<img\b[^>]*>/gi)) {
        const tag = match[0];
        if (!/\bdata-mx-emoticon\b/.test(tag)) continue;
        const src = /\bsrc="([^"]*)"/.exec(tag)?.[1] ?? "";
        // MSC2545 writes the title as `:name:`; tolerate a bare name too.
        const title = (/\btitle="([^"]*)"/.exec(tag)?.[1] ?? "").replace(/^:|:$/g, "");
        const alt = /\balt="([^"]*)"/.exec(tag)?.[1] ?? "";
        if (!src.startsWith("mxc://") || !SHORTCODE.test(title) || seen.has(title)) continue;
        seen.add(title);
        out.push({ shortcode: title, url: src, body: unescapeHtml(alt) || title });
    }
    return out;
}

/**
 * Build the `formatted_body` for a message whose `:shortcode:` tokens the user
 * picked from the emoji picker, or `null` when nothing matched.
 *
 * MSC2545's send format is an `<img data-mx-emoticon>` inside `formatted_body`
 * with the plain `:shortcode:` text left in `body` for clients that don't
 * understand it. Only the caller-supplied emotes are substituted: translating
 * every typed `:foo:` would be guessing, because shortcodes collide across
 * packs and the picker is the only place the user can tie-break.
 *
 * The text is HTML-escaped BEFORE substitution, so a body containing markup
 * stays text; the only markup in the result is what this function writes.
 * Exported for tests.
 */
export function formatEmoteBody(body: string, emotes: readonly EmoteRef[]): string | null {
    const byShortcode = new Map<string, EmoteRef>();
    for (const emote of emotes) {
        if (!SHORTCODE.test(emote.shortcode)) continue;
        if (!emote.url.startsWith("mxc://")) continue;
        if (!byShortcode.has(emote.shortcode)) byShortcode.set(emote.shortcode, emote);
    }
    if (byShortcode.size === 0) return null;

    let replaced = false;
    const formatted = escapeHtml(body).replace(/:([a-zA-Z0-9_+-]{1,100}):/g, (whole, name: string) => {
        const emote = byShortcode.get(name);
        if (!emote) return whole;
        replaced = true;
        const alt = emote.body && emote.body.length > 0 ? emote.body : emote.shortcode;
        // `height` is required by the MSC for backward compatibility; this
        // client overrides it at render time from a theme token.
        return (
            `<img data-mx-emoticon src="${escapeHtml(emote.url)}"` +
            ` alt="${escapeHtml(alt)}" title=":${escapeHtml(name)}:" height="32" />`
        );
    });
    return replaced ? formatted : null;
}
