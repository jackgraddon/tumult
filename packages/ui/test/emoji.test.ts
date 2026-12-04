import { describe, it } from "node:test";
import assert from "node:assert/strict";

import type { CompactEmoji } from "emojibase";

import { buildEmojiData } from "../src/emoji/data.ts";
import { emoticonRuns } from "../src/emoji/emoticonRuns.ts";
import { imageErrors, packStateKey, sameDraft, shortcodeFromFileName } from "../src/emoji/packEditor.ts";
import {
    DEFAULT_QUICK_REACTIONS,
    clampTone,
    normalizeQuickReactionSetting,
    pushRecent,
    quickReactionsFor,
    recentKey,
} from "../src/emoji/preferences.ts";
import {
    customCandidates,
    expandShortcodes,
    findShortcodeToken,
    rankSuggestions,
    replaceToken,
    separateIndicators,
    tonedUnicode,
} from "../src/emoji/shortcode.ts";

const compact = [
    { hexcode: "1F600", label: "grinning face", unicode: "😀", group: 0, order: 1, tags: ["smile"], shortcodes: ["grinning"] },
    { hexcode: "1F604", label: "grinning face with smiling eyes", unicode: "😄", group: 0, order: 2, tags: ["happy"] },
    {
        hexcode: "1F44D",
        label: "thumbs up",
        unicode: "👍",
        group: 1,
        order: 3,
        tags: ["yes"],
        skins: [{ hexcode: "1F44D-1F3FB", label: "thumbs up: light", unicode: "👍🏻", order: 4 }],
    },
    { hexcode: "1F3FB", label: "light skin tone", unicode: "🏻", group: 2, order: 5 },
    // Regional indicators carry no group/order in emojibase.
    { hexcode: "1F1E7", label: "regional indicator B", unicode: "🇧" },
    { hexcode: "1F1E6", label: "regional indicator A", unicode: "🇦" },
] as unknown as CompactEmoji[];

const data = buildEmojiData(
    compact,
    { "1F604": "smile", "1F44D": ["+1", "thumbsup"] },
    { "1F604": "smile" },
    { "1F44D": "thumbs_up" },
    { "0": "smileys-emotion", "1": "people-body", "2": "component" },
);

describe("buildEmojiData", () => {
    it("merges aliases in order, drops components, keeps groups", () => {
        assert.deepEqual(data.entries.map((e) => e.hexcode), ["1F600", "1F604", "1F44D"]);
        assert.deepEqual(data.entries[2]?.aliases, ["+1", "thumbsup", "thumbs_up"]);
        assert.deepEqual(data.groups.map((g) => g.key), ["smileys-emotion", "people-body"]);
        assert.equal(data.byShortcode.get("smile")?.unicode, "😄");
    });
});

describe("findShortcodeToken", () => {
    it("opens after whitespace or at the start only", () => {
        assert.deepEqual(findShortcodeToken(":sm", 3), { start: 0, end: 3, query: "sm" });
        assert.deepEqual(findShortcodeToken("hi :Sm", 6), { start: 3, end: 6, query: "sm" });
        assert.equal(findShortcodeToken("https://x", 7), null);
        assert.equal(findShortcodeToken("at 10:30", 8), null);
        assert.equal(findShortcodeToken("done :smile:", 12), null);
        assert.equal(findShortcodeToken(":", 1), null);
    });

    it("is anchored on the caret, not the end of the text", () => {
        assert.deepEqual(findShortcodeToken(":thu more", 4), { start: 0, end: 4, query: "thu" });
        assert.equal(findShortcodeToken(":thu more", 9), null);
    });
});

describe("replaceToken", () => {
    it("splices the insertion and places the caret after it", () => {
        const token = findShortcodeToken("a :thu b", 6)!;
        assert.deepEqual(replaceToken("a :thu b", token, "👍 "), { text: "a 👍  b", caret: 5 });
    });
});

