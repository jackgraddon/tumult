/**
 * Mobile deep-link normalization and back-button behavior.
 *
 * Pure logic: no Capacitor runtime, no DOM.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { normalizeToAppPath, shouldHandleMobileBack } from "../src/mobile.ts";

describe("normalizeToAppPath", () => {
    it("maps a tumult:// auth callback to the SPA callback route", () => {
        assert.equal(
            normalizeToAppPath("tumult://auth/callback?code=abc&state=def"),
            "/auth/callback?code=abc&state=def",
        );
    });

    it("keeps the fragment, which carries OAuth params in this flow", () => {
        assert.equal(
            normalizeToAppPath("tumult://auth/callback#code=abc&state=def"),
            "/auth/callback#code=abc&state=def",
        );
    });

    it("accepts the alternate tumult://callback host form", () => {
        assert.equal(
            normalizeToAppPath("tumult://callback?code=abc&state=def"),
            "/auth/callback?code=abc&state=def",
        );
    });

    it("maps a verified HTTPS app-link callback on the configured client host", () => {
        assert.equal(
            normalizeToAppPath(
                "https://tumult.jackg.cc/auth/callback?code=abc&state=def",
                "https://tumult.jackg.cc",
            ),
            "/auth/callback?code=abc&state=def",
        );
    });

    it("ignores HTTPS links for other hosts or paths", () => {
        assert.equal(
            normalizeToAppPath("https://example.com/auth/callback?code=abc", "https://tumult.jackg.cc"),
            null,
        );
        assert.equal(normalizeToAppPath("https://tumult.jackg.cc/other", "https://tumult.jackg.cc"), null);
    });

    it("ignores unrelated URLs", () => {
        assert.equal(normalizeToAppPath("https://example.com/"), null);
        assert.equal(normalizeToAppPath("not a url"), null);
    });
});

describe("shouldHandleMobileBack", () => {
    function router(back?: string) {
        let backs = 0;
        return {
            router: {
                options: { history: { state: { back } } },
                back() {
                    backs++;
                },
            },
            backs: () => backs,
        };
    }

    it("consumes the back press when an in-app handler handled it", () => {
        const r = router("/previous");
        assert.equal(shouldHandleMobileBack(r.router, () => true), "consumed");
        assert.equal(r.backs(), 0);
    });

    it("navigates router history when there is somewhere to go back to", () => {
        const r = router("/previous");
        assert.equal(shouldHandleMobileBack(r.router, () => false), "back");
        r.router.back();
        assert.equal(r.backs(), 1);
    });

    it("does nothing at root history so the app is not exited", () => {
        const r = router(undefined);
        assert.equal(shouldHandleMobileBack(r.router, () => false), "noop");
        assert.equal(r.backs(), 0);
    });
});
