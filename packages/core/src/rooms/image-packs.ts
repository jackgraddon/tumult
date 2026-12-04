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
 * Packs are resolved nearest-source-first: the room's own pack, then packs
 * pinned to it, then packs inherited through its space hierarchy. Emotes are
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

/** `m.room.parent` / `m.space.child` are keyed by the OTHER room's id. */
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

/**
 * Read one pack declaration out of a room's state. Returns `null` when the
 * room declares no pack (or the declaration is unusable).
 *
 * Stable state wins over the legacy event when a room carries both: a client
 * that upgraded its pack wrote the new event deliberately.
 */
export function readPack(
    matrix: PackMatrix,
    packRoomId: string,
    usage: ImagePackUsage,
    source: ImagePackView["source"],
): ImagePackView | null {
    const room = matrix.getRoom(packRoomId);
    if (!room) return null;
    const stable = room.currentState.getStateEvents(STABLE_PACK, "");
    const legacy = room.currentState.getStateEvents(LEGACY_PACK, "");
    const event = stable && !stable.isRedacted() ? stable : legacy && !legacy.isRedacted() ? legacy : null;
    if (!event) return null;

    const content = asRecord(event.getContent());
    const pack = asRecord(content["pack"]);
    const declared = usagesOf(pack["usage"]);
    if (!declared.includes(usage)) return null;

    const displayName = asString(pack["display_name"]) || room.name || packRoomId;
    const avatarUrl = asString(pack["avatar_url"]);
    const emotes: ImageEmoteView[] = [];
    for (const [shortcode, raw] of Object.entries(asRecord(content["emotes"]))) {
        if (!SHORTCODE.test(shortcode)) continue;
        const emote = asRecord(raw);
        const url = asString(emote["url"]);
        if (!url.startsWith("mxc://")) continue;
        // Per-emote usage narrows the pack's; both default to "both".
        if (!usagesOf(emote["usage"]).includes(usage)) continue;
        emotes.push({
            shortcode,
            url,
            body: asString(emote["body"]) || shortcode,
            usage,
            packName: displayName,
        });
    }
    if (emotes.length === 0) return null;
    return { roomId: packRoomId, displayName, source, avatarUrl: avatarUrl || null, emotes };
}

/**
 * Pack room ids pinned to `roomId` in account data, stable shape first.
 * Legacy `im.ponies.emote_rooms` keys packs as an OBJECT, not an array.
 */
export function pinnedPackRooms(matrix: PackMatrix, roomId: string): string[] {
    const stable = asRecord(matrix.getAccountData(STABLE_PINS)?.getContent());
    const stableRooms = asRecord(stable["rooms"]);
    const fromStable = stableRooms[roomId];
    if (Array.isArray(fromStable) && fromStable.length > 0) {
        return fromStable.filter((id): id is string => typeof id === "string");
    }
    const legacy = asRecord(matrix.getAccountData(LEGACY_PINS)?.getContent());
    const legacyRooms = asRecord(legacy["rooms"]);
    return Object.keys(asRecord(legacyRooms[roomId]));
}

/**
 * Resolve packs for one room: nearest source first, deduped by declaring room.
 *
 * The room's own pack wins over a pin of the same room (the `source` then
 * reads `room`), because the user is looking at that room's pack directly.
 */
export function snapshotImagePacks(
    matrix: PackMatrix,
    roomId: string,
    usage: ImagePackUsage,
): ImagePackView[] {
    const out: ImagePackView[] = [];
    const seen = new Set<string>();
    const add = (pack: ImagePackView | null): void => {
        if (!pack || seen.has(pack.roomId)) return;
        seen.add(pack.roomId);
        out.push(pack);
    };

    add(readPack(matrix, roomId, usage, "room"));
    for (const packRoomId of pinnedPackRooms(matrix, roomId)) add(readPack(matrix, packRoomId, usage, "global"));

    // Walk up the space hierarchy breadth-first: a pack pinned to a nearer
    // space beats one from a grandparent.
    const room = matrix.getRoom(roomId);
    if (!room) return out;
    const queue = parentSpaceIds(room).map((id) => ({ id, depth: 1 }));
    const visited = new Set<string>([roomId, ...queue.map((entry) => entry.id)]);
    while (queue.length > 0) {
        const next = queue.shift();
        if (!next || next.depth > MAX_SPACE_DEPTH) break;
        const space = matrix.getRoom(next.id);
        if (!space) continue;
        // A space can carry its own pack as well as pin packs for its members.
        add(readPack(matrix, next.id, usage, "space"));
        for (const packRoomId of pinnedPackRooms(matrix, next.id)) add(readPack(matrix, packRoomId, usage, "space"));
        for (const parentId of parentSpaceIds(space)) {
            if (visited.has(parentId)) continue;
            visited.add(parentId);
            queue.push({ id: parentId, depth: next.depth + 1 });
        }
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

    public constructor(matrix: MatrixClient, usage: ImagePackUsage = "emoticon") {
        this.matrix = matrix;
        this.usage = usage;
        this.onRoomState = (event) => {
            const type = event.getType();
            if (type === STABLE_PACK || type === LEGACY_PACK || type === "m.room.parent") this.rebuildAll();
        };
        this.onSync = () => this.rebuildAll();
        this.matrix.on(RoomStateEvent.Events, this.onRoomState);
        // Account data (the global pin lists) arrives as a client event.
        this.matrix.on(ClientEvent.AccountData, this.onSync);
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
        this.matrix.removeListener(ClientEvent.AccountData, this.onSync);
        this.matrix.removeListener(ClientEvent.Sync, this.onSync);
        this.feeds.clear();
    }

    private rebuild(roomId: string): void {
        const feed = this.feeds.get(roomId);
        if (!feed) return;
        feed.set(snapshotImagePacks(this.matrix, roomId, this.usage));
    }

    private rebuildAll(): void {
        for (const roomId of this.feeds.keys()) this.rebuild(roomId);
    }
}
