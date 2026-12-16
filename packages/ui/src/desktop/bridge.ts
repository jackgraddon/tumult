/**
 * The desktop settings bridge: close-to-tray and start-on-login, owned by the
 * Electron main process.
 *
 * Web has no tray or OS autostart, so this is absent there. On desktop the
 * preload exposes `window.tumultDesktop`; the shell provides it and registers
 * the Desktop settings tab only when present.
 */

import type { InjectionKey } from "vue";

export interface DesktopSettings {
    readonly closeToTray: boolean;
    readonly startOnLogin: boolean;
    readonly startMinimized: boolean;
    readonly notificationsEnabled: boolean;
    readonly notifyMentionsOnly: boolean;
    readonly notifyShowPreview: boolean;
    readonly notifySuppressWhenFocused: boolean;
    readonly notifySuppressActiveRoom: boolean;
}

export interface DesktopBadge {
    readonly unreadCount: number;
    readonly highlightCount: number;
}

export interface DesktopSettingsBridge {
    readonly snapshot: () => DesktopSettings;
    readonly onUpdate: (callback: (settings: DesktopSettings) => void) => () => void;
    readonly set: (patch: Partial<DesktopSettings>) => Promise<DesktopSettings>;
    readonly show: () => void;
    readonly setBadge: (badge: DesktopBadge) => void;
}

export const DesktopSettingsKey: InjectionKey<DesktopSettingsBridge | null> = Symbol("tumult/desktop-settings");

declare global {
    interface Window {
        /** Present only in the desktop main window, set by the preload. */
        tumultDesktop?: DesktopSettingsBridge;
    }
}
