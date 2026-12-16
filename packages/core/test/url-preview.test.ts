import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { MatrixClient } from "matrix-js-sdk";

import { MAX_PREVIEW_REQUESTS, PREVIEW_RETRY_AFTER_MS, UrlPreviews, normalizePreviewUrl } from "../src/media/url-preview.ts";
import { previewFromOpenGraph } from "../src/contract.ts";

interface Call {
    path: string;
    query: Record<string, string>;
    prefix: string | undefined;
}

/** A client whose rooms are encrypted per id and whose preview endpoint is scripted. */
function fakeClient(options: {
    encrypted?: Set<string>;
    known?: Set<string>;
    answer?: (call: Call) => Promise<unknown>;
    versionOk?: boolean;
}) {
    const calls: Call[] = [];
    const client = {
        getRoom: (id: string) =>
            options.known && !options.known.has(id)
                ? null
                : { hasEncryptionStateEvent: () => options.encrypted?.has(id) ?? false },
        isVersionSupported: async () => options.versionOk ?? true,
        http: {
            authedRequest: async (_m: string, path: string, query: Record<string, string>, _b: unknown, opts: { prefix?: string }) => {
                const call = { path, query, prefix: opts.prefix };
                calls.push(call);
                return (options.answer ?? (async () => ({ "og:title": "T" })))(call);
            },
        },
    };
    return { client: client as unknown as MatrixClient, calls };
}

function previews(client: MatrixClient, now: () => number = Date.now) {
    return new UrlPreviews({ matrix: () => client }, now);
}

const httpError = (httpStatus: number) => Object.assign(new Error(`HTTP ${httpStatus}`), { httpStatus });

describe("normalizePreviewUrl", () => {
    it("keeps http(s) and drops the fragment", () => {
        assert.equal(normalizePreviewUrl("https://example.com/a#frag"), "https://example.com/a");
    });
    it("refuses other schemes and junk", () => {
        for (const bad of ["javascript:alert(1)", "ftp://x.y/z", "mxc://a/b", "not a url", ""]) {
            assert.equal(normalizePreviewUrl(bad), null, bad);
        }
    });
});

describe("previewFromOpenGraph", () => {
    it("maps the OpenGraph subset", () => {
        const preview = previewFromOpenGraph(
            {
                "og:title": " Title ",
                "og:description": "Desc",
                "og:site_name": "Site",
                "og:image": "mxc://hs/img",
                "og:image:width": 640,
                "og:image:height": "360",
            },
            "https://x.y/",
        );
        assert.deepEqual(preview, {
            url: "https://x.y/",
            siteName: "Site",
            title: "Title",
            description: "Desc",
            image: { mxc: "mxc://hs/img", file: null, width: 640, height: 360 },
        });
    });
    it("returns null with neither title nor description, and ignores non-mxc images", () => {
        assert.equal(previewFromOpenGraph({ "og:image": "mxc://hs/img" }, "https://x.y/"), null);
        assert.equal(previewFromOpenGraph([], "https://x.y/"), null);
        assert.equal(previewFromOpenGraph({ "og:title": "T", "og:image": "https://x.y/i.png" }, "https://x.y/")?.image, null);
    });
});

