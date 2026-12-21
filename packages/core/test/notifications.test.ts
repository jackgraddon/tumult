import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MatrixClient, MatrixEvent, Room } from "matrix-js-sdk";

import { NotificationTracker, type LocalNotificationsLike } from "../src/notifications/tracker.ts";

/** Let the tracker's async Capacitor setup settle. */
function tick(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Minimal event stub satisfying the tracker's calls. */
function timelineEvent(over: Record<string, unknown> = {}): MatrixEvent {
    return {
        getId: () => "$evt:localhost",
        getType: () => "m.room.message",
        getSender: () => "@alice:localhost",
        getContent: () => ({ body: "hello world" }),
        isRedacted: () => false,
        ...over,
    } as unknown as MatrixEvent;
}

interface RoomStub {
    room: Room;
    emit(event: MatrixEvent): void;
    listenerCount(): number;
}

function stubRoom(roomId = "!room:localhost", name = "General"): RoomStub {
    const listeners = new Set<(event: MatrixEvent) => void>();
    const room = {
        roomId,
        name,
        getMember: (id: string) => (id === "@alice:localhost" ? { name: "Alice" } : null),
        on(_name: string, fn: (event: MatrixEvent) => void) {
            listeners.add(fn);
        },
        removeListener(_name: string, fn: (event: MatrixEvent) => void) {
            listeners.delete(fn);
        },
    } as unknown as Room;
    return {
        room,
        emit(event: MatrixEvent) {
            for (const fn of listeners) fn(event);
        },
        listenerCount: () => listeners.size,
    };
}

function stubMatrix(rooms: Room[], ownUserId = "@me:localhost"): MatrixClient {
    return {
        getRooms: () => rooms,
        getUserId: () => ownUserId,
        on: () => undefined,
        removeListener: () => undefined,
    } as unknown as MatrixClient;
}

type FakePermission = "default" | "denied" | "granted";

/** Collects Notification constructions for assertions. */
class FakeNotification {
    public static permission: FakePermission = "granted";
    public static instances: { title: string; body: string; tag: string | undefined }[] = [];
    public static requested = false;
    public static result: FakePermission = "granted";

    public title: string;
    public options: { body?: string; tag?: string };

    constructor(title: string, options: { body?: string; tag?: string } = {}) {
        FakeNotification.instances.push({ title, body: options.body ?? "", tag: options.tag });
        this.title = title;
        this.options = options;
    }

    static requestPermission(): Promise<FakePermission> {
        FakeNotification.requested = true;
        return Promise.resolve(FakeNotification.result);
    }

    static reset(): void {
        FakeNotification.permission = "granted";
        FakeNotification.instances = [];
        FakeNotification.requested = false;
        FakeNotification.result = "granted";
    }
}

/** Installs Notification + a fireable window/document stub; returns a handle for the test. */
function installGlobals(
    options: { capacitor?: boolean; webNotifications?: boolean } = {},
): {
    fire(type: "focus" | "blur"): void;
    listenerCount(type: string): number;
    fireDocument(type: string): void;
    documentListenerCount(type: string): number;
    setHidden(hidden: boolean): void;
    setHasFocus(focused: boolean): void;
    events: Event[];
    restore(): void;
} {
    const g = globalThis as Record<string, unknown>;
    const prevNotification = g["Notification"];
    const prevWindow = g["window"];
    const prevDocument = g["document"];
    const prevDispatch = g["dispatchEvent"];
    if (options.webNotifications === false) delete g["Notification"];
    else g["Notification"] = FakeNotification;

    const events: Event[] = [];
    g["dispatchEvent"] = (event: Event) => {
        events.push(event);
        return true;
    };

    const listeners = new Map<string, Set<() => void>>();
    const subscribe = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type)?.add(fn);
    };
    const unsubscribe = (map: Map<string, Set<() => void>>, type: string, fn: () => void) => {
        map.get(type)?.delete(fn);
    };
    const fireAll = (map: Map<string, Set<() => void>>, type: string) => {
        for (const fn of map.get(type) ?? []) fn();
    };

    g["window"] = {
        ...(options.capacitor ? { Capacitor: { getPlatform: () => "android" } } : {}),
        addEventListener: (type: string, fn: () => void) => subscribe(listeners, type, fn),
        removeEventListener: (type: string, fn: () => void) => unsubscribe(listeners, type, fn),
    };

    const docListeners = new Map<string, Set<() => void>>();
    const doc = {
        hidden: false,
        hasFocus: () => true,
        addEventListener: (type: string, fn: () => void) => subscribe(docListeners, type, fn),
        removeEventListener: (type: string, fn: () => void) => unsubscribe(docListeners, type, fn),
    };
    g["document"] = doc;

    return {
        fire(type) {
            fireAll(listeners, type);
        },
        listenerCount(type) {
            return listeners.get(type)?.size ?? 0;
        },
        fireDocument(type) {
            fireAll(docListeners, type);
        },
        documentListenerCount(type) {
            return docListeners.get(type)?.size ?? 0;
        },
        setHidden(hidden) {
            doc.hidden = hidden;
        },
        setHasFocus(focused) {
            doc.hasFocus = () => focused;
        },
        events,
        restore() {
            g["Notification"] = prevNotification;
            g["window"] = prevWindow;
            g["document"] = prevDocument;
            g["dispatchEvent"] = prevDispatch;
        },
    };
}

