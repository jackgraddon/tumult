/**
 * Tumult desktop — the Electron main process.
 *
 * A shell, not a second app: it serves `apps/web`'s production build from the
 * privileged scheme `app://tumult/` (never `file://`), and owns what a browser
 * would otherwise own — navigation, permissions, the screen picker, the MAS
 * login redirect and manual app updates.
 *
 * It also runs the two narrow bridges the shell breaks its bridge-less stance
 * for: a loopback RPC a native app (`src/native-activity.ts`) connects to,
 * relayed to each window's `contextBridge` preload (`src/preload.ts`) as
 * `window.tumultNative`; and the updater (`src/updater.ts`), exposed as
 * `window.tumultUpdater`. The page itself gets no Node and no arbitrary bridge —
 * only those declared values through `contextBridge` — so the app is still the
 * web app by default. The
 * pure policy lives in `protocol.ts`, `auth.ts`, `policy.ts` and `native-activity.ts`
 * (all unit tested); this file wires them to Electron.
 */
import { stat, readFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";

import { app, BrowserWindow, Menu, Tray, desktopCapturer, ipcMain, nativeImage, net, protocol, screen, session, shell } from "electron";
import type { Session, WebContents } from "electron";

<<<<<<< HEAD
import { NATIVE_QUIT_ACK_IPC, NATIVE_QUIT_IPC, UPDATER_IPC } from "../../web/src/desktop.ts";
import type { DesktopSettings } from "../../web/src/desktop.ts";
=======
import { NATIVE_QUIT_ACK_IPC, NATIVE_QUIT_IPC, UPDATER_IPC } from "../../web/src/desktop.ts";
>>>>>>> 759859b3fa460d758b17e90f08b1a1a20c26e8bf
import type { UpdateSnapshot } from "../../../packages/ui/src/updater/bridge.ts";
import { callbackTarget, DESKTOP_REDIRECT_URI, isAuthorizationRequest } from "./auth.ts";
import { startDiscordIpcServer, type DiscordIpcServer } from "./discord-ipc-server.ts";
import { pluginAssetResponse } from "./plugin-asset.ts";
import { askingOrigin, callOriginFrom, externalUrl, isAppUrl, loginPending, originOf, permissionAllowed } from "./policy.ts";
import { NATIVE_ACTIVITY_IPC, resolveNativeActivityPort, startNativeActivityServer, type NativeActivity, type NativeActivityServer } from "./native-activity.ts";
import { APP_ORIGIN, APP_SCHEME, contentTypeFor, requestPath, route } from "./protocol.ts";
import { createUpdater, type UpdaterController } from "./updater.ts";
import { unsupportedSnapshot } from "./update-state.ts";
import { DEFAULT_DESKTOP_SETTINGS, mergeDesktopSettings, readDesktopSettings, writeDesktopSettings } from "./desktop-settings.ts";
import { syncLinuxAutostart } from "./launcher.ts";
import { appRouteForDeepLink, extractDeepLink } from "./deeplink.ts";

/** Defined by `scripts/build.ts` from the same env the web build reads. */
declare const __TUMULT_ELEMENT_CALL_URL__: string;

const CALL_ORIGIN = callOriginFrom(__TUMULT_ELEMENT_CALL_URL__);
const DEV = !app.isPackaged;

// ── Before ready ──────────────────────────────────────────────────────────────

// `standard` gives the scheme real origins (so localStorage, IndexedDB and CSP
// 'self' work per origin), `secure` makes it a secure context (WebCrypto,
// getUserMedia), `supportFetchAPI`/`corsEnabled` let the page fetch its own
// assets and `/api/plugin-asset`, `stream` lets media range-request, and
// `codeCache` keeps V8's compiled-code cache for it. Must run before `ready`.
protocol.registerSchemesAsPrivileged([
    {
        scheme: APP_SCHEME,
        privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true },
    },
]);

if (process.platform === "linux") {
    // Native Wayland when the session is Wayland, X11 otherwise. Recent
    // Electron defaults to this already; stating it keeps older launchers and
    // `.desktop` files that pass nothing behaving the same.
    app.commandLine.appendSwitch("ozone-platform-hint", "auto");
}

