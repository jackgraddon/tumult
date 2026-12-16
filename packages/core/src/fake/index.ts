import type {
    AttachmentSendResult,
    OutgoingAttachment,
    SendAttachmentsOptions,
    VoiceSettings,
    VoiceVideoSource,
    VoiceView,
    CallView,
    ChatClient,
    ConnectionState,
    CreateChannelParams,
    CreateDmParams,
    CreateGroupParams,
    CreateSpaceParams,
    DeviceView,
    EncryptedAttachment,
    EmoteRef,
    GlobalImagePackView,
    ImagePackDraft,
    ImageEmoteView,
    ImagePackUsage,
    ImagePackView,
    RoomImagePack,
    MemberView,
    MessageView,
    NotificationPermission,
    NotificationState,
    OwnActivityView,
    OwnPresenceState,
    OwnPresenceView,
    PresenceState,
    ProfileView,
    PublicRoomView,
    RoomPowerLevelsView,
    RoomSettingsPatch,
    RoomSummary,
    SearchPage,
    SecurityStatus,
    SessionView,
    Subscribable,
    ThreadSummary,
    TypingState,
    UrlPreview,
    UrlPreviewRequest,
    UserSearchResult,
    VerificationState,
} from "../contract.ts";
import { ACTIVITY_FIELD_KEY, BEEPER_LINK_PREVIEWS_KEY, CALL_MEMBER_EVENT_TYPE } from "../contract.ts";
import { Observable } from "../observable.ts";
import { attachmentContent } from "../rooms/attachment-content.ts";
import { formatEmoteBody } from "../rooms/emotes.ts";
import { packContent } from "../rooms/image-pack-writes.ts";
import { stickerContent } from "../rooms/stickers.ts";
import { fallbackName } from "../rooms/profile.ts";
import { assertProfileFieldKey } from "../rooms/profile-fields.ts";

/** In-memory cap: dropping the head must not break scroll anchoring. */
export const FAKE_TIMELINE_CAP = 500;

/** The fake homeserver's `m.upload.size`: small, so the smoke test can exceed it cheaply. */
export const FAKE_UPLOAD_LIMIT = 2 * 1024 * 1024;

function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

const SENDERS = ["@alice:example.com", "@bob:example.com", "@carol:example.com", "@dave:example.com"];
const DM_NAMES = ["Alice", "Bob", "Carol", "Dave", "Erin", "Frank", "Grace", "Heidi", "Ivan", "Judy"];

/** The fake homeserver's public directory, so Explore has real results to show. */
const PUBLIC_ROOMS: PublicRoomView[] = [
    { roomId: "!pub-lounge:fake", name: "The Lounge", topic: "General chatter for everyone", memberCount: 1284, avatarUrl: null },
    { roomId: "!pub-dev:fake", name: "Developers", topic: "Build things together", memberCount: 417, avatarUrl: null },
    { roomId: "!pub-gaming:fake", name: "Gaming", topic: "What are you playing?", memberCount: 923, avatarUrl: null },
    { roomId: "!pub-music:fake", name: "Music", topic: "Share what you're listening to", memberCount: 302, avatarUrl: null },
    { roomId: "!pub-help:fake", name: "Help & Support", topic: "Questions welcome", memberCount: 88, avatarUrl: null },
];
const SELF_ID = "@demo:example.com";
const BODIES = [
    "hey, did anyone see the new build?",
    "shipping the shell today, theme tokens and all",
    "this nesting goes four levels deep — check the rail",
    "diamond room: I render under both parents",
    "late decryption demo: I upgrade in ~4s",
    "mention @alice look at this",
];

export interface FakeOptions {
    seed?: number;
}

function msg(
    id: string,
    senderId: string,
    body: string,
    timestamp: number,
    extra: Partial<MessageView> = {},
): MessageView {
    return {
        id,
        type: "m.room.message",
        senderId,
        senderName: senderId.slice(1).split(":")[0] ?? senderId,
        senderAvatarUrl: null,
        body,
        timestamp,
        status: "sent",
        decryption: "ok",
        content: { msgtype: "m.text", body },
        reactions: [],
        readBy: [],
        relatedEvents: [],
        edited: false,
        redacted: false,
        reply: null,
        ...extra,
    };
}

/**
 * Loadable stand-in for `mxc://fake/media/*`: a real SVG, deliberately fixed
 * at 100x100 so its natural size can NEVER match the event's `info` dims —
 * the browser smoke test only proves the reserved box comes from the dims
 * (and survives decode) if the decoded bytes cannot explain it. Anything
 * else (notably `mxc://fake/avatar-*`) passes through untouched: avatars
 * rely on the initials fallback.
 */
