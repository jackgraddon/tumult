import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MatrixEvent, Room } from "matrix-js-sdk";

import {
    currentPackContent,
    declaredImageInfo,
    globalPackRooms,
    snapshotGlobalPacks,
    snapshotImagePacks,
    snapshotPersonalPack,
    snapshotRoomPacks,
    type PackMatrix,
} from "../src/rooms/image-packs.ts";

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

describe("editor snapshots", () => {
    const m = matrix(
        [
            room("!r", "Room", [
                { type: "im.ponies.room_emotes", stateKey: "", content: pack({ old: { url: "mxc://ex/old" } }) },
                { type: "m.room.image_pack", stateKey: "", content: {} },
                {
                    type: "m.room.image_pack",
                    stateKey: "cats",
                    content: pack({ s: { url: "mxc://ex/s", usage: ["sticker"], body: "S" } }, { display_name: "Cats", usage: ["sticker"] }),
                },
            ]),
        ],
        { "m.image_pack.rooms": { rooms: { "!r": { cats: {} }, "!gone": { "": {} } } } },
    );

    it("lists declared packs unfiltered; an emptied stable pack hides its legacy one", () => {
        assert.deepEqual(snapshotRoomPacks(m, "!r"), [
            {
                roomId: "!r",
                stateKey: "cats",
                enabledEverywhere: true,
                displayName: "Cats",
                avatarUrl: null,
                usage: ["sticker"],
                images: [{ shortcode: "s", url: "mxc://ex/s", body: "S", usage: ["sticker"] }],
            },
        ]);
    });

    it("names global packs where their room is known", () => {
        assert.deepEqual(snapshotGlobalPacks(m), [
            { roomId: "!r", stateKey: "cats", displayName: "Cats", roomName: "Room", imageCount: 1 },
            { roomId: "!gone", stateKey: "", displayName: null, roomName: null, imageCount: null },
        ]);
    });
});

describe("personal pack", () => {
    const own = pack({ mine: { url: "mxc://ex/mine" } });

    it("resolves first, before the room's own packs, with an empty room id", () => {
        const m = matrix([room("!r", "Room", [{ type: "m.room.image_pack", stateKey: "", content: pack({ r: { url: "mxc://ex/r" } }) }])], {
            "m.image_pack": own,
        });
        const packs = snapshotImagePacks(m, "!r", "emoticon");
        assert.deepEqual(
            packs.map((p) => [p.source, p.roomId, p.displayName]),
            [
                ["personal", "", "Your emoji"],
                ["room", "!r", "Room"],
            ],
        );
    });

    it("reads the legacy pack until a stable one exists, and an emptied stable one hides it", () => {
        const legacy = { "im.ponies.user_emotes": pack({ old: { url: "mxc://ex/old" } }, { display_name: "Old" }) };
        assert.equal(snapshotPersonalPack(matrix([], legacy))?.displayName, "Old");
        assert.equal(snapshotPersonalPack(matrix([], { ...legacy, "m.image_pack": own }))?.images[0]?.shortcode, "mine");
        assert.equal(snapshotPersonalPack(matrix([], { ...legacy, "m.image_pack": {} })), null);
        assert.equal(snapshotImagePacks(matrix([room("!r", "Room", [])], { ...legacy, "m.image_pack": {} }), "!r", "emoticon").length, 0);
    });
});

describe("declaredImageInfo", () => {
    const img = (url: string, info?: unknown): Record<string, unknown> => (info === undefined ? { url } : { url, info });

    it("finds an image's info in resolution order: personal, room, then space", () => {
        const m = matrix(
            [
                room("!r", "Room", [
                    { type: "m.room.image_pack", stateKey: "", content: pack({ a: img("mxc://ex/shared", { w: 2, h: 2 }) }) },
                    parent("!space"),
                ]),
                room("!space", "Space", [
                    { type: "m.room.image_pack", stateKey: "", content: pack({ b: img("mxc://ex/space", { w: 3, h: 3 }) }) },
                ]),
            ],
            { "m.image_pack": pack({ mine: img("mxc://ex/shared", { w: 1, h: 1 }) }) },
        );
        assert.deepEqual(declaredImageInfo(m, "!r", "mxc://ex/shared"), { w: 1, h: 1 }, "the personal pack resolves first");
        assert.deepEqual(declaredImageInfo(m, "!r", "mxc://ex/space"), { w: 3, h: 3 }, "inherited through the space");
        assert.equal(declaredImageInfo(m, "!r", "mxc://ex/unknown"), undefined);
    });

    it("skips an entry without info and keeps looking", () => {
        const m = matrix([
            room("!r", "Room", [
                { type: "m.room.image_pack", stateKey: "a", content: pack({ x: img("mxc://ex/i") }) },
                { type: "m.room.image_pack", stateKey: "b", content: { emotes: { y: img("mxc://ex/i", { w: 5, h: 5 }) } } },
            ]),
        ]);
        assert.deepEqual(declaredImageInfo(m, "!r", "mxc://ex/i"), { w: 5, h: 5 });
    });
});

describe("currentPackContent", () => {
    it("returns what readers see under one state key: stable over legacy, emptied as none", () => {
        const legacy = { type: "im.ponies.room_emotes", stateKey: "", content: pack({ old: { url: "mxc://ex/o" } }) };
        const stable = { type: "m.room.image_pack", stateKey: "", content: pack({ new: { url: "mxc://ex/n" } }) };
        assert.deepEqual(currentPackContent(matrix([room("!r", "R", [legacy])]), "!r", ""), legacy.content);
        assert.deepEqual(currentPackContent(matrix([room("!r", "R", [legacy, stable])]), "!r", ""), stable.content);
        assert.equal(currentPackContent(matrix([room("!r", "R", [legacy, { ...stable, content: {} }])]), "!r", ""), null);
        assert.equal(currentPackContent(matrix([]), "!missing", ""), null);
    });
});
