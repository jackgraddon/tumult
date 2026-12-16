import type { MatrixClient, RoomMember } from "matrix-js-sdk";

import { toPresence, type PresenceInput } from "./members.ts";

const TICK_MS = 30_000;
/** Non-priority users are refreshed every Nth tick (priority polls every tick). */
const SLOW_EVERY = 5;
/** Cap on how long a poll wave waits before committing whatever has arrived. */
const FLUSH_MS = 1_000;
/** At most this many presence requests in flight at once. */
const MAX_IN_FLIGHT = 8;
/** Consecutive failures before a user's last answer is replaced by `unknown`. */
const FAILURES_BEFORE_UNKNOWN = 3;
/** Pause after a 429 that names no retry time. */
const DEFAULT_BACKOFF_MS = 30_000;

/**
 * Read the whole answer of one `GET /presence/:user/status`.
 *
 * The poller is the only honest presence source under sliding sync, so it has
 * to forward the body rather than just "this user answered": `status_msg` and
 * `last_active_ago` are as load-bearing as `presence` (the member row shows the
 * status text, the profile card the activity time). `getPresence()` never
 * touches the SDK's `User`, so nothing else can recover them.
 *
 * A value we do not understand stays `unknown`/`null` — a body we cannot read
 * must never be reported as `offline`.
 */
function toPresenceInput(userId: string, body: unknown): PresenceInput {
    const raw = (body ?? {}) as { presence?: unknown; status_msg?: unknown; last_active_ago?: unknown };
    return {
        userId,
        presence: toPresence(typeof raw.presence === "string" ? raw.presence : undefined),
        // `status_msg` is absent (or null) when unset — an answer, not a gap.
        statusMessage: typeof raw.status_msg === "string" && raw.status_msg !== "" ? raw.status_msg : null,
        // Relative to the response, so subtracting it from now lands on the
        // activity time the server meant.
        lastActiveTs:
            typeof raw.last_active_ago === "number" && Number.isFinite(raw.last_active_ago)
                ? Date.now() - raw.last_active_ago
                : null,
        fetchedAt: Date.now(),
    };
}

/**
 * A rest poller for presence under Simplified Sliding Sync.
 *
 * SSS carries no presence extension, so `m.presence` never reaches the sync
 * loop; the poller is the only source of status. Each response's BODY is
 * handed to {@link MembersTracker.applyPollPresence}, which stores it and
 * rebuilds the rosters — the SDK's `User` is never consulted, because
 * `getPresence()` does not write it (`User.presence` defaults to `"offline"`
 * and only classic sync's presence handling ever assigns it).
 *
 * One `GET /presence/:user/status` per joined/invited member each tick,
 * deduplicated so overlapping ticks (a slow fetch running into the next) do not
 * fan out. A failing request is skipped per-user rather than aborting the whole
 * poll — one unreachable user must not blind the roster to everyone else.
 *
 * Commits are batched: the sink (`MembersTracker.applyPollPresence`) rebuilds
 * every tracked roster, so feeding one user per response would run that rebuild
 * once per polled member. A wave instead commits once — when the in-flight
 * requests all settle, or {@link FLUSH_MS} after the first response, whichever
 * comes first (so one hung request cannot starve the rest).
 *
 * The poll runs at a fixed cadence independent of the sync loop: SSS idle
 * polls can still carry a `m.presence` the sync loop already handles, so this
 * is a best effort, not a replacement — the members feed also folds any
 * `m.presence` that does arrive.
 */
export class PresencePoller {
    private readonly matrix: MatrixClient;
    private readonly feed: (presence: Array<PresenceInput>) => void;
    private readonly tickMs: number;
    /**
     * Members of the room on screen. Polled every tick — their roster is what
     * the user is looking at. Everyone else refreshes on the slow cadence.
     */
    private readonly getPriorityUserIds: (() => string[]) | undefined;
    /** Told who is still a member of any room, so stored answers can be dropped. */
    private readonly onPrune: ((keep: ReadonlySet<string>) => void) | undefined;
    private readonly pollers = new Map<string, Promise<void>>();
    /** Users fetched since the last commit, held while a wave is in flight. */
    private readonly pending = new Map<string, PresenceInput>();
    private flushTimer: ReturnType<typeof setTimeout> | undefined;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private stopped = false;
    private tickCount = 0;
    private readonly queued: string[] = [];
    private readonly failures = new Map<string, number>();
    private backoffUntil = 0;
    private readonly onVisibility = (): void => {
        if (typeof document !== "undefined" && !document.hidden && this.timer !== undefined && !this.stopped) {
            this.tick();
        }
    };

    // No parameter properties: Node's type-stripping only supports erasable syntax.
    public constructor(
        matrix: MatrixClient,
        feed: (presence: Array<PresenceInput>) => void,
        tickMs = TICK_MS,
        getPriorityUserIds?: () => string[],
        onPrune?: (keep: ReadonlySet<string>) => void,
    ) {
        this.onPrune = onPrune;
        this.matrix = matrix;
        this.feed = feed;
        this.tickMs = tickMs;
        this.getPriorityUserIds = getPriorityUserIds;
    }

