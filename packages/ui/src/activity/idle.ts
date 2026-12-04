/**
 * Auto-idle: report "idle" after a period with no input, and "active" on the
 * next input. DOM-only and dependency-free so it is testable with a fake
 * target and a fake clock. Core decides what idle means for presence.
 */

export const IDLE_AFTER_MS = 10 * 60_000;
/** Input events are coalesced so a mouse drag is not a stream of resets. */
const THROTTLE_MS = 1_000;
const EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

export interface IdleTarget {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
}

export interface IdleOptions {
    target?: IdleTarget | undefined;
    idleAfterMs?: number;
    now?: () => number;
}

/** Start watching; returns a stop function. A missing target (SSR/tests) is a no-op. */
export function watchIdle(onChange: (idle: boolean) => void, options: IdleOptions = {}): () => void {
    const target = options.target ?? (typeof document !== "undefined" ? document : undefined);
    if (!target) return () => {};
    const after = options.idleAfterMs ?? IDLE_AFTER_MS;
    const now = options.now ?? Date.now;
    let idle = false;
    let lastSeen = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const arm = (): void => {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            if (!idle) {
                idle = true;
                onChange(true);
            }
        }, after);
    };
    const onInput = (): void => {
        const t = now();
        if (!idle && t - lastSeen < THROTTLE_MS) return;
        lastSeen = t;
        if (idle) {
            idle = false;
            onChange(false);
        }
        arm();
    };
    for (const type of EVENTS) target.addEventListener(type, onInput);
    target.addEventListener("visibilitychange", onInput);
    arm();
    return () => {
        if (timer !== null) clearTimeout(timer);
        timer = null;
        for (const type of EVENTS) target.removeEventListener(type, onInput);
        target.removeEventListener("visibilitychange", onInput);
    };
}
