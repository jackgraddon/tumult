/**
 * Turn one message's `formatted_body` into renderable runs.
 *
 * The message body is never HTML from the wire: only `img[data-mx-emoticon]`
 * with an `mxc://` src becomes an image, and everything else is read back as
 * TEXT through the DOM (so `<b>` renders bold text, not markup and not a
 * dropped word). That is the safe half of supporting MSC2545 without ever
 * touching `v-html`.
 */

/** The MSC2545 shortcode grammar, without colons. */
const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

export type TextRun = { kind: "text"; text: string };
export type EmoteRun = { kind: "emote"; shortcode: string; url: string; body: string };
export type MessageRun = TextRun | EmoteRun;

/** One plain text run covering the whole body — the honest fallback. */
export function plainRuns(body: string): MessageRun[] {
    return body.length > 0 ? [{ kind: "text", text: body }] : [];
}

function pushText(out: MessageRun[], text: string): void {
    if (text.length === 0) return;
    const last = out[out.length - 1];
    if (last?.kind === "text") {
        out[out.length - 1] = { kind: "text", text: last.text + text };
        return;
    }
    out.push({ kind: "text", text });
}

function walk(node: Node, out: MessageRun[]): void {
    if (node.nodeType === 3 /* TEXT_NODE */) {
        pushText(out, node.nodeValue ?? "");
        return;
    }
    if (node.nodeType !== 1 /* ELEMENT_NODE */) return;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (tag === "br") {
        pushText(out, "\n");
        return;
    }
    if (tag === "img") {
        const src = element.getAttribute("src") ?? "";
        const title = (element.getAttribute("title") ?? "").toLowerCase();
        if (element.hasAttribute("data-mx-emoticon") && src.startsWith("mxc://") && SHORTCODE.test(title)) {
            out.push({
                kind: "emote",
                shortcode: title,
                url: src,
                body: element.getAttribute("alt") || title,
            });
        }
        // Any other image in a body is not ours to render inline.
        return;
    }
    for (const child of element.childNodes) walk(child, out);
}

/**
 * Runs for one message. Falls back to the plain body whenever there is no
 * `formatted_body` (including non-Matrix-bridged messages and every message
 * that carries no custom emotes) or when a DOM parser is unavailable.
 */
export function emoticonRuns(
    body: string,
    content: Readonly<Record<string, unknown>>,
): MessageRun[] {
    const formatted = content["formatted_body"];
    if (typeof formatted !== "string" || formatted.length === 0) return plainRuns(body);
    if (typeof DOMParser === "undefined") return plainRuns(body);

    // `text/html` on a detached document: scripts never run, images never load.
    const doc = new DOMParser().parseFromString(formatted, "text/html");
    const out: MessageRun[] = [];
    for (const node of doc.body.childNodes) walk(node, out);
    return out.length > 0 ? out : plainRuns(body);
}
