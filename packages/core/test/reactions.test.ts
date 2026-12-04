import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";

import { assignLatestReaders, collectReactionShortcodes, collectReactions, sameTimeline } from "../src/timeline/feed.ts";
import { reactionContent, reactionShortcode, toggleReaction } from "../src/rooms/reactions.ts";
import { stickerContent, stickerInfo } from "../src/rooms/stickers.ts";
import type { MessageView } from "../src/contract.ts";

function reactionEvent(over: Record<string, unknown> = {}): MatrixEvent {
    return {
        getStateKey: () => undefined,
        getType: () => "m.reaction",
        isRedacted: () => false,
        getRelation: () => ({ rel_type: "m.annotation", event_id: "$target:x", key: "👍" }),
        getSender: () => "@alice:localhost",
        getId: () => "$reaction:localhost",
        ...over,
    } as unknown as MatrixEvent;
}

function messageEvent(id = "$target:x"): MatrixEvent {
    return {
        getStateKey: () => undefined,
        getType: () => "m.room.message",
        isRedacted: () => false,
        getRelation: () => null,
        getSender: () => "@alice:localhost",
        getId: () => id,
    } as unknown as MatrixEvent;
}

describe("collectReactions", () => {
    it("groups by target and emoji with sender sets", () => {
        const grouped = collectReactions([
            messageEvent(),
            reactionEvent(),
            reactionEvent({ getSender: () => "@bob:localhost", getId: () => "$r2" }),
            reactionEvent({
                getRelation: () => ({ rel_type: "m.annotation", event_id: "$target:x", key: "❤️" }),
                getId: () => "$r3",
            }),
        ]);
        const target = grouped.get("$target:x");
        assert.ok(target);
        assert.deepEqual([...(target.get("👍") ?? [])].sort(), ["@alice:localhost", "@bob:localhost"]);
        assert.deepEqual([...(target.get("❤️") ?? [])], ["@alice:localhost"]);
    });

    it("skips redacted, state, non-annotation and malformed relations", () => {
        const grouped = collectReactions([
            reactionEvent({ isRedacted: () => true }),
            reactionEvent({ getStateKey: () => "" }),
            reactionEvent({ getType: () => "m.room.message" }),
            reactionEvent({ getRelation: () => ({ rel_type: "m.reference", event_id: "$t", key: "👍" }) }),
            reactionEvent({ getRelation: () => null }),
            reactionEvent({ getRelation: () => ({ rel_type: "m.annotation", key: "👍" }) }),
            reactionEvent({ getSender: () => undefined }),
        ]);
        assert.equal(grouped.size, 0);
    });

    it("dedupes repeat reactions from one sender", () => {
        const grouped = collectReactions([reactionEvent(), reactionEvent({ getId: () => "$r2" })]);
        assert.deepEqual([...(grouped.get("$target:x")?.get("👍") ?? [])], ["@alice:localhost"]);
    });
});

function stubMatrix(events: MatrixEvent[], ownUserId: string | null = "@me:localhost"): {
    matrix: MatrixClient;
    calls: unknown[][];
} {
    const calls: unknown[][] = [];
    const matrix = {
        getUserId: () => ownUserId,
        getRoom: () => ({
            getLiveTimeline: () => ({ getEvents: () => events }),
        }),
        sendEvent: async (...args: unknown[]) => {
            calls.push(["send", ...args]);
            return { event_id: "$sent:x" };
        },
        redactEvent: async (...args: unknown[]) => {
            calls.push(["redact", ...args]);
            return { event_id: "$redacted:x" };
        },
    } as unknown as MatrixClient;
    return { matrix, calls };
}

