import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { DEFAULT_DESKTOP_SETTINGS, mergeDesktopSettings, normalizeDesktopSettings, readDesktopSettings, writeDesktopSettings } from "../src/desktop-settings.ts";

describe("desktop settings", () => {
    it("defaults close-to-tray off", () => {
        assert.equal(DEFAULT_DESKTOP_SETTINGS.closeToTray, false);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.startOnLogin, false);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.startMinimized, false);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.notificationsEnabled, true);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.notifyMentionsOnly, false);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.notifyShowPreview, true);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.notifySuppressWhenFocused, true);
        assert.equal(DEFAULT_DESKTOP_SETTINGS.notifySuppressActiveRoom, true);
    });

    it("normalizes unknown values to defaults", () => {
        assert.deepEqual(normalizeDesktopSettings(null), DEFAULT_DESKTOP_SETTINGS);
        assert.deepEqual(normalizeDesktopSettings({ closeToTray: "yes" }), DEFAULT_DESKTOP_SETTINGS);
        assert.deepEqual(normalizeDesktopSettings({ closeToTray: true, startOnLogin: true, startMinimized: false }), {
            ...DEFAULT_DESKTOP_SETTINGS,
            closeToTray: true,
            startOnLogin: true,
            startMinimized: false,
        });
    });

    it("merges patches over current settings", () => {
        const next = mergeDesktopSettings(DEFAULT_DESKTOP_SETTINGS, { closeToTray: true });
        assert.deepEqual(next, { ...DEFAULT_DESKTOP_SETTINGS, closeToTray: true });
    });

    it("round-trips through disk", async () => {
        const dir = await mkdtemp(join(tmpdir(), "tumult-desktop-settings-"));
        try {
            assert.deepEqual(await readDesktopSettings(dir), DEFAULT_DESKTOP_SETTINGS);
            await writeDesktopSettings(dir, { ...DEFAULT_DESKTOP_SETTINGS, closeToTray: true, startOnLogin: true, startMinimized: true });
            assert.deepEqual(await readDesktopSettings(dir), { ...DEFAULT_DESKTOP_SETTINGS, closeToTray: true, startOnLogin: true, startMinimized: true });
            const raw = await readFile(join(dir, "desktop-settings.json"), "utf8");
            assert.match(raw, /"closeToTray": true/);
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});
