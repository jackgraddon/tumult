import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { appRouteForDeepLink, extractDeepLink } from "../src/deeplink.ts";

describe("appRouteForDeepLink", () => {
    it("routes tumult room links", () => {
        assert.equal(appRouteForDeepLink("tumult://dms/!room%3Aexample.org"), "/dms/!room%3Aexample.org");
        assert.equal(appRouteForDeepLink("tumult://g/!space%3Aexample.org/!room%3Aexample.org"), "/g/!space%3Aexample.org/!room%3Aexample.org");
        assert.equal(appRouteForDeepLink("tumult://p/plugins"), "/p/plugins");
    });

    it("routes matrix: room links", () => {
        assert.equal(appRouteForDeepLink("matrix:r/!room%3Aexample.org"), "/dms/!room%3Aexample.org");
        assert.equal(appRouteForDeepLink("matrix:roomid/!room%3Aexample.org"), "/dms/!room%3Aexample.org");
    });

    it("routes matrix.to https room links", () => {
        assert.equal(appRouteForDeepLink("https://matrix.to/#/!room%3Aexample.org"), "/dms/!room%3Aexample.org");
    });

    it("rejects unsupported links", () => {
        assert.equal(appRouteForDeepLink("https://example.com"), null);
        assert.equal(appRouteForDeepLink("matrix:u/@alice%3Aexample.org"), null);
        assert.equal(appRouteForDeepLink("tumult://g/not-a-room"), null);
    });
});

describe("extractDeepLink", () => {
    it("finds the first supported link arg", () => {
        assert.equal(extractDeepLink(["electron", ".", "tumult://dms/!r%3As"]), "tumult://dms/!r%3As");
        assert.equal(extractDeepLink(["--foo"]), null);
    });
});
