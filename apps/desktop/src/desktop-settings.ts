/**
 * Desktop-only user settings (close to tray, start on login). Pure defaults and
 * validation live here so they are unit-testable; the Electron side reads/writes
 * a small JSON file in the app's userData directory.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import type { DesktopSettings } from "../../web/src/desktop.ts";

export type { DesktopSettings };

export const DEFAULT_DESKTOP_SETTINGS: DesktopSettings = {
    closeToTray: false,
    startOnLogin: false,
    startMinimized: false,
    notificationsEnabled: true,
    notifyMentionsOnly: false,
    notifyShowPreview: true,
    notifySuppressWhenFocused: true,
    notifySuppressActiveRoom: true,
};

export function normalizeDesktopSettings(value: unknown): DesktopSettings {
    const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
    return {
        closeToTray: typeof record.closeToTray === "boolean" ? record.closeToTray : DEFAULT_DESKTOP_SETTINGS.closeToTray,
        startOnLogin: typeof record.startOnLogin === "boolean" ? record.startOnLogin : DEFAULT_DESKTOP_SETTINGS.startOnLogin,
        startMinimized: typeof record.startMinimized === "boolean" ? record.startMinimized : DEFAULT_DESKTOP_SETTINGS.startMinimized,
        notificationsEnabled: typeof record.notificationsEnabled === "boolean" ? record.notificationsEnabled : DEFAULT_DESKTOP_SETTINGS.notificationsEnabled,
        notifyMentionsOnly: typeof record.notifyMentionsOnly === "boolean" ? record.notifyMentionsOnly : DEFAULT_DESKTOP_SETTINGS.notifyMentionsOnly,
        notifyShowPreview: typeof record.notifyShowPreview === "boolean" ? record.notifyShowPreview : DEFAULT_DESKTOP_SETTINGS.notifyShowPreview,
        notifySuppressWhenFocused: typeof record.notifySuppressWhenFocused === "boolean" ? record.notifySuppressWhenFocused : DEFAULT_DESKTOP_SETTINGS.notifySuppressWhenFocused,
        notifySuppressActiveRoom: typeof record.notifySuppressActiveRoom === "boolean" ? record.notifySuppressActiveRoom : DEFAULT_DESKTOP_SETTINGS.notifySuppressActiveRoom,
    };
}

export function mergeDesktopSettings(current: DesktopSettings, patch: unknown): DesktopSettings {
    const record = patch && typeof patch === "object" ? (patch as Record<string, unknown>) : {};
    return normalizeDesktopSettings({ ...current, ...record });
}

export function desktopSettingsPath(userDataDir: string): string {
    return join(userDataDir, "desktop-settings.json");
}

export async function readDesktopSettings(userDataDir: string): Promise<DesktopSettings> {
    try {
        const raw = await readFile(desktopSettingsPath(userDataDir), "utf8");
        return normalizeDesktopSettings(JSON.parse(raw) as unknown);
    } catch {
        return { ...DEFAULT_DESKTOP_SETTINGS };
    }
}

export async function writeDesktopSettings(userDataDir: string, settings: DesktopSettings): Promise<void> {
    const file = desktopSettingsPath(userDataDir);
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(settings, null, 2) + "\n", "utf8");
    await rename(tmp, file);
}
