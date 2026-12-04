import { ClientEvent, RoomStateEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";

import type {
    GlobalImagePackView,
    ImageEmoteView,
    ImagePackDraft,
    ImagePackImage,
    ImagePackUsage,
    ImagePackView,
    RoomImagePack,
    Subscribable,
} from "../contract.ts";
import { Observable } from "../observable.ts";
import { LEGACY_PACK, LEGACY_PINS, LEGACY_USER_PACK, STABLE_PACK, STABLE_PINS, STABLE_USER_PACK } from "./image-pack-keys.ts";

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
 * Packs are resolved in this order: the user's personal pack (`m.image_pack`
 * account data, legacy `im.ponies.user_emotes`), the room's own packs, packs
 * inherited through its space hierarchy, then packs the user enabled globally. Emotes are
 * filtered to one usage, so stickers reuse this whole model later.
 */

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

/** The declared usage list, verbatim (no defaulting): what the editor shows. */
function declaredUsage(value: unknown): ImagePackUsage[] {
    if (!Array.isArray(value)) return [];
    return value.filter((entry): entry is ImagePackUsage => entry === "emoticon" || entry === "sticker");
}

/**
 * The editable shape of one pack's content, unfiltered by usage. Images with an
 * out-of-grammar shortcode or a non-mxc url are dropped: they could not be
 * rendered or round-tripped, and saving the pack clears them.
 */
export function draftFromContent(content: Readonly<Record<string, unknown>>): ImagePackDraft {
    const pack = asRecord(content["pack"]);
    const images: ImagePackImage[] = [];
    for (const [shortcode, raw] of Object.entries(declaredImages(content))) {
        const image = asRecord(raw);
        const url = asString(image["url"]);
        if (!SHORTCODE.test(shortcode) || !url.startsWith("mxc://")) continue;
        images.push({ shortcode, url, body: asString(image["body"]), usage: declaredUsage(image["usage"]) });
    }
    return {
        displayName: asString(pack["display_name"]),
        avatarUrl: asString(pack["avatar_url"]) || null,
        usage: declaredUsage(pack["usage"]),
        images,
    };
}

/**
 * A room's live pack events by state key: stable wins over legacy under the
 * same key (a client that upgraded its pack wrote the new event deliberately).
 * Empty content — how a pack is deleted — counts as no pack.
 */
function packEvents(room: Room, stateKeys: readonly string[] | null = null): Map<string, MatrixEvent> {
    const byKey = new Map<string, MatrixEvent>();
    for (const type of [LEGACY_PACK, STABLE_PACK]) {
        for (const event of room.currentState.getStateEvents(type)) {
            if (!event || event.isRedacted()) continue;
            const stateKey = event.getStateKey() ?? "";
            if (stateKeys && !stateKeys.includes(stateKey)) continue;
            if (Object.keys(asRecord(event.getContent())).length === 0) {
                // An emptied stable pack hides the legacy one under its key.
                if (type === STABLE_PACK) byKey.delete(stateKey);
                continue;
            }
            byKey.set(stateKey, event);
        }
    }
    return new Map([...byKey].sort(([a], [b]) => a.localeCompare(b)));
}

/** Where a pack came from, for {@link packFromContent}. */
interface PackOrigin {
    roomId: string;
    stateKey: string;
    /** Name used when the pack declares none. */
    fallbackName: string;
    source: ImagePackView["source"];
}

/** Parse one pack's content; `null` when it is unusable for `usage`. */
function packFromContent(
    content: Record<string, unknown>,
    origin: PackOrigin,
    usage: ImagePackUsage,
): ImagePackView | null {
    const pack = asRecord(content["pack"]);
    if (!usagesOf(pack["usage"]).includes(usage)) return null;

    const displayName = asString(pack["display_name"]) || origin.fallbackName;
    const avatarUrl = asString(pack["avatar_url"]);
    const emotes: ImageEmoteView[] = [];
    for (const [shortcode, raw] of Object.entries(declaredImages(content))) {
        if (!SHORTCODE.test(shortcode)) continue;
        const emote = asRecord(raw);
        const url = asString(emote["url"]);
        if (!url.startsWith("mxc://")) continue;
        // Per-emote usage narrows the pack's; both default to "both".
        if (emote["usage"] !== undefined && !usagesOf(emote["usage"]).includes(usage)) continue;
        emotes.push({ shortcode, url, body: asString(emote["body"]) || shortcode, usage, packName: displayName });
    }
    if (emotes.length === 0) return null;
    return {
        roomId: origin.roomId,
        stateKey: origin.stateKey,
        displayName,
        source: origin.source,
        avatarUrl: avatarUrl || null,
        emotes,
    };
}

/** What the personal pack is called when it declares no name. */
export const PERSONAL_PACK_NAME = "Your emoji";

