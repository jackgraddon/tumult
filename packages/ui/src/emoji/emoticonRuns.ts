/**
 * Turn one message into renderable runs: plain text plus inline custom emotes
 * (MSC2545).
 *
 * `body` stays the source of truth. `formatted_body` is consulted ONLY for its
 * `img[data-mx-emoticon]` elements with an `mxc://` src, which name the image
 * behind each `:shortcode:`; then the `:shortcode:` tokens in `body` that have
 * one become emote runs. Nothing else in the HTML is ever rendered — not a
 * reply quote (`<mx-reply>`), not markup — so this never needs `v-html`, and an
 * edit, a reply fallback or a markdown message renders exactly as before.
 */

/** The MSC2545 shortcode grammar, without colons. */
const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

export type TextRun = { kind: "text"; text: string };
export type EmoteRun = { kind: "emote"; shortcode: string; url: string; body: string };
export type MessageRun = TextRun | EmoteRun;

/** One `img[data-mx-emoticon]` as read out of `formatted_body`. */
export interface EmoticonImage {
    src: string;
    title: string;
    alt: string;
}

/** Extracts emoticon images from HTML. Injected so tests need no DOM. */
export type EmoticonExtractor = (html: string) => EmoticonImage[];

/** One plain text run covering the whole body — the honest fallback. */
export function plainRuns(body: string): MessageRun[] {
    return body.length > 0 ? [{ kind: "text", text: body }] : [];
}

/** `DOMParser` on `text/html`: an inert document, scripts never run, images never load. */
export const domExtractor: EmoticonExtractor = (html) => {
    if (typeof DOMParser === "undefined") return [];
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.querySelectorAll("img[data-mx-emoticon]")].map((img) => ({
        src: img.getAttribute("src") ?? "",
        title: img.getAttribute("title") ?? "",
        alt: img.getAttribute("alt") ?? "",
    }));
};

/** `:blob:` and `blob` both name the shortcode `blob` (clients differ). */
function shortcodeOf(image: EmoticonImage): string | null {
    for (const raw of [image.title, image.alt]) {
        const name = raw.replace(/^:|:$/g, "");
        if (SHORTCODE.test(name)) return name;
    }
    return null;
}

/**
 * Runs for one message. Falls back to one plain run whenever there is no
 * `formatted_body`, it carries no usable emoticon, or no `:token:` in `body`
 * matches one.
 */
export function emoticonRuns(
    body: string,
    content: Readonly<Record<string, unknown>>,
    extract: EmoticonExtractor = domExtractor,
): MessageRun[] {
    const formatted = content["formatted_body"];
    if (typeof formatted !== "string" || !formatted.includes("data-mx-emoticon")) return plainRuns(body);

    const images = new Map<string, EmoteRun>();
    for (const image of extract(formatted)) {
        const shortcode = shortcodeOf(image);
        if (!shortcode || !image.src.startsWith("mxc://") || images.has(shortcode)) continue;
        const label = image.alt.replace(/^:|:$/g, "");
        images.set(shortcode, { kind: "emote", shortcode, url: image.src, body: label || shortcode });
    }
    if (images.size === 0) return plainRuns(body);

    const out: MessageRun[] = [];
    let last = 0;
    for (const match of body.matchAll(/:([a-zA-Z0-9_+-]{1,100}):/g)) {
        const emote = images.get(match[1]!);
        if (!emote) continue;
        const index = match.index ?? 0;
        if (index > last) out.push({ kind: "text", text: body.slice(last, index) });
        out.push(emote);
        last = index + match[0].length;
    }
    if (out.length === 0) return plainRuns(body);
    if (last < body.length) out.push({ kind: "text", text: body.slice(last) });
    return out;
}
