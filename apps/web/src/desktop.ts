/**
 * The contract between this web app and the desktop shell (`apps/desktop`).
 *
 * Pure constants, no DOM and no Vue: the Electron main process bundles this
 * file too, so the two sides cannot disagree about where the app lives or where
 * the identity provider sends the user back.
 */

/**
 * The origin the desktop shell serves this app's production build from — a
 * privileged custom scheme registered by the main process. Never `file://`.
 */
export const DESKTOP_ORIGIN = "app://tumult";

/**
 * The app's own OAuth callback route (`router.ts`'s `callback`). The desktop
 * shell loads `${DESKTOP_ORIGIN}${DESKTOP_CALLBACK_PATH}` with the code and
 * state it intercepted, so `CallbackView`/`completeLogin()` run unchanged.
 */
export const DESKTOP_CALLBACK_PATH = "/auth/callback";

/**
 * The redirect URI the desktop registers with MAS.
 *
 * `app://tumult/…` cannot be one: MAS accepts a custom scheme only as the
 * reverse-DNS of `client_uri`, and a loopback http URI only for
 * `application_type: "native"` (AGENTS.md, VERIFIED against mas.jackg.cc). So
 * the desktop registers as `native` with a loopback URI, and the main process
 * intercepts the navigation to it BEFORE it reaches the network — nothing ever
 * listens on this address. Distinct from the web dev server's
 * `http://localhost:5173/auth/callback`, so the per-metadata client-id cache
 * gives the desktop a registration of its own.
 */
export const DESKTOP_REDIRECT_URI = "http://127.0.0.1/auth/callback";

/**
 * The IPC channel the main process uses to relay a native `SET_ACTIVITY` /
 * `CLEAR` down to a window's preload, which surfaces it as `window.tumultNative`
 * (the one declared native bridge). Both the main process (`main.ts`) and the
 * preload (`preload.ts`) read it here, so the two sides cannot disagree on the
 * channel name — the same reason this file holds `DESKTOP_REDIRECT_URI`: they
 * are the only two places that cross the main/preload boundary.
 */
export const NATIVE_ACTIVITY_IPC = "tumult-native-activity";

/** Main -> renderer: the app is about to quit; flush, then ack on the other channel. */
export const NATIVE_QUIT_IPC = "tumult-native-quit";
/** Renderer -> main: the quit flush finished. */
export const NATIVE_QUIT_ACK_IPC = "tumult-native-quit-ack";

/**
 * The IPC channels for the updater bridge. The main process owns the updater;
 * the preload only forwards a snapshot, a change event and three commands.
 * Kept here, alongside `NATIVE_ACTIVITY_IPC`, so the two processes cannot
 * disagree on a channel name.
 */
export const UPDATER_IPC = {
    snapshot: "tumult-updater-snapshot",
    update: "tumult-updater-update",
    check: "tumult-updater-check",
    download: "tumult-updater-download",
    install: "tumult-updater-install",
} as const;

/** Desktop settings the main process owns (tray, autostart). */
export interface DesktopSettings {
    /** Hide the window to the tray on close instead of quitting. Default off. */
    readonly closeToTray: boolean;
    /** Start Tumult when the user logs in. */
    readonly startOnLogin: boolean;
    /** Start hidden/minimized (only meaningful with start on login). */
    readonly startMinimized: boolean;
    /** Show desktop notifications for new messages. */
    readonly notificationsEnabled: boolean;
    /** Only notify for mentions/highlights (not every message). */
    readonly notifyMentionsOnly: boolean;
    /** Show message preview text in notifications. */
    readonly notifyShowPreview: boolean;
    /** Suppress notifications while the app window is focused. */
    readonly notifySuppressWhenFocused: boolean;
    /** Suppress notifications for the room currently being viewed. */
    readonly notifySuppressActiveRoom: boolean;
}

/** IPC channels for the desktop-settings bridge (`window.tumultDesktop`). */
export const DESKTOP_SETTINGS_IPC = {
    snapshot: "tumult-desktop-settings-snapshot",
    update: "tumult-desktop-settings-update",
    set: "tumult-desktop-settings-set",
    show: "tumult-desktop-show",
    badge: "tumult-desktop-badge",
} as const;