// Dev-only overrides, for the smoke test and local runs. Ignored once packaged,
// so a packaged app always serves its own bundled `web/` and its own profile.
if (DEV) {
    const userData = process.env.TUMULT_USER_DATA_DIR;
    // A dev build must not share a real install's profile (its IndexedDB holds
    // that install's device keys, and one MatrixClient per IndexedDB is a rule).
    app.setPath("userData", userData ? resolve(userData) : join(app.getPath("appData"), "Tumult (dev)"));
}
const WEB_ROOT = resolve(DEV && process.env.TUMULT_WEB_ROOT ? process.env.TUMULT_WEB_ROOT : join(app.getAppPath(), "web"));

const PROTOCOLS = ["tumult", "matrix"] as const;

function registerProtocolHandlers(): void {
    if (process.defaultApp && process.argv.length >= 2) {
        const execPath = process.execPath;
        const arg = process.argv[1];
        if (arg) {
            for (const scheme of PROTOCOLS) app.setAsDefaultProtocolClient(scheme, execPath, [arg]);
        }
        return;
    }
    for (const scheme of PROTOCOLS) app.setAsDefaultProtocolClient(scheme);
}

function handleDeepLink(rawUrl: string): void {
    const route = appRouteForDeepLink(rawUrl);
    if (!route) {
        console.warn("[tumult] ignored deep link", rawUrl);
        return;
    }
    if (!mainWindow) {
        pendingDeepLink = route;
        return;
    }
    showMainWindow();
    void mainWindow.loadURL(`${APP_ORIGIN}${route}`);
}

let pendingDeepLink: string | null = (() => {
    const link = extractDeepLink(process.argv);
    return link ? appRouteForDeepLink(link) : null;
})();

// macOS delivers links via open-url, which can fire before ready.
app.on("open-url", (event, url) => {
    event.preventDefault();
    if (app.isReady()) handleDeepLink(url);
    else pendingDeepLink = appRouteForDeepLink(url) ?? pendingDeepLink;
});

registerProtocolHandlers();

// One app instance per profile. Two would mean two MatrixClients on one
// IndexedDB — the SDK's documented store corruption. The second launch focuses
// the first window instead.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    app.quit();
    process.exit(0);
}

if (process.platform === "win32") app.setAppUserModelId("io.github.jackgraddon.tumult");

// ── The app:// protocol ───────────────────────────────────────────────────────

async function isFile(file: string): Promise<boolean> {
    try {
        return (await stat(file)).isFile();
    } catch {
        return false;
    }
}

/** Resolve a root-relative path to a file inside WEB_ROOT, or null if it escapes. */
function inRoot(file: string): string | null {
    const full = resolve(WEB_ROOT, file);
    return full.startsWith(WEB_ROOT + sep) ? full : null;
}

async function handleApp(request: Request): Promise<Response> {
    // Existence is checked up front (async) so `route` can stay pure and sync.
    const path = requestPath(new URL(request.url));
    const candidates = new Set<string>(["index.html"]);
    if (path && path !== "/") candidates.add(path.slice(1));
    const present = new Set<string>();
    await Promise.all(
        [...candidates].map(async (file) => {
            const full = inRoot(file);
            if (full && (await isFile(full))) present.add(file);
        }),
    );

    const decision = route(request.url, (file) => present.has(file));
    if (decision.kind === "plugin-asset") {
        // `net.fetch` is looked up per call (Chromium's network stack: the
        // system proxy applies), not captured.
        // `credentials: "omit"`: the default session is shared with the sign-in
        // window, and a GitHub cookie from an upstream login must not ride along
        // (the Vercel function this mirrors never has user cookies).
        const fetchUpstream = (input: string, init?: RequestInit) => net.fetch(input, { ...init, credentials: "omit" });
        return pluginAssetResponse(request.method, decision.query, fetchUpstream, decision.headers);
    }
    if (decision.kind === "not-found") {
        return new Response("Not found", { status: 404, headers: { ...decision.headers, "Content-Type": "text/plain; charset=utf-8" } });
    }
    const full = inRoot(decision.file);
    if (!full) return new Response("Not found", { status: 404 });
    const body = await readFile(full);
    return new Response(new Uint8Array(body), {
        status: 200,
        headers: { ...decision.headers, "Content-Type": contentTypeFor(decision.file), "Content-Length": String(body.length) },
    });
}

