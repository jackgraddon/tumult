import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { ClientEvent } from "matrix-js-sdk";
import type { MatrixClient, MatrixEvent } from "matrix-js-sdk";

import { AuthStorage } from "../src/auth/storage.ts";
import type { ClientContext } from "../src/client-context.ts";
import {
    DND_ACCOUNT_KEY,
    DND_ADVERTISED_KEY,
    DND_KEY,
    DND_SYNC_KEY,
    OwnPresenceController,
    parseDndAccount,
} from "../src/rooms/own-presence-controller.ts";

function setup(opts: { account?: Record<string, unknown>; seed?: Record<string, string> } = {}) {
    const data = new Map(Object.entries(opts.seed ?? {}));
    const written: Array<{ type: string; content: Record<string, unknown> }> = [];
    const emitter = new EventEmitter();
    const matrix = Object.assign(emitter, {
        getUserId: () => "@alice:example.com",
        getPresence: async () => ({ presence: "online" }),
        setPresence: async () => undefined,
        getAccountData: (type: string) =>
            type === DND_ACCOUNT_KEY && opts.account ? { getContent: () => opts.account as Record<string, unknown> } : undefined,
        setAccountDataRaw: async (type: string, content: Record<string, unknown>) => {
            written.push({ type, content });
        },
    }) as unknown as MatrixClient;
    const ctx: ClientContext = {
        storage: new AuthStorage({
            getItem: (key) => data.get(key) ?? null,
            setItem: (key, value) => void data.set(key, value),
            removeItem: (key) => void data.delete(key),
        }),
        matrix: () => matrix,
        session: () => ({ deviceId: "DEV1" }) as never,
        selectedRoomId: () => null,
    };
    const advertised: boolean[] = [];
    const ctl = new OwnPresenceController(ctx, async (dnd) => void advertised.push(dnd));
    return { ctl, matrix, written, advertised, data };
}

function accountEvent(content: Record<string, unknown>): MatrixEvent {
    return { getType: () => DND_ACCOUNT_KEY, getContent: () => content } as unknown as MatrixEvent;
}
const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
};

describe("synced Do Not Disturb", () => {
    it("syncs by default and writes the account document on set", async () => {
        const { ctl, matrix, written } = setup();
        assert.equal(ctl.dndSync.get(), true);
        ctl.start(matrix);
        ctl.setDoNotDisturb(true);
        await settle();
        assert.equal(ctl.dnd.get(), true);
        assert.equal(written.length, 1);
        assert.equal(written[0]?.type, DND_ACCOUNT_KEY);
        assert.equal(written[0]?.content["enabled"], true);
        assert.equal(written[0]?.content["deviceId"], "DEV1");
        ctl.stop();
    });

    it("follows another device through the account-data event, ignoring older writes", () => {
        const { ctl, matrix } = setup();
        ctl.start(matrix);
        const emit = (content: Record<string, unknown>): void => {
            (matrix as unknown as EventEmitter).emit(ClientEvent.AccountData, accountEvent(content));
        };
        emit({ v: 1, enabled: true, updatedAt: 200, deviceId: "DEV2" });
        assert.equal(ctl.dnd.get(), true);
        emit({ v: 1, enabled: false, updatedAt: 100, deviceId: "DEV3" });
        assert.equal(ctl.dnd.get(), true, "an older write must not win");
        emit({ v: 1, enabled: false, updatedAt: 300, deviceId: "DEV3" });
        assert.equal(ctl.dnd.get(), false);
        ctl.stop();
    });

    it("with sync off, ignores the account and keeps the device switch, writing nothing", async () => {
        const { ctl, matrix, written } = setup({ seed: { [DND_SYNC_KEY]: "false", [DND_KEY]: "true" } });
        ctl.start(matrix);
        assert.equal(ctl.dnd.get(), true);
        (matrix as unknown as EventEmitter).emit(
            ClientEvent.AccountData,
            accountEvent({ v: 1, enabled: false, updatedAt: 5, deviceId: "X" }),
        );
        assert.equal(ctl.dnd.get(), true);
        ctl.setDoNotDisturb(false);
        await settle();
        assert.equal(written.length, 0);
        assert.equal(ctl.dnd.get(), false);
        ctl.stop();
    });

    it("turning sync on seeds the account from a device that is already in DND", async () => {
        const { ctl, matrix, written } = setup({ seed: { [DND_SYNC_KEY]: "false", [DND_KEY]: "true" } });
        ctl.start(matrix);
        ctl.setDoNotDisturbSync(true);
        await settle();
        assert.equal(written[0]?.content["enabled"], true);
        ctl.stop();
    });

    it("advertises only changes, and remembers what it wrote", async () => {
        const { ctl, matrix, advertised, data } = setup();
        ctl.start(matrix);
        await settle();
        assert.deepEqual(advertised, [], "nothing to say while never in DND");
        ctl.setDoNotDisturb(true);
        await settle();
        assert.deepEqual(advertised, [true]);
        assert.equal(data.get(DND_ADVERTISED_KEY), "true");
        ctl.setDoNotDisturb(true);
        await settle();
        assert.deepEqual(advertised, [true]);
        ctl.stop();
    });

    it("parseDndAccount rejects malformed envelopes", () => {
        assert.equal(parseDndAccount(null), null);
        assert.equal(parseDndAccount({ v: 2, enabled: true, updatedAt: 1, deviceId: "a" }), null);
        assert.equal(parseDndAccount({ v: 1, enabled: "yes", updatedAt: 1, deviceId: "a" }), null);
        assert.equal(parseDndAccount({ v: 1, enabled: true, updatedAt: -1, deviceId: "a" }), null);
        assert.deepEqual(parseDndAccount({ v: 1, enabled: true, updatedAt: 1, deviceId: "a" }), {
            enabled: true,
            updatedAt: 1,
            deviceId: "a",
        });
    });
});
