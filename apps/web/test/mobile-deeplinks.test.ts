import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { customSchemeFor, normalizeToAppPath, shouldHandleMobileBack } from "../src/mobile.ts";

const CLIENT_URI = "https://tumult.jackg.cc";

describe("customSchemeFor", () => {
    it("reverses the client URI host into a private-use scheme", () => {
        assert.equal(customSchemeFor(CLIENT_URI), "cc.jackg.tumult");
        assert.equal(customSchemeFor("https://tumult.jackg.cc/"), "cc.jackg.tumult");
    });

    it("has no scheme for a non-https or unparseable client URI", () => {
        assert.equal(customSchemeFor("http://localhost:5173"), null);
        assert.equal(customSchemeFor("not a url"), null);
    });
});

describe("normalizeToAppPath", () => {
    it("maps a verified HTTPS app-link callback on the configured client host", () => {
        assert.equal(
            normalizeToAppPath(
                "https://tumult.jackg.cc/auth/callback?code=abc&state=def",
                CLIENT_URI,
            ),
            "/auth/callback?code=abc&state=def",
        );
    });

    it("maps the iOS private-use scheme callback (no authority)", () => {
        assert.equal(
            normalizeToAppPath("cc.jackg.tumult:/auth/callback?code=abc&state=def", CLIENT_URI),
            "/auth/callback?code=abc&state=def",
        );
    });

    it("keeps the fragment, which carries OAuth params in this flow", () => {
        assert.equal(
            normalizeToAppPath("https://tumult.jackg.cc/auth/callback#code=abc&state=def", CLIENT_URI),
            "/auth/callback#code=abc&state=def",
        );
        assert.equal(
            normalizeToAppPath("cc.jackg.tumult:/auth/callback#code=abc&state=def", CLIENT_URI),
            "/auth/callback#code=abc&state=def",
        );
    });

    it("maps the same host when the client URI has a trailing slash", () => {
        assert.equal(
            normalizeToAppPath("https://tumult.jackg.cc/auth/callback?code=abc", "https://tumult.jackg.cc/"),
            "/auth/callback?code=abc",
        );
        assert.equal(
            normalizeToAppPath("cc.jackg.tumult:/auth/callback?code=abc", "https://tumult.jackg.cc/"),
            "/auth/callback?code=abc",
        );
    });

    it("ignores links for other hosts, schemes or paths", () => {
        assert.equal(normalizeToAppPath("https://example.com/auth/callback?code=abc", CLIENT_URI), null);
        assert.equal(normalizeToAppPath("https://tumult.jackg.cc/other", CLIENT_URI), null);
        assert.equal(normalizeToAppPath("cc.jackg.example:/auth/callback", CLIENT_URI), null);
        assert.equal(normalizeToAppPath("cc.jackg.tumult:/other", CLIENT_URI), null);
        // The old custom scheme is not registered anymore; MAS only accepts the
        // reverse-DNS scheme, and only without an authority.
        assert.equal(normalizeToAppPath("tumult://auth/callback?code=abc", CLIENT_URI), null);
        assert.equal(normalizeToAppPath("cc.jackg.tumult://auth/callback", CLIENT_URI), null);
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