// ── Permissions, screen share, navigation ────────────────────────────────────

function harden(ses: Session): void {
    ses.setPermissionRequestHandler((contents, permission, callback, details) => {
        const allowed = permissionAllowed({
            permission,
            requestingOrigin: askingOrigin({
                securityOrigin: "securityOrigin" in details ? (details as { securityOrigin?: string }).securityOrigin : undefined,
                requestingUrl: details.requestingUrl,
            }),
            topOrigin: originOf(contents.getURL()),
            callOrigin: CALL_ORIGIN,
        });
        if (!allowed) console.warn(`[tumult] denied permission ${permission} for ${details.requestingUrl ?? "unknown frame"}`);
        callback(allowed);
    });
    ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) =>
        permissionAllowed({
            permission,
            requestingOrigin: askingOrigin({
                securityOrigin: details.securityOrigin,
                requestingOrigin,
                requestingUrl: details.requestingUrl,
            }),
            topOrigin: contents ? originOf(contents.getURL()) : originOf(details.embeddingOrigin),
            callOrigin: CALL_ORIGIN,
        }),
    );

    // getDisplayMedia: Electron has no picker of its own. Share the primary
    // screen (on Wayland the PipeWire portal shows the system's own chooser and
    // the source list is what the user picked there). System audio is a
    // Windows-only Chromium capability ("loopback"); elsewhere video only.
    ses.setDisplayMediaRequestHandler((request, callback) => {
        const origin = originOf(request.securityOrigin);
        const topOrigin = originOf(request.frame?.top?.url);
        const allowed = permissionAllowed({ permission: "display-capture", requestingOrigin: origin, topOrigin, callOrigin: CALL_ORIGIN });
        if (!allowed) {
            callback(null);
            return;
        }
        desktopCapturer.getSources({ types: ["screen"] }).then(
            (sources) => {
                const primary = String(screen.getPrimaryDisplay().id);
                const source = sources.find((candidate) => candidate.display_id === primary) ?? sources[0];
                if (!source) {
                    callback(null);
                    return;
                }
                callback(request.audioRequested && process.platform === "win32" ? { video: source, audio: "loopback" } : { video: source });
            },
            (error: unknown) => {
                console.error("[tumult] screen capture sources unavailable", error);
                callback(null);
            },
        );
    });

    // Backstop for the login redirect: the navigation handlers below cancel it
    // first, so this should never fire — but if anything else ever requests the
    // loopback redirect URI, it is cancelled here rather than sent to whatever
    // happens to listen on this machine's port.
    const redirect = new URL(DESKTOP_REDIRECT_URI);
    ses.webRequest.onBeforeRequest({ urls: [`${redirect.protocol}//${redirect.hostname}/*`] }, (details, callback) => {
        callback({ cancel: callbackTarget(details.url) !== null });
    });
}

/** Open `url` in the OS browser if it is http(s); anything else is dropped. */
function openExternally(url: string): void {
    const target = externalUrl(url);
    if (target) void shell.openExternal(target);
    else console.warn(`[tumult] blocked navigation to ${url}`);
}

/** Shared by every window: no new windows, no <webview>, external links out. */
function lockDown(contents: WebContents): void {
    contents.setWindowOpenHandler(({ url }) => {
        openExternally(url);
        return { action: "deny" };
    });
    contents.on("will-attach-webview", (event) => event.preventDefault());
}

const WEB_PREFERENCES = {
    contextIsolation: true,
    sandbox: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    // Packaged builds ship no DevTools; dev keeps them.
    devTools: DEV,
} as const;

/**
 * The native bridges the shell breaks its bridge-less stance for. The main
 * window's preload surfaces the activity feed as `window.tumultNative`
 * (`NativeActivityFeed`, via `plugins/native-activity.ts`) and the updater as
 * `window.tumultUpdater`; both live in `dist/` next to `main.cjs`, and the auth
 * window gets neither.
 */
