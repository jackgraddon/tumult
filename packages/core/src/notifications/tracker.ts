import { ClientEvent, RoomEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";

import type { NotificationPermission, NotificationPreferences, NotificationState } from "../contract.ts";
import { Observable } from "../observable.ts";

const PREFS_KEY = "tumult.notificationPrefs";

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
<<<<<<< HEAD
    /** Do Not Disturb: when true no notification is shown. */
    private readonly suppressed: () => boolean;
=======
    /** Do Not Disturb: when true no notification is shown. */
    private readonly suppressed: () => boolean;
>>>>>>> 759859b3fa460d758b17e90f08b1a1a20c26e8bf

    // No parameter properties: Node's type-stripping only supports erasable syntax.
    public constructor(matrix: MatrixClient, suppressed: () => boolean = () => false) {
        this.matrix = matrix;
        this.suppressed = suppressed;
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
        // Ask for permission as soon as the tracker exists if it has never
        // been asked before. Browsers may defer to the first user gesture,
        // but we should not wait for the UI to make the call.
        if (this.state.get().permission === "default") {
            void this.requestPermission().catch(() => undefined);
        }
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
        if (!this.isSupported()) return "denied";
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

    private isSupported(): boolean {
        return typeof Notification !== "undefined";
    }

    private getPermission(): NotificationPermission {
        return this.isSupported() ? Notification.permission : "denied";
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
<<<<<<< HEAD
        if (!this.prefs.enabled) return;
        if (this.prefs.suppressWhenFocused && this.windowFocused) return;
        if (this.prefs.suppressActiveRoom && this.prefs.activeRoomId && this.prefs.activeRoomId === room.roomId) return;
=======
        if (this.windowFocused || this.suppressed()) return;
>>>>>>> 759859b3fa460d758b17e90f08b1a1a20c26e8bf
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
                            detail: { roomId: room.roomId, eventId: event.getId() ?? undefined },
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
}
