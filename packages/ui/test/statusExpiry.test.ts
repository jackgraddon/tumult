import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { expiryFor, parseStatusExpiry } from "../src/activity/statusExpiry.ts";

describe("status clear-after", () => {
    it("computes presets and never for 'never'", () => {
        assert.equal(expiryFor("never", 0), null);
        assert.equal(expiryFor("30m", 1000), 1000 + 30 * 60_000);
        assert.equal(expiryFor("4h", 0), 4 * 3_600_000);
    });

    it("'today' is the next local midnight", () => {
        const now = new Date(2026, 5, 10, 15, 30).getTime();
        assert.equal(expiryFor("today", now), new Date(2026, 5, 11, 0, 0).getTime());
    });

    it("parses only a complete stored record", () => {
        assert.deepEqual(parseStatusExpiry({ message: "x", expiresAt: 5 }), { message: "x", expiresAt: 5 });
        assert.equal(parseStatusExpiry({ message: "", expiresAt: 5 }), null);
        assert.equal(parseStatusExpiry({ message: "x" }), null);
        assert.equal(parseStatusExpiry(null), null);
    });
});