/**
 * The user's personal pack content. The stable type wins whenever it EXISTS,
 * even emptied: clearing it is how a user who migrated deletes their pack, and
 * the legacy pack must not come back from behind it. `null` = no pack.
 */
function personalContent(matrix: PackMatrix): Record<string, unknown> | null {
    const stable = matrix.getAccountData(STABLE_USER_PACK)?.getContent();
    const content = stable ?? matrix.getAccountData(LEGACY_USER_PACK)?.getContent();
    const record = asRecord(content);
    return Object.keys(record).length > 0 ? record : null;
}

/** The personal pack, for the editor (unfiltered by usage). */
export function snapshotPersonalPack(matrix: PackMatrix): ImagePackDraft | null {
    const content = personalContent(matrix);
    return content ? draftFromContent(content) : null;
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
    const out: { key: string; pack: ImagePackView }[] = [];
    for (const { key, content, origin } of roomPackSources(matrix, packRoomId, source, stateKeys)) {
        const pack = packFromContent(content, origin, usage);
        if (pack) out.push({ key, pack });
    }
    return out;
}

/** One declared pack, before it is filtered to a usage. */
interface PackSource {
    /** Dedup key: pack room + state key, or `personal`. */
    key: string;
    content: Record<string, unknown>;
    origin: PackOrigin;
}

/** The packs a room declares, as raw content in state-key order. */
function roomPackSources(
    matrix: PackMatrix,
    packRoomId: string,
    source: ImagePackView["source"],
    stateKeys: readonly string[] | null = null,
): PackSource[] {
    const room = matrix.getRoom(packRoomId);
    if (!room) return [];
    return [...packEvents(room, stateKeys)].map(([stateKey, event]) => ({
        key: `${packRoomId}\u0000${stateKey}`,
        content: asRecord(event.getContent()),
        origin: { roomId: packRoomId, stateKey, fallbackName: room.name || room.roomId, source },
    }));
}

/**
 * Every pack `roomId` can use, in resolution order and deduped by pack: the
 * user's personal pack, the room's own packs, its ancestor spaces' packs
 * (nearer space first), then the packs the user enabled globally. The one
 * walk behind both the pickers and the sticker info lookup, so they agree.
 */
function* packSources(matrix: PackMatrix, roomId: string): Generator<PackSource> {
    const seen = new Set<string>();
    function* fresh(sources: Iterable<PackSource>): Generator<PackSource> {
        for (const source of sources) {
            if (seen.has(source.key)) continue;
            seen.add(source.key);
            yield source;
        }
    }

    // The user's own pack first: their emoji are the ones they reach for,
    // and a shortcode they chose should win over a room's.
    const personal = personalContent(matrix);
    if (personal) {
        yield* fresh([
            {
                key: "personal",
                content: personal,
                origin: { roomId: "", stateKey: "", fallbackName: PERSONAL_PACK_NAME, source: "personal" },
            },
        ]);
    }

    yield* fresh(roomPackSources(matrix, roomId, "room"));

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
            yield* fresh(roomPackSources(matrix, next.id, "space"));
            for (const parentId of parentSpaceIds(space)) {
                if (visited.has(parentId)) continue;
                visited.add(parentId);
                queue.push({ id: parentId, depth: next.depth + 1 });
            }
        }
    }

    for (const [packRoomId, stateKeys] of globalPackRooms(matrix)) {
        yield* fresh(roomPackSources(matrix, packRoomId, "global", stateKeys));
    }
}

/**
 * A pack's image map. MSC2545 drafts and the `im.ponies` packs in the wild
 * name it `images` or `emotes`; read either rather than guessing.
 */
function declaredImages(content: Record<string, unknown>): Record<string, unknown> {
    return asRecord(content["images"] ?? content["emotes"]);
}

/**
 * The raw `info` the first pack `roomId` resolves declares for the image at
 * `url`, or `undefined`. Untrusted: the sticker writer sanitizes it.
 */
export function declaredImageInfo(matrix: PackMatrix, roomId: string, url: string): unknown {
    for (const { content } of packSources(matrix, roomId)) {
        for (const raw of Object.values(declaredImages(content))) {
            const image = asRecord(raw);
            if (image["url"] === url && image["info"] !== undefined) return image["info"];
        }
    }
    return undefined;
}