const PRELOAD = join(__dirname, "preload.cjs");
const ICON = join(__dirname, "icon.png");
const TRAY_ICON = join(__dirname, "tray.svg");

// Two producers feed the one native activity bridge: Tumult's own newline-JSON
// loopback RPC, and a Discord-compatible IPC sink for apps that already publish
// rich presence that way. Both start in `whenReady`, close on `will-quit`, and
// publish through `broadcastNative`; `currentNative` is the last value the feed
// held, seeded into every window so a late subscriber sees it.
let nativeServer: NativeActivityServer | null = null;
let discordIpcServer: DiscordIpcServer | null = null;
let currentNative: NativeActivity | null = null;
// The updater is a main-process controller. The preload forwards three commands
// and mirrors its snapshots; the renderer never names a feed or a file.
let updaterController: UpdaterController | null = null;

/** Push every updater state change to every window's preload bridge. */
function broadcastUpdate(snapshot: UpdateSnapshot): void {
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(UPDATER_IPC.update, snapshot);
}

function updateEnvironment() {
    return { platform: process.platform, packaged: app.isPackaged, env: process.env };
}

function applyLoginItemSettings(settings: DesktopSettings): void {
    if (!app.isPackaged) return;
    if (process.platform === "linux") {
        const execPath = process.env.APPIMAGE || process.execPath;
        const args = settings.startMinimized ? ["--hidden"] : [];
        void syncLinuxAutostart({ enabled: settings.startOnLogin, execPath, args }).catch((error: unknown) => {
            console.warn("[tumult] could not update Linux autostart entry", error);
        });
        return;
    }
    // `openAsHidden` is supported on macOS/Windows; the pinned Electron types
    // don't include it, so set through a narrow cast.
    (app.setLoginItemSettings as (settings: { openAtLogin: boolean; openAsHidden?: boolean }) => void)({
        openAtLogin: settings.startOnLogin,
        openAsHidden: settings.startOnLogin && settings.startMinimized,
    });
}

function showMainWindow(): void {
    if (!mainWindow) {
        mainWindow = createMainWindow();
        return;
    }
    if (process.platform === "darwin") void app.dock?.show?.();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

function trayMenu(): Menu {
    return Menu.buildFromTemplate([
        { label: "Show Tumult", click: () => showMainWindow() },
        { type: "separator" },
        {
            label: "Quit",
            click: () => {
                isQuitting = true;
                app.quit();
            },
        },
    ]);
}

function createTray(): void {
    if (tray) return;
    let image = nativeImage.createFromPath(TRAY_ICON);
    if (image.isEmpty()) image = nativeImage.createFromPath(ICON);
    if (process.platform === "darwin") image.setTemplateImage(true);
    tray = new Tray(image);
    tray.setToolTip("Tumult");
    tray.setContextMenu(trayMenu());
    tray.on("click", () => showMainWindow());
}

function syncTray(): void {
    // Keep a tray when close-to-tray is on, on macOS (menu bar app), or when
    // start-minimized is enabled so there is always a way to reveal the window.
    if (desktopSettings.closeToTray || desktopSettings.startMinimized || process.platform === "darwin") createTray();
    else {
        tray?.destroy();
        tray = null;
    }
}

function badgeLabel(unreadCount: number, highlightCount: number): string {
    if (highlightCount > 0) return highlightCount > 99 ? "99+" : String(highlightCount);
    if (unreadCount > 0) return unreadCount > 99 ? "99+" : String(unreadCount);
    return "";
}

function overlayImage(label: string): Electron.NativeImage | null {
    if (!label) return null;
    // Small 16x16 overlay badge for Windows taskbar (red dot + count).
    const count = label.length > 2 ? "•" : label;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">
  <circle cx="8" cy="8" r="8" fill="#d83a3a"/>
  <text x="8" y="11" text-anchor="middle" font-size="${count.length > 1 ? "8" : "10"}" font-family="sans-serif" font-weight="700" fill="#ffffff">${count}</text>
</svg>`;
    return nativeImage.createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`);
}

