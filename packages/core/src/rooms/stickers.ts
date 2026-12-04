import type { ImageEmoteView } from "../contract.ts";

/** The sticker event type: a pack image sent as a message of its own. */
export const STICKER_EVENT_TYPE = "m.sticker";

/**
 * `m.sticker` content for one pack image. `info` is required by the spec and
 * read by every client for sizing; packs rarely declare dimensions, so it is
 * an empty object here and the renderer reserves a fixed sticker box instead.
 * `body` is the human label (falling back to the shortcode), which is what a
 * client that cannot show stickers prints. SDK-free so the fake shares it.
 */
export function stickerContent(sticker: ImageEmoteView): Record<string, unknown> {
    if (!sticker.url.startsWith("mxc://")) throw new Error(`The sticker ":${sticker.shortcode}:" has no uploaded image.`);
    return { body: sticker.body || sticker.shortcode, url: sticker.url, info: {} };
}