/** The content of the pack under `stateKey` in `roomId` as readers see it; `null` if none. */
export function currentPackContent(matrix: PackMatrix, roomId: string, stateKey: string): Record<string, unknown> | null {
    const room = matrix.getRoom(roomId);
    const event = room ? packEvents(room, [stateKey]).get(stateKey) : undefined;
    return event ? asRecord(event.getContent()) : null;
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
 * Resolve packs for one room, deduped by pack (room + state key): the user's
 * personal pack, the room's own packs, then its ancestor spaces' packs (nearer
 * space first), then the packs the user enabled globally.
 */
export function snapshotImagePacks(
    matrix: PackMatrix,
    roomId: string,
    usage: ImagePackUsage,
): ImagePackView[] {
    const out: ImagePackView[] = [];
    for (const { content, origin } of packSources(matrix, roomId)) {
        const pack = packFromContent(content, origin, usage);
        if (pack) out.push(pack);
    }
    return out;
}

/** The packs `roomId` declares, for the editor. */
export function snapshotRoomPacks(matrix: PackMatrix, roomId: string): RoomImagePack[] {
    const room = matrix.getRoom(roomId);
    if (!room) return [];
    const global = globalPackRooms(matrix).get(roomId) ?? [];
    return [...packEvents(room)].map(([stateKey, event]) => ({
        roomId,
        stateKey,
        enabledEverywhere: global.includes(stateKey),
        ...draftFromContent(asRecord(event.getContent())),
    }));
}

/** Every pack enabled everywhere, named where its room is known. */
export function snapshotGlobalPacks(matrix: PackMatrix): GlobalImagePackView[] {
    const out: GlobalImagePackView[] = [];
    for (const [roomId, stateKeys] of globalPackRooms(matrix)) {
        const room = matrix.getRoom(roomId);
        const events = room ? packEvents(room, stateKeys) : new Map<string, MatrixEvent>();
        for (const stateKey of stateKeys) {
            const event = events.get(stateKey);
            const draft = event ? draftFromContent(asRecord(event.getContent())) : null;
            out.push({
                roomId,
                stateKey,
                displayName: draft ? draft.displayName || room?.name || null : null,
                roomName: room?.name ?? null,
                imageCount: draft ? draft.images.length : null,
            });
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
    private readonly usage: ImagePackUsage;
    /** Every live feed by key, with how to recompute it. */
    private readonly feeds = new Map<string, { feed: Observable<unknown>; compute: () => unknown; last: string }>();
    private readonly onRoomState: (event: MatrixEvent) => void;
    private readonly onSync: () => void;
    private readonly onAccountData: (event: MatrixEvent) => void;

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
            if (type === STABLE_PINS || type === LEGACY_PINS || type === STABLE_USER_PACK || type === LEGACY_USER_PACK) {
                this.rebuildAll();
            }
        };
        this.matrix.on(RoomStateEvent.Events, this.onRoomState);
        // Account data (the global pin lists) arrives as a client event.
        this.matrix.on(ClientEvent.AccountData, this.onAccountData);
        this.matrix.on(ClientEvent.Sync, this.onSync);
    }

    /** Resolved packs for the picker and renderer (usage-filtered). */
    public packs(roomId: string): Subscribable<ImagePackView[]> {
        return this.feed(`resolved:${roomId}`, () => snapshotImagePacks(this.matrix, roomId, this.usage));
    }

    /** Resolved sticker packs for the sticker picker (same order as `packs`). */
    public stickerPacks(roomId: string): Subscribable<ImagePackView[]> {
        return this.feed(`stickers:${roomId}`, () => snapshotImagePacks(this.matrix, roomId, "sticker"));
    }

    /** The packs `roomId` itself declares, for the editor. */
    public roomPacks(roomId: string): Subscribable<RoomImagePack[]> {
        return this.feed(`room:${roomId}`, () => snapshotRoomPacks(this.matrix, roomId));
    }

    /** Packs enabled everywhere. */
    public globalPacks(): Subscribable<GlobalImagePackView[]> {
        return this.feed("global", () => snapshotGlobalPacks(this.matrix));
    }

    /** The user's personal pack, for the editor. */
    public personalPack(): Subscribable<ImagePackDraft | null> {
        return this.feed("personal", () => snapshotPersonalPack(this.matrix));
    }

    public detachAll(): void {
        this.matrix.removeListener(RoomStateEvent.Events, this.onRoomState);
        this.matrix.removeListener(ClientEvent.AccountData, this.onAccountData);
        this.matrix.removeListener(ClientEvent.Sync, this.onSync);
        this.feeds.clear();
    }

    private feed<T>(key: string, compute: () => T): Subscribable<T> {
        let entry = this.feeds.get(key);
        if (!entry) {
            const value = compute();
            entry = { feed: new Observable<unknown>(value), compute, last: JSON.stringify(value) };
            this.feeds.set(key, entry);
        }
        return entry.feed as Observable<T>;
    }

    private rebuildAll(): void {
        // Sync fires constantly; recompute is cheap, but a fresh array identity
        // would re-render every picker and timeline that holds the feed.
        for (const entry of this.feeds.values()) {
            const next = entry.compute();
            const serial = JSON.stringify(next);
            if (serial === entry.last) continue;
            entry.last = serial;
            entry.feed.set(next);
        }
    }
}
