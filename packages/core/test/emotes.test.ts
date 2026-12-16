import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { EmoteRef } from "../src/contract.ts";
import { emotesFromContent, formatEmoteBody } from "../src/rooms/emotes.ts";

const BLOBCAT: EmoteRef = { shortcode: "blobcat", url: "mxc://ex/blob", body: "Blob cat" };

describe("formatEmoteBody", () => {
    it("returns null when no supplied emote appears", () => {
        assert.equal(formatEmoteBody("hello :blobcat", [BLOBCAT]), null);
        assert.equal(formatEmoteBody("hello :other:", [BLOBCAT]), null);
        assert.equal(formatEmoteBody("hello :blobcat:", []), null);
    });

    it("replaces only the supplied shortcodes and escapes the rest", () => {
        const out = formatEmoteBody("<b>hi</b> :blobcat: :wave:", [BLOBCAT]);
        assert.equal(
            out,
            '&lt;b&gt;hi&lt;/b&gt; <img data-mx-emoticon src="mxc://ex/blob" alt="Blob cat" title=":blobcat:" height="32" /> :wave:',
        );
    });

    it("refuses non-mxc urls and out-of-grammar shortcodes", () => {
        assert.equal(formatEmoteBody(":x:", [{ shortcode: "x", url: "https://evil/x.png", body: "" }]), null);
        assert.equal(formatEmoteBody(":a b:", [{ shortcode: "a b", url: "mxc://ex/a", body: "" }]), null);
    });

    it("escapes attribute values from the pack", () => {
        const out = formatEmoteBody(":q:", [{ shortcode: "q", url: "mxc://ex/q", body: '"><script>' }]);
        assert.match(out ?? "", /alt="&quot;&gt;&lt;script&gt;"/);
    });

    it("first emote wins on a duplicate shortcode", () => {
        const out = formatEmoteBody(":blobcat:", [BLOBCAT, { ...BLOBCAT, url: "mxc://ex/other" }]);
        assert.match(out ?? "", /mxc:\/\/ex\/blob"/);
    });
});

describe("emotesFromContent", () => {
    it("round-trips what formatEmoteBody writes", () => {
        const formatted = formatEmoteBody("a :blobcat: b :blobcat:", [BLOBCAT]);
        assert.deepEqual(emotesFromContent({ formatted_body: formatted }), [BLOBCAT]);
    });

    it("ignores images that are not mxc emoticons", () => {
        assert.deepEqual(
            emotesFromContent({
                formatted_body: '<img src="mxc://ex/a" title="a"><img data-mx-emoticon src="https://x" title="b">',
            }),
            [],
        );
        assert.deepEqual(emotesFromContent({ body: "plain" }), []);
    });
});
