import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MatrixEvent, Room } from "matrix-js-sdk";

import { globalPackRooms, snapshotImagePacks, type PackMatrix } from "../src/rooms/image-packs.ts";

interface StateFixture {
    type: string;
    stateKey: string;
    content: Record<string, unknown>;
    redacted?: boolean;
}

function stateEvent(fixture: StateFixture): MatrixEvent {
    return {
        getType: () => fixture.type,
        getStateKey: () => fixture.stateKey,
        getContent: () => fixture.content,
        isRedacted: () => fixture.redacted ?? false,
    } as unknown as MatrixEvent;
}

function room(roomId: string, name: string, state: StateFixture[]): Room {
    const events = state.map(stateEvent);
    return {
        roomId,
        name,
        currentState: {
            getStateEvents: (type: string) => events.filter((event) => event.getType() === type),
        },
    } as unknown as Room;
}

function matrix(rooms: Room[], accountData: Record<string, Record<string, unknown>> = {}): PackMatrix {
    return {
        getRoom: (id) => rooms.find((r) => r.roomId === id) ?? null,
        getAccountData: (type) => {
            const content = accountData[type];
            return content ? { getContent: () => content } : undefined;
        },
    };
}

const pack = (images: Record<string, unknown>, packInfo: Record<string, unknown> = {}): Record<string, unknown> => ({
    pack: packInfo,
    images,
});

const parent = (spaceId: string): StateFixture => ({ type: "m.room.parent", stateKey: spaceId, content: { via: ["ex"] } });

describe("snapshotImagePacks", () => {
    it("reads every state key, stable over legacy on the same key", () => {
        const m = matrix([
            room("!r", "Room", [
                { type: "im.ponies.room_emotes", stateKey: "", content: pack({ old: { url: "mxc://ex/old" } }) },
                { type: "m.room.image_pack", stateKey: "", content: pack({ new: { url: "mxc://ex/new" } }) },
                { type: "im.ponies.room_emotes", stateKey: "extra", content: pack({ more: { url: "mxc://ex/more" } }) },
            ]),
        ]);
        const packs = snapshotImagePacks(m, "!r", "emoticon");
        assert.deepEqual(
            packs.map((p) => p.emotes.map((e) => e.shortcode)),
            [["new"], ["more"]],
        );
        assert.equal(packs[0]?.source, "room");
        assert.equal(packs[0]?.displayName, "Room");
    });

    it("filters by pack and emote usage, defaulting to both", () => {
        const m = matrix([
            room("!r", "Room", [
                { type: "m.room.image_pack", stateKey: "stickers", content: pack({ s: { url: "mxc://ex/s" } }, { usage: ["sticker"] }) },
                {
                    type: "m.room.image_pack",
                    stateKey: "",
                    content: pack({
                        both: { url: "mxc://ex/b" },
                        stickerOnly: { url: "mxc://ex/so", usage: ["sticker"] },
                        bad: { url: "https://ex/no" },
                        "bad name": { url: "mxc://ex/n" },
                    }),
                },
            ]),
        ]);
        const packs = snapshotImagePacks(m, "!r", "emoticon");
        assert.deepEqual(packs.map((p) => p.emotes.map((e) => e.shortcode)), [["both"]]);
    });

    it("inherits from ancestor spaces nearest first, surviving a cycle", () => {
        const m = matrix([
            room("!r", "Room", [parent("!s1")]),
            room("!s1", "Space 1", [parent("!s2"), { type: "m.room.image_pack", stateKey: "", content: pack({ a: { url: "mxc://ex/a" } }) }]),
            room("!s2", "Space 2", [parent("!s1"), { type: "m.room.image_pack", stateKey: "", content: pack({ b: { url: "mxc://ex/b" } }) }]),
        ]);
        const packs = snapshotImagePacks(m, "!r", "emoticon");
        assert.deepEqual(packs.map((p) => [p.roomId, p.source]), [["!s1", "space"], ["!s2", "space"]]);
    });

    it("appends globally enabled packs and dedupes ones already reached", () => {
        const m = matrix(
            [
                room("!r", "Room", [{ type: "m.room.image_pack", stateKey: "", content: pack({ a: { url: "mxc://ex/a" } }) }]),
                room("!g", "Global", [
                    { type: "m.room.image_pack", stateKey: "x", content: pack({ g: { url: "mxc://ex/g" } }) },
                    { type: "m.room.image_pack", stateKey: "y", content: pack({ h: { url: "mxc://ex/h" } }) },
                ]),
            ],
            { "im.ponies.emote_rooms": { rooms: { "!r": { "": {} }, "!g": { x: {} } } } },
        );
        const packs = snapshotImagePacks(m, "!r", "emoticon");
        assert.deepEqual(packs.map((p) => [p.roomId, p.source, p.emotes[0]?.shortcode]), [
            ["!r", "room", "a"],
            ["!g", "global", "g"],
        ]);
    });
});

describe("globalPackRooms", () => {
    it("prefers stable account data and reads state keys", () => {
        const m = matrix([], {
            "m.image_pack.rooms": { rooms: { "!a": { "": {}, k: {} } } },
            "im.ponies.emote_rooms": { rooms: { "!b": { "": {} } } },
        });
        assert.deepEqual([...globalPackRooms(m)], [["!a", ["", "k"]]]);
    });
});
