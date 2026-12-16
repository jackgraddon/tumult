import type { MessageView } from "@tumult/core";

/**
 * What kind of downloadable media a message carries, as pure data so the
 * context menu can decide without mounting a renderer.
 *
 * `image` covers `m.image` and `m.sticker` (both open in the viewer); `file`
 * is any other `m.file`/`m.video`/`m.audio`, which only gets a Download item.
 * A redacted or undecrypted message carries no usable payload.
 */
export type MediaClass = "image" | "file" | null;

function hasSource(content: Readonly<Record<string, unknown>>): boolean {
    const url = content["url"];
    if (typeof url === "string" && url.startsWith("mxc://")) return true;
    const file = content["file"];
    return typeof file === "object" && file !== null;
}

export function classifyMedia(message: MessageView): MediaClass {
    if (message.redacted || message.decryption !== "ok") return null;
    if (!hasSource(message.content)) return null;
    if (message.type === "m.sticker") return "image";
    const msgtype = message.content["msgtype"];
    if (msgtype === "m.image") return "image";
    if (msgtype === "m.file" || msgtype === "m.video" || msgtype === "m.audio") return "file";
    return null;
}