function fixtureMedia(uri: string): string | null {
    if (!/^mxc:\/\/fake\/media\//.test(uri)) return null;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100%" height="100%" fill="#5d6d7e"/></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * The fake's seed custom-emoji pack, declared by Guild A's #general and
 * enabled everywhere. `mxc://fake/media/*` resolves to a loadable SVG, so a
 * rendered custom emote is provable in the browser smoke test.
 */
const FAKE_PACK_ROOM = "!a-general:fake";
const FAKE_EMOTE_PACK: ImagePackDraft = {
    displayName: "Tumult Pack",
    avatarUrl: null,
    usage: [],
    images: [
        { shortcode: "blobcat", url: "mxc://fake/media/emote-blobcat", body: "Blobcat", usage: [] },
        { shortcode: "party_parrot", url: "mxc://fake/media/emote-party-parrot", body: "Party Parrot", usage: [] },
    ],
};

/** The fake account's personal pack (`m.image_pack` account data). */
const FAKE_PERSONAL_PACK: ImagePackDraft = {
    displayName: "",
    avatarUrl: null,
    usage: [],
    images: [{ shortcode: "wave_cat", url: "mxc://fake/media/emote-wave-cat", body: "Waving cat", usage: [] }],
};

/** A draft's images usable as `usage`, as the real reader resolves them. */
function fakePackView(
    roomId: string,
    stateKey: string,
    draft: ImagePackDraft,
    roomName: string,
    source: ImagePackView["source"],
    usage: ImagePackUsage = "emoticon",
): ImagePackView | null {
    const allows = (declared: readonly ImagePackUsage[]): boolean => declared.length === 0 || declared.includes(usage);
    if (!allows(draft.usage)) return null;
    const displayName = draft.displayName || roomName || roomId;
    const emotes = draft.images
        .filter((image) => allows(image.usage))
        .map((image) => ({
            shortcode: image.shortcode,
            url: image.url,
            body: image.body || image.shortcode,
            usage,
            packName: displayName,
        }));
    return emotes.length > 0 ? { roomId, stateKey, displayName, source, avatarUrl: draft.avatarUrl, emotes } : null;
}

function buildRooms(now: number): RoomSummary[] {
    const rooms: RoomSummary[] = [];
    const space = (id: string, name: string, parents: string[] = [], unread = 0, highlight = 0, favourite = false, favouriteOrder: number | null = null): void => {
        rooms.push({
            id,
            name,
            topic: null,
            avatarUrl: null,
            isSpace: true,
            parentSpaceIds: parents,
            lastActivityTs: now,
            unreadCount: unread,
            highlightCount: highlight,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite,
            favouriteOrder,
            muted: false,
        });
    };
    const chan = (id: string, name: string, parents: string[] = [], unread = 0, highlight = 0, favourite = false, favouriteOrder: number | null = null): void => {
        rooms.push({
            id,
            name,
            topic: `${name} discussion`,
            avatarUrl: null,
            isSpace: false,
            parentSpaceIds: parents,
            lastActivityTs: now,
            unreadCount: unread,
            highlightCount: highlight,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite,
            favouriteOrder,
            muted: false,
        });
    };

    // Guild 1: 4-level nesting.
    space("!guild-a:fake", "Guild A");
    space("!a-l1:fake", "Announcements", ["!guild-a:fake"], 3);
    space("!a-l2:fake", "Releases", ["!a-l1:fake"], 5, 1);
    space("!a-l3:fake", "Canary", ["!a-l2:fake"], 120, 2);
    chan("!a-general:fake", "general", ["!guild-a:fake"], 7);
    chan("!a-deep:fake", "deep-note", ["!a-l3:fake"]);

    // Guild 2: 65-room space.
    space("!guild-b:fake", "Big Guild", [], 150, 3);
    for (let i = 0; i < 65; i++) {
        chan(`!b-${i}:fake`, `channel-${String(i).padStart(2, "0")}`, ["!guild-b:fake"], i % 7 === 0 ? 99 + i : 0, i === 3 ? 1 : 0);
    }

    // Guild 3: diamond + shared subspace + reachable cycle.
    space("!guild-c:fake", "Guild C");
    space("!c-left:fake", "Left", ["!guild-c:fake"]);
    space("!c-right:fake", "Right", ["!guild-c:fake"]);
    chan("!c-shared-room:fake", "shared-room", ["!c-left:fake", "!c-right:fake"], 4);
    space("!c-sub:fake", "Shared Sub", ["!c-left:fake", "!c-right:fake"]);
    chan("!c-sub-room:fake", "sub-note", ["!c-sub:fake"]);
    space("!c-cyc1:fake", "Cyc One", ["!guild-c:fake", "!c-cyc2:fake"]);
    space("!c-cyc2:fake", "Cyc Two", ["!c-cyc1:fake"]);
    chan("!c-cyc-room:fake", "cycle-note", ["!c-cyc1:fake"]);

    // Guild 4: plain small guild.
    space("!guild-d:fake", "Guild D");
    chan("!d-general:fake", "general", ["!guild-d:fake"], 1);
    chan("!d-random:fake", "random", ["!guild-d:fake"]);

    // Unreachable cycle: no path from any root → promotion exercises.
    space("!u-bbb:fake", "Unreachable Bee", ["!u-aaa:fake"]);
    space("!u-aaa:fake", "Unreachable Aye", ["!u-bbb:fake"]);
    chan("!u-note:fake", "lost-note", ["!u-aaa:fake"], 2);

    // Dangling parent → sanitised to orphan. Give it old activity so the DM tab's
    // default recency order starts with the newest real DM, not this fixture.
    chan("!dangling:fake", "dangling", ["!missing:fake"]);
    const dangling = rooms[rooms.length - 1];
    if (dangling) dangling.lastActivityTs = now - 24 * 3_600_000;

    // 10 orphans = DMs tab. Deliberately reverse-chronological relative to the
    // names so the default recency order is visibly different from A–Z.
    DM_NAMES.forEach((n, i) => {
        const id = `!dm-${i}:fake`;
        chan(id, n, [], i === 0 ? 105 : i, i === 1 ? 2 : 0);
        const room = rooms[rooms.length - 1];
        if (room) room.lastActivityTs = now - (DM_NAMES.length - i) * 3_600_000;
    });

    // Favourites for the rail's Favourites band: spread across guilds (the band
    // is global, not in-guild) plus one DM with no order to exercise
    // no-order-last sorting. Higher order sorts higher. These are room ids the
    // fake already has — mark them rather than re-creating them.
    const markFav = (id: RoomSummary["id"], order: number | null): void => {
        const found = rooms.find((r) => r.id === id);
        if (found) {
            found.favourite = true;
            found.favouriteOrder = order;
        }
    };
    markFav("!dm-2:fake", 7);
    markFav("!b-3:fake", 4);
    markFav("!a-general:fake", 2);
    markFav("!u-note:fake", null); // no order → sorts last

    // Marker sits mid-history in general so the "New messages" divider demos
    // out of the box; fake markRead is a no-op, so it never advances. General
    // is also public with a canonical alias so the settings dialog demos
    // non-default join rule / history / alias values.
    const general = rooms.find((r) => r.id === "!a-general:fake");
    if (general) {
        general.fullyReadEventId = "!a-general:fake:e18";
        general.joinRule = "public";
        general.historyVisibility = "joined";
        general.canonicalAlias = "#general:fake";
    }

    return rooms;
}

function buildTimeline(roomId: string, rand: () => number, now: number): MessageView[] {
    const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)] as T;
    const out: MessageView[] = [];
    const day = 86_400_000;
    const statuses = ["sent", "sent", "sent", "sending", "failed"] as const;
    const decryptions = ["ok", "ok", "ok", "ok", "pending", "failed"] as const;

    const count = roomId === "!b-0:fake" ? 2500 : 24;
    const start = now - 2 * day;
    for (let i = 0; i < count; i++) {
        const t = start + Math.floor((i / count) * 2 * day);
        // One inline reply per room so the quote block ships with the fake.
        const quoted = i === 12 ? out[5] : undefined;
        out.push(
            msg(
                `${roomId}:e${i}`,
                pick(SENDERS),
                pick(BODIES),
                t,
                {
                    status: pick(statuses),
                    decryption: pick(decryptions),
                    ...(quoted
                        ? {
                              reply: {
                                  eventId: quoted.id,
                                  senderId: quoted.senderId,
                                  senderName: quoted.senderName,
                                  body: quoted.body,
                              },
                          }
                        : {}),
                },
            ),
        );
    }

    // Deterministic showcase events appended at the end.
    out.push(
        msg(`${roomId}:reacted`, "@alice:example.com", "react to this", now - 7200_000, {
            reactions: [
                { emoji: "👍", count: 2, ownReacted: true, shortcode: null },
                { emoji: "❤️", count: 1, ownReacted: false, shortcode: null },
            ],
            readBy: ["@bob:example.com", "@carol:example.com"],
        }),
        // Redacted upstream: the redaction event itself never renders, only this tombstone.
        msg(`${roomId}:deleted`, "@bob:example.com", "Message deleted.", now - 7000_000, {
            redacted: true,
            content: {},
        }),
        msg(`${roomId}:poll`, "@alice:example.com", "Lunch poll", now - 3600_000, {
            type: "cc.jackg.tumult.demo.poll",
            content: { question: "Lunch?", options: ["ramen", "tacos", "salad"] },
        }),
        // Bridge metadata is folded onto the target by core; the fake seeds
        // the finished snapshot directly so the browser can assert the seam.
        msg(`${roomId}:bridge-target`, "@alice:example.com", "sent through iMessage", now - 3700_000, {
            relatedEvents: [
                {
                    id: `${roomId}:bridge-metadata`,
                    type: "org.example.tumult.delivery_update",
                    relationType: "m.reference",
                    targetId: `${roomId}:bridge-target`,
                    senderId: "@bridge:example.com",
                    timestamp: now - 3600_000,
                    kind: "metadata",
                    summary: "Related update: recipient acknowledged",
                    content: {
                        "m.relates_to": { rel_type: "m.reference", event_id: `${roomId}:bridge-target` },
                        state: "acknowledged",
                    },
                },
                {
                    id: `${roomId}:bridge-status`,
                    type: "com.beeper.message_send_status",
                    relationType: "m.reference",
                    targetId: `${roomId}:bridge-target`,
                    senderId: "@bridge:example.com",
                    timestamp: now - 3650_000,
                    kind: "delivery",
                    summary: "Delivered via iMessage to 1 person",
                    content: {
                        "m.relates_to": { rel_type: "m.reference", event_id: `${roomId}:bridge-target` },
                        network: "imessage",
                        status: "SUCCESS",
                        delivered_to_users: ["@bob:example.com"],
                    },
                },
            ],
        }),
        // A recognized metadata type with no relation is malformed: it stays a
        // row and gets the honest "can't display" fallback.
        msg(`${roomId}:bridge-malformed`, "@bridge:example.com", "", now - 3500_000, {
            type: "com.beeper.message_send_status",
            content: { network: "imessage", status: "SUCCESS" },
        }),
        msg(`${roomId}:future`, "@bob:example.com", "from the future", now - 1800_000, {
            type: "cc.jackg.tumult.unknown.future",
            content: { opaque: [1, 2, 3] },
        }),
        msg(`${roomId}:late`, "@carol:example.com", "keys arriving shortly…", now - 60_000, {
            decryption: "pending",
        }),
        // Media fixtures WITH `info` dims: landscape binds the max-width clamp,
        // portrait binds max-height — the browser smoke test pins both branches
        // of the reserved box against the theme tokens. The fixture bytes are a
        // fixed 100x100 SVG (fixtureMedia), so the dims are the ONLY thing that
        // can explain the measured box. No dims on the send echo
        // (sendMediaMessage), so that path still exercises the fallback.
        msg(`${roomId}:image-landscape`, "@alice:example.com", "landscape fixture", now - 50_000, {
            content: {
                msgtype: "m.image",
                body: "landscape fixture",
                url: "mxc://fake/media/1600x900",
                info: { mimetype: "image/svg+xml", size: 432, w: 1600, h: 900 },
            },
        }),
        msg(`${roomId}:image-portrait`, "@bob:example.com", "portrait fixture", now - 40_000, {
            content: {
                msgtype: "m.image",
                body: "portrait fixture",
                url: "mxc://fake/media/900x1600",
                info: { mimetype: "image/svg+xml", size: 432, w: 900, h: 1600 },
            },
        }),
        // Link previews: the first asks the (fake) homeserver, which answers
        // for example.com after a delay; the second carries a send-side
        // preview (MSC4095) and must render with no request at all.
        msg(`${roomId}:link`, "@alice:example.com", "write-up is at https://example.com/article ok", now - 30_000),
        msg(`${roomId}:link-embedded`, "@bob:example.com", "and https://embedded.example.org/post", now - 20_000, {
            content: {
                msgtype: "m.text",
                body: "and https://embedded.example.org/post",
                [BEEPER_LINK_PREVIEWS_KEY]: [
                    {
                        matched_url: "https://embedded.example.org/post",
                        "og:title": "Embedded preview",
                        "og:description": "Sent with the message; no request needed.",
                    },
                ],
            },
        }),
    );

    // Head-drop at the cap.
    return out.length > FAKE_TIMELINE_CAP ? out.slice(out.length - FAKE_TIMELINE_CAP) : out;
}

/**
 * Mirror the core ordering guarantee: power level desc, then display name,
 * then userId — a stable order so keyed lists don't thrash between snapshots.
 */
function sortMembers(members: MemberView[]): MemberView[] {
    return members.sort(
        (a, b) =>
            b.powerLevel - a.powerLevel ||
            a.displayName.localeCompare(b.displayName, "en") ||
            a.userId.localeCompare(b.userId, "en"),
    );
}

function member(
    userId: string,
    displayName: string,
    powerLevel: number,
    membership: MemberView["membership"],
    presence: MemberView["presence"],
    lastActiveTs: number | null,
    verification: MemberView["verification"] = "unknown",
    statusMessage: string | null = null,
): MemberView {
    return {
        userId,
        displayName,
        avatarUrl: null,
        membership,
        powerLevel,
        isSelf: false,
        presence,
        verification,
        lastActiveTs,
        statusMessage,
    };
}