function trayImage(unread: boolean): Electron.NativeImage {
    const base = nativeImage.createFromPath(TRAY_ICON).isEmpty()
        ? nativeImage.createFromPath(ICON)
        : nativeImage.createFromPath(TRAY_ICON);
    // On Linux/Windows we can't reliably tint the tray icon; keep the base icon.
    // (A dot variant would need a separate asset; keep it simple.)
    if (process.platform === "darwin") base.setTemplateImage(!unread);
    return base;
}

function applyBadge(unreadCount: number, highlightCount: number): void {
    const label = badgeLabel(unreadCount, highlightCount);
    if (process.platform === "darwin") {
        app.dock?.setBadge(label);
    }
    if (process.platform === "win32" && mainWindow && !mainWindow.isDestroyed()) {
        const img = overlayImage(label);
        mainWindow.setOverlayIcon(img, label ? `${label} unread messages` : "No unread messages");
    }
    if (tray) {
        const base = "Tumult";
        tray.setToolTip(label ? `${base} (${label} unread)` : base);
        // Keep tray icon stable; Linux tray hosts vary. macOS template icon is fine.
        tray.setImage(trayImage(unreadCount > 0 || highlightCount > 0));
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setTitle(label ? `Tumult (${label})` : "Tumult");
        if (process.platform !== "darwin" && process.platform !== "win32") {
            // Unity/X11 hint; harmless elsewhere.
            (mainWindow as BrowserWindow & { setBadgeCount?: (n: number) => boolean }).setBadgeCount?.(highlightCount || unreadCount);
        }
    }
}

function broadcastDesktopSettings(): void {
    for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(DESKTOP_SETTINGS_IPC.update, desktopSettings);
    }
}

async function updateDesktopSettings(patch: unknown): Promise<DesktopSettings> {
    desktopSettings = mergeDesktopSettings(desktopSettings, patch);
    await writeDesktopSettings(app.getPath("userData"), desktopSettings);
    applyLoginItemSettings(desktopSettings);
    syncTray();
    broadcastDesktopSettings();
    return desktopSettings;
}

ipcMain.on(DESKTOP_SETTINGS_IPC.snapshot, (event) => {
    event.returnValue = desktopSettings;
});
ipcMain.handle(DESKTOP_SETTINGS_IPC.set, (_event, patch: unknown) => updateDesktopSettings(patch));
ipcMain.on(DESKTOP_SETTINGS_IPC.show, () => showMainWindow());
ipcMain.on(DESKTOP_SETTINGS_IPC.badge, (_event, badge: unknown) => {
    const record = badge && typeof badge === "object" ? (badge as Record<string, unknown>) : {};
    const unreadCount = typeof record.unreadCount === "number" && Number.isFinite(record.unreadCount) ? Math.max(0, Math.floor(record.unreadCount)) : 0;
    const highlightCount = typeof record.highlightCount === "number" && Number.isFinite(record.highlightCount) ? Math.max(0, Math.floor(record.highlightCount)) : 0;
    applyBadge(unreadCount, highlightCount);
});

// These are registered before `whenReady`, so the preload's synchronous
// snapshot always has an answer, even during the first navigation.
ipcMain.on(UPDATER_IPC.snapshot, (event) => {
    event.returnValue = updaterController?.snapshot() ?? unsupportedSnapshot(updateEnvironment());
});
ipcMain.handle(UPDATER_IPC.check, () => updaterController?.check() ?? Promise.resolve(unsupportedSnapshot(updateEnvironment())));
ipcMain.handle(UPDATER_IPC.download, () => updaterController?.download() ?? Promise.resolve(unsupportedSnapshot(updateEnvironment())));
ipcMain.on(UPDATER_IPC.install, () => updaterController?.install());

/** A native SET/CLEAR: remember it and push it to every window's bridge. */
function broadcastNative(activity: NativeActivity | null): void {
    currentNative = activity;
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send(NATIVE_ACTIVITY_IPC, activity);
}

/** Seed a freshly loaded window with the last native activity, if any. */
function seedNative(window: BrowserWindow): void {
    window.webContents.on("did-finish-load", () => window.webContents.send(NATIVE_ACTIVITY_IPC, currentNative));
}