describe("rankSuggestions", () => {
    const custom = customCandidates([
        { emotes: [{ shortcode: "Thunk", url: "mxc://x/t", body: "thunk", packName: "P" }] },
        { emotes: [{ shortcode: "thunk", url: "mxc://x/dup", body: "dup", packName: "Q" }] },
    ]);

    it("ranks exact, prefix, substring, then label matches", () => {
        assert.deepEqual(
            rankSuggestions("smile", data, []).map((s) => s.shortcode),
            ["smile", "grinning"],
        );
        assert.deepEqual(rankSuggestions("thu", data, custom).map((s) => `${s.kind}:${s.shortcode}`), [
            "custom:thunk",
            "unicode:+1",
        ]);
    });

    it("dedupes custom shortcodes across packs, nearest first", () => {
        assert.deepEqual(custom.map((c) => c.url), ["mxc://x/t"]);
    });

    it("honours the limit and an empty query", () => {
        assert.equal(rankSuggestions("", data, custom).length, 0);
        assert.equal(rankSuggestions("g", data, [], 1).length, 1);
    });
});

describe("expandShortcodes / tonedUnicode / clampTone", () => {
    it("expands known shortcodes only", () => {
        assert.equal(expandShortcodes("a :smile: :nope: :+1:", data), "a 😄 :nope: 👍");
    });

    it("falls back to the base character for missing tones", () => {
        const thumbs = data.byShortcode.get("+1")!;
        assert.equal(tonedUnicode(thumbs, 1), "👍🏻");
        assert.equal(tonedUnicode(thumbs, 4), "👍");
        assert.equal(tonedUnicode(thumbs, 0), "👍");
    });

    it("clamps stored tones", () => {
        assert.equal(clampTone("3"), 3);
        assert.equal(clampTone(9), 5);
        assert.equal(clampTone("junk"), 0);
    });
});

describe("emoticonRuns", () => {
    const img = (src: string, title: string, alt = title) => ({ src, title, alt });

    it("falls back to the plain body without emoticons", () => {
        assert.deepEqual(emoticonRuns("hi", {}), [{ kind: "text", text: "hi" }]);
        assert.deepEqual(emoticonRuns("hi :x:", { formatted_body: "<b>hi</b>" }), [{ kind: "text", text: "hi :x:" }]);
    });

    it("splits body tokens that name an mxc emoticon, either title form", () => {
        const runs = emoticonRuns(
            "a :blob: b :cat: :nope:",
            { formatted_body: "data-mx-emoticon" },
            () => [img("mxc://x/blob", ":blob:", "Blob"), img("mxc://x/cat", "cat", ""), img("https://x/n", ":nope:")],
        );
        assert.deepEqual(runs, [
            { kind: "text", text: "a " },
            { kind: "emote", shortcode: "blob", url: "mxc://x/blob", body: "Blob" },
            { kind: "text", text: " b " },
            { kind: "emote", shortcode: "cat", url: "mxc://x/cat", body: "cat" },
            { kind: "text", text: " :nope:" },
        ]);
    });

    it("never renders HTML-only text such as a reply quote", () => {
        const runs = emoticonRuns("reply", { formatted_body: "<mx-reply>quoted</mx-reply>data-mx-emoticon" }, () => [
            img("mxc://x/q", ":q:"),
        ]);
        assert.deepEqual(runs, [{ kind: "text", text: "reply" }]);
    });
});

describe("recent emoji", () => {
    it("moves a repeat pick to the front and caps the list", () => {
        assert.deepEqual(pushRecent(["u:A", "u:B", "c:x"], "u:B"), ["u:B", "u:A", "c:x"]);
        assert.deepEqual(pushRecent(["u:A", "u:B"], "u:C", 2), ["u:C", "u:A"]);
    });

    it("keys unicode by hexcode and custom by shortcode", () => {
        assert.equal(recentKey({ kind: "unicode", entry: { hexcode: "1F44D" } }), "u:1F44D");
        assert.equal(recentKey({ kind: "custom", shortcode: "blobcat" }), "c:blobcat");
    });
});

describe("buildEmojiData support probe", () => {
    it("drops emoji the probe rejects and falls back for missing tones", () => {
        const probed = buildEmojiData(compact, {}, {}, { "1F600": "grinning", "1F604": "smile", "1F44D": "thumbs_up" }, {
            "0": "smileys-emotion",
            "1": "people-body",
        }, (unicode) => unicode !== "😄" && unicode !== "👍🏻");
        assert.deepEqual(probed.entries.map((e) => e.hexcode), ["1F600", "1F44D"]);
        assert.deepEqual(probed.entries[1]?.skins, ["👍"]);
    });
});