/**
 * Roster fixture per room. Rich rooms exercise every section the UI groups
 * by (admin / moderator / member / invite) and every presence state
 * (online / away / offline / unknown); DM rooms are just the two participants.
 * The self row tracks the profile so a rename shows up in the roster too, and
 * statuses vary so a row subtitle and a profile card both have something real
 * to show.
 */
function buildRoster(roomId: string, self: MemberView): MemberView[] {
    const now = Date.now();
    const dm = /^!dm-(\d+):fake$/.exec(roomId);
    if (dm) {
        const i = Number(dm[1]);
        const name = DM_NAMES[i] ?? `person-${i}`;
        const partner = SENDERS[i] ?? `@${name.toLowerCase()}:example.com`;
        return sortMembers([
            self,
            member(
                partner,
                name,
                0,
                "join",
                i % 2 === 0 ? "online" : "offline",
                i % 2 === 0 ? now - 45_000 : now - 5 * 3_600_000,
                "unknown",
                i % 2 === 0 ? "Saying hi" : "Sleeping",
            ),
        ]);
    }
    return sortMembers([
        self,
        // Alice is verified (the shield in the members pane), Bob known but not.
        member("@alice:example.com", "Alice", 100, "join", "online", now - 30_000, "verified", "Building Tumult"),
        member("@bob:example.com", "Bob", 50, "join", "unavailable", now - 3 * 3_600_000, "unverified", "In a meeting"),
        member("@carol:example.com", "Carol", 0, "join", "unknown", null),
        member("@erin:example.com", "Erin", 0, "invite", "unknown", null),
        // General demos the Banned section: Mallory is banned, so she is absent
        // from the roster feed and present in the banned feed only.
        ...(roomId === "!a-general:fake"
            ? [member("@mallory:example.com", "Mallory", 0, "ban", "unknown", null)]
            : []),
    ]);
}

/** The roster `members()` publishes: join/invite only. */
function isRosteredMember(m: MemberView): boolean {
    return m.membership === "join" || m.membership === "invite";
}

class FakeChatClient implements ChatClient {
    public readonly session: Subscribable<SessionView | null>;
    public readonly connection: Subscribable<ConnectionState>;
    public readonly rooms: Subscribable<RoomSummary[]>;
    public readonly security: Subscribable<SecurityStatus>;
    public readonly verification: Subscribable<VerificationState>;
    public readonly typing: Subscribable<TypingState>;
    private readonly callState = new Observable<CallView | null>(null);
    public readonly call: Subscribable<CallView | null> = this.callState;
    private readonly voiceState = new Observable<VoiceView | null>(null);
    public readonly voice: Subscribable<VoiceView | null> = this.voiceState;
    // A seeded session so the room-row participant list has something to show.
    private readonly voiceRoomsState = new Observable<Record<string, string[]>>({ "!a-general:fake": ["@alice:example.com"] });
    public readonly voiceRooms: Subscribable<Record<string, string[]>> = this.voiceRoomsState;
    public readonly notifications: Subscribable<NotificationState>;
    public readonly profile: Subscribable<ProfileView | null>;
    public readonly ownPresence: Subscribable<OwnPresenceView | null>;
    public readonly doNotDisturb: Subscribable<boolean> = new Observable<boolean>(false);
    public readonly doNotDisturbSync: Subscribable<boolean> = new Observable<boolean>(true);
    /** The sync-fed twin of the public activity field, for this account's devices. */
    public readonly ownActivity: Subscribable<OwnActivityView | null>;
    private readonly _threads: Observable<ThreadSummary[]>;
    private readonly noThreads = new Observable<ThreadSummary[]>([]);
    private readonly timelines = new Map<string, Observable<MessageView[]>>();
    private readonly threadTimelines = new Map<string, Observable<MessageView[]>>();
    private readonly memberFeeds = new Map<string, Observable<MemberView[]>>();
    private readonly bannedFeeds = new Map<string, Observable<MemberView[]>>();
    private readonly powerLevelFeeds = new Map<string, Observable<RoomPowerLevelsView | null>>();
    /** Declared packs: room → state key → draft. Seeded with one, enabled everywhere. */
    private readonly declaredPacks = new Map<string, Map<string, ImagePackDraft>>([
        [FAKE_PACK_ROOM, new Map([["", FAKE_EMOTE_PACK]])],
    ]);
    private globalPacks: { roomId: string; stateKey: string }[] = [{ roomId: FAKE_PACK_ROOM, stateKey: "" }];
    private readonly imagePackFeeds = new Map<string, Observable<ImagePackView[]>>();
    private readonly stickerPackFeeds = new Map<string, Observable<ImagePackView[]>>();
    private readonly roomPackFeeds = new Map<string, Observable<RoomImagePack[]>>();
    private globalPackFeed: Observable<GlobalImagePackView[]> | null = null;
    private personalPack: ImagePackDraft | null = FAKE_PERSONAL_PACK;
    private personalPackFeed: Observable<ImagePackDraft | null> | null = null;
    /** A room's `call.member` level once room settings has set it (else state_default). */
    private readonly callMemberLevels = new Map<string, number>();
    private readonly rosters = new Map<string, MemberView[]>();
    private readonly rand: () => number;
    /** Our own presence; the roster's self row mirrors `ownPresence`, like core. */
    private ownPresenceValue: PresenceState = "online";
    /** Our own status text, mirrored into `ownPresence` and the self roster row. */
    private ownStatusMessage: string | null = null;
    /** Monotonic so rapid writes never publish account data with the same stamp. */
    private lastOwnActivityAt = 0;

    public constructor(seed: number) {
        this.rand = mulberry32(seed);
        const now = Date.now();
        this.session = new Observable<SessionView | null>({
            userId: "@demo:example.com",
            deviceId: "FAKEDEVICE",
            homeserverUrl: "https://matrix.example.com",
        });
        this.connection = new Observable<ConnectionState>("syncing");
        this.rooms = new Observable<RoomSummary[]>(buildRooms(now));
        // Fake device is fully healthy: the security banner stays hidden.
        this.security = new Observable<SecurityStatus>({
            checked: true,
            crossSigningReady: true,
            backupEnabled: true,
            backupTrusted: true,
            secretStorageReady: true,
        });
        // No verification requests in fake mode.
        this.verification = new Observable<VerificationState>({ requests: [] });
        // Alice is typing in the general room.
        this.typing = new Observable<TypingState>({
            rooms: { "!a-general:fake": ["@alice:example.com"] },
        });
        // Fake client reports permission granted but unsupported (no real Notification API).
        this.notifications = new Observable<NotificationState>({
            permission: "granted",
            supported: false,
        });
        // One thread in the general room.
        this._threads = new Observable<ThreadSummary[]>([
            { rootEventId: "!a-general:fake:e0", replyCount: 2, lastReplyTs: Date.now() - 60_000, unreadCount: 1, hasParticipated: false },
        ]);
        this.profile = new Observable<ProfileView | null>({
            userId: SELF_ID,
            displayName: "Demo",
            avatarUrl: null,
        });
        // No status yet: the bar shows its "Set a status" hint, which is also
        // what a fresh real account sees before anyone writes one.
        this.ownPresence = new Observable<OwnPresenceView | null>(null);
        this.ownActivity = new Observable<OwnActivityView | null>(null);

        for (const r of this.rooms.get()) {
            this.rosters.set(r.id, buildRoster(r.id, this.selfMember()));
        }

        for (const r of this.rooms.get()) {
            if (r.isSpace) continue;
            const timeline = buildTimeline(r.id, this.rand, now);
            const obs = new Observable<MessageView[]>(timeline);
            this.timelines.set(r.id, obs);

            // Late-decryption upgrade: the pending showcase event resolves to ok after ~4s.
            const late = timeline.find((m) => m.id === `${r.id}:late`);
            if (late && r.id === "!a-general:fake") {
                setTimeout(() => {
                    obs.update((cur) => cur.map((m) => (m.id === late.id ? { ...m, decryption: "ok" as const } : m)));
                }, 4000);
            }
        }
    }

    public async login(): Promise<void> {
        // Fake is always signed in.
    }

    public async completeLogin(): Promise<void> {
        // No-op.
    }

    public async restoreSession(): Promise<boolean> {
        return true;
    }

    public async logout(): Promise<void> {
        (this.session as Observable<SessionView | null>).set(null);
        (this.profile as Observable<ProfileView | null>).set(null);
        (this.ownPresence as Observable<OwnPresenceView | null>).set(null);
        (this.ownActivity as Observable<OwnActivityView | null>).set(null);
    }

    public async start(): Promise<void> {
        (this.connection as Observable<ConnectionState>).set("syncing");
        // Core announces presence on start; the fake's bar must not sit on
        // "unknown" while our row already says online.
        if (this.ownPresence.get() === null) {
            (this.ownPresence as Observable<OwnPresenceView | null>).set({
                presence: this.ownPresenceValue as OwnPresenceState,
                statusMessage: this.ownStatusMessage,
            });
        }
    }

    public async stop(): Promise<void> {
        (this.connection as Observable<ConnectionState>).set("stopped");
        for (const url of this.sentMedia.values()) URL.revokeObjectURL(url);
        this.sentMedia.clear();
    }

    public timeline(roomId: string): Subscribable<MessageView[]> {
        let obs = this.timelines.get(roomId);
        if (!obs) {
            obs = new Observable<MessageView[]>([]);
            this.timelines.set(roomId, obs);
        }
        return obs;
    }