let mainWindow: BrowserWindow | null = null;
let authWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let desktopSettings: DesktopSettings = { ...DEFAULT_DESKTOP_SETTINGS };

/**
 * The MAS authorization flow, in a child window so the app window never leaves
 * `app://tumult`. The child may browse http(s) (the IdP, and any upstream
 * provider it federates to) and nothing else; it has no permissions (its top
 * origin is never the app's). The redirect back to the loopback URI is caught
 * on `will-redirect`/`will-navigate` — before the request is made — and becomes
 * the app's own callback route in the main window. Closing the child without
 * finishing returns the app to its login page.
 */
function openAuthWindow(url: string): void {
    if (!mainWindow) return;
    if (authWindow) {
        void authWindow.loadURL(url);
        authWindow.focus();
        return;
    }
    let finished = false;
    const child = new BrowserWindow({
        parent: mainWindow,
        modal: process.platform !== "darwin",
        width: 520,
        height: 720,
        title: "Sign in — Tumult",
        autoHideMenuBar: true,
        webPreferences: { ...WEB_PREFERENCES },
    });
    authWindow = child;

    const intercept = (event: Electron.Event, target: string) => {
        const callback = callbackTarget(target);
        if (callback) {
            event.preventDefault();
            finished = true;
            void mainWindow?.loadURL(callback);
            child.close();
            return;
        }
        if (!externalUrl(target)) event.preventDefault();
    };
    child.webContents.on("will-navigate", (event) => intercept(event, event.url));
    child.webContents.on("will-redirect", (event) => intercept(event, event.url));
    child.webContents.on("will-frame-navigate", (event) => {
        if (!event.isMainFrame && callbackTarget(event.url)) event.preventDefault();
    });

    child.on("closed", () => {
        authWindow = null;
        if (!finished) void mainWindow?.loadURL(`${APP_ORIGIN}/login`);
    });
    void child.loadURL(url);
}

