import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { BEEPER_LINK_PREVIEWS_KEY } from "@tumult/core/contract";
import { embeddedPreview, firstHttpUrl, parseLinkPreviewPrefs } from "../src/timeline/linkPreview.ts";

describe("firstHttpUrl", () => {
    it("finds the first http(s) link only", () => {
        assert.equal(firstHttpUrl("see https://a.example/x and http://b.example/y"), "https://a.example/x");
        assert.equal(firstHttpUrl("no links here"), null);
        assert.equal(firstHttpUrl("ftp://nope.example and mailto:a@b.c"), null);
    });
    it("drops sentence punctuation", () => {
        assert.equal(firstHttpUrl("go to https://a.example/x."), "https://a.example/x");
        assert.equal(firstHttpUrl("really? https://a.example/x?q=1!!"), "https://a.example/x?q=1");
    });
    it("keeps a balanced bracket and drops an unbalanced one", () => {
        assert.equal(firstHttpUrl("https://en.wikipedia.org/wiki/Foo_(bar)"), "https://en.wikipedia.org/wiki/Foo_(bar)");
        assert.equal(firstHttpUrl("(see https://a.example/x)"), "https://a.example/x");
        assert.equal(firstHttpUrl("(see https://a.example/x)."), "https://a.example/x");
    });
    it("ignores an unparseable match", () => {
        assert.equal(firstHttpUrl("http://"), null);
    });
});

describe("embeddedPreview", () => {
    const og = { matched_url: "https://a.example/x", "og:title": "Hi" };
    it("is undefined when the event carries none (so the homeserver is asked)", () => {
        assert.equal(embeddedPreview({ msgtype: "m.text" }, "https://a.example/x"), undefined);
    });
    it("reads the sender's own preview", () => {
        assert.equal(embeddedPreview({ [BEEPER_LINK_PREVIEWS_KEY]: [og] }, null)?.title, "Hi");
    });
    it("is null — ask nobody — for an empty or undrawable array", () => {
        assert.equal(embeddedPreview({ [BEEPER_LINK_PREVIEWS_KEY]: [] }, "https://a.example/x"), null);
        assert.equal(embeddedPreview({ [BEEPER_LINK_PREVIEWS_KEY]: [{ matched_url: "https://a.example/x" }] }, null), null);
    });
});

describe("parseLinkPreviewPrefs", () => {
    it("defaults to on in plain rooms, off in encrypted ones", () => {
        assert.deepEqual(parseLinkPreviewPrefs(null), { enabled: true, encrypted: false });
        assert.deepEqual(parseLinkPreviewPrefs("{nope"), { enabled: true, encrypted: false });
    });
    it("reads stored booleans and ignores anything else", () => {
        assert.deepEqual(parseLinkPreviewPrefs('{"enabled":false,"encrypted":true}'), { enabled: false, encrypted: true });
        assert.deepEqual(parseLinkPreviewPrefs('{"enabled":"no"}'), { enabled: true, encrypted: false });
    });
});