    public async loadMore(_roomId: string): Promise<boolean> {
        // Fake timelines are complete in memory: already at the start.
        return false;
    }

    public async search(roomId: string, term: string, opts?: { nextBatch?: string }): Promise<SearchPage> {
        const trimmed = term.trim().toLowerCase();
        if (trimmed.length === 0) return { hits: [], nextBatch: null, total: 0 };
        const held = this.timelines.get(roomId)?.get() ?? [];
        // Recent-first, substring match — Synapse-without-Seshat behavior.
        const all = held.filter((m) => m.body.toLowerCase().includes(trimmed)).reverse();
        const offset = Number.parseInt(opts?.nextBatch ?? "0", 10) || 0;
        const PAGE_SIZE = 5;
        const hits = all.slice(offset, offset + PAGE_SIZE);
        const next = offset + PAGE_SIZE < all.length ? String(offset + PAGE_SIZE) : null;
        return { hits, nextBatch: next, total: all.length };
    }

    public async jumpTo(roomId: string, eventId: string): Promise<boolean> {
        // Fixtures are fully loaded: present in the window or gone for good.
        return this.timelines.get(roomId)?.get().some((m) => m.id === eventId) ?? false;
    }

    public setRoomSelection(_roomId: string | null): void {
        // The fake has no sync window; selection is a UI concern here.
    }

    public async loadMoreRooms(): Promise<boolean> {
        // Fixtures are fully loaded; there is never more to page in.
        return false;
    }

    public hasMoreRooms(): boolean {
        return false;
    }

    // Monotonic id source for created rooms: fixtures use readable ids, new
    // ones just need to be unique and recognisable in the tree.
    private nextCreated = 1;

    private pushRoom(summary: RoomSummary, extraMemberId?: string): string {
        (this.rooms as Observable<RoomSummary[]>).update((cur) => [...cur, summary]);
        this.timelines.set(summary.id, new Observable<MessageView[]>([]));
        const roster = buildRoster(summary.id, this.selfMember());
        if (extraMemberId) {
            roster.push(member(extraMemberId, fallbackName(extraMemberId), 0, "join", "unknown", null));
            sortMembers(roster);
        }
        this.rosters.set(summary.id, roster);
        return summary.id;
    }

    /** A sent echo counts as activity, so the room jumps to the top of recency order. */
    private touchRoom(roomId: string): void {
        const now = Date.now();
        (this.rooms as Observable<RoomSummary[]>).update((cur) =>
            cur.map((r) => (r.id === roomId ? { ...r, lastActivityTs: now } : r)),
        );
    }

    public async createSpace(params: CreateSpaceParams): Promise<string> {
        return this.pushRoom({
            id: `!created-${this.nextCreated++}:fake`,
            name: params.name,
            topic: params.topic ?? null,
            avatarUrl: null,
            isSpace: true,
            parentSpaceIds: [],
            lastActivityTs: Date.now(),
            unreadCount: 0,
            highlightCount: 0,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite: false,
            favouriteOrder: null,
            muted: false,
        });
    }

    public async createChannel(spaceId: string, params: CreateChannelParams): Promise<string> {
        // visibility/alias/encrypted don't surface in snapshots: the tree only
        // cares about the parent link the fake writes below.
        return this.pushRoom({
            id: `!created-${this.nextCreated++}:fake`,
            name: params.name,
            topic: params.topic ?? null,
            avatarUrl: null,
            isSpace: false,
            // The fake writes the same parent link the real one does, so the
            // channel lands under its guild in selectSpaceTree immediately.
            parentSpaceIds: [spaceId],
            lastActivityTs: Date.now(),
            unreadCount: 0,
            highlightCount: 0,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite: false,
            favouriteOrder: null,
            muted: false,
        });
    }

    public async createDm(params: CreateDmParams): Promise<string> {
        // encrypted isn't tracked by the fake (nothing decrypts in it).
        const id = `!created-${this.nextCreated++}:fake`;
        return this.pushRoom({
            id,
            name: params.userId.slice(1).split(":")[0] ?? params.userId,
            topic: null,
            avatarUrl: null,
            isSpace: false,
            parentSpaceIds: [],
            lastActivityTs: Date.now(),
            unreadCount: 0,
            highlightCount: 0,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite: false,
            favouriteOrder: null,
            muted: false,
        }, params.userId);
    }

    public async createGroup(params: CreateGroupParams): Promise<string> {
        const userIds = [...new Set(params.userIds.map((id) => id.trim()).filter((id) => id.length > 0))];
        if (userIds.length === 0) throw new Error("A group needs at least one person invited");
        const roomId = this.pushRoom({
            id: `!created-${this.nextCreated++}:fake`,
            name: params.name.trim(),
            topic: null,
            avatarUrl: null,
            isSpace: false,
            // No space parent — the real creator leaves it unparented too, so
            // the group lands in DMs rather than under a guild.
            parentSpaceIds: [],
            lastActivityTs: Date.now(),
            unreadCount: 0,
            highlightCount: 0,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite: false,
            favouriteOrder: null,
            muted: false,
        });
        const roster = this.rosters.get(roomId);
        if (roster) {
            for (const userId of userIds) {
                if (!roster.some((m) => m.userId === userId)) {
                    roster.push(member(userId, fallbackName(userId), 0, "invite", "unknown", null));
                }
            }
            sortMembers(roster);
        }
        return roomId;
    }

    public async joinRoom(idOrAlias: string): Promise<string> {
        if (idOrAlias === FORBIDDEN_ROOM_ALIAS) throw forbiddenJoin(idOrAlias);
        const existing = (this.rooms as Observable<RoomSummary[]>)
            .get()
            .find((r) => r.id === idOrAlias);
        if (existing) return existing.id;
        // Unknown id/alias: fake can't know the real room's parents, so it
        // lands as an orphan (DMs tab) — same honest rule as the real feed.
        return this.pushRoom({
            id: idOrAlias.startsWith("!") ? idOrAlias : `!created-${this.nextCreated++}:fake`,
            name: idOrAlias.replace(/^#/, "").split(":")[0] ?? idOrAlias,
            topic: null,
            avatarUrl: null,
            isSpace: false,
            parentSpaceIds: [],
            lastActivityTs: Date.now(),
            unreadCount: 0,
            highlightCount: 0,
            fullyReadEventId: null,
            joinRule: "invite",
            historyVisibility: "shared",
            canonicalAlias: null,
            favourite: false,
            favouriteOrder: null,
            muted: false,
        });
    }

    public async leave(roomId: string): Promise<void> {
        (this.rooms as Observable<RoomSummary[]>).update((cur) => cur.filter((r) => r.id !== roomId));
        this.timelines.delete(roomId);
        this.threadTimelines.delete(roomId);
    }

    public async updateRoomSettings(roomId: string, patch: RoomSettingsPatch): Promise<void> {
        (this.rooms as Observable<RoomSummary[]>).update((cur) =>
            cur.map((room) => {
                if (room.id !== roomId) return room;
                const next: RoomSummary = { ...room };
                if (patch.name !== undefined) {
                    // Empty clear replays the real fallback-name behavior; the
                    // fake has no member-derived fallback, so keep the old name.
                    const name = patch.name.trim();
                    if (name.length > 0) next.name = name;
                }
                if (patch.topic !== undefined) {
                    const topic = patch.topic === null ? null : patch.topic.trim();
                    next.topic = topic && topic.length > 0 ? topic : null;
                }
                if (patch.avatar !== undefined) {
                    next.avatarUrl = patch.avatar === null ? null : `mxc://fake/avatar-${this.nextCreated++}`;
                }
                if (patch.joinRule !== undefined) next.joinRule = patch.joinRule;
                if (patch.historyVisibility !== undefined) next.historyVisibility = patch.historyVisibility;
                if (patch.canonicalAlias !== undefined) {
                    const alias = patch.canonicalAlias === null ? null : patch.canonicalAlias.trim();
                    next.canonicalAlias = alias && alias.length > 0 ? alias : null;
                }
                return next;
            }),
        );
        if (patch.membersCanJoinCalls !== undefined) {
            // Same levels the real write picks: the default user level, or 50.
            this.callMemberLevels.set(roomId, patch.membersCanJoinCalls ? 0 : 50);
            this.publishRoom(roomId);
        }
    }

    public async invite(roomId: string, userId: string): Promise<void> {
        const roster = this.rosters.get(roomId);
        if (!roster) return;
        if (roster.some((m) => m.userId === userId)) return;
        roster.push(member(userId, fallbackName(userId), 0, "invite", "unknown", null));
        sortMembers(roster);
        this.publishRoom(roomId);
    }

    public async publicRooms(term = "", opts?: { limit?: number }): Promise<PublicRoomView[]> {
        const trimmed = term.trim().toLowerCase();
        const hits =
            trimmed.length === 0
                ? PUBLIC_ROOMS
                : PUBLIC_ROOMS.filter((room) =>
                      [room.name, room.topic, room.roomId].some((field) => field.toLowerCase().includes(trimmed)),
                  );
        return hits.slice(0, opts?.limit ?? 12);
    }

    public async searchUsers(term: string, opts?: { limit?: number }): Promise<UserSearchResult[]> {
        const trimmed = term.trim().toLowerCase();
        if (trimmed.length === 0) return [];
        const all = SENDERS.map((userId) => ({
            userId,
            displayName: userId.slice(1).split(":")[0] ?? userId,
            avatarUrl: null,
        })).filter(
            (u) => u.userId.toLowerCase().includes(trimmed) || u.displayName.toLowerCase().includes(trimmed),
        );
        return all.slice(0, opts?.limit ?? 10);
    }

    public async toggleReaction(roomId: string, targetEventId: string, emoji: string, shortcode?: string): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        const existing = obs
            .get()
            .find((m) => m.id === targetEventId)
            ?.reactions.find((r) => r.emoji === emoji && r.ownReacted);
        obs.update((cur) =>
            cur.map((m) => {
                if (m.id !== targetEventId) return m;
                const reactions = m.reactions.filter((r) => !(r.emoji === emoji && r.ownReacted));
                if (!existing) {
                    const prior = m.reactions.find((r) => r.emoji === emoji);
                    const label = emoji.startsWith("mxc://") ? (prior?.shortcode ?? shortcode ?? null) : null;
                    reactions.push({ emoji, count: (prior?.count ?? 0) + 1, ownReacted: true, shortcode: label });
                }
                return { ...m, reactions: reactions.sort((a, b) => (a.emoji < b.emoji ? -1 : 1)) };
            }),
        );
    }

