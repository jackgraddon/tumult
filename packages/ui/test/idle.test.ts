import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

import { watchIdle } from "../src/activity/idle.ts";

function target() {
    const listeners = new Map<string, Set<() => void>>();
    return {
        addEventListener: (t: string, l: () => void) => void (listeners.get(t) ?? listeners.set(t, new Set()).get(t)!).add(l),
        removeEventListener: (t: string, l: () => void) => void listeners.get(t)?.delete(l),
        fire: (t: string) => listeners.get(t)?.forEach((l) => l()),
        count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
    };
}

describe("watchIdle", () => {
    it("reports idle after the quiet period and active on the next input", () => {
        mock.timers.enable({ apis: ["setTimeout"] });
        try {
            const t = target();
            let clock = 0;
            const seen: boolean[] = [];
            const stop = watchIdle((i) => seen.push(i), { target: t, idleAfterMs: 1000, now: () => clock });
            mock.timers.tick(999);
            assert.deepEqual(seen, []);
            clock = 2000;
            t.fire("keydown");
            mock.timers.tick(999);
            assert.deepEqual(seen, [], "input re-armed the timer");
            mock.timers.tick(1);
            assert.deepEqual(seen, [true]);
            clock = 9000;
            t.fire("pointermove");
            assert.deepEqual(seen, [true, false]);
            stop();
            assert.equal(t.count(), 0);
        } finally {
            mock.timers.reset();
        }
    });
});