function createMainWindow(): BrowserWindow {
    const window = new BrowserWindow({
        width: 1280,
        height: 820,
        minWidth: 360,
        minHeight: 480,
        title: "Tumult",
        show: false,
        autoHideMenuBar: true,
        // Matches the built-in theme's dark surface closely enough to avoid a
        // white flash before the first paint; the page's theme takes over.
        backgroundColor: "#16181c",
        icon: ICON,
        webPreferences: { ...WEB_PREFERENCES, preload: PRELOAD },
    });

    // The app window stays on app://tumult. A login navigation goes to the
    // auth window; a stray redirect to the callback is honoured; any other
    // http(s) link opens in the browser; everything else is dropped.
    const guard = (event: Electron.Event, target: string) => {
        if (isAppUrl(target)) return;
        event.preventDefault();
        const callback = callbackTarget(target);
        if (callback) {
            void window.loadURL(callback);
            return;
        }
        if (isAuthorizationRequest(target) && loginPending(window.webContents.getURL())) {
            openAuthWindow(target);
            return;
        }
        openExternally(target);
    };
    window.webContents.on("will-navigate", (event) => guard(event, event.url));
    window.webContents.on("will-redirect", (event) => guard(event, event.url));

    const loginItem = app.getLoginItemSettings() as Electron.LoginItemSettings & { wasOpenedAsHidden?: boolean };
    const startHidden =
        process.argv.includes("--hidden") ||
        process.argv.includes("--minimized") ||
        (desktopSettings.startMinimized && (loginItem.wasOpenedAtLogin || loginItem.wasOpenedAsHidden === true));
    window.once("ready-to-show", () => {
        if (!startHidden) window.show();
    });
    window.on("close", (event) => {
        if (isQuitting || !desktopSettings.closeToTray) return;
        // Only hide when a tray exists to bring the window back.
        if (!tray) return;
        event.preventDefault();
        window.hide();
    });
    window.on("closed", () => {
        if (mainWindow === window) mainWindow = null;
    });
    seedNative(window);
    void window.loadURL(`${APP_ORIGIN}/`);
    return window;
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────

app.on("second-instance", (_event, argv) => {
    showMainWindow();
    const link = extractDeepLink(argv);
    if (link) handleDeepLink(link);
});

// Every webContents — both windows here, and anything created later — gets the
// same lock-down: no popups (http(s) links go to the OS browser), no <webview>.
app.on("web-contents-created", (_event, contents) => lockDown(contents));

app.whenReady().then(async () => {
    desktopSettings = await readDesktopSettings(app.getPath("userData"));
    applyLoginItemSettings(desktopSettings);

    protocol.handle(APP_SCHEME, (request) =>
        handleApp(request).catch((error: unknown) => {
            console.error("[tumult] app:// handler failed", error);
            return new Response("Internal error", { status: 500 });
        }),
    );
    harden(session.defaultSession);
    updaterController = createUpdater(updateEnvironment());
    updaterController.onChange(broadcastUpdate);
    syncTray();
    mainWindow = createMainWindow();
    if (pendingDeepLink) {
        const route = pendingDeepLink;
        pendingDeepLink = null;
        void mainWindow.loadURL(`${APP_ORIGIN}${route}`);
    }

    // The loopback RPC a native app on this machine pushes activity through: the
    // feed's producer. The smoke test binds `0` for a safe ephemeral port; a
    // taken port degrades the bridge to empty, exactly the web's shape.
    void startNativeActivityServer({ port: resolveNativeActivityPort(process.env), onActivity: broadcastNative })
        .then((server) => {
            nativeServer = server;
        })
        .catch((error: unknown) => console.error("[tumult] native activity server failed to start", error));

    // A second, Discord-compatible producer: apps that already speak Discord IPC
    // can publish presence without a Tumult-specific integration. It uses the
    // same feed, so the plugin and renderer cannot tell the two sources apart.
    // If every index is occupied (Discord and others are running), the bridge is
    // simply absent — the same graceful degradation as a taken RPC port.
    void startDiscordIpcServer({ onActivity: broadcastNative })
        .then((server) => {
            discordIpcServer = server;
            console.info(`[tumult] Discord IPC listening on ${server.path}`);
        })
        .catch((error: unknown) => console.info("[tumult] Discord IPC sink not started", error));

    app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0) mainWindow = createMainWindow();
    });
}, (error: unknown) => {
    console.error("[tumult] failed to start", error);
    app.exit(1);
});

app.on("before-quit", () => {
    isQuitting = true;
});

app.on("window-all-closed", () => {
    // macOS apps stay alive with no window; on other platforms quit unless the
    // user asked to keep running in the tray.
    if (process.platform === "darwin") return;
    if (desktopSettings.closeToTray) return;
    app.quit();
});

// Quitting while a producer is live must not leave its activity on the profile.
// The window is about to go, so before it does: clear the native feed (the
// renderer's controller publishes the clear) and give that write a short grace
// to land. The heartbeat expiry is the backstop when it does not (crash, kill).
const QUIT_FLUSH_GRACE_MS = 1500;
let quitFlushed = false;
app.on("before-quit", (event) => {
    const windows = BrowserWindow.getAllWindows();
    if (quitFlushed || windows.length === 0) return;
    quitFlushed = true;
    event.preventDefault();
    broadcastNative(null);
    // The renderer clears its activity and reports offline, then acks; the
    // cap keeps a wedged page from blocking quit.
    let done = false;
    const finish = (): void => {
        if (done) return;
        done = true;
        ipcMain.removeListener(NATIVE_QUIT_ACK_IPC, finish);
        app.quit();
    };
    ipcMain.on(NATIVE_QUIT_ACK_IPC, finish);
    for (const window of windows) window.webContents.send(NATIVE_QUIT_IPC);
    setTimeout(finish, QUIT_FLUSH_GRACE_MS);
});

// Release both producer endpoints when the app quits: the RPC's port (so a
// native app — or the next launch — finds it free; will-quit avoids a TIME_WAIT
// window) and our Discord IPC socket path (so no stale socket is left behind).
app.on("will-quit", () => {
    void nativeServer?.close();
    void discordIpcServer?.close();
});