    public start(): void {
        if (this.timer !== undefined) return;
        this.stopped = false;
        if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onVisibility);
        this.tick();
        this.schedule();
    }

    public stop(): void {
        this.stopped = true;
        if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onVisibility);
        this.queued.length = 0;
        if (this.timer !== undefined) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
        if (this.flushTimer !== undefined) {
            clearTimeout(this.flushTimer);
            this.flushTimer = undefined;
        }
    }

    /** All joined/invited members across every room, deduplicated. */
    private allMembers(): RoomMember[] {
        const seen = new Set<string>();
        const members: RoomMember[] = [];
        for (const room of this.matrix.getRooms()) {
            for (const member of room.getMembers()) {
                if (!member.userId || seen.has(member.userId)) continue;
                if (member.membership !== "join" && member.membership !== "invite") continue;
                seen.add(member.userId);
                members.push(member);
            }
        }
        return members;
    }

    public tick(): void {
        // A hidden tab has nobody to show presence to; resume on visibility.
        if (typeof document !== "undefined" && document.hidden) return;
        if (Date.now() < this.backoffUntil) return;
        this.tickCount += 1;
        const priority = new Set(this.getPriorityUserIds?.() ?? []);
        for (const userId of priority) this.poll(userId);

        // No priority callback means "poll everyone" (classic callers/tests).
        // With one, non-priority users refresh on the slow cadence, plus a
        // warm-up tick so a fresh roster isn't blank for the first interval.
        const slow =
            this.getPriorityUserIds === undefined || this.tickCount === 1 || this.tickCount % SLOW_EVERY === 0;
        if (!slow) return;
        const members = this.allMembers();
        // Someone who left every room has nobody to be shown to: drop their
        // stored answer and failure count instead of keeping them forever.
        const keep = new Set(members.map((member) => member.userId));
        for (const userId of priority) keep.add(userId);
        for (const userId of [...this.failures.keys()]) if (!keep.has(userId)) this.failures.delete(userId);
        this.onPrune?.(keep);
        for (const member of members) {
            if (priority.has(member.userId)) continue;
            this.poll(member.userId);
        }
    }

    private poll(userId: string): void {
        if (this.pollers.has(userId) || this.queued.includes(userId)) return;
        if (this.pollers.size >= MAX_IN_FLIGHT) {
            this.queued.push(userId);
            return;
        }
        const promise = this.request(userId).finally(() => {
            this.pollers.delete(userId);
            const next = this.queued.shift();
            if (next !== undefined && !this.stopped && Date.now() >= this.backoffUntil) this.poll(next);
            // The whole wave settled: commit now rather than waiting for the cap.
            if (this.pollers.size === 0) this.flush();
        });
        this.pollers.set(userId, promise);
    }

    private async request(userId: string): Promise<void> {
        try {
            const body: unknown = await this.matrix.getPresence(userId);
            this.failures.delete(userId);
            this.pending.set(userId, toPresenceInput(userId, body));
            this.armFlush();
        } catch (error) {
            const e = error as { httpStatus?: number; data?: { retry_after_ms?: number } };
            if (e.httpStatus === 429) {
                // Rate limited: stop asking everyone until the server's window passes.
                this.backoffUntil = Date.now() + (e.data?.retry_after_ms ?? DEFAULT_BACKOFF_MS);
                this.queued.length = 0;
                return;
            }
            // Skipped and retried next tick, but a user who keeps failing must
            // not keep a stale "online": after a few misses they read unknown.
            const count = (this.failures.get(userId) ?? 0) + 1;
            this.failures.set(userId, count);
            if (count === FAILURES_BEFORE_UNKNOWN) {
                this.pending.set(userId, {
                    userId,
                    presence: "unknown",
                    statusMessage: null,
                    lastActiveTs: null,
                    fetchedAt: Date.now(),
                });
                this.armFlush();
            }
        }
    }

    /** Guarantee a commit even if a request never settles. */
    private armFlush(): void {
        if (this.flushTimer !== undefined) return;
        this.flushTimer = setTimeout(() => {
            this.flushTimer = undefined;
            this.flush();
        }, FLUSH_MS);
        (this.flushTimer as { unref?: () => void }).unref?.();
    }

    /** Commit every presence fetched since the last flush as ONE feed call. */
    private flush(): void {
        if (this.flushTimer !== undefined) {
            clearTimeout(this.flushTimer);
            this.flushTimer = undefined;
        }
        if (!this.pending.size) return;
        const entries = [...this.pending.values()];
        this.pending.clear();
        this.feed(entries);
    }

    private schedule(): void {
        if (this.stopped) return;
        this.timer = setTimeout(() => {
            if (this.stopped) return;
            this.tick();
            this.schedule();
        }, this.tickMs);
    }

    public detachAll(): void {
        this.stopped = true;
        this.stop();
        this.pollers.clear();
        this.pending.clear();
        this.failures.clear();
    }
}