describe("UrlPreviews", () => {
    it("asks the authenticated v1 media route and maps the answer", async () => {
        const { client, calls } = fakeClient({
            answer: async () => ({ "og:title": "Hello", "og:image": "mxc://hs/i", "og:image:width": 10, "og:image:height": 5 }),
        });
        const result = await previews(client).preview({ url: "https://example.com/a#x", roomId: "!r" });
        assert.equal(result?.title, "Hello");
        assert.equal(result?.url, "https://example.com/a#x");
        assert.deepEqual(calls, [{ path: "/preview_url", query: { url: "https://example.com/a" }, prefix: "/_matrix/client/v1/media" }]);
    });

    it("falls back to the legacy media route on an old server", async () => {
        const { client, calls } = fakeClient({ versionOk: false });
        await previews(client).preview({ url: "https://example.com/", roomId: "!r" });
        assert.equal(calls[0]?.prefix, "/_matrix/media/v3");
    });

    it("caches per url, collapsing concurrent callers into one request", async () => {
        const { client, calls } = fakeClient({});
        const p = previews(client);
        const [a, b] = await Promise.all([
            p.preview({ url: "https://example.com/", roomId: "!r" }),
            p.preview({ url: "https://example.com/#other", roomId: "!r2" }),
        ]);
        await p.preview({ url: "https://example.com/", roomId: "!r" });
        assert.equal(calls.length, 1);
        assert.equal(a?.title, b?.title);
    });

    it("refuses a non-http(s) url without a request", async () => {
        const { client, calls } = fakeClient({});
        assert.equal(await previews(client).preview({ url: "javascript:alert(1)", roomId: "!r" }), null);
        assert.equal(calls.length, 0);
    });

    it("gates encrypted and unknown rooms unless allowEncrypted is set", async () => {
        const { client, calls } = fakeClient({ encrypted: new Set(["!enc"]), known: new Set(["!enc", "!plain"]) });
        const p = previews(client);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!enc" }), null);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!gone" }), null);
        assert.equal(calls.length, 0, "no request for an encrypted or unknown room");
        assert.equal((await p.preview({ url: "https://example.com/", roomId: "!enc", allowEncrypted: true }))?.title, "T");
        assert.equal(calls.length, 1);
        assert.equal((await p.preview({ url: "https://example.org/", roomId: "!plain" }))?.title, "T");
    });

    it("remembers a 4xx as no preview", async () => {
        const { client, calls } = fakeClient({ answer: async () => Promise.reject(httpError(404)) });
        const p = previews(client);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        assert.equal(calls.length, 1);
    });

    it("retries a network error or 5xx only after the back-off", async () => {
        let clock = 1_000;
        let failing = true;
        const { client, calls } = fakeClient({
            answer: async () => (failing ? Promise.reject(httpError(502)) : { "og:title": "Back" }),
        });
        const p = previews(client, () => clock);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        assert.equal(calls.length, 1, "inside the back-off nothing is asked");
        failing = false;
        clock += PREVIEW_RETRY_AFTER_MS + 1;
        assert.equal((await p.preview({ url: "https://example.com/", roomId: "!r" }))?.title, "Back");
        assert.equal(calls.length, 2);
    });

    it("treats an answer with nothing to show as no preview, and remembers it", async () => {
        const { client, calls } = fakeClient({ answer: async () => ({}) });
        const p = previews(client);
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        await p.preview({ url: "https://example.com/", roomId: "!r" });
        assert.equal(calls.length, 1);
    });

    it("caps concurrent requests", async () => {
        let inFlight = 0;
        let peak = 0;
        const releases: Array<() => void> = [];
        const { client } = fakeClient({
            answer: () =>
                new Promise((resolve) => {
                    inFlight += 1;
                    peak = Math.max(peak, inFlight);
                    releases.push(() => {
                        inFlight -= 1;
                        resolve({ "og:title": "T" });
                    });
                }),
        });
        const p = previews(client);
        const all = Array.from({ length: MAX_PREVIEW_REQUESTS + 3 }, (_, i) =>
            p.preview({ url: `https://example.com/${i}`, roomId: "!r" }),
        );
        for (let spins = 0; spins < 20; spins += 1) await new Promise((r) => setImmediate(r));
        assert.equal(inFlight, MAX_PREVIEW_REQUESTS);
        while (releases.length > 0) {
            releases.shift()?.();
            await new Promise((r) => setImmediate(r));
        }
        await Promise.all(all);
        assert.equal(peak, MAX_PREVIEW_REQUESTS);
    });

    it("returns null with no client and drops the cache when the client is swapped", async () => {
        const a = fakeClient({});
        const b = fakeClient({});
        let current: MatrixClient | null = null;
        const p = new UrlPreviews({ matrix: () => current });
        assert.equal(await p.preview({ url: "https://example.com/", roomId: "!r" }), null);
        current = a.client;
        await p.preview({ url: "https://example.com/", roomId: "!r" });
        current = b.client;
        await p.preview({ url: "https://example.com/", roomId: "!r" });
        assert.equal(a.calls.length, 1);
        assert.equal(b.calls.length, 1, "a new client does not inherit the old account's answers");
    });
});
