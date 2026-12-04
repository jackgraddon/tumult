import { ClientEvent, RoomStateEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";

import type { ImageEmoteView, ImagePackUsage, ImagePackView, Subscribable } from "../contract.ts";
import { Observable } from "../observable.ts";

/**
 * Room image packs, MSC2545 (stable since Matrix v1.19, July 2026).
 *
 * A pack is room state, so it federates and is readable by every member:
 *
 * - `m.room.image_pack` with an empty state key declares a pack:
 *   `{ pack: { display_name?, avatar_url?, usage? }, emotes: { shortcode: { url, body?, usage? } } }`.
 * - `m.image_pack.rooms` user account data pins packs to rooms:
 *   `{ rooms: { "!room": ["!packroom", …] } }`.
 * - The legacy `im.ponies.room_emotes` / `im.ponies.emote_rooms` pair is the
 *   same model with a different shape and is still what many packs use.
 *
 * Packs are resolved nearest-source-first: the room's own packs, then packs
 * inherited through its space hierarchy, then packs the user enabled globally. Emotes are
 * filtered to one usage, so stickers reuse this whole model later.
 */
const STABLE_PACK = "m.room.image_pack";
const LEGACY_PACK = "im.ponies.room_emotes";
const STABLE_PINS = "m.image_pack.rooms";
const LEGACY_PINS = "im.ponies.emote_rooms";

/** Shortcodes are grammar-checked on the way IN as well: they come from state. */
const SHORTCODE = /^[a-zA-Z0-9_+-]{1,100}$/;

/** Bound for the space walk, so a cyclic/malformed hierarchy cannot loop. */
const MAX_SPACE_DEPTH = 8;

/** The slice of the SDK this module needs; kept narrow so tests can stub it. */
export interface PackMatrix {
    getRoom(roomId: string): Room | null;
    getAccountData(type: string): { getContent(): Record<string, unknown> } | undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
    return typeof value === "string" ? value : "";
}

/**
 * Normalise a usage declaration. MSC2545: an omitted/empty usage means the
 * pack is usable as both, so "not declared" must not silently mean "never".
 */
function usagesOf(value: unknown): ImagePackUsage[] {
    if (!Array.isArray(value)) return ["emoticon", "sticker"];
    const out: ImagePackUsage[] = [];
    for (const entry of value) {
        if (entry === "emoticon" || entry === "sticker") out.push(entry);
    }
    return out.length > 0 ? out : ["emoticon", "sticker"];
}

/** `m.room.parent` is keyed by the PARENT space's id (wildcard state key). */
function parentSpaceIds(room: Room): string[] {
    const parents: string[] = [];
    for (const event of room.currentState.getStateEvents("m.room.parent")) {
        if (!event || event.isRedacted()) continue;
        const via = asRecord(event.getContent())["via"];
        // A link with no `via` is a REMOVED link, not a live one.
        if (!Array.isArray(via) || via.length === 0) continue;
        const roomId = event.getStateKey();
        if (roomId) parents.push(roomId);
    }
    return parents;
}

/** Parse one pack state event; `null` when it is unusable for `usage`. */
function packFromEvent(
    event: MatrixEvent,
    room: Room,
    usage: ImagePackUsage,
    source: ImagePackView["source"],
): ImagePackView | null {
    if (event.isRedacted()) return null;
    const content = asRecord(event.getContent());
    const pack = asRecord(content["pack"]);
    if (!usagesOf(pack["usage"]).includes(usage)) return null;

    const displayName = asString(pack["display_name"]) || room.name || room.roomId;
    const avatarUrl = asString(pack["avatar_url"]);
    const emotes: ImageEmoteView[] = [];
    // MSC2545 drafts and the `im.ponies` packs in the wild name the map
    // `images`; read either rather than guessing which one a room carries.
    const declared = content["images"] ?? content["emotes"];
    for (const [shortcode, raw] of Object.entries(asRecord(declared))) {
        if (!SHORTCODE.test(shortcode)) continue;
        const emote = asRecord(raw);
        const url = asString(emote["url"]);
        if (!url.startsWith("mxc://")) continue;
        // Per-emote usage narrows the pack's; both default to "both".
        if (emote["usage"] !== undefined && !usagesOf(emote["usage"]).includes(usage)) continue;
        emotes.push({ shortcode, url, body: asString(emote["body"]) || shortcode, usage, packName: displayName });
    }
    if (emotes.length === 0) return null;
    return { roomId: room.roomId, displayName, source, avatarUrl: avatarUrl || null, emotes };
}

/**
 * Read pack declarations out of a room's state. A room may declare several
 * packs, one per state key; `stateKeys` narrows to the ones a global pin names
 * (`null` = every pack the room declares).
 *
 * Stable state wins over legacy under the same state key: a client that
 * upgraded its pack wrote the new event deliberately.
 */
export function readPacks(
    matrix: PackMatrix,
    packRoomId: string,
    usage: ImagePackUsage,
    source: ImagePackView["source"],
    stateKeys: readonly string[] | null = null,
): { key: string; pack: ImagePackView }[] {
    const room = matrix.getRoom(packRoomId);
    if (!room) return [];
    const byKey = new Map<string, MatrixEvent>();
    for (const type of [LEGACY_PACK, STABLE_PACK]) {
        for (const event of room.currentState.getStateEvents(type)) {
            if (!event || event.isRedacted()) continue;
            const stateKey = event.getStateKey() ?? "";
            if (stateKeys && !stateKeys.includes(stateKey)) continue;
            byKey.set(stateKey, event); // stable overwrites legacy
        }
    }
    const out: { key: string; pack: ImagePackView }[] = [];
    for (const [stateKey, event] of [...byKey].sort(([a], [b]) => a.localeCompare(b))) {
        const pack = packFromEvent(event, room, usage, source);
        if (pack) out.push({ key: `${packRoomId}\u0000${stateKey}`, pack });
    }
    return out;
}

/**
 * Packs the user enabled everywhere, as `pack room → state keys`.
 *
 * MSC2545 `m.image_pack.rooms` (legacy `im.ponies.emote_rooms`) is
 * `{ rooms: { "!packroom": { "<state_key>": {} } } }`: a GLOBAL list, not
 * keyed by the room being viewed. Stable account data wins when present.
 */
export function globalPackRooms(matrix: PackMatrix): Map<string, string[]> {
    const read = (type: string): Map<string, string[]> | null => {
        const content = matrix.getAccountData(type)?.getContent();
        if (!content) return null;
        const out = new Map<string, string[]>();
        for (const [roomId, keys] of Object.entries(asRecord(asRecord(content)["rooms"]))) {
            const stateKeys = Object.keys(asRecord(keys));
            if (stateKeys.length > 0) out.set(roomId, stateKeys);
        }
        return out;
    };
    return read(STABLE_PINS) ?? read(LEGACY_PINS) ?? new Map();
}

/**
 * Resolve packs for one room: nearest source first, deduped by pack (room +
 * state key). The room's own packs, then its ancestor spaces' packs (nearer
 * space first), then the packs the user enabled globally.
 */
export function snapshotImagePacks(
    matrix: PackMatrix,
    roomId: string,
    usage: ImagePackUsage,
): ImagePackView[] {
    const out: ImagePackView[] = [];
    const seen = new Set<string>();
    const add = (packs: readonly { key: string; pack: ImagePackView }[]): void => {
        for (const { key, pack } of packs) {
            if (seen.has(key)) continue;
            seen.add(key);
            out.push(pack);
        }
    };

    add(readPacks(matrix, roomId, usage, "room"));

    // Walk up the space hierarchy breadth-first: a nearer space's pack beats a
    // grandparent's. Depth-capped and visited-guarded against cycles.
    const room = matrix.getRoom(roomId);
    if (room) {
        const queue = parentSpaceIds(room).map((id) => ({ id, depth: 1 }));
        const visited = new Set<string>([roomId, ...queue.map((entry) => entry.id)]);
        while (queue.length > 0) {
            const next = queue.shift()!;
            if (next.depth > MAX_SPACE_DEPTH) break;
            const space = matrix.getRoom(next.id);
            if (!space) continue;
            add(readPacks(matrix, next.id, usage, "space"));
            for (const parentId of parentSpaceIds(space)) {
                if (visited.has(parentId)) continue;
                visited.add(parentId);
                queue.push({ id: parentId, depth: next.depth + 1 });
            }
        }
    }

    for (const [packRoomId, stateKeys] of globalPackRooms(matrix)) {
        add(readPacks(matrix, packRoomId, usage, "global", stateKeys));
    }
    return out;
}

/**
 * Per-room pack feeds, rebuilt on any invalidation signal.
 *
 * Packs live in state of OTHER rooms (pinned packs, ancestor spaces), so every
 * candidate listener is a rebuild-everything signal: the room state we care
 * about is far cheaper to recompute than to track precisely.
 */
export class ImagePackTracker {
    private readonly matrix: MatrixClient;
    private readonly feeds = new Map<string, Observable<ImagePackView[]>>();
    private readonly usage: ImagePackUsage;
    private readonly onRoomState: (event: MatrixEvent) => void;
    private readonly onSync: () => void;
    private readonly onAccountData: (event: MatrixEvent) => void;
    /** Last published snapshot per room, serialised, so a no-op rebuild publishes nothing. */
    private readonly published = new Map<string, string>();

    public constructor(matrix: MatrixClient, usage: ImagePackUsage = "emoticon") {
        this.matrix = matrix;
        this.usage = usage;
        this.onRoomState = (event) => {
            const type = event.getType();
            if (type === STABLE_PACK || type === LEGACY_PACK || type === "m.room.parent") this.rebuildAll();
        };
        this.onSync = () => this.rebuildAll();
        this.onAccountData = (event) => {
            const type = event.getType();
            if (type === STABLE_PINS || type === LEGACY_PINS) this.rebuildAll();
        };
        this.matrix.on(RoomStateEvent.Events, this.onRoomState);
        // Account data (the global pin lists) arrives as a client event.
        this.matrix.on(ClientEvent.AccountData, this.onAccountData);
        this.matrix.on(ClientEvent.Sync, this.onSync);
    }

    public packs(roomId: string): Subscribable<ImagePackView[]> {
        let feed = this.feeds.get(roomId);
        if (!feed) {
            feed = new Observable<ImagePackView[]>([]);
            this.feeds.set(roomId, feed);
            this.rebuild(roomId);
        }
        return feed;
    }

    public detachAll(): void {
        this.matrix.removeListener(RoomStateEvent.Events, this.onRoomState);
        this.matrix.removeListener(ClientEvent.AccountData, this.onAccountData);
        this.matrix.removeListener(ClientEvent.Sync, this.onSync);
        this.feeds.clear();
        this.published.clear();
    }

    private rebuild(roomId: string): void {
        const feed = this.feeds.get(roomId);
        if (!feed) return;
        // Sync fires constantly; recompute is cheap, but a fresh array identity
        // would re-render every picker and timeline that holds the feed.
        const next = snapshotImagePacks(this.matrix, roomId, this.usage);
        const key = JSON.stringify(next);
        if (this.published.get(roomId) === key) return;
        this.published.set(roomId, key);
        feed.set(next);
    }

    private rebuildAll(): void {
        for (const roomId of this.feeds.keys()) this.rebuild(roomId);
    }
}