describe("regional indicators", () => {
    it("lead the Flags group A–Z, and are dropped when there is no Flags group", () => {
        const withFlags = buildEmojiData(
            [...compact, { hexcode: "1F1FA-1F1F8", label: "flag: United States", unicode: "🇺🇸", group: 9, order: 4969 }] as unknown as CompactEmoji[],
            {},
            {},
            { "1F1E6": "regional_indicator_a", "1F1E7": "regional_indicator_b", "1F1FA-1F1F8": "us" },
            { "0": "smileys-emotion", "9": "flags" },
        );
        const flags = withFlags.entries.filter((e) => e.group === 9).map((e) => e.aliases[0]);
        assert.deepEqual(flags, ["regional_indicator_a", "regional_indicator_b", "us"]);
        assert.ok(!data.entries.some((e) => e.hexcode === "1F1E6"), "no Flags group in the base fixture");
    });

    it("separates two adjacent letters so they never join into a flag", () => {
        assert.equal(separateIndicators("hi 🇺", "🇸"), "\u200C🇸");
        assert.equal(separateIndicators("hi ", "🇸"), "🇸");
        assert.equal(separateIndicators("🇺", "😀"), "😀");
        assert.equal(separateIndicators("", "🇸"), "🇸");
    });
});

describe("packEditor", () => {
    it("derives unique shortcodes from file names", () => {
        assert.equal(shortcodeFromFileName("Party Parrot.gif", new Set()), "party_parrot");
        assert.equal(shortcodeFromFileName("blob.png", new Set(["blob", "blob_2"])), "blob_3");
        assert.equal(shortcodeFromFileName("🙂.png", new Set()), "emote");
    });

    it("derives unique state keys from pack names", () => {
        assert.equal(packStateKey("My Cats!", new Set()), "my_cats");
        assert.equal(packStateKey("", new Set(["pack"])), "pack_2");
    });

    it("flags empty, invalid and duplicate shortcodes", () => {
        const image = (shortcode: string) => ({ shortcode, url: "mxc://x/y", body: "", usage: [] });
        const errors = imageErrors([image(""), image("a b"), image("ok"), image("dup"), image("dup")]);
        assert.deepEqual([...errors.keys()], [0, 1, 3, 4]);
    });

    it("compares drafts by content", () => {
        const a = { displayName: "x", avatarUrl: null, usage: [], images: [] };
        assert.equal(sameDraft(a, { ...a }), true);
        assert.equal(sameDraft(a, { ...a, displayName: "y" }), false);
    });
});

describe("quick reactions", () => {
    it("defaults to Custom with today's four", () => {
        assert.deepEqual(normalizeQuickReactionSetting(null), { mode: "custom", custom: ["👍", "❤️", "😂", "🎉"] });
        assert.deepEqual(DEFAULT_QUICK_REACTIONS, ["👍", "❤️", "😂", "🎉"]);
    });

    it("repairs a stored setting slot by slot", () => {
        assert.deepEqual(normalizeQuickReactionSetting({ mode: "recent", custom: ["🔥", 7, ""] }), {
            mode: "recent",
            custom: ["🔥", "❤️", "😂", "🎉"],
        });
        assert.equal(normalizeQuickReactionSetting({ mode: "bogus" }).mode, "custom");
    });

    it("Custom shows the picked four, whatever the recents", () => {
        const setting = { mode: "custom" as const, custom: ["🔥", "👀", "🚀", "✅"] };
        assert.deepEqual(quickReactionsFor(setting, ["😮", "😢"]), ["🔥", "👀", "🚀", "✅"]);
    });

    it("Most recent takes the newest four and pads with the defaults", () => {
        const setting = { mode: "recent" as const, custom: DEFAULT_QUICK_REACTIONS };
        assert.deepEqual(quickReactionsFor(setting, ["😮", "😢", "👀", "🚀", "🔥"]), ["😮", "😢", "👀", "🚀"]);
        assert.deepEqual(quickReactionsFor(setting, ["😮", "👍"]), ["😮", "👍", "❤️", "😂"]);
        assert.deepEqual(quickReactionsFor(setting, []), ["👍", "❤️", "😂", "🎉"]);
    });
});
