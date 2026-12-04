import type { MatrixClient } from "matrix-js-sdk";

import type { ImagePackDraft } from "../contract.ts";
import { uploadWithRefresh } from "../util/token-refresh.ts";
import { LEGACY_PINS, STABLE_PACK, STABLE_PINS, STABLE_USER_PACK } from "./image-pack-keys.ts";

/** MSC2545 shortcode grammar: what a pack may store and a composer can type. */
const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

/** The slice of the SDK the writes need; narrow so tests can stub it. */
export interface PackWriter {
    sendStateEvent(roomId: string, type: never, content: never, stateKey: string): Promise<unknown>;
    getAccountData(type: never): { getContent(): Record<string, unknown> } | undefined;
    setAccountData(type: never, content: never): Promise<unknown>;
}

/**
 * Build `m.room.image_pack` content from a draft, refusing what a reader would
 * drop anyway. Errors are sentences naming the offending image, because the
 * pack editor shows them as they are. Empty optional fields are omitted rather
 * than written as `""`, so another client's defaults apply. Exported for tests.
 */
export function packContent(draft: ImagePackDraft): Record<string, unknown> {
    const images: Record<string, Record<string, unknown>> = {};
    for (const image of draft.images) {
        if (!SHORTCODE.test(image.shortcode)) {
            throw new Error(
                `":${image.shortcode}:" isn't a valid shortcode. Use letters, numbers, _, + or -.`,
            );
        }
        if (images[image.shortcode]) throw new Error(`Two images use the shortcode ":${image.shortcode}:".`);
        if (!image.url.startsWith("mxc://")) throw new Error(`":${image.shortcode}:" has no uploaded image.`);
        const entry: Record<string, unknown> = { url: image.url };
        if (image.body.trim() && image.body.trim() !== image.shortcode) entry["body"] = image.body.trim();
        if (image.usage.length > 0) entry["usage"] = [...image.usage];
        images[image.shortcode] = entry;
    }
    const pack: Record<string, unknown> = {};
    if (draft.displayName.trim()) pack["display_name"] = draft.displayName.trim();
    if (draft.avatarUrl?.startsWith("mxc://")) pack["avatar_url"] = draft.avatarUrl;
    if (draft.usage.length > 0) pack["usage"] = [...draft.usage];
    return { pack, images };
}

/**
 * Write (or, with `null`, empty) one pack. Always the stable event type: that
 * is what the spec and current clients write, and readers here prefer it over
 * a legacy pack under the same state key, so editing upgrades a legacy pack.
 */
export async function saveImagePack(
    matrix: PackWriter,
    roomId: string,
    stateKey: string,
    draft: ImagePackDraft | null,
): Promise<void> {
    const content = draft ? packContent(draft) : {};
    await matrix.sendStateEvent(roomId, STABLE_PACK as never, content as never, stateKey);
}

/** Upload one pack image through the 401-recovering wrapper; returns `mxc://`. */
export async function uploadImagePackImage(matrix: MatrixClient, file: Blob): Promise<string> {
    const { content_uri } = await uploadWithRefresh(matrix, file);
    return content_uri;
}

function rooms(content: Record<string, unknown> | undefined): Record<string, Record<string, unknown>> {
    const raw = content?.["rooms"];
    if (typeof raw !== "object" || raw === null) return {};
    const out: Record<string, Record<string, unknown>> = {};
    for (const [roomId, keys] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof keys === "object" && keys !== null) out[roomId] = { ...(keys as Record<string, unknown>) };
    }
    return out;
}

/**
 * Next `m.image_pack.rooms` content with one pack toggled. Starts from the
 * stable list, or from the legacy one when the stable list does not exist yet,
 * so the first write carries every pack the user enabled in another client.
 * Exported for tests.
 */
export function nextGlobalPacks(
    stable: Record<string, unknown> | undefined,
    legacy: Record<string, unknown> | undefined,
    roomId: string,
    stateKey: string,
    enabled: boolean,
): Record<string, unknown> {
    const base = stable ?? legacy;
    const next = rooms(base);
    const keys = next[roomId] ?? {};
    if (enabled) keys[stateKey] = keys[stateKey] ?? {};
    else delete keys[stateKey];
    if (Object.keys(keys).length > 0) next[roomId] = keys;
    else delete next[roomId];
    return { ...(base ?? {}), rooms: next };
}

export async function setImagePackEverywhere(
    matrix: PackWriter,
    roomId: string,
    stateKey: string,
    enabled: boolean,
): Promise<void> {
    const stable = matrix.getAccountData(STABLE_PINS as never)?.getContent();
    const legacy = matrix.getAccountData(LEGACY_PINS as never)?.getContent();
    await matrix.setAccountData(STABLE_PINS as never, nextGlobalPacks(stable, legacy, roomId, stateKey, enabled) as never);
}

/**
 * Write (or, with `null`, empty) the personal pack. Always the stable type, and
 * deleting writes `{}` rather than nothing: an existing stable pack hides the
 * legacy one, so an emptied stable pack is what keeps a deleted pack deleted.
 */
export async function savePersonalImagePack(matrix: PackWriter, draft: ImagePackDraft | null): Promise<void> {
    const content = draft ? packContent(draft) : {};
    await matrix.setAccountData(STABLE_USER_PACK as never, content as never);
}