interface FakeLocalNotifications {
    plugin: LocalNotificationsLike;
    state: {
        channels: Parameters<LocalNotificationsLike["createChannel"]>[0][];
        actions: ((action: Parameters<Parameters<LocalNotificationsLike["addListener"]>[1]>[0]) => void)[];
        scheduled: Parameters<LocalNotificationsLike["schedule"]>[0][];
        requested: number;
        display: string;
    };
}

/** A stand-in for @capacitor/local-notifications, recording every call. */
function fakeLocalNotifications(options: { display?: string; channelFails?: boolean } = {}): FakeLocalNotifications {
    const state: FakeLocalNotifications["state"] = {
        channels: [],
        actions: [],
        scheduled: [],
        requested: 0,
        display: options.display ?? "granted",
    };
    return {
        state,
        plugin: {
            async createChannel(channel) {
                if (options.channelFails) throw new Error("not implemented");
                state.channels.push(channel);
            },
            async addListener(_eventName, listener) {
                state.actions.push(listener);
                return { remove: async () => undefined };
            },
            async checkPermissions() {
                return { display: state.display };
            },
            async requestPermissions() {
                state.requested++;
                return { display: state.display };
            },
            async schedule(payload) {
                state.scheduled.push(payload);
            },
        },
    };
}

describe("NotificationTracker", () => {
    it("reports supported + permission state from the Notification API", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "default";
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            assert.deepEqual(tracker.snapshot, { permission: "default", supported: true });
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("reports unsupported when Notification is missing", () => {
        const g = globalThis as Record<string, unknown>;
        const prev = g["Notification"];
        delete g["Notification"];
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            assert.deepEqual(tracker.snapshot, { permission: "denied", supported: false });
            tracker.detachAll();
        } finally {
            g["Notification"] = prev;
        }
    });

    it("requestPermission calls the API and updates the snapshot", async () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.result = "granted";
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            assert.equal(FakeNotification.requested, false);
            const result = await tracker.requestPermission();
            assert.equal(result, "granted");
            assert.equal(FakeNotification.requested, true);
            assert.equal(tracker.snapshot.permission, "granted");
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("requestPermission returns denied when unsupported", async () => {
        const g = globalThis as Record<string, unknown>;
        const prev = g["Notification"];
        delete g["Notification"];
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            const result = await tracker.requestPermission();
            assert.equal(result, "denied");
            tracker.detachAll();
        } finally {
            g["Notification"] = prev;
        }
    });

    it("fires a notification for a new event from another user while blurred", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom("!room:localhost", "General");
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            env.fire("blur");
            rs.emit(timelineEvent({ getType: () => "m.room.message" }));
            assert.equal(FakeNotification.instances.length, 1);
            assert.equal(FakeNotification.instances[0]?.title, "General");
            assert.equal(FakeNotification.instances[0]?.body, "Alice: hello world");
            assert.equal(FakeNotification.instances[0]?.tag, "!room:localhost");
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not fire when the window is focused", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            rs.emit(timelineEvent());
            assert.equal(FakeNotification.instances.length, 0);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not fire when permission is not granted", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "denied";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            env.fire("blur");
            rs.emit(timelineEvent());
            assert.equal(FakeNotification.instances.length, 0);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not fire for our own messages", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room], "@me:localhost"));
            env.fire("blur");
            rs.emit(timelineEvent({ getSender: () => "@me:localhost" }));
            assert.equal(FakeNotification.instances.length, 0);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not fire for redacted events", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            env.fire("blur");
            rs.emit(timelineEvent({ isRedacted: () => true }));
            assert.equal(FakeNotification.instances.length, 0);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not fire twice for the same event id", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            env.fire("blur");
            const ev = timelineEvent();
            rs.emit(ev);
            rs.emit(ev);
            assert.equal(FakeNotification.instances.length, 1);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("requests permission automatically on construction when state is default", async () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "default";
        FakeNotification.result = "granted";
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            assert.equal(FakeNotification.requested, true);
            // Give the microtask a chance to resolve the promise.
            await Promise.resolve();
            assert.equal(tracker.snapshot.permission, "granted");
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not re-request permission when already granted", async () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            await Promise.resolve();
            assert.equal(FakeNotification.requested, false);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("does not re-request permission when already denied", async () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "denied";
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            await Promise.resolve();
            assert.equal(FakeNotification.requested, false);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("detachAll removes room listeners", () => {
        const env = installGlobals();
        FakeNotification.reset();
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            assert.equal(rs.listenerCount(), 1);
            tracker.detachAll();
            assert.equal(rs.listenerCount(), 0);
        } finally {
            env.restore();
        }
    });

    it("detachAll removes window and document listeners", () => {
        const env = installGlobals();
        try {
            const tracker = new NotificationTracker(stubMatrix([]));
            assert.equal(env.listenerCount("focus"), 1);
            assert.equal(env.listenerCount("blur"), 1);
            assert.equal(env.documentListenerCount("visibilitychange"), 1);
            tracker.detachAll();
            assert.equal(env.listenerCount("focus"), 0);
            assert.equal(env.listenerCount("blur"), 0);
            assert.equal(env.documentListenerCount("visibilitychange"), 0);
        } finally {
            env.restore();
        }
    });

    it("treats a hidden document as unfocused even without a window blur", () => {
        const env = installGlobals();
        FakeNotification.reset();
        FakeNotification.permission = "granted";
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]));
            // Mobile WebView backgrounded: no blur, only visibilitychange.
            env.setHidden(true);
            env.setHasFocus(false);
            env.fireDocument("visibilitychange");
            rs.emit(timelineEvent());
            assert.equal(FakeNotification.instances.length, 1);
            // Visible and focused again: suppressed.
            env.setHidden(false);
            env.setHasFocus(true);
            env.fireDocument("visibilitychange");
            rs.emit(timelineEvent({ getId: () => "$evt2:localhost" }));
            assert.equal(FakeNotification.instances.length, 1);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("sets up the Capacitor channel, tap listener and permission state", async () => {
        const env = installGlobals({ capacitor: true, webNotifications: false });
        const fake = fakeLocalNotifications();
        try {
            const tracker = new NotificationTracker(stubMatrix([]), () => false, async () => fake.plugin);
            await tick();
            assert.deepEqual(fake.state.channels, [
                {
                    id: "tumult-messages",
                    name: "Tumult",
                    description: "New messages in Tumult",
                    importance: 4,
                    vibration: true,
                },
            ]);
            assert.equal(fake.state.actions.length, 1);
            assert.deepEqual(tracker.snapshot, { permission: "granted", supported: true });
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("keeps the tap listener when the Android channel cannot be created", async () => {
        // iOS answers createChannel with "unimplemented"; taps must still work.
        const env = installGlobals({ capacitor: true, webNotifications: false });
        const fake = fakeLocalNotifications({ channelFails: true });
        try {
            const tracker = new NotificationTracker(stubMatrix([]), () => false, async () => fake.plugin);
            await tick();
            assert.equal(fake.state.channels.length, 0);
            assert.equal(fake.state.actions.length, 1);
            assert.deepEqual(tracker.snapshot, { permission: "granted", supported: true });
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("posts through the Capacitor plugin and forwards taps to the app event", async () => {
        const env = installGlobals({ capacitor: true, webNotifications: false });
        const fake = fakeLocalNotifications();
        try {
            const rs = stubRoom();
            const tracker = new NotificationTracker(stubMatrix([rs.room]), () => false, async () => fake.plugin);
            await tick();
            env.fire("blur");
            rs.emit(timelineEvent());
            await tick();

            assert.equal(fake.state.scheduled.length, 1);
            const notification = fake.state.scheduled[0]?.notifications[0];
            assert.equal(notification?.title, "General");
            assert.equal(notification?.body, "Alice: hello world");
            assert.equal(notification?.channelId, "tumult-messages");
            assert.deepEqual(notification?.extra, { roomId: "!room:localhost", eventId: "$evt:localhost" });

            fake.state.actions[0]?.({
                notification: { extra: { roomId: "!room:localhost", eventId: "$evt:localhost" } },
            });
            const clicks = env.events.filter((e) => e.type === "tumult:notification-click") as CustomEvent[];
            assert.equal(clicks.length, 1);
            assert.deepEqual(clicks[0]?.detail, { roomId: "!room:localhost", eventId: "$evt:localhost" });
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });

    it("requests permission through the Capacitor plugin when the web API is missing", async () => {
        const env = installGlobals({ capacitor: true, webNotifications: false });
        const fake = fakeLocalNotifications();
        try {
            const tracker = new NotificationTracker(stubMatrix([]), () => false, async () => fake.plugin);
            await tick();
            const result = await tracker.requestPermission();
            assert.equal(result, "granted");
            assert.equal(fake.state.requested, 1);
            tracker.detachAll();
        } finally {
            env.restore();
        }
    });
});