    public stickerPacks(roomId: string): Subscribable<ImagePackView[]> {
        let feed = this.stickerPackFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<ImagePackView[]>(this.resolvedPacks(roomId, "sticker"));
            this.stickerPackFeeds.set(roomId, feed);
        }
        return feed;
    }

    public async sendSticker(roomId: string, sticker: ImageEmoteView): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        const content = stickerContent(sticker); // same wire shape (and refusal) as the real send
        const echo: MessageView = msg(`${roomId}:local-${Date.now()}`, "@demo:example.com", String(content["body"]), Date.now(), {
            type: "m.sticker",
            status: "sending",
            content,
        });
        obs.update((cur) => [...cur.slice(-(FAKE_TIMELINE_CAP - 1)), echo]);
        this.touchRoom(roomId);
        setTimeout(() => {
            obs.update((cur) => cur.map((m) => (m.id === echo.id ? { ...m, status: "sent" as const } : m)));
        }, 300);
    }

    public async setupRecovery(): Promise<string> {
        return "EsT fake fake fake fake fake fake fake fake fake fake fake fake";
    }

    public async restoreBackup(_recoveryKey: string): Promise<boolean> {
        // Already healthy; nothing to restore.
        return true;
    }

    public async setRoomPinned(roomId: string, pinned: boolean): Promise<void> {
        (this.rooms as Observable<RoomSummary[]>).update((cur) =>
            cur.map((room) =>
                room.id === roomId
                    ? { ...room, favourite: pinned, favouriteOrder: pinned ? room.favouriteOrder : null }
                    : room,
            ),
        );
    }

    public async setRoomMuted(roomId: string, muted: boolean): Promise<void> {
        (this.rooms as Observable<RoomSummary[]>).update((cur) =>
            cur.map((room) => (room.id === roomId ? { ...room, muted } : room)),
        );
    }

    public async markRead(roomId: string): Promise<void> {
        // Clearing the badge is what the UI must show, so the fake does it. The
        // `m.fully_read` marker stays where the fixture pinned it — a fake that
        // advanced it would erase the "New messages" divider demo on the first
        // visit to general, which is the only place it can be seen.
        (this.rooms as Observable<RoomSummary[]>).update((cur) =>
            cur.map((room) =>
                room.id === roomId
                    ? { ...room, unreadCount: 0, highlightCount: 0 }
                    : room,
            ),
        );
    }

    public async edit(
        roomId: string,
        targetEventId: string,
        newBody: string,
        emotes: readonly EmoteRef[] = [],
    ): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        const formatted = formatEmoteBody(newBody, emotes);
        const content: Record<string, unknown> = { msgtype: "m.text", body: newBody };
        if (formatted) {
            content["format"] = "org.matrix.custom.html";
            content["formatted_body"] = formatted;
        }
        obs.update((cur) =>
            cur.map((m) =>
                m.id === targetEventId ? { ...m, body: newBody, edited: true, content } : m,
            ),
        );
    }

    public async redact(roomId: string, eventId: string, _reason?: string): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        // Mirrors mapEvent on a redacted event: body tombstones, reply/edits
        // vanish, content strips. Reactions survive (a plain redaction doesn't
        // cascade to relations — same as the real feed).
        obs.update((cur) =>
            cur.map((m) =>
                m.id === eventId
                    ? { ...m, body: "Message deleted.", reply: null, edited: false, redacted: true, content: {} }
                    : m,
            ),
        );
    }

    public async sendTyping(_roomId: string, _isTyping: boolean): Promise<void> {
        // No-op in fake.
    }

    /** Sent attachments keep their real bytes so the timeline shows what was picked. */
    private readonly sentMedia = new Map<string, string>();
    private sentMediaSeq = 0;

    public async uploadLimit(): Promise<number | null> {
        return FAKE_UPLOAD_LIMIT;
    }

    public async sendAttachments(
        roomId: string,
        attachments: readonly OutgoingAttachment[],
        options: SendAttachmentsOptions = {},
    ): Promise<AttachmentSendResult[]> {
        const obs = this.timelines.get(roomId);
        if (!obs) return attachments.map(() => ({ ok: false, error: new Error("Unknown room") }));
        const caption = options.caption?.trim() ?? "";
        let replyTo = options.replyToEventId;
        // Same placement rule as the real client (rooms/media.ts).
        if (caption && attachments.length > 1) {
            await this.send(roomId, caption, replyTo);
            replyTo = undefined;
        }
        const results: AttachmentSendResult[] = [];
        for (const attachment of attachments) {
            const url = `mxc://fake/sent/${++this.sentMediaSeq}`;
            this.sentMedia.set(url, URL.createObjectURL(attachment.file));
            const content = attachmentContent(attachment, url, attachments.length === 1 ? caption : "");
            if (replyTo) content["m.relates_to"] = { "m.in_reply_to": { event_id: replyTo } };
            const echo: MessageView = msg(
                `${roomId}:local-${Date.now()}-${this.sentMediaSeq}`,
                "@demo:example.com",
                String(content["body"]),
                Date.now(),
                { status: "sending", type: "m.room.message", content },
            );
            obs.update((cur) => [...cur.slice(-(FAKE_TIMELINE_CAP - 1)), echo]);
            this.touchRoom(roomId);
            setTimeout(() => {
                obs.update((cur) => cur.map((m) => (m.id === echo.id ? { ...m, status: "sent" as const } : m)));
            }, 300);
            results.push({ ok: true });
            replyTo = undefined;
        }
        return results;
    }

    /** Requests made, by URL: the smoke test proves a send-side preview asked for nothing. */
    public readonly urlPreviewRequests: string[] = [];

    public async urlPreview(request: UrlPreviewRequest): Promise<UrlPreview | null> {
        this.urlPreviewRequests.push(request.url);
        let host: string;
        try {
            host = new URL(request.url).hostname;
        } catch {
            return null;
        }
        if (host !== "example.com") return null;
        // A homeserver round trip: the card arrives after the row has painted.
        await new Promise((resolve) => setTimeout(resolve, 150));
        return {
            url: request.url,
            siteName: "Example",
            title: "Example Domain",
            description: "This domain is for use in illustrative examples in documents.",
            // Dims differ from the fixture's 100x100 bytes on purpose: the
            // card's box must come from the reservation, not the decode.
            image: { mxc: "mxc://fake/media/link-preview", file: null, width: 1200, height: 630 },
        };
    }

    public async resolveMedia(uri: string, _size: number): Promise<string> {
        // Fixtures carry loadable URLs (or none); nothing to authenticate.
        return this.sentMedia.get(uri) ?? fixtureMedia(uri) ?? uri;
    }

    public async resolveMediaDownload(uri: string): Promise<string> {
        // Fixtures carry loadable URLs (or none); nothing to authenticate.
        return this.sentMedia.get(uri) ?? fixtureMedia(uri) ?? uri;
    }

    public async resolveEncryptedMedia(file: EncryptedAttachment): Promise<string> {
        // Fake client doesn't encrypt; return the plain URL.
        return file.url;
    }

    public async requestNotificationPermission(): Promise<NotificationPermission> {
        // Fake client reports granted but unsupported (no real Notification API).
        return "granted";
    }

    public setNotificationPreferences(): void {
        // no-op
    }

    public supportsThreads(): boolean {
        return true;
    }

    // The fake has no call app to embed, so it demonstrates the shell around a
    // call (the pane, the bar, the controls) with a blank frame that "joins"
    // immediately. `about:blank` needs no `frame-src` allowance.
    public supportsCalls(): boolean {
        return true;
    }

    public async joinCall(roomId: string, options: { video: boolean }): Promise<void> {
        if (!this.rooms.get().some((room) => room.id === roomId)) throw new Error(`Cannot call unknown room ${roomId}`);
        this.voiceState.set(null);
        this.callState.set({ roomId, url: "about:blank", video: options.video, state: "joined" });
    }

    public async leaveCall(): Promise<void> {
        this.callState.set(null);
    }

    public supportsVoice(): boolean {
        return true;
    }

    // The fake "connects" instantly with one scripted remote participant, so the
    // voice UI (bar, indicators, mute/deafen) is demoable with no LiveKit.
    public async joinVoice(roomId: string, options: { video?: boolean } = {}): Promise<void> {
        if (!this.rooms.get().some((room) => room.id === roomId)) throw new Error(`Cannot join voice in unknown room ${roomId}`);
        this.callState.set(null);
        const prior = this.voiceState.get();
        const camera = options.video === true;
        const self = { userId: SELF_ID, deviceId: "FAKE", speaking: false, muted: prior?.muted ?? false, camera, screen: false, screenAudio: false, undecryptable: false };
        this.voiceState.set({
            roomId,
            state: "connected",
            error: null,
            muted: self.muted,
            deafened: prior?.deafened ?? false,
            camera,
            screen: false,
            // Alice always has her camera on, so a tile is demoable without a device.
            participants: [self, { userId: "@alice:example.com", deviceId: "FAKE", speaking: true, muted: false, camera: true, screen: false, screenAudio: false, undecryptable: false }],
        });
    }

    private readonly voiceSettingsState = new Observable<VoiceSettings>({ echoCancellation: true, noiseSuppression: true, autoGainControl: true });
    public readonly voiceSettings: Subscribable<VoiceSettings> = this.voiceSettingsState;

    public async setVoiceSettings(settings: Partial<VoiceSettings>): Promise<void> {
        this.voiceSettingsState.set({ ...this.voiceSettingsState.get(), ...settings });
    }

    public async setVoiceCamera(enabled: boolean): Promise<void> {
        this.updateSelf({ camera: enabled });
    }

    public async setVoiceScreenShare(enabled: boolean): Promise<void> {
        this.updateSelf({ screen: enabled });
    }

    private updateSelf(change: { camera?: boolean; screen?: boolean }): void {
        const v = this.voiceState.get();
        if (!v) return;
        this.voiceState.set({ ...v, ...change, participants: v.participants.map((p) => (p.userId === SELF_ID ? { ...p, ...change } : p)) });
    }

    // No SFU, so the "video" is a canvas stream: a flat colour per user and
    // source with their id and the source drawn on it. Enough to demo the tile
    // grid and to prove the element was wired, with no camera or device.
    public attachVoiceVideo(userId: string, _deviceId: string, source: VoiceVideoSource, element: HTMLVideoElement): () => void {
        if (typeof document === "undefined") return () => undefined;
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        const context = canvas.getContext("2d");
        if (!context || typeof canvas.captureStream !== "function") return () => undefined;
        let hash = 0;
        for (const char of `${userId}:${source}`) hash = (hash * 31 + char.charCodeAt(0)) % 360;
        // A captured canvas only emits a frame when it is repainted, so keep repainting.
        const paint = (): void => {
            context.fillStyle = `hsl(${hash} 45% 35%)`;
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.fillStyle = "#fff";
            context.font = "20px sans-serif";
            context.fillText(`${userId} · ${source}`, 12, 96);
            context.fillRect(12 + (Date.now() / 20) % 280, 130, 8, 8);
        };
        paint();
        element.srcObject = canvas.captureStream(5);
        const timer = setInterval(paint, 200);
        void element.play().catch(() => undefined);
        return () => {
            clearInterval(timer);
            if (element.srcObject) element.srcObject = null;
        };
    }

    public async leaveVoice(): Promise<void> {
        this.voiceState.set(null);
    }

    public async setVoiceMuted(muted: boolean): Promise<void> {
        const v = this.voiceState.get();
        if (!v) return;
        this.voiceState.set({ ...v, muted, participants: v.participants.map((p) => (p.userId === SELF_ID ? { ...p, muted } : p)) });
    }

    public setVoiceDeafened(deafened: boolean): void {
        const v = this.voiceState.get();
        if (v) this.voiceState.set({ ...v, deafened });
    }

    public setVoiceUserVolume(_userId: string, _volume: number): void {
        // No audio in the fake.
    }

    public attachCall(_frame: HTMLIFrameElement): () => void {
        if (!this.callState.get()) throw new Error("No call to attach a frame to");
        return () => undefined;
    }

    public threads(roomId: string): Subscribable<ThreadSummary[]> {
        // The fixture thread lives in the general room only.
        return roomId === "!a-general:fake" ? this._threads : this.noThreads;
    }

    public threadTimeline(threadId: string): Subscribable<MessageView[]> {
        let obs = this.threadTimelines.get(threadId);
        if (!obs) {
            obs = new Observable<MessageView[]>([
                msg(threadId, "@alice:example.com", "thread root", Date.now() - 120_000),
                msg(`${threadId}:r1`, "@bob:example.com", "first reply", Date.now() - 90_000),
                msg(`${threadId}:r2`, "@alice:example.com", "second reply", Date.now() - 60_000),
            ]);
            this.threadTimelines.set(threadId, obs);
        }
        return obs;
    }

    public async markThreadRead(threadId: string): Promise<void> {
        this._threads.update((list) => list.map((t) => (t.rootEventId === threadId ? { ...t, unreadCount: 0 } : t)));
    }

    public async sendReply(_roomId: string, threadId: string, body: string): Promise<void> {
        const obs = this.threadTimelines.get(threadId);
        if (!obs) return;
        obs.update((cur) => [
            ...cur,
            msg(`${threadId}:local-${Date.now()}`, "@demo:example.com", body, Date.now(), { status: "sent" }),
        ]);
        if (threadId === "!a-general:fake:e0") {
            this._threads.update((list) =>
                list.map((t) => (t.rootEventId === threadId ? { ...t, replyCount: t.replyCount + 1, lastReplyTs: Date.now(), hasParticipated: true } : t)),
            );
        }
    }

    public async startVerification(): Promise<void> {
        // No-op in fake.
    }

    public async acceptVerification(_id: string): Promise<void> {
        // No-op in fake.
    }

    public async declineVerification(_id: string): Promise<void> {
        // No-op in fake.
    }

    public async confirmSas(_id: string): Promise<void> {
        // No-op in fake.
    }

    public async mismatchSas(_id: string): Promise<void> {
        // No-op in fake.
    }

    public async listDevices(): Promise<DeviceView[]> {
        return [
            { id: "FAKEDEVICE", displayName: "Fake browser", lastSeenTs: Date.now(), isCurrent: true, verified: true },
            { id: "FAKEPHONE", displayName: "Fake phone", lastSeenTs: null, isCurrent: false, verified: false },
        ];
    }

    public members(roomId: string): Subscribable<MemberView[]> {
        let feed = this.memberFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<MemberView[]>(this.rosterFor(roomId).filter(isRosteredMember));
            this.memberFeeds.set(roomId, feed);
        }
        return feed;
    }

    public banned(roomId: string): Subscribable<MemberView[]> {
        let feed = this.bannedFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<MemberView[]>(this.bannedFor(roomId));
            this.bannedFeeds.set(roomId, feed);
        }
        return feed;
    }

    public powerLevels(roomId: string): Subscribable<RoomPowerLevelsView | null> {
        let feed = this.powerLevelFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<RoomPowerLevelsView | null>(this.powerLevelsFor(roomId));
            this.powerLevelFeeds.set(roomId, feed);
        }
        return feed;
    }

    public imagePacks(roomId: string): Subscribable<ImagePackView[]> {
        let feed = this.imagePackFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<ImagePackView[]>(this.resolvedPacks(roomId));
            this.imagePackFeeds.set(roomId, feed);
        }
        return feed;
    }

    public roomImagePacks(roomId: string): Subscribable<RoomImagePack[]> {
        let feed = this.roomPackFeeds.get(roomId);
        if (!feed) {
            feed = new Observable<RoomImagePack[]>(this.roomPacksOf(roomId));
            this.roomPackFeeds.set(roomId, feed);
        }
        return feed;
    }

    public globalImagePacks(): Subscribable<GlobalImagePackView[]> {
        this.globalPackFeed ??= new Observable<GlobalImagePackView[]>(this.globalPackViews());
        return this.globalPackFeed;
    }

    public async saveImagePack(roomId: string, stateKey: string, pack: ImagePackDraft | null): Promise<void> {
        if (pack) packContent(pack); // same validation (and sentences) as the real write
        const packs = this.declaredPacks.get(roomId) ?? new Map<string, ImagePackDraft>();
        if (pack) packs.set(stateKey, JSON.parse(JSON.stringify(pack)) as ImagePackDraft);
        else packs.delete(stateKey);
        this.declaredPacks.set(roomId, packs);
        this.publishPacks();
    }

    public async uploadImagePackImage(file: Blob): Promise<string> {
        const url = `mxc://fake/sent/${++this.sentMediaSeq}`;
        this.sentMedia.set(url, URL.createObjectURL(file));
        return url;
    }

    public async setImagePackEverywhere(roomId: string, stateKey: string, enabled: boolean): Promise<void> {
        const rest = this.globalPacks.filter((ref) => ref.roomId !== roomId || ref.stateKey !== stateKey);
        this.globalPacks = enabled ? [...rest, { roomId, stateKey }] : rest;
        this.publishPacks();
    }

    public personalImagePack(): Subscribable<ImagePackDraft | null> {
        this.personalPackFeed ??= new Observable<ImagePackDraft | null>(this.personalPackCopy());
        return this.personalPackFeed;
    }

    public async savePersonalImagePack(pack: ImagePackDraft | null): Promise<void> {
        if (pack) packContent(pack);
        this.personalPack = pack ? (JSON.parse(JSON.stringify(pack)) as ImagePackDraft) : null;
        this.publishPacks();
    }

    private personalPackCopy(): ImagePackDraft | null {
        return this.personalPack ? (JSON.parse(JSON.stringify(this.personalPack)) as ImagePackDraft) : null;
    }

    private roomName(roomId: string): string {
        return this.rooms.get().find((room) => room.id === roomId)?.name ?? "";
    }

    private roomPacksOf(roomId: string): RoomImagePack[] {
        const packs = this.declaredPacks.get(roomId) ?? new Map<string, ImagePackDraft>();
        return [...packs]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([stateKey, draft]) => ({
                ...(JSON.parse(JSON.stringify(draft)) as ImagePackDraft),
                roomId,
                stateKey,
                enabledEverywhere: this.globalPacks.some((ref) => ref.roomId === roomId && ref.stateKey === stateKey),
            }));
    }

    /** Same order as the real resolver: personal, own packs, ancestor spaces, then global. */
    private resolvedPacks(roomId: string, usage: ImagePackUsage = "emoticon"): ImagePackView[] {
        const out: ImagePackView[] = [];
        const personal = this.personalPack ? fakePackView("", "", this.personalPack, "Your emoji", "personal", usage) : null;
        if (personal) out.push(personal);
        const seen = new Set<string>();
        const add = (id: string, stateKey: string, source: ImagePackView["source"]): void => {
            const key = `${id}\u0000${stateKey}`;
            const draft = this.declaredPacks.get(id)?.get(stateKey);
            if (seen.has(key) || !draft) return;
            seen.add(key);
            const view = fakePackView(id, stateKey, draft, this.roomName(id), source, usage);
            if (view) out.push(view);
        };
        for (const stateKey of [...(this.declaredPacks.get(roomId)?.keys() ?? [])].sort()) add(roomId, stateKey, "room");
        const queue = [...(this.rooms.get().find((room) => room.id === roomId)?.parentSpaceIds ?? [])];
        const visited = new Set<string>([roomId]);
        while (queue.length > 0 && visited.size < 16) {
            const spaceId = queue.shift()!;
            if (visited.has(spaceId)) continue;
            visited.add(spaceId);
            for (const stateKey of [...(this.declaredPacks.get(spaceId)?.keys() ?? [])].sort()) add(spaceId, stateKey, "space");
            queue.push(...(this.rooms.get().find((room) => room.id === spaceId)?.parentSpaceIds ?? []));
        }
        for (const ref of this.globalPacks) add(ref.roomId, ref.stateKey, "global");
        return out;
    }

    private globalPackViews(): GlobalImagePackView[] {
        return this.globalPacks.map(({ roomId, stateKey }) => {
            const draft = this.declaredPacks.get(roomId)?.get(stateKey) ?? null;
            const roomName = this.roomName(roomId) || null;
            return {
                roomId,
                stateKey,
                displayName: draft ? draft.displayName || roomName : null,
                roomName,
                imageCount: draft ? draft.images.length : null,
            };
        });
    }

    private publishPacks(): void {
        for (const [roomId, feed] of this.imagePackFeeds) feed.set(this.resolvedPacks(roomId));
        for (const [roomId, feed] of this.stickerPackFeeds) feed.set(this.resolvedPacks(roomId, "sticker"));
        for (const [roomId, feed] of this.roomPackFeeds) feed.set(this.roomPacksOf(roomId));
        this.globalPackFeed?.set(this.globalPackViews());
        this.personalPackFeed?.set(this.personalPackCopy());
    }

    public async loadMembers(roomId: string): Promise<void> {
        if (!this.rooms.get().some((r) => r.id === roomId)) {
            throw new Error(`Cannot load members for unknown room ${roomId}`);
        }
        // Fake rosters are complete in memory: nothing to fetch, but publish
        // anyway so the UI's loading → ready transition runs the same path.
        this.publishRoom(roomId);
    }

    public async setProfile(params: { displayName?: string; avatar?: Blob | null }): Promise<void> {
        const current = this.profile.get() ?? {
            userId: SELF_ID,
            displayName: fallbackName(SELF_ID),
            avatarUrl: null,
        };
        const next: ProfileView = { ...current };
        if (params.displayName !== undefined) {
            const trimmed = params.displayName.trim();
            // Empty clears to the localpart — same as the server echoing an
            // empty displayname back through readProfile()'s fallback.
            next.displayName = trimmed.length > 0 ? trimmed : fallbackName(current.userId);
        }
        if (params.avatar !== undefined) {
            next.avatarUrl = params.avatar === null ? null : URL.createObjectURL(params.avatar);
        }
        (this.profile as Observable<ProfileView | null>).set(next);
        // The self row in every roster follows the profile, the way a real
        // m.room.member rename does once the server echoes it.
        for (const [roomId, roster] of this.rosters) {
            if (!roster.some((m) => m.isSelf)) continue;
            this.rosters.set(
                roomId,
                sortMembers(roster.map((m) => (m.isSelf ? { ...m, displayName: next.displayName, avatarUrl: next.avatarUrl } : m))),
            );
            this.publishRoom(roomId);
        }
    }

    public async announceExit(): Promise<void> {
        // No server to tell.
    }

    public setDoNotDisturbSync(enabled: boolean): void {
        (this.doNotDisturbSync as Observable<boolean>).set(enabled);
    }

    public setDoNotDisturb(enabled: boolean): void {
        (this.doNotDisturb as Observable<boolean>).set(enabled);
    }

    public async setIdle(_idle: boolean): Promise<void> {
        // The fake has no server to age out; idle is a no-op.
    }

    public async setOwnPresence(presence: OwnPresenceState, statusMessage?: string): Promise<void> {
        // The fake publishes the status too, so the user bar has something to
        // render; the roster keeps the read-side enum (no "unavailable").
        const status = statusMessage !== undefined && statusMessage.trim() !== "" ? statusMessage : null;
        (this.ownPresence as Observable<OwnPresenceView | null>).set({ presence, statusMessage: status });
        this.ownPresenceValue = presence;
        this.ownStatusMessage = status;
        for (const [roomId, roster] of this.rosters) {
            if (!roster.some((m) => m.isSelf)) continue;
            this.rosters.set(
                roomId,
                sortMembers(
                    roster.map((m) =>
                        m.isSelf ? { ...m, presence: this.ownPresenceValue, statusMessage: this.ownStatusMessage } : m,
                    ),
                ),
            );
            this.publishRoom(roomId);
        }
    }

    public async setOwnActivity(document: unknown | null): Promise<void> {
        const deviceId = this.session.get()?.deviceId ?? "FAKEDEVICE";
        this.publishOwnActivity(document, deviceId);
    }

    /**
     * Browser-smoke hook: a second device on this account writing activity.
     * The real client gets this from Sync's account-data extension; the fake
     * publishes straight to the feed but keeps a different device id so the
     * shell's own-echo filter cannot mistake it for one of its own writes.
     */
    public async simulateRemoteActivity(document: unknown | null): Promise<void> {
        this.publishOwnActivity(document, "FAKE-OTHER-DEVICE");
        (this.profileField(SELF_ID, ACTIVITY_FIELD_KEY) as Observable<unknown>).set(document ?? null);
    }

    private publishOwnActivity(document: unknown | null, deviceId: string): void {
        const updatedAt = Math.max(Date.now(), this.lastOwnActivityAt + 1);
        this.lastOwnActivityAt = updatedAt;
        (this.ownActivity as Observable<OwnActivityView | null>).set({
            document: document ?? null,
            updatedAt,
            deviceId,
        });
    }

    /**
     * Extended profile fields, in memory. Alice carries the shell's first-party
     * activity with bounded artwork and progress, so both the one-line member
     * subtitle and the rich profile card have something real to render. The
     * fake-only showcase key remains for the plugin renderer compatibility test.
     */
    private readonly profileFields = new Map<string, Observable<unknown>>([
        [
            `@alice:example.com\u0000${ACTIVITY_FIELD_KEY}`,
            new Observable<unknown>({
                v: 1,
                type: "playing",
                name: "Chess",
                startedAt: Date.now() - 45_000,
                endsAt: Date.now() + 135_000,
                media: [
                    {
                        url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Crect width='64' height='64' fill='%23646ffb'/%3E%3Ccircle cx='32' cy='32' r='18' fill='white'/%3E%3C/svg%3E",
                        label: "Chess board",
                    },
                    {
                        url: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Ccircle cx='32' cy='32' r='28' fill='%23f0b232'/%3E%3C/svg%3E",
                        label: "Opponent",
                    },
                ],
                buttons: [
                    { label: "Watch game", url: "https://example.com/chess/watch" },
                    { label: "Open board", url: "https://example.com/chess/board" },
                ],
            }),
        ],
        [
            `@alice:example.com\u0000cc.jackg.tumult.activity-showcase`,
            new Observable<unknown>({ name: "Playing Chess" }),
        ],
        // The profile-card demo (`profileShowcase` in apps/web): a structured
        // field only Alice has, so her card shows a section and Bob's does not.
        [
            `@alice:example.com\u0000cc.jackg.tumult.profile-showcase`,
            new Observable<unknown>({ game: "Chess" }),
        ],
    ]);

    public async profileFieldsSupported(): Promise<boolean> {
        return true;
    }

    public profileField(userId: string, key: string): Subscribable<unknown> {
        const id = `${userId}\u0000${key}`;
        let feed = this.profileFields.get(id);
        if (!feed) {
            feed = new Observable<unknown>(null);
            this.profileFields.set(id, feed);
        }
        return feed;
    }

    public async setProfileField(key: string, value: unknown): Promise<void> {
        assertProfileFieldKey(key);
        (this.profileField(SELF_ID, key) as Observable<unknown>).set(value ?? null);
    }

    private selfMember(): MemberView {
        const profile = this.profile.get();
        return {
            userId: SELF_ID,
            displayName: profile?.displayName ?? fallbackName(SELF_ID),
            avatarUrl: profile?.avatarUrl ?? null,
            membership: "join",
            powerLevel: 100,
            isSelf: true,
            presence: this.ownPresenceValue,
            // The fake has no crypto, so our own identity's trust is unknown.
            verification: "unknown",
            lastActiveTs: Date.now(),
            statusMessage: this.ownStatusMessage,
        };
    }

    /** Unknown rooms are empty — same honest rule as the real tracker. */
    private rosterFor(roomId: string): MemberView[] {
        return this.rosters.get(roomId) ?? [];
    }

    private bannedFor(roomId: string): MemberView[] {
        return this.rosterFor(roomId).filter((m) => m.membership === "ban");
    }

    /**
     * The fake treats each member's effective level as an explicit override —
     * it has no separate `users_default` bookkeeping. The self row is the
     * admin (100), so every gate clears; the real floors are the spec defaults.
     */
    private powerLevelsFor(roomId: string): RoomPowerLevelsView | null {
        const roster = this.rosters.get(roomId);
        if (!roster) return null;
        const users: Record<string, number> = {};
        for (const m of roster) users[m.userId] = m.powerLevel;
        const myPowerLevel = roster.find((m) => m.isSelf)?.powerLevel ?? 0;
        return {
            users,
            usersDefault: 0,
            eventsDefault: 0,
            stateDefault: 50,
            ban: 50,
            kick: 50,
            redact: 50,
            invite: 0,
            // No entry means state_default (50): admins-only calls, until room
            // settings opens them — the shape of a room made by another client.
            events: this.callMemberLevels.has(roomId) ? { [CALL_MEMBER_EVENT_TYPE]: this.callMemberLevels.get(roomId)! } : {},
            myPowerLevel,
            canKick: myPowerLevel >= 50,
            canBan: myPowerLevel >= 50,
            canSetPowerLevel: myPowerLevel >= 50,
            canEditSettings: myPowerLevel >= 50,
        };
    }

    /** Publish every feed a roster change can touch (members, banned, power). */
    private publishRoom(roomId: string): void {
        this.memberFeeds.get(roomId)?.set(this.rosterFor(roomId).filter(isRosteredMember));
        this.bannedFeeds.get(roomId)?.set(this.bannedFor(roomId));
        const power = this.powerLevelFeeds.get(roomId);
        if (power) power.set(this.powerLevelsFor(roomId));
    }

    /** Refuse to act on self or someone at/above our level, like the server. */
    private assertCanModerate(roomId: string, userId: string): MemberView {
        const roster = this.rosters.get(roomId);
        if (!roster) throw new Error(`Unknown room ${roomId}`);
        const target = roster.find((m) => m.userId === userId);
        if (!target) throw new Error(`${userId} is not in ${roomId}`);
        const myPower = roster.find((m) => m.isSelf)?.powerLevel ?? 0;
        if (myPower < 50) throw new Error("Insufficient power to moderate this room");
        if (target.powerLevel >= myPower) throw new Error("Cannot moderate a member at or above your own power level");
        return target;
    }

    public async kick(roomId: string, userId: string, _reason?: string): Promise<void> {
        this.assertCanModerate(roomId, userId);
        const roster = this.rosters.get(roomId);
        if (!roster) return;
        // Kicked → gone from the roster (leave is not rostered), not banned.
        this.rosters.set(roomId, roster.filter((m) => m.userId !== userId));
        this.publishRoom(roomId);
    }

    public async ban(roomId: string, userId: string, _reason?: string): Promise<void> {
        this.assertCanModerate(roomId, userId);
        const roster = this.rosters.get(roomId);
        if (!roster) return;
        const idx = roster.findIndex((m) => m.userId === userId);
        const existing = idx >= 0 ? roster[idx]! : member(userId, fallbackName(userId), 0, "ban", "unknown", null);
        const banned: MemberView = { ...existing, membership: "ban" };
        if (idx >= 0) roster[idx] = banned;
        else roster.push(banned);
        sortMembers(roster);
        this.publishRoom(roomId);
    }

    public async unban(roomId: string, userId: string): Promise<void> {
        const roster = this.rosters.get(roomId);
        if (!roster) return;
        // Unban → leave, so the user drops off `banned()` without reappearing.
        this.rosters.set(roomId, roster.filter((m) => m.userId !== userId));
        this.publishRoom(roomId);
    }

    public async setPowerLevel(roomId: string, userId: string, powerLevel: number): Promise<void> {
        const target = this.assertCanModerate(roomId, userId);
        const roster = this.rosters.get(roomId);
        if (!roster) return;
        target.powerLevel = powerLevel;
        sortMembers(roster);
        this.publishRoom(roomId);
    }

    public async send(
        roomId: string,
        body: string,
        replyToEventId?: string,
        emotes: readonly EmoteRef[] = [],
    ): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        // Quote from the fixture timeline when the target is loaded — the
        // real client does the same via `room.findEventById`.
        const target = replyToEventId ? obs.get().find((m) => m.id === replyToEventId) : undefined;
        // Same wire shape as core's `sendTextMessage`, so the smoke test proves
        // the real content path (formatted_body + data-mx-emoticon image).
        const formatted = formatEmoteBody(body, emotes);
        const content: Record<string, unknown> = { msgtype: "m.text", body };
        if (formatted) {
            content["format"] = "org.matrix.custom.html";
            content["formatted_body"] = formatted;
        }
        const echo: MessageView = msg(
            `${roomId}:local-${Date.now()}`,
            "@demo:example.com",
            body,
            Date.now(),
            {
                status: "sending",
                content,
                reply: replyToEventId
                    ? {
                          eventId: replyToEventId,
                          senderId: target?.senderId ?? "",
                          senderName: target?.senderName ?? "",
                          body: target?.body ?? "",
                      }
                    : null,
            },
        );
        obs.update((cur) => [...cur.slice(-(FAKE_TIMELINE_CAP - 1)), echo]);
        this.touchRoom(roomId);
        setTimeout(() => {
            obs.update((cur) => cur.map((m) => (m.id === echo.id ? { ...m, status: "sent" as const } : m)));
        }, 300);
    }

    public async sendMediaMessage(roomId: string, file: File | Blob, body?: string): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        const name = file instanceof File ? file.name : "file";
        const msgtype = file.type.startsWith("image/")
            ? "m.image"
            : file.type.startsWith("video/")
              ? "m.video"
              : file.type.startsWith("audio/")
                ? "m.audio"
                : "m.file";
        const echo: MessageView = msg(
            `${roomId}:local-${Date.now()}`,
            "@demo:example.com",
            body ?? name,
            Date.now(),
            {
                status: "sending",
                type: "m.room.message",
                content: {
                    msgtype,
                    body: body ?? name,
                    url: `mxc://fake/${Date.now().toString(36)}`,
                    info: { mimetype: file.type, size: file.size },
                },
            },
        );
        obs.update((cur) => [...cur.slice(-(FAKE_TIMELINE_CAP - 1)), echo]);
        this.touchRoom(roomId);
        setTimeout(() => {
            obs.update((cur) => cur.map((m) => (m.id === echo.id ? { ...m, status: "sent" as const } : m)));
        }, 300);
    }

    public async retry(roomId: string, eventId: string): Promise<void> {
        const obs = this.timelines.get(roomId);
        if (!obs) return;
        const failed = obs.get().find((m) => m.id === eventId && m.status === "failed");
        if (!failed) return;
        // Mirror the SDK: the pending echo goes back to SENDING and settles
        // SENT (the fixture's failure never repeats on retry — deterministic).
        obs.update((cur) =>
            cur.map((m) => (m.id === eventId ? { ...m, status: "sending" as const } : m)),
        );
        setTimeout(() => {
            obs.update((cur) =>
                cur.map((m) => (m.id === eventId ? { ...m, status: "sent" as const } : m)),
            );
        }, 300);
    }
}