describe("toggleReaction", () => {
    it("sends when we have not reacted", async () => {
        const { matrix, calls } = stubMatrix([messageEvent()]);
        await toggleReaction(matrix, "!r:x", "$target:x", "👍");
        assert.deepEqual(calls, [
            ["send", "!r:x", "m.reaction", { "m.relates_to": { rel_type: "m.annotation", event_id: "$target:x", key: "👍" } }],
        ]);
    });

    it("redacts our existing reaction", async () => {
        const { matrix, calls } = stubMatrix([
            messageEvent(),
            reactionEvent({ getSender: () => "@me:localhost", getId: () => "$mine" }),
        ]);
        await toggleReaction(matrix, "!r:x", "$target:x", "👍");
        assert.deepEqual(calls, [["redact", "!r:x", "$mine"]]);
    });

    it("ignores other senders, redacted and other-emoji reactions", async () => {
        const { matrix, calls } = stubMatrix([
            reactionEvent({ getSender: () => "@bob:localhost" }),
            reactionEvent({ isRedacted: () => true, getSender: () => "@me:localhost" }),
            reactionEvent({
                getSender: () => "@me:localhost",
                getRelation: () => ({ rel_type: "m.annotation", event_id: "$target:x", key: "❤️" }),
            }),
        ]);
        await toggleReaction(matrix, "!r:x", "$target:x", "👍");
        assert.equal(calls[0]?.[0], "send");
    });

    it("throws for unknown rooms", async () => {
        const matrix = { getRoom: () => null } as unknown as MatrixClient;
        await assert.rejects(() => toggleReaction(matrix, "!nope:x", "$t", "👍"), /Unknown room/);
    });
});

describe("sameTimeline", () => {
    function view(over: Partial<MessageView> = {}): MessageView {
        return {
            id: "$m:x",
            type: "m.room.message",
            senderId: "@alice:localhost",
            senderName: "alice",
            senderAvatarUrl: null,
            body: "hello",
            timestamp: 1,
            status: "sent",
            decryption: "ok",
            content: {},
            reply: null,
            reactions: [],
            readBy: [],
            relatedEvents: [],
            edited: false,
            redacted: false,
            ...over,
        };
    }

    it("treats body-only changes as different (redaction tombstones)", () => {
        assert.equal(sameTimeline([view()], [view()]), true);
        assert.equal(sameTimeline([view()], [view({ body: "Message deleted." })]), false);
        assert.equal(sameTimeline([view()], [view({ type: "m.sticker" })]), false);
        // Same picture before/after a redaction that changed nothing else —
        // without the flag the row would never repaint.
        assert.equal(sameTimeline([view({ redacted: true })], [view({ redacted: true })]), true);
        assert.equal(sameTimeline([view()], [view({ redacted: true })]), false);
    });

    it("treats reader changes as different", () => {
        assert.equal(sameTimeline([view()], [view({ readBy: ["@bob:localhost"] })]), false);
    });

    it("treats related-event changes as different", () => {
        const related = {
            id: "$status",
            type: "com.beeper.message_send_status",
            relationType: "m.reference",
            targetId: "$m:x",
            senderId: "@bridge:localhost",
            timestamp: 2,
            kind: "delivery" as const,
            summary: "Sent via iMessage",
            content: { status: "SUCCESS" },
        };
        assert.equal(sameTimeline([view()], [view({ relatedEvents: [related] })]), false);
        assert.equal(
            sameTimeline([view({ relatedEvents: [related] })], [view({ relatedEvents: [related] })]),
            true,
        );
    });
});

describe("assignLatestReaders", () => {
    const ids = ["$1", "$2", "$3"];
    it("pins each reader to their deepest held message", () => {
        const out = assignLatestReaders(
            ids,
            (id) => (id === "$1" ? ["@a", "@b"] : id === "$3" ? ["@a", "@c"] : []),
        );
        assert.deepEqual(out.get("$3"), ["@a", "@c"]);
        assert.deepEqual(out.get("$2"), []);
        assert.deepEqual(out.get("$1"), ["@b"]);
    });

    it("includes ourselves and sorts", () => {
        const out = assignLatestReaders(ids, () => ["@me", "@z", "@a"]);
        assert.deepEqual(out.get("$3"), ["@a", "@me", "@z"]);
        assert.deepEqual(out.get("$2"), []);
        assert.deepEqual(out.get("$1"), []);
    });

    it("ignores unknown ids", () => {
        const out = assignLatestReaders(ids, () => []);
        assert.deepEqual(out.get("$1"), []);
    });
});

