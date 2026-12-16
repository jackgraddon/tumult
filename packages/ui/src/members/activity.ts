import { computed, inject, onScopeDispose, shallowRef, watch, type Component, type ComputedRef, type InjectionKey } from "vue";
import type { ChatClient, Subscription } from "@tumult/core";
import { ACTIVITY_FIELD_KEY } from "@tumult/core/contract";

import { isExpired, parseActivity } from "../activity/document.ts";
import { ContributionList } from "../plugins/contributions.ts";
import type { Disposable } from "../plugins/types.ts";

/**
 * Where an activity is drawn. `row` is a member-list subtitle and MUST stay
 * one line (the members pane is virtualized and estimates row height); `self`
 * is the user bar's status line; `card` is the rich member profile card and is
 * the only variant that renders artwork and progress.
 */
export type ActivityVariant = "row" | "self" | "card";

/** Props every activity component receives. */
export interface ActivityProps {
    userId: string;
    /** The profile field's raw value — already accepted by the renderer's `match`. */
    value: unknown;
    variant: ActivityVariant;
}

/**
 * Renders a user's activity from one extended-profile field (MSC4133), in
 * place of their status line. The shell ships a first-party renderer for
 * `app.tumult.activity`, but plugins may register their own field and shape;
 * the highest-priority renderer that accepts a value wins.
 */
export interface ActivityRenderer {
    /** Stable, namespaced id — the registry keys by it. */
    id: string;
    /** The profile field to read, e.g. `app.tumult.activity`. */
    key: string;
    component: Component;
    /** Highest wins when several renderers accept a user. Default 0. */
    priority?: number;
    /** Accept a non-null value. Default: any non-null value. Keep it cheap. */
    match?(value: unknown): boolean;
}

/** The renderer that won for one user, and the value it renders. */
export interface ResolvedActivity {
    renderer: ActivityRenderer;
    value: unknown;
}

/**
 * Per-shell activity-renderer registry (provide/inject — never a module
 * singleton). Holds the shell's client so a consumer only needs a user id.
 */
export class ActivityRenderersRegistry {
    public readonly client: ChatClient;
    private readonly list = new ContributionList<ActivityRenderer>(
        (renderer) => renderer.id,
        (a, b) => (b.priority ?? 0) - (a.priority ?? 0),
    );

    public constructor(client: ChatClient) {
        this.client = client;
    }

    public add(renderer: ActivityRenderer): Disposable {
        return this.list.add(renderer);
    }

    public remove(id: string): boolean {
        return this.list.remove(id);
    }

    /** Every renderer, highest priority first (reactive). */
    public all(): ActivityRenderer[] {
        return this.list.all();
    }

    /**
     * The winning renderer for a set of field values: the highest-priority
     * one whose field is non-null and whose `match` accepts it. A throwing
     * `match` counts as a refusal — one bad plugin must not blank the row.
     */
    public resolve(values: ReadonlyMap<string, unknown>): ResolvedActivity | null {
        for (const renderer of this.all()) {
            const value = values.get(renderer.key);
            if (value === null || value === undefined) continue;
            try {
                if (renderer.match && !renderer.match(value)) continue;
            } catch (error) {
                console.error(`[tumult] activity renderer "${renderer.id}" match threw`, error);
                continue;
            }
            return { renderer, value };
        }
        return null;
    }
}

export const ActivityRenderersKey: InjectionKey<ActivityRenderersRegistry> = Symbol("tumult/activity-renderers");

export function useActivityRenderers(): ActivityRenderersRegistry {
    const registry = inject(ActivityRenderersKey);
    if (!registry) throw new Error("useActivityRenderers() requires TumultShell above it.");
    return registry;
}

/**
 * The activity to draw for `userId`, or null (then the caller shows its
 * ordinary status line). Watches only the fields some renderer asks for, so a
 * shell with no activity plugin subscribes to nothing and fetches nothing.
 * The members pane mounts rows only for what the virtualizer renders, so
 * fields are fetched for visible members only. Our own first-party field is
 * read from the sync-fed account-data mirror, falling back to the profile field
 * until account data answers. A shell with no renderers at all reads nothing.
 */
export function useActivity(userId: () => string): ComputedRef<ResolvedActivity | null> {
    const registry = useActivityRenderers();
    const values = shallowRef<ReadonlyMap<string, unknown>>(new Map());
    let subscriptions: Subscription[] = [];

    const release = (): void => {
        for (const subscription of subscriptions) subscription.unsubscribe();
        subscriptions = [];
    };

    watch(
        () => [userId(), [...new Set(registry.all().map((renderer) => renderer.key))].sort().join("\u0000")] as const,
        ([user, joined]) => {
            release();
            // No user yet (signed out) means nothing to read.
            const keys = user && joined ? joined.split("\u0000") : [];
            const next = new Map<string, unknown>();
            // Our own first-party activity has a live account-data mirror.
            // Other users (and plugin fields) stay on the cached profile read.
            const selfId = registry.client.session.get()?.userId ?? null;
            const ownFeed = registry.client.ownActivity;
            for (const key of keys) {
                const own = user !== "" && user === selfId && key === ACTIVITY_FIELD_KEY;
                const feed = registry.client.profileField(user, key);
                const ownView = own ? ownFeed.get() : null;
                next.set(key, own ? (ownView ? ownView.document ?? null : feed.get()) : feed.get());
                subscriptions.push(
                    feed.subscribe((value) => {
                        // Once account data has answered, the public field is
                        // only the view OTHER users get — never our own read.
                        if (own && ownFeed.get() !== null) return;
                        const copy = new Map(values.value);
                        copy.set(key, value);
                        values.value = copy;
                    }),
                );
                if (own) {
                    subscriptions.push(
                        ownFeed.subscribe((view) => {
                            const copy = new Map(values.value);
                            copy.set(key, view ? view.document ?? null : feed.get());
                            values.value = copy;
                        }),
                    );
                }
            }
            values.value = next;
        },
        { immediate: true },
    );
    // Expired documents read as absent. A timer re-evaluates at the soonest
    // expiry so a mounted row clears without a refetch.
    const now = shallowRef(Date.now());
    let expiryTimer: ReturnType<typeof setTimeout> | null = null;
    watch(
        values,
        (map) => {
            if (expiryTimer !== null) clearTimeout(expiryTimer);
            expiryTimer = null;
            now.value = Date.now();
            let soonest = Infinity;
            for (const value of map.values()) {
                const expiresAt = (value as { expiresAt?: unknown } | null)?.expiresAt;
                if (typeof expiresAt === "number" && expiresAt > now.value) soonest = Math.min(soonest, expiresAt);
            }
            if (soonest !== Infinity) {
                expiryTimer = setTimeout(() => (now.value = Date.now()), Math.min(soonest - now.value + 50, 2 ** 31 - 1));
            }
        },
        { immediate: true },
    );
    onScopeDispose(() => {
        release();
        if (expiryTimer !== null) clearTimeout(expiryTimer);
    });

    return computed(() => {
        const live = new Map<string, unknown>();
        for (const [key, value] of values.value) {
            const doc = key === ACTIVITY_FIELD_KEY ? parseActivity(value) : null;
            live.set(key, doc && isExpired(doc, now.value) ? null : value);
        }
        return registry.resolve(live);
    });
}