/** Test-only controls the fake exposes in addition to the real contract. */
export interface FakeTestHooks {
    /** Simulate a write from another device on this account. */
    simulateRemoteActivity(document: unknown | null): Promise<void>;
    /** Every URL `urlPreview` was asked about: a send-side preview must add none. */
    readonly urlPreviewRequests: readonly string[];
}

export function createFakeChatClient(options: FakeOptions = {}): ChatClient & FakeTestHooks {
    return new FakeChatClient(options.seed ?? 1337);
}

/**
 * A room the fake refuses to join, so the browser smoke test can watch a
 * failed request reach the user. The error has a MatrixError's SHAPE — its
 * `message` embeds the request URL, as the SDK's does — without importing the
 * SDK into the fake build.
 */
export const FORBIDDEN_ROOM_ALIAS = "#forbidden:fake";

function forbiddenJoin(idOrAlias: string): Error {
    const url = `https://fake.invalid/_matrix/client/v3/join/${encodeURIComponent(idOrAlias)}`;
    const data = { errcode: "M_FORBIDDEN", error: "You are not invited to this room." };
    return Object.assign(new Error(`MatrixError: [403] ${data.error} (${url})`), {
        name: data.errcode,
        errcode: data.errcode,
        httpStatus: 403,
        data,
    });
}