describe("custom emote reactions (MSC4027)", () => {
    it("keys on the mxc URI and labels it under both shortcode fields", () => {
        assert.deepEqual(reactionContent("$t", "mxc://ex/blob", "blobcat"), {
            "m.relates_to": { rel_type: "m.annotation", event_id: "$t", key: "mxc://ex/blob" },
            shortcode: ":blobcat:",
            "com.beeper.reaction.shortcode": ":blobcat:",
        });
    });

    it("never labels a unicode key", () => {
        assert.deepEqual(reactionContent("$t", "👍", "thumbsup"), {
            "m.relates_to": { rel_type: "m.annotation", event_id: "$t", key: "👍" },
        });
    });

    it("reads either label, without colons, refusing junk", () => {
        assert.equal(reactionShortcode({ shortcode: ":blob:" }), "blob");
        assert.equal(reactionShortcode({ "com.beeper.reaction.shortcode": ":b:" }), "b");
        assert.equal(reactionShortcode({ shortcode: "<img src=x>" }), null);
        assert.equal(reactionShortcode({}), null);
    });

    it("takes the first sender's label per mxc key and ignores unicode keys", () => {
        const custom = (key: string, shortcode: string) =>
            reactionEvent({
                getRelation: () => ({ rel_type: "m.annotation", event_id: "$target:x", key }),
                getContent: () => ({ shortcode: `:${shortcode}:` }),
            });
        const codes = collectReactionShortcodes([custom("mxc://ex/a", "first"), custom("mxc://ex/a", "second"), custom("👍", "thumbs")]);
        assert.deepEqual([...codes], [["mxc://ex/a", "first"]]);
    });
});

describe("stickerContent", () => {
    it("sends the label (or shortcode) as body and an info object", () => {
        const sticker = { shortcode: "wave", url: "mxc://ex/w", body: "", usage: "sticker" as const, packName: "P" };
        assert.deepEqual(stickerContent(sticker), { body: "wave", url: "mxc://ex/w", info: {} });
        assert.throws(() => stickerContent({ ...sticker, url: "blob:x" }), /no uploaded image/);
    });

    it("carries the pack's declared info, keeping only well-formed fields", () => {
        const sticker = { shortcode: "wave", url: "mxc://ex/w", body: "Wave", usage: "sticker" as const, packName: "P" };
        assert.deepEqual(stickerContent(sticker, { w: 256, h: 128, mimetype: "image/webp", size: 9000, thumbnail_url: "x" }), {
            body: "Wave",
            url: "mxc://ex/w",
            info: { w: 256, h: 128, mimetype: "image/webp", size: 9000 },
        });
    });
});

describe("stickerInfo", () => {
    it("drops malformed fields and a lone dimension", () => {
        assert.deepEqual(stickerInfo(undefined), {});
        assert.deepEqual(stickerInfo([256, 256]), {});
        assert.deepEqual(stickerInfo({ w: 256 }), {}, "a width alone reserves no box");
        assert.deepEqual(stickerInfo({ w: 0, h: 10 }), {});
        assert.deepEqual(stickerInfo({ w: 1.5, h: 10 }), {});
        assert.deepEqual(stickerInfo({ w: 99_999, h: 10 }), {}, "absurd dimensions are not passed along");
        assert.deepEqual(stickerInfo({ mimetype: "text/html" }), {}, "only image types");
        assert.deepEqual(stickerInfo({ size: -1 }), {});
        assert.deepEqual(stickerInfo({ w: 64, h: 32, mimetype: "image/gif", size: 0 }), { w: 64, h: 32, mimetype: "image/gif", size: 0 });
    });
});
