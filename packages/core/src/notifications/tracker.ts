import { ClientEvent, RoomEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";

import type { NotificationPermission, NotificationPreferences, NotificationState } from "../contract.ts";
import { Observable } from "../observable.ts";

const PREFS_KEY = "tumult.notificationPrefs";

/**
 * The subset of the Capacitor LocalNotifications plugin this tracker uses.
 *
 * Narrowing it (instead of `typeof import(...)`) keeps the Capacitor path
 * testable with a plain fake: the plugin is only ever imported dynamically,
 * inside the Capacitor runtime, so nothing here needs its full surface.
 */
export interface LocalNotificationActionLike {
    notification?: { extra?: { roomId?: string; eventId?: string } };
}

export interface LocalNotificationsLike {
    createChannel(channel: {
        id: string;
        name: string;
        description?: string;
        importance?: number;
        vibration?: boolean;
    }): Promise<void>;
    addListener(
        eventName: "localNotificationActionPerformed",
        listener: (action: LocalNotificationActionLike) => void,
    ): Promise<unknown>;
    checkPermissions(): Promise<{ display: string }>;
    requestPermissions(): Promise<{ display: string }>;
    schedule(options: {
        notifications: {
            id: number;
            title: string;
            body: string;
            channelId?: string;
            extra?: { roomId: string; eventId?: string };
        }[];
    }): Promise<unknown>;
}

/**
 * The Capacitor LocalNotifications plugin is only available inside the
 * Capacitor runtime (the Android/iOS app). It is imported dynamically so the
 * web bundle never pulls it in when it is not needed.
 */
let localNotificationsPromise: Promise<LocalNotificationsLike | null> | null = null;

function getLocalNotifications(): Promise<LocalNotificationsLike | null> {
    if (typeof window === "undefined") return Promise.resolve(null);
    const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
    if (!cap?.getPlatform?.()) return Promise.resolve(null);
    if (!localNotificationsPromise) {
        localNotificationsPromise = import("@capacitor/local-notifications")
            .then((mod) => mod.LocalNotifications as LocalNotificationsLike)
            .catch(() => null);
    }
    return localNotificationsPromise;
}

/** Map the plugin's permission state to the Web Notification permission shape. */
function mapDisplayPermission(display: string | undefined): NotificationPermission {
    if (display === "granted") return "granted";
    if (display === "denied") return "denied";
    return "default";
}

/**
 * A monotonic id for local notifications (Android requires a 32-bit int).
 * Seeded from the clock so a restarted app does not reuse ids of notifications
 * that are still in the shade (a collision replaces the older one).
 */
let notificationId = Math.floor(Date.now() / 1000) % 2147483647;
function nextNotificationId(): number {
    notificationId = (notificationId + 1) % 2147483647;
    if (notificationId === 0) notificationId = 1;
    return notificationId;
}

/**
 * The notification channel used by the Android app.
 *
 * The channel itself is created natively in `MainActivity` (with the system
 * default notification sound and IMPORTANCE_HIGH), because the Capacitor
 * plugin can only point a channel at a sound bundled in res/raw. The
 * `createChannel` call below is a fallback/no-op for an existing channel;
 * Android never changes a channel's sound or importance after creation.
 */
const NOTIFICATION_CHANNEL_ID = "tumult-messages";

function readPrefs(): NotificationPreferences {
    try {
        const raw = globalThis.localStorage?.getItem(PREFS_KEY);
        if (!raw) return { enabled: true, mentionsOnly: false, showPreview: true, suppressWhenFocused: true, suppressActiveRoom: true, activeRoomId: null };
        const value = JSON.parse(raw) as Partial<NotificationPreferences>;
        return {
            enabled: typeof value.enabled === "boolean" ? value.enabled : true,
            mentionsOnly: typeof value.mentionsOnly === "boolean" ? value.mentionsOnly : false,
            showPreview: typeof value.showPreview === "boolean" ? value.showPreview : true,
            suppressWhenFocused: typeof value.suppressWhenFocused === "boolean" ? value.suppressWhenFocused : true,
            suppressActiveRoom: typeof value.suppressActiveRoom === "boolean" ? value.suppressActiveRoom : true,
            activeRoomId: typeof value.activeRoomId === "string" ? value.activeRoomId : null,
        };
    } catch {
        return { enabled: true, mentionsOnly: false, showPreview: true, suppressWhenFocused: true, suppressActiveRoom: true, activeRoomId: null };
    }
}

/**
 * Fires browser notifications for new messages when the window is blurred.
 *
 * Listens to `RoomEvent.Timeline` on every joined room, tracks seen event
 * IDs to avoid duplicates, and calls `new Notification(...)` when a new
 * message arrives from another user while the window is unfocused.
 *
 * Permission state is tracked and published through an Observable so the
 * UI can prompt the user to grant permission. The actual notification
 * firing is best-effort: a denied or unsupported Notification API is
 * silently skipped.
 */
export class NotificationTracker {
    private readonly matrix: MatrixClient;
    private readonly state: Observable<NotificationState>;
    private readonly seen = new Set<string>();
    private windowFocused = true;
    private detachFns: (() => void)[] = [];
    private roomDetachFns = new Map<string, () => void>();

    private readonly onSync: () => void;
    /** Do Not Disturb: when true no notification is shown. */
    private readonly suppressed: () => boolean;
    /** Where the Capacitor plugin comes from; injectable for tests. */
    private readonly loadLocalNotifications: () => Promise<LocalNotificationsLike | null>;
    private prefs: NotificationPreferences = readPrefs();

    // No parameter properties: Node's type-stripping only supports erasable syntax.
    public constructor(
        matrix: MatrixClient,
        suppressed: () => boolean = () => false,
        loadLocalNotifications: () => Promise<LocalNotificationsLike | null> = getLocalNotifications,
    ) {
        this.matrix = matrix;
        this.suppressed = suppressed;
        this.loadLocalNotifications = loadLocalNotifications;
        this.state = new Observable<NotificationState>({
            permission: this.getPermission(),
            supported: this.isSupported(),
        });
        this.setupWindowListeners();
        this.attachAll();
        // Rooms enter the store on sync batches — attach to any we missed
        // at construction time (the room list is empty before the first sync).
        this.onSync = () => this.attachAll();
        this.matrix.on(ClientEvent.Sync, this.onSync);
        this.setupCapacitorNotifications();
        // Ask for permission as soon as the tracker exists if it has never
        // been asked before. Browsers may defer to the first user gesture,
        // but we should not wait for the UI to make the call. The Capacitor
        // path requests permission from setupCapacitorNotifications, so only
        // auto-request here for the Web Notifications API.
        if (this.isWebNotificationSupported() && this.state.get().permission === "default") {
            void this.requestPermission().catch(() => undefined);
        }
    }

    /**
     * Initialize the Capacitor LocalNotifications plugin (Android/iOS):
     * create the notification channel, register the action listener, and
     * sync the permission state. No-op outside Capacitor.
     */
    private setupCapacitorNotifications(): void {
        void this.loadLocalNotifications().then(async (plugin) => {
            if (!plugin) return;
            // The channel is Android-only: on iOS `createChannel` answers
            // "unimplemented". Its failure must not cost us the tap listener
            // or the permission state below.
            try {
                await plugin.createChannel({
                    id: NOTIFICATION_CHANNEL_ID,
                    name: "Tumult",
                    description: "New messages in Tumult",
                    // IMPORTANCE_HIGH: a chat message should pop, not just land
                    // in the shade. Immutable once the channel exists, so a
                    // later change needs a new channel id to take effect.
                    importance: 4,
                    vibration: true,
                });
            } catch {
                // No channels outside Android; nothing else depends on this.
            }
            try {
                // Register the action listener so notification taps dispatch
                // the same event the web path uses.
                await plugin.addListener("localNotificationActionPerformed", (action) => {
                    const extra = action?.notification?.extra;
                    if (!extra?.roomId) return;
                    try {
                        globalThis.dispatchEvent(
                            new CustomEvent("tumult:notification-click", {
                                detail: { roomId: extra.roomId, eventId: extra.eventId },
                            }),
                        );
                    } catch {
                        // ignore
                    }
                });
                // Sync the permission state from the plugin.
                const perms = await plugin.checkPermissions();
                const permission = mapDisplayPermission(perms?.display);
                this.state.set({ permission, supported: true });
                // Ask for permission if it is still undetermined.
                if (permission === "default") {
                    void this.requestPermission().catch(() => undefined);
                }
            } catch {
                // Capacitor not fully ready — the web path still works.
            }
        });
    }

    public get snapshot(): NotificationState {
        return this.state.get();
    }

    public subscribe(listener: (value: NotificationState) => void): { unsubscribe: () => void } {
        return this.state.subscribe(listener);
    }

    public setPreferences(prefs: NotificationPreferences): void {
        this.prefs = prefs;
        try {
            globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
        } catch {
            // ignore
        }
    }

    public async requestPermission(): Promise<NotificationPermission> {
        // Capacitor (Android/iOS): the Web Notifications API is unavailable, so
        // use the LocalNotifications plugin instead.
        if (!this.isWebNotificationSupported()) {
            const plugin = await this.loadLocalNotifications();
            if (!plugin) return "denied";
            const perms = await plugin.requestPermissions();
            const permission = mapDisplayPermission(perms?.display);
            this.state.set({ permission, supported: true });
            return permission;
        }
        const permission = await Notification.requestPermission();
        this.state.set({ permission, supported: true });
        return permission;
    }

    public detachAll(): void {
        this.matrix.removeListener(ClientEvent.Sync, this.onSync);
        for (const fn of this.detachFns) fn();
        this.detachFns = [];
        for (const fn of this.roomDetachFns.values()) fn();
        this.roomDetachFns.clear();
    }

    private isWebNotificationSupported(): boolean {
        return typeof Notification !== "undefined";
    }

    private isSupported(): boolean {
        // Either the Web Notifications API or the Capacitor LocalNotifications
        // plugin can deliver notifications.
        return this.isWebNotificationSupported() || Boolean(this.getCapacitor());
    }

    private getCapacitor(): { getPlatform?: () => string } | undefined {
        if (typeof window === "undefined") return undefined;
        return (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
    }

    private getPermission(): NotificationPermission {
        if (this.isWebNotificationSupported()) return Notification.permission;
        if (!this.getCapacitor()) return "denied";
        // The Capacitor permission is resolved asynchronously in
        // setupCapacitorNotifications; until then, report "default".
        return "default";
    }

    private setupWindowListeners(): void {
        if (typeof window === "undefined") return;
        const onFocus = (): void => {
            this.windowFocused = true;
        };
        const onBlur = (): void => {
            this.windowFocused = false;
        };
        window.addEventListener("focus", onFocus);
        window.addEventListener("blur", onBlur);
        this.detachFns.push(() => {
            window.removeEventListener("focus", onFocus);
            window.removeEventListener("blur", onBlur);
        });

        // A mobile WebView can be backgrounded without a window blur. Leaving
        // `windowFocused` true there would suppress every notification, so the
        // document's visibility is treated as authoritative too.
        if (typeof document !== "undefined") {
            const onVisibility = (): void => {
                this.windowFocused =
                    !document.hidden && (typeof document.hasFocus === "function" ? document.hasFocus() : true);
            };
            document.addEventListener("visibilitychange", onVisibility);
            this.detachFns.push(() => document.removeEventListener("visibilitychange", onVisibility));
        }
    }

    private attachAll(): void {
        for (const room of this.matrix.getRooms()) {
            this.attach(room);
        }
    }

    private attach(room: Room): void {
        if (this.roomDetachFns.has(room.roomId)) return;
        const handler = (event: MatrixEvent): void => {
            this.onTimelineEvent(room, event);
        };
        room.on(RoomEvent.Timeline, handler);
        this.roomDetachFns.set(room.roomId, () => {
            room.removeListener(RoomEvent.Timeline, handler);
        });
    }

    private onTimelineEvent(room: Room, event: MatrixEvent): void {
        const id = event.getId();
        if (!id || this.seen.has(id)) return;
        this.seen.add(id);
        if (!this.prefs.enabled) return;
        if (this.suppressed()) return;
        if (this.prefs.suppressWhenFocused && this.windowFocused) return;
        if (this.prefs.suppressActiveRoom && this.prefs.activeRoomId && this.prefs.activeRoomId === room.roomId) return;
        if (this.state.get().permission !== "granted") return;
        if (event.getSender() === this.matrix.getUserId()) return;
        if (event.isRedacted()) return;
        this.notify(room, event);
    }

    private notify(room: Room, event: MatrixEvent): void {
        const type = event.getType();
        if (type && type !== "m.room.message" && type !== "m.room.encrypted" && type !== "m.sticker") return;

        const actions = this.matrix.getPushActionsForEvent?.(event);
        const highlight = Boolean((actions as { notify?: boolean; tweaks?: { highlight?: boolean } } | null)?.tweaks?.highlight);
        const notified = Boolean((actions as { notify?: boolean } | null)?.notify);
        if (this.prefs.mentionsOnly && !highlight) return;
        // If push actions say "don't notify" and it's not a highlight, respect it.
        if (actions && !notified && !highlight) return;

        const content = event.getContent();
        const rawBody = typeof content["body"] === "string" ? content["body"] : "";
        const body = rawBody || (type === "m.room.encrypted" ? "New encrypted message" : "New message");
        const senderId = event.getSender() ?? "";
        const senderName = (senderId && room.getMember(senderId)?.name) || senderId || "Someone";
        const roomName = room.name || senderName;
        const title = roomName;
        const messageText = this.prefs.showPreview ? body : "New message";
        const text = senderName !== roomName ? `${senderName}: ${messageText}` : messageText;
        const eventId = event.getId() ?? undefined;

        if (this.isWebNotificationSupported()) {
            this.notifyWeb(room, title, text, eventId);
            return;
        }
        this.notifyCapacitor(room, title, text, eventId);
    }

    /** Desktop/browser path: the Web Notifications API. */
    private notifyWeb(room: Room, title: string, text: string, eventId: string | undefined): void {
        try {
            const notification = new Notification(title, {
                body: text,
                tag: room.roomId,
            });
            notification.onclick = () => {
                try {
                    globalThis.focus();
                } catch {
                    // ignore
                }
                try {
                    globalThis.dispatchEvent(
                        new CustomEvent("tumult:notification-click", {
                            detail: { roomId: room.roomId, eventId },
                        }),
                    );
                } catch {
                    // ignore
                }
            };
        } catch {
            // Notification construction can throw in some environments
            // (e.g. missing permission, unsupported platform). Silently skip.
        }
    }

    /**
     * Capacitor path (Android/iOS): the Web Notifications API is unavailable,
     * so show the notification through the LocalNotifications plugin. The
     * room id rides along in `extra` so the action listener can dispatch the
     * same click event.
     */
    private notifyCapacitor(room: Room, title: string, text: string, eventId: string | undefined): void {
        void this.loadLocalNotifications().then(async (plugin) => {
            if (!plugin) return;
            try {
                await plugin.schedule({
                    notifications: [
                        {
                            id: nextNotificationId(),
                            title,
                            body: text,
                            channelId: NOTIFICATION_CHANNEL_ID,
                            extra: { roomId: room.roomId, ...(eventId ? { eventId } : {}) },
                        },
                    ],
                });
            } catch {
                // Best-effort: a denied permission or an unavailable plugin
                // must not break the app.
            }
        });
    }
}
