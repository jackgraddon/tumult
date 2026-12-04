import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { ImagePackDraft } from "../src/contract.ts";
import { canEditImagePacks } from "../src/contract.ts";
import { nextGlobalPacks, packContent, savePersonalImagePack, saveImagePack } from "../src/rooms/image-pack-writes.ts";
import type { PackWriter } from "../src/rooms/image-pack-writes.ts";

const draft = (over: Partial<ImagePackDraft> = {}): ImagePackDraft => ({
    displayName: "Cats",
    avatarUrl: null,
    usage: [],
    images: [{ shortcode: "blob", url: "mxc://ex/blob", body: "", usage: [] }],
    ...over,
});

describe("packContent", () => {
    it("omits empty optional fields", () => {
        assert.deepEqual(packContent(draft()), {
            pack: { display_name: "Cats" },
            images: { blob: { url: "mxc://ex/blob" } },
        });
    });

    it("keeps a distinct body, usages and an mxc avatar", () => {
        const content = packContent(
            draft({
                avatarUrl: "mxc://ex/avatar",
                usage: ["emoticon"],
                images: [{ shortcode: "blob", url: "mxc://ex/blob", body: " Blob cat ", usage: ["sticker"] }],
            }),
        );
        assert.deepEqual(content, {
            pack: { display_name: "Cats", avatar_url: "mxc://ex/avatar", usage: ["emoticon"] },
            images: { blob: { url: "mxc://ex/blob", body: "Blob cat", usage: ["sticker"] } },
        });
    });

    it("refuses bad shortcodes, duplicates and missing uploads with sentences", () => {
        const image = { url: "mxc://ex/a", body: "", usage: [] };
        assert.throws(() => packContent(draft({ images: [{ ...image, shortcode: "no spaces" }] })), /isn't a valid shortcode/);
        assert.throws(
            () => packContent(draft({ images: [{ ...image, shortcode: "a" }, { ...image, shortcode: "a" }] })),
            /Two images use the shortcode ":a:"/,
        );
        assert.throws(() => packContent(draft({ images: [{ ...image, shortcode: "a", url: "blob:x" }] })), /no uploaded image/);
    });
});

describe("saveImagePack", () => {
    it("writes the stable type under the state key, or empty content to delete", async () => {
        const sent: unknown[][] = [];
        const writer = { sendStateEvent: async (...args: unknown[]) => sent.push(args) } as unknown as PackWriter;
        await saveImagePack(writer, "!r", "cats", draft());
        await saveImagePack(writer, "!r", "cats", null);
        assert.deepEqual(sent.map(([room, type, , key]) => [room, type, key]), [
            ["!r", "m.room.image_pack", "cats"],
            ["!r", "m.room.image_pack", "cats"],
        ]);
        assert.deepEqual(sent[1]?.[2], {});
    });
});

describe("nextGlobalPacks", () => {
    it("adds and removes one state key, dropping an emptied room", () => {
        const on = nextGlobalPacks({ rooms: { "!a": { "": {} } } }, undefined, "!a", "x", true);
        assert.deepEqual(on, { rooms: { "!a": { "": {}, x: {} } } });
        const off = nextGlobalPacks(on, undefined, "!a", "", false);
        assert.deepEqual(nextGlobalPacks(off, undefined, "!a", "x", false), { rooms: {} });
    });

    it("carries the legacy list into the first stable write", () => {
        assert.deepEqual(nextGlobalPacks(undefined, { rooms: { "!old": { "": {} } } }, "!new", "", true), {
            rooms: { "!old": { "": {} }, "!new": { "": {} } },
        });
    });
});

describe("canEditImagePacks", () => {
    it("uses the event override, else state_default", () => {
        assert.equal(canEditImagePacks({ events: {}, stateDefault: 50, myPowerLevel: 50 }), true);
        assert.equal(canEditImagePacks({ events: {}, stateDefault: 50, myPowerLevel: 0 }), false);
        assert.equal(canEditImagePacks({ events: { "m.room.image_pack": 0 }, stateDefault: 50, myPowerLevel: 0 }), true);
    });
});

describe("savePersonalImagePack", () => {
    it("writes stable account data, and {} (not nothing) to delete", async () => {
        const written: unknown[][] = [];
        const writer = { setAccountData: async (...args: unknown[]) => written.push(args) } as unknown as PackWriter;
        await savePersonalImagePack(writer, draft());
        await savePersonalImagePack(writer, null);
        assert.deepEqual(written, [
            ["m.image_pack", { pack: { display_name: "Cats" }, images: { blob: { url: "mxc://ex/blob" } } }],
            ["m.image_pack", {}],
        ]);
    });
});
