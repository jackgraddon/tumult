import type { ImageEmoteView } from "../contract.ts";

/** The sticker event type: a pack image sent as a message of its own. */
export const STICKER_EVENT_TYPE = "m.sticker";

/** Largest edge or byte count passed along; anything bigger is not an honest sticker. */
const MAX_DIMENSION = 16_384;
const MAX_SIZE = 100 * 1024 * 1024;

const isDimension = (value: unknown): value is number =>
    Number.isInteger(value) && (value as number) > 0 && (value as number) <= MAX_DIMENSION;

/**
 * The image `info` a pack declared (MSC2545 allows `w`, `h`, `mimetype` and
 * `size`, as on `m.image`), reduced to well-formed fields so a bad pack cannot
 * put junk into the event we send. `{}` when nothing usable is declared.
 */
export function stickerInfo(raw: unknown): Record<string, unknown> {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
    const info = raw as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // Width and height only make sense together: one alone reserves no box.
    if (isDimension(info["w"]) && isDimension(info["h"])) {
        out["w"] = info["w"];
        out["h"] = info["h"];
    }
    const mimetype = info["mimetype"];
    if (typeof mimetype === "string" && /^image\/[a-z0-9.+-]{1,64}$/i.test(mimetype)) out["mimetype"] = mimetype;
    const size = info["size"];
    if (Number.isInteger(size) && (size as number) >= 0 && (size as number) <= MAX_SIZE) out["size"] = size;
    return out;
}

/**
 * `m.sticker` content for one pack image. `info` is required by the spec and
 * read by every client for sizing: it carries what the image's pack declared
 * (see {@link stickerInfo}), which is often nothing, so the renderer still
 * reserves a fixed sticker box. `body` is the human label (falling back to
 * the shortcode), which is what a client that cannot show stickers prints.
 * SDK-free so the fake shares it.
 */
export function stickerContent(sticker: ImageEmoteView, info: unknown = {}): Record<string, unknown> {
    if (!sticker.url.startsWith("mxc://")) throw new Error(`The sticker ":${sticker.shortcode}:" has no uploaded image.`);
    return { body: sticker.body || sticker.shortcode, url: sticker.url, info: stickerInfo(info) };
}
