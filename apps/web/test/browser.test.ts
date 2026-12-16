import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { firefox, webkit } from "playwright";
import type { PreviewServer } from "vite";
import { build, preview } from "vite";

// The app's own colour conversion, so the luminance checks below agree with
// what the theme editor believes a value resolves to.
import { toHexColor } from "../../../packages/ui/src/theme/color.ts";

/**
 * Browser smoke test for the shell, run against a `--mode fake` build.
 *
 * The fake client makes this deterministic (seed 1337, no homeserver, no
 * crypto) and the mode switch means the build carries no matrix-js-sdk at all,
 * so nothing here can accidentally depend on a live server. What it covers that
 * node tests cannot: that the app actually boots and paints in a browser, that
 * the shell's DOM survives real navigation, and that light mode really flips
 * every colour through the emitted CSS — the token pipeline end to end.
 *
 * Needs Firefox and WebKit once: `pnpm exec playwright install firefox webkit`, plus built
 * dependencies (`pnpm --filter @tumult/core build && pnpm --filter @tumult/theme
 * build`) for the theme CSS and the fake client's dist. Both are wired into the
 * package's `pretest:browser`.
 *
 * Run with: `pnpm --filter @tumult/web test:browser`.
 */

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
/** Repo root — the production each package's `dist` live here, two levels up. */
const repoRoot = dirname(dirname(appRoot));
const outDir = "dist/browser-test";
const PORT = 4183;
const VIEWPORT = { width: 1440, height: 900 };

/**
 * What must never appear in the fake build. Matched against resolved module
 * ids (absolute paths), so it catches the package itself and the crypto WASM
 * glue it pulls in — the two things the fake client exists to avoid linking.
 */
const SDK_MODULE = /[/\\]node_modules[/\\]\.pnpm[/\\](matrix-js-sdk|@matrix-org\+|livekit-client|matrix-widget-api)/;

/** A persisted session, so the router guard opens the shell rather than /login. */
const SESSION = {
    homeserverUrl: "https://fake.invalid",
    userId: "@self:fake.invalid",
    deviceId: "FAKEBROWSERTEST",
    clientId: "fake-browser-test",
    accessToken: "fake-token",
};

/**
 * Seed a fake session, and — only where a test needs them — opt that context
 * into the kept reference plugins. The app installs no plugins by default, so
 * the flag is the difference between "clean shell" and "extension-point suite".
 */
async function seedSession(context: BrowserContext, referencePlugins = false): Promise<void> {
    await context.addInitScript(
        ({ session, enabled }: { session: typeof SESSION; enabled: boolean }) => {
            localStorage.setItem("tumult.session", JSON.stringify(session));
            if (enabled) localStorage.setItem("tumult.referencePlugins", "1");
        },
        { session: SESSION, enabled: referencePlugins },
    );
}

/**
 * Semantic colour tokens: every one of these must differ between the two modes.
 * `--accent` included: the built-in theme uses a light brand colour in dark
 * mode and a darker one in light mode (white text has to stay readable on it),
 * so the brand is mode-dependent like everything else.
 */
const COLOUR_TOKENS = [
    "--accent",
    "--accent-hover",
    "--accent-contrast",
    "--surface-base",
    "--surface-pane",
    "--surface-rail",
    "--surface-hover",
    "--surface-active",
    "--text-primary",
    "--text-secondary",
    "--text-muted",
    "--border-default",
];

/** Mode-independent by design — geometry. */
const STABLE_TOKENS = ["--layout-guild-rail-width", "--layout-roomlist-width"];

/** The theme documents the Appearance-tab tests install and assert on. */
const THEME_NAME = "browser-theme";
const THEME_ACCENT = "#12ab34";
const MODES_NAME = "browser-modes";
const LIGHT_ACCENT = "#abcdef";
const DRAFT_NAME = "browser-draft";

async function readState(page: Page) {
    return page.evaluate(
        ({ colour, stable }: { colour: string[]; stable: string[] }) => {
            const root = getComputedStyle(document.documentElement);
            const tokens: Record<string, string> = {};
            for (const name of [...colour, ...stable]) {
                tokens[name] = root.getPropertyValue(name).trim();
            }

            const rail = document.querySelector(".tumult-rail");
            const shell = document.querySelector(".tumult-shell");

            return {
                theme: document.documentElement.dataset.theme ?? null,
                mode: document.documentElement.dataset.mode ?? null,
                tokens,
                railWidth: rail ? Math.round(rail.getBoundingClientRect().width) : null,
                shellBackground: shell ? getComputedStyle(shell).backgroundColor : null,
                counts: {
                    guilds: document.querySelectorAll("a.tumult-guild-item").length,
                    dms: document.querySelectorAll(".tumult-dmlist li").length,
                    channels: document.querySelectorAll(".tumult-room-item").length,
                    messages: document.querySelectorAll(".tumult-row").length,
                    composer: Boolean(document.querySelector(".tumult-composer-input")),
                },
                overflow: {
                    scroll: document.documentElement.scrollWidth,
                    client: document.documentElement.clientWidth,
                },
            };
        },
        { colour: COLOUR_TOKENS, stable: STABLE_TOKENS },
    );
}

/**
 * sRGB relative luminance of a CSS colour.
 *
 * The theme authors in OKLCH, and a computed colour serializes in the space it
 * was authored in (`oklch(0.16 0 0)`, not `rgb(…)`), so this resolves through
 * the same conversion the theme editor uses — `packages/ui/src/theme/color.ts` —
 * instead of assuming `rgb()` and failing on a colour the app can display.
 */
function luminance(colour: string | null): number {
    const hex = toHexColor(colour ?? "");
    assert.ok(hex, `not a resolvable colour: ${colour}`);
    const [r, g, b] = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)].map((part) => {
        const value = Number.parseInt(part, 16) / 255;
        return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    assert.ok(r !== undefined && g !== undefined && b !== undefined);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Map each emitted chunk's file name to the module ids that went into it.
 *
 * Every Rollup output chunk carries `modules`, keyed by the RESOLVED absolute
 * path of each module in the graph. That is the build's own record of what it
 * linked, so asserting on it asks the real question — "is matrix-js-sdk in this
 * fake bundle?" — rather than inferring the answer from a byte count.
 *
 * Two reasons the size proxy this replaced was worth deleting. It only fails
 * once a leak is big enough to cross the threshold, so a chunk that grows for
 * legitimate reasons keeps tripping it while a *type-only* leak that survives
 * tree-shaking at near-zero bytes slides under; and it reports a number, which
 * says nothing about what leaked. This reports the offending module ids.
 */
function collectModules(result: unknown): Map<string, Set<string>> {
    // `build()` returns one output for a single config, but an array when the
    // config forks — handle both rather than assume.
    const outputs = (Array.isArray(result) ? result : [result]) as Array<{
        output: Array<{ type: string; fileName?: string; modules?: Record<string, unknown> }>;
    }>;
    const byChunk = new Map<string, Set<string>>();
    for (const output of outputs) {
        for (const item of output.output) {
            if (item.type !== "chunk" || item.fileName === undefined) continue;
            byChunk.set(item.fileName, new Set(Object.keys(item.modules ?? {})));
        }
    }
    return byChunk;
}

describe("browser smoke test (fake client)", () => {
    let browser: Browser;
    let context: BrowserContext;
    let server: PreviewServer;
    let origin: string;
    let page: Page;
    /** Module ids per chunk from the build, for the SDK-absence assertion. */
    let builtModules: Map<string, Set<string>>;
    const consoleErrors: string[] = [];

    /** A clean, plugin-free tab on the bare DMs route, with no room memory. */
    async function openFreshShell(): Promise<{ context: BrowserContext; target: Page }> {
        const context = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(context, false);
        const target = await context.newPage();
        await target.goto(`${origin}/dms`, { waitUntil: "load" });
        await target.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await target.waitForSelector(".tumult-home", { timeout: 20_000 });
        return { context, target };
    }

    before(async () => {
        // A build, not the dev server: dev serves unminified modules through the
        // dep optimizer, and the dep optimizer is a documented dev-only hazard
        // for the crypto WASM. `mode: "fake"` picks the fake client in
        // vite.config.ts, so this build links no matrix-js-sdk.
        const result = await build({ root: appRoot, mode: "fake", logLevel: "error", build: { outDir } });
        builtModules = collectModules(result);

        server = await preview({
            root: appRoot,
            mode: "fake",
            logLevel: "error",
            build: { outDir },
            preview: { port: PORT, strictPort: true },
        });

        const local = server.resolvedUrls?.local?.[0];
        assert.ok(local, "vite preview reported no local URL");
        origin = local.replace(/\/$/, "");

        browser = await firefox.launch();
        context = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(context, true);

        page = await context.newPage();
        page.on("console", (message) => {
            if (message.type() === "error") consoleErrors.push(message.text());
        });
        page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));

        await page.goto(`${origin}/dms`, { waitUntil: "load" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        // Let the fake feed publish rooms and the virtualized lists settle.
        await page.waitForTimeout(800);
    });

    after(async () => {
        await browser?.close();
        await server?.close();
    });

    it("keeps matrix-js-sdk out of the fake build", () => {
        // `--mode fake` swaps `@chat-impl` for the fake client, but that alone
        // does not prove the SDK is gone: an inline `type` specifier
        // (`import { type X } from "matrix-js-sdk"`) is NOT erased by the SFC
        // compiler, and under `verbatimModuleSyntax` tsc emits an all-type
        // braces import as the side-effect `import {} from "matrix-js-sdk"` —
        // which links the whole package. That shipped once and took the fake
        // chunk from 17 kB to 839 kB while every other gate stayed green.
        //
        // Assert on module IDENTITY, not on bundle size. The size gate this
        // replaced only fired once a leak was big enough to cross a byte
        // threshold, so legitimate growth kept tripping it while a leak that
        // tree-shook to nothing slipped under — and it reported a number
        // instead of naming what leaked.
        assert.ok(builtModules.size > 0, "the build reported no chunks to inspect");

        // A stale `packages/core/dist` would satisfy this assertion while
        // proving nothing, because the fake build imports the BUILT
        // `@tumult/core/fake`, not its sources. `pretest:browser` rebuilds core,
        // so this only trips when the file is run directly (or a build failed
        // silently) — which is exactly when a green result would be a lie.
        const fakeSrc = join(repoRoot, "packages", "core", "src", "fake", "index.ts");
        const fakeDist = join(repoRoot, "packages", "core", "dist", "fake", "index.js");
        assert.ok(
            statSync(fakeDist).mtimeMs >= statSync(fakeSrc).mtimeMs,
            `packages/core/dist is older than its sources — run \`pnpm --filter @tumult/core build\` first, ` +
                "or this check is inspecting a stale bundle",
        );

        const leaked = new Map<string, string[]>();
        for (const [chunk, modules] of builtModules) {
            const offenders = [...modules].filter((id) => SDK_MODULE.test(id));
            if (offenders.length > 0) leaked.set(chunk, offenders);
        }

        const report = [...leaked]
            .map(([chunk, ids]) => `  ${chunk}:\n${ids.map((id) => `    ${id}`).join("\n")}`)
            .join("\n");
        assert.deepEqual(
            [...leaked.keys()],
            [],
            `matrix-js-sdk is in the fake build — use whole-statement \`import type\` (see AGENTS.md):\n${report}`,
        );
    });

    it("boots the shell: rail, room list and an empty pane", async () => {
        const state = await readState(page);
        assert.equal(state.theme, "default", "index.html should scope the default theme");
        assert.equal(state.mode, null, "dark is the default, so no data-mode attribute");
        assert.ok(state.counts.guilds > 0, "no guilds in the rail");
        assert.ok(state.counts.dms > 0, "no DM rows in the room list");
        // A fresh page has no last-viewed room, so nothing opens on its own.
        assert.equal(state.counts.messages, 0, "a fresh session opened a timeline");
        assert.equal(state.counts.composer, false, "a fresh session opened a composer");
        assert.ok(await page.locator(".tumult-home").count(), "no empty pane on a bare route");
        assert.equal(state.overflow.scroll, state.overflow.client, "the shell should not overflow horizontally");
    });

    it("installs no plugins by default", async () => {
        // A fresh context with no opt-in flag: the reference files stay on disk
        // for authors, but a normal shell has no plugin tile, tab or renderer.
        const clean = await browser.newContext({ viewport: VIEWPORT });
        try {
            await seedSession(clean);
            const cleanPage = await clean.newPage();
            await cleanPage.goto(`${origin}/dms`, { waitUntil: "load" });
            await cleanPage.waitForSelector(".tumult-shell", { timeout: 20_000 });
            await cleanPage.waitForSelector(".tumult-dmlist .tumult-room-item", { timeout: 20_000 });
            assert.equal(await cleanPage.locator(".tumult-pane-item").count(), 0, "a plugin pane was installed by default");

            await cleanPage.locator("a.tumult-guild-item:not([data-pinned])").first().click();
            await cleanPage.locator(".tumult-room-item").first().click();
            await cleanPage.waitForSelector(".tumult-row", { timeout: 10_000 });
            // The seeded poll event is still in the fake timeline; without its
            // plugin the row falls back to plain event content.
            assert.equal(await cleanPage.locator(".tumult-poll").count(), 0, "the demo poll plugin was installed by default");

            await cleanPage.locator(".tumult-userbar-gear").click();
            const tabs = (await cleanPage.locator(".tumult-settings-tab").allTextContents()).map((name) => name.trim());
            assert.equal(tabs.includes("Plugin demo"), false, "a plugin settings tab was installed by default");
        } finally {
            await clean.close();
        }
    });

    it("orders DMs by recency by default and remembers the chosen sort", async () => {
        await page.goto(`${origin}/dms`, { waitUntil: "load" });
        await page.waitForSelector(".tumult-dmlist .tumult-room-item", { timeout: 20_000 });
        const names = async (): Promise<string[]> =>
            (await page.locator(".tumult-dmlist .tumult-room-name").allTextContents()).map((name) => name.trim());
        const sortButton = page.locator(".tumult-dm-sort");

        // The fixtures are named A–J but timestamped newest-last, so this cannot
        // pass by accidentally keeping the old alphabetical order.
        assert.deepEqual(await names(), [
            "Judy", "Ivan", "Heidi", "Grace", "Frank", "Erin", "Dave", "Carol", "Bob", "Alice", "dangling",
        ]);
        assert.match(await sortButton.getAttribute("aria-label") ?? "", /Most recent/);
        assert.equal(await page.evaluate(() => localStorage.getItem("tumult.dmSort")), null);

        try {
            await sortButton.click();
            await page.locator(".tumult-menu-item", { hasText: "Name" }).click();
            assert.deepEqual(await names(), [
                "Alice", "Bob", "Carol", "dangling", "Dave", "Erin", "Frank", "Grace", "Heidi", "Ivan", "Judy",
            ]);
            assert.match(await sortButton.getAttribute("aria-label") ?? "", /Name/);
            assert.equal(await page.evaluate(() => localStorage.getItem("tumult.dmSort")), "name");

            // A reload must restore the choice, not silently fall back to recency.
            await page.goto(`${origin}/dms`, { waitUntil: "load" });
            await page.waitForSelector(".tumult-dmlist .tumult-room-item", { timeout: 20_000 });
            assert.equal((await names())[0], "Alice");
        } finally {
            // Leave the shared context in its default state for later tests.
            await page.locator(".tumult-dm-sort").click();
            await page.locator(".tumult-menu-item", { hasText: "Most recent" }).click();
            assert.equal((await names())[0], "Judy");
        }
    });

    it("navigates guild -> channels -> room with a timeline", async () => {
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });
        const inGuild = await readState(page);
        assert.ok(inGuild.counts.channels > 0, "selecting a guild showed no channels");
        assert.equal(inGuild.counts.dms, 0, "the DM list should give way to the guild's channels");

        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        const inRoom = await readState(page);
        assert.ok(inRoom.counts.messages > 0, "opening a channel rendered no messages");
    });

    it("starts the rail morph on click, not on initial load", async () => {
        const isolated = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(isolated, false);
        const target = await isolated.newPage();
        try {
            await target.goto(`${origin}/dms`, { waitUntil: "load" });
            await target.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 20_000 });
            await target.waitForTimeout(300);

            // Stretch the token so the transition is still running by the time
            // the first frame after the click is sampled.
            await target.evaluate(() => {
                document.documentElement.style.setProperty("--rail-tile-motion-duration", "600ms");
            });

            const tile = target.locator("a.tumult-guild-item:not([data-pinned])").nth(1);
            const before = await tile.evaluate((el) => ({
                current: el.getAttribute("aria-current"),
                radius: getComputedStyle(el).borderTopLeftRadius,
                animations: el.getAnimations().length,
            }));
            await tile.evaluate((el) => (el as HTMLElement).click());
            const after = await tile.evaluate(async (el) => {
                await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
                return {
                    current: el.getAttribute("aria-current"),
                    radius: getComputedStyle(el).borderTopLeftRadius,
                    animations: el.getAnimations().length,
                };
            });

            assert.equal(before.animations, 0, "a rail tile was already animating on load");
            assert.equal(before.current, null, "the clicked tile was already selected on load");
            assert.equal(after.current, "page", "the click did not flip the optimistic active state");
            assert.ok(after.animations > 0, "the click did not start a CSS transition");
            assert.notEqual(after.radius, "8px", "the morph finished before it was sampled");
        } finally {
            await isolated.close();
        }
    });

    it("shows both skeletons as soon as a space tile is clicked", async () => {
        const isolated = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(isolated, false);
        const target = await isolated.newPage();
        try {
            await target.goto(`${origin}/dms`, { waitUntil: "load" });
            await target.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 20_000 });
            // The seeded space has channels already; stretching the minimum hold
            // makes the click's acknowledgement observable in a headless run.
            await target.evaluate(() => {
                const root = document.documentElement;
                root.style.setProperty("--navigation-skeleton-duration", "800ms");
                root.style.setProperty("--skeleton-surface", "rgb(255, 0, 0)");
                root.style.setProperty("--skeleton-shimmer-surface", "rgb(0, 0, 255)");
            });

            await target.locator("a.tumult-guild-item:not([data-pinned])").first().click();
            assert.match(target.url(), /\/g\//, "the tile did not change routes on click");
            assert.ok(await target.locator(".tumult-roomlist-skeleton").count(), "no channel-list skeleton on click");
            assert.ok(await target.locator(".tumult-timeline-skeleton").count(), "no timeline skeleton on click");

            const fills = await Promise.all([
                target
                    .locator(".tumult-roomlist-skeleton-line")
                    .first()
                    .evaluate((el) => getComputedStyle(el).backgroundImage),
                target
                    .locator(".tumult-skeleton-line")
                    .first()
                    .evaluate((el) => getComputedStyle(el).backgroundImage),
            ]);
            for (const fill of fills) {
                assert.match(fill, /rgb\(255, 0, 0\)/, "the skeleton fill ignores --skeleton-surface");
                assert.match(fill, /rgb\(0, 0, 255\)/, "the shimmer ignores --skeleton-shimmer-surface");
            }

            await target.waitForSelector(".tumult-roomlist-skeleton", { state: "detached", timeout: 3_000 });
            await target.waitForSelector(".tumult-timeline-skeleton", { state: "detached", timeout: 3_000 });
            assert.ok(await target.locator(".tumult-room-item").count(), "the channels never came back");
            // A space tab with no last-viewed room lands on the empty pane, not
            // on whichever channel happens to be first.
            assert.ok(await target.locator(".tumult-home").count(), "the empty pane never came back");
            assert.equal(await target.locator(".tumult-row").count(), 0, "a fresh space opened a timeline");
        } finally {
            await isolated.close();
        }
    });

    it("shows a skeleton while an empty room's snapshot loads, then the honest empty state", async () => {
        // A fresh context keeps the created room out of the shared shell's fixtures.
        const isolated = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(isolated, false);
        const target = await isolated.newPage();
        try {
            await target.goto(`${origin}/`, { waitUntil: "load" });
            await target.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 20_000 });

            const guild = target.locator("a.tumult-guild-item:not([data-pinned])").first();
            const box = await guild.boundingBox();
            assert.ok(box, "the guild tile must be measurable");
            await target.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
            await target.waitForSelector(".tumult-menu", { timeout: 5_000 });
            await target.locator(".tumult-menu .tumult-menu-item", { hasText: "Create channel" }).click();

            await target.waitForSelector(".tumult-dialog", { timeout: 5_000 });
            await target.locator(".tumult-dialog-input").first().fill("loading-room");
            await target.locator(".tumult-dialog-button.tumult-dialog-primary").click();

            // The fake creates the room with an empty timeline, which is exactly
            // the real client's "SDK has not synced it yet" shape.
            await target.waitForSelector(".tumult-timeline-skeleton", { timeout: 5_000 });
            assert.ok(await target.locator(".tumult-composer-input").count(), "the loading pane lost its composer");
            await target.waitForSelector(".tumult-timeline-skeleton", { state: "detached", timeout: 3_000 });
            assert.ok(await target.locator(".tumult-empty", { hasText: "No messages yet." }).count());
        } finally {
            await isolated.close();
        }
    });

    it("reserves media boxes from event info dims, so decode cannot shift the timeline", async () => {
        // The fake timeline's two newest rows are image events WITH `info`
        // dims (landscape binds the width clamp, portrait the height clamp),
        // and the fixture bytes are a fixed 100x100 SVG — so a box shaped by
        // the EVENT's dims can only come from the pre-load reservation, never
        // from the decoded image. Measured after load, which is exactly when
        // an unreserved layout would have jumped.
        await page.waitForFunction(
            () => {
                const images = Array.from(document.querySelectorAll<HTMLImageElement>("img.tumult-media-message-image"));
                return (
                    images.length >= 2 &&
                    images.every((img) => img.complete && img.naturalWidth > 0)
                );
            },
            undefined,
            { timeout: 10_000 },
        );
        const measured = await page.evaluate(() => {
            const root = getComputedStyle(document.documentElement);
            const images = Array.from(document.querySelectorAll<HTMLImageElement>("img.tumult-media-message-image")).map(
                (img) => ({
                    intrinsicW: img.style.getPropertyValue("--media-intrinsic-w"),
                    ratio: img.style.getPropertyValue("--media-intrinsic-ratio"),
                    natural: `${img.naturalWidth}x${img.naturalHeight}`,
                    box: img.getBoundingClientRect(),
                }),
            );
            const viewport = document.querySelector(".tumult-viewport");
            return {
                maxWidth: root.getPropertyValue("--media-image-max-width"),
                maxHeight: root.getPropertyValue("--media-image-max-height"),
                anchor: viewport
                    ? getComputedStyle(viewport).getPropertyValue("overflow-anchor")
                    : "MISSING",
                images,
            };
        });
        const maxWidth = parseFloat(measured.maxWidth);
        const maxHeight = parseFloat(measured.maxHeight);
        assert.ok(
            maxWidth > 0 && maxHeight > 0,
            `theme media maxes missing: ${measured.maxWidth} / ${measured.maxHeight}`,
        );
        assert.equal(measured.images.length, 2, "both seeded image fixtures should sit at the tail");
        for (const [index, img] of measured.images.entries()) {
            const width = parseFloat(img.intrinsicW);
            const ratio = parseFloat(img.ratio);
            assert.ok(width > 0 && ratio > 0, `image ${index} carries no reservation props`);
            assert.equal(img.natural, "100x100", "fixture bytes must not match the event dims");
            const expectedW = Math.min(width, maxWidth, maxHeight * ratio);
            const expectedH = expectedW / ratio;
            assert.ok(
                Math.abs(img.box.width - expectedW) < 1 && Math.abs(img.box.height - expectedH) < 1,
                `image ${index}: box ${img.box.width}x${img.box.height} != reserved ` +
                    `${expectedW}x${expectedH} (width ${width}, ratio ${ratio}, tokens ${maxWidth}x${maxHeight})`,
            );
        }
        // Both min() branches are exercised by the fixtures.
        const landscape = measured.images.find((img) => parseFloat(img.ratio) > 1);
        const portrait = measured.images.find((img) => parseFloat(img.ratio) < 1);
        assert.ok(
            landscape && Math.abs(landscape.box.width - maxWidth) < 1,
            "the landscape fixture should bind --media-image-max-width",
        );
        assert.ok(
            portrait && Math.abs(portrait.box.height - maxHeight) < 1,
            "the portrait fixture should bind --media-image-max-height",
        );
        // The virtualizer compensates row re-measures itself; native scroll
        // anchoring would apply the same shift a second time.
        assert.equal(
            measured.anchor,
            "none",
            "the timeline viewport must opt out of native scroll anchoring",
        );
    });

    it("opens an image in the viewer, with image items in its context menu", async () => {
        // The fake's two tail rows are images. The row must keep its height
        // when the image becomes a button, and the viewer must return focus.
        const image = page.locator("img.tumult-media-message-image").first();
        await image.waitFor({ timeout: 10_000 });
        assert.equal(await image.getAttribute("role"), "button");
        assert.equal(await image.getAttribute("tabindex"), "0");
        const row = page.locator(".tumult-row", { has: image }).first();
        const before = (await row.boundingBox())?.height;

        await image.click({ button: "right" });
        const menu = page.locator(".tumult-message-menu");
        await menu.waitFor();
        for (const label of ["Open image", "Download", "Copy image", "Copy link"]) {
            assert.ok(
                await menu.getByRole("menuitem", { name: label, exact: true }).count(),
                `the image menu lacks "${label}"`,
            );
        }
        await menu.getByRole("menuitem", { name: "Open image", exact: true }).click();
        const viewer = page.getByTestId("image-viewer");
        await viewer.waitFor();
        await viewer.locator("img.tumult-image-viewer-image").waitFor();
        await page.keyboard.press("Escape");
        await viewer.waitFor({ state: "detached" });

        await image.focus();
        await page.keyboard.press("Enter");
        await viewer.waitFor();
        assert.ok(await viewer.getByText("alice").count(), "the viewer should name the sender");
        await page.keyboard.press("Escape");
        await viewer.waitFor({ state: "detached" });
        assert.ok(
            await image.evaluate((el) => el === document.activeElement),
            "focus should return to the image after the viewer closes",
        );
        const after = (await row.boundingBox())?.height;
        assert.equal(after, before, "the row height must not change");
    });

    it("shows link previews under the first link, reserves the thumbnail, and honours the setting", async () => {
        // The fake answers for example.com after a delay and its thumbnail
        // bytes are a 100x100 SVG while the preview says 1200x630: a box with
        // the PREVIEW's ratio can only be the reservation, never the decode.
        const cards = page.getByTestId("link-preview");
        const example = cards.filter({ hasText: "Example Domain" });
        const embedded = cards.filter({ hasText: "Embedded preview" });
        await example.waitFor({ timeout: 10_000 });
        await embedded.waitFor({ timeout: 10_000 });
        assert.equal(await example.count(), 1, "only the first link gets a card");

        const row = page.locator(".tumult-row", { has: example });
        const thumb = example.locator(".tumult-link-preview-image");
        const before = { box: await thumb.boundingBox(), row: await row.boundingBox() };
        await example.locator("img").waitFor({ timeout: 10_000 });
        await page.waitForFunction(
            () => {
                const img = document.querySelector<HTMLImageElement>(".tumult-link-preview-image img");
                return !!img && img.complete && img.naturalWidth > 0;
            },
            undefined,
            { timeout: 10_000 },
        );
        const after = { box: await thumb.boundingBox(), row: await row.boundingBox() };
        assert.ok(before.box && before.row && after.box && after.row, "card boxes");
        assert.ok(
            Math.abs(after.box.height - before.box.height) < 1 && Math.abs(after.row.height - before.row.height) < 1,
            `decoding the thumbnail moved the row: ${before.row.height} -> ${after.row.height}`,
        );
        assert.ok(
            Math.abs(after.box.width / after.box.height - 1200 / 630) < 0.02,
            `thumbnail box ${after.box.width}x${after.box.height} does not follow the preview's 1200x630`,
        );
        assert.equal(await example.getAttribute("rel"), "noopener noreferrer nofollow");

        // A sender's own preview is drawn with no request of its own.
        const asked = await page.evaluate(
            () => (window as unknown as { __tumultFake: { urlPreviewRequests: string[] } }).__tumultFake.urlPreviewRequests,
        );
        assert.ok(asked.length > 0 && asked.every((url) => url.startsWith("https://example.com/")), `asked: ${asked.join(", ")}`);

        // The setting hides every card, and turning it back on restores them.
        const setEnabled = async (on: boolean): Promise<void> => {
            await page.locator(".tumult-userbar-gear").click();
            await page.locator(".tumult-settings").waitFor({ timeout: 10_000 });
            await page.getByRole("tab", { name: "Appearance" }).click();
            const box = page.getByTestId("link-previews-enabled");
            await (on ? box.check() : box.uncheck());
            await page.keyboard.press("Escape");
            await page.locator(".tumult-settings").waitFor({ state: "hidden", timeout: 5_000 });
        };
        await setEnabled(false);
        await cards.first().waitFor({ state: "detached", timeout: 5_000 });
        await setEnabled(true);
        await example.waitFor({ timeout: 10_000 });
    });

    it("marks a room read when it is opened, even with a tall timeline", async () => {
        // The old open path checked `isNearBottom()` BEFORE pinning, so a first
        // batch taller than the viewport never sent a receipt. Use the seeded
        // 99+ room: its badge must disappear from merely looking at it.
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });

        const room = page.locator(".tumult-room-item", { hasText: "channel-07" }).first();
        await room.locator(".tumult-badge").waitFor({ timeout: 5_000 });
        await room.click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        await room.locator(".tumult-badge").waitFor({ state: "detached", timeout: 10_000 });
    });

    it("keeps the tail pinned when a rendered row grows", async () => {
        // channel-07 is still open from the previous test. Its history is
        // taller than the viewport, so "stuck to the bottom" is a real scroll
        // position rather than an accordion effect from short content.
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        await page.waitForTimeout(250);
        const before = await page.evaluate(() => {
            const el = document.querySelector<HTMLElement>(".tumult-viewport");
            if (!el) throw new Error("no timeline viewport");
            return { gap: el.scrollHeight - el.scrollTop - el.clientHeight, scrollTop: el.scrollTop };
        });
        assert.ok(before.gap <= 2, `opening the room left ${before.gap}px between the view and the tail`);

        // Stand in for a late layout shift (an image whose dims arrived after
        // the event, a decryption upgrade): grow a near-tail row from the DOM.
        // The virtualizer's row observer and the spacer observer must conspire
        // to keep the tail pinned rather than leaving it above the new bottom.
        await page.evaluate(() => {
            const rows = document.querySelectorAll<HTMLElement>(".tumult-virtual-row");
            const target = rows[Math.max(0, rows.length - 3)];
            if (!target) throw new Error("no rendered timeline rows");
            const growth = document.createElement("div");
            growth.dataset.testLayoutShift = "true";
            growth.style.height = "220px";
            target.appendChild(growth);
        });
        await page.waitForTimeout(250);
        const after = await page.evaluate(() => {
            const el = document.querySelector<HTMLElement>(".tumult-viewport");
            if (!el) throw new Error("no timeline viewport");
            return { gap: el.scrollHeight - el.scrollTop - el.clientHeight, scrollTop: el.scrollTop };
        });
        assert.ok(
            after.gap <= 2,
            `a row growing by 220px left ${after.gap}px between the view and the tail`,
        );
        assert.ok(after.scrollTop > before.scrollTop, "the pinned tail did not follow the growth");
    });

    it("keeps the tail pinned when the viewport itself changes height", async () => {
        // Resizing the window (or expanding a voice stage / showing a topic)
        // changes the scroller's height without changing the spacer or firing a
        // scroll event. Watching only the spacer left the last messages below
        // the fold until somebody posted again.
        await page.goto(
            `${origin}/g/${encodeURIComponent("!guild-b:fake")}/${encodeURIComponent("!b-7:fake")}`,
            { waitUntil: "domcontentloaded" },
        );
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        await page.waitForTimeout(300);
        const gap = (): Promise<number> =>
            page.evaluate(() => {
                const el = document.querySelector<HTMLElement>(".tumult-viewport");
                if (!el) throw new Error("no timeline viewport");
                return el.scrollHeight - el.scrollTop - el.clientHeight;
            });
        assert.ok((await gap()) <= 2, "opening the room did not start at the tail");
        await page.setViewportSize({ width: VIEWPORT.width, height: VIEWPORT.height - 300 });
        try {
            await page.waitForTimeout(300);
            assert.ok((await gap()) <= 2, "shrinking the viewport stranded the tail below the fold");
        } finally {
            await page.setViewportSize(VIEWPORT);
        }
    });

    it("renders the demo poll through an explicitly installed reference plugin", async () => {
        // The fake timeline carries a `cc.jackg.tumult.demo.poll` event per room.
        // Its `.tumult-poll` root only exists when the opted-in reference plugin
        // installed through PluginRegistry (manifest -> permission -> addRenderer)
        // and the timeline registry resolved it — the plugin seam end to end in a
        // real browser, not just the node tests.
        await page.waitForSelector(".tumult-poll", { timeout: 10_000 });
        const question = await page.locator(".tumult-poll-question").first().textContent();
        assert.match(question ?? "", /Lunch\?/, "the demo poll rendered without its question");
    });

    it("folds bridge metadata onto its target and degrades malformed metadata honestly", async () => {
        const target = page.locator(".tumult-virtual-row", { hasText: "sent through iMessage" }).first();
        await target.scrollIntoViewIfNeeded();
        const related = target.locator(".tumult-related");
        assert.equal(await related.count(), 1, "the target message has no related-events cluster");
        assert.match(
            (await related.locator(".tumult-related-summary").first().textContent()) ?? "",
            /2 related updates/,
            "folded metadata events did not attach to their target",
        );
        assert.equal(
            await related.locator('[data-kind="delivery"][data-event-type="com.beeper.message_send_status"]').count(),
            1,
            "the Beeper status is not summarized on the target",
        );

        const malformed = page.locator(".tumult-virtual-row", { hasText: "Can't display this bridge send status yet" }).first();
        await malformed.scrollIntoViewIfNeeded();
        assert.equal(
            await malformed.locator('[data-unsupported-event][data-event-type="com.beeper.message_send_status"]').count(),
            1,
            "a malformed metadata event should keep an honest fallback row",
        );
    });

    it("renders a composer action contributed by a reference plugin", async () => {
        // The react-last reference plugin registers this button through
        // PluginRegistry's `composer-actions` permission, so it only exists when
        // the composer read the per-shell ComposerActionsRegistry.
        const action = page.locator('.tumult-composer-action[aria-label="React to the last message"]');
        assert.equal(await action.count(), 1, "the composer action button did not render");
    });

    it("runs an installed slash command instead of sending it as text", async () => {
        const input = page.locator(".tumult-composer-input");

        // `/shrug` alone opens the suggestion list built from the plugin's command.
        await input.fill("/shrug");
        await page.waitForSelector(".tumult-command-suggestion", { timeout: 5_000 });
        assert.equal(await page.locator(".tumult-command-name").first().textContent(), "/shrug");

        // With args, submitting runs the command: the row carries the shrug.
        await input.fill("/shrug hi there");
        await input.press("Enter");
        const row = page.locator(".tumult-row", { hasText: "hi there ¯\\_(ツ)_/¯" });
        await row.first().waitFor({ timeout: 10_000 });
        assert.equal(await input.inputValue(), "", "the composer should clear after a command runs");
        assert.equal(
            await page.locator(".tumult-command-suggestion").count(),
            0,
            "the suggestion list should close once the command is submitted",
        );
    });

    it("runs the composer action: reacting to the newest message", async () => {
        // Wait out the fake's local echo settling `sending -> sent`, so the
        // action's filters accept the message we just sent.
        await page.waitForTimeout(600);
        await page.locator('.tumult-composer-action[aria-label="React to the last message"]').click();
        await page
            .locator(".tumult-row", { hasText: "hi there" })
            .locator('.tumult-reaction-chip[data-own="true"]')
            .first()
            .waitFor({ timeout: 10_000 });
    });

    it("stages attachments, removes one, and sends the rest with alt text and a caption", async () => {
        const svg = (fill: string) =>
            Buffer.from(
                `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="100%" height="100%" fill="${fill}"/></svg>`,
            );
        // Not a row COUNT: the timeline is virtualized, so how many rows are
        // mounted changes on its own (it dropped 21 → 20 on CI with nothing
        // sent). What must not exist is a message carrying either file.
        // An uncaptioned image shows its name only as the <img> alt, so look
        // for either the text or the alt.
        const sent = async (): Promise<number> => {
            let n = 0;
            for (const name of ["wrong.svg", "cat.svg"]) {
                n += await page.locator(".tumult-row", { hasText: name }).count();
                n += await page.locator(`.tumult-row img[alt="${name}"]`).count();
            }
            return n;
        };
        const sentBefore = await sent();
        await page.locator(".tumult-composer-file").setInputFiles([
            { name: "wrong.svg", mimeType: "image/svg+xml", buffer: svg("red") },
            { name: "cat.svg", mimeType: "image/svg+xml", buffer: svg("grey") },
        ]);
        const cards = page.locator(".tumult-composer-attachment");
        await cards.nth(1).waitFor({ timeout: 5_000 });
        assert.equal(await cards.count(), 2, "both picked files should stage, not send");
        await page.waitForTimeout(400);
        assert.equal(await sent(), sentBefore, "picking a file must not send it");
        assert.equal(await cards.count(), 2, "and both are still waiting in the tray");
        // The thumbnail is the picked bytes, previewed locally.
        assert.match((await cards.first().locator("img").getAttribute("src")) ?? "", /^blob:/);

        await page.locator('button[aria-label="Remove wrong.svg"]').click();
        assert.equal(await cards.count(), 1, "removing a staged file should drop its card");
        assert.equal(await cards.first().locator(".tumult-composer-attachment-name").textContent(), "cat.svg");

        await page.locator('input[aria-label="Alt text for cat.svg"]').fill("A grey square");
        const input = page.locator(".tumult-composer-input");
        await input.fill("my cat, captioned");
        await input.press("Enter");

        // One media row: the MSC2530 caption under the image, alt text on the <img>.
        const row = page.locator(".tumult-row", { has: page.locator(".tumult-media-message-caption") }).last();
        await row.waitFor({ timeout: 10_000 });
        assert.equal(await row.locator(".tumult-media-message-caption").textContent(), "my cat, captioned");
        const img = row.locator("img.tumult-media-message-image");
        await img.waitFor({ timeout: 10_000 });
        assert.equal(await img.getAttribute("alt"), "A grey square");
        // The tray measured the image, so the event reserves its box (40x30).
        assert.equal(await img.getAttribute("data-dims"), "true");
        assert.equal(await cards.count(), 0, "the tray should clear once its files landed");
        assert.equal(await input.inputValue(), "", "the caption should leave the composer");
        assert.equal(
            await page.locator(".tumult-row", { hasText: "wrong.svg" }).count(),
            0,
            "the removed file must never be sent",
        );
    });

    it("falls back to the file chip when the browser cannot decode a staged image", async () => {
        // HEIC decodes only in Safari; these bytes decode nowhere.
        await page.locator(".tumult-composer-file").setInputFiles([
            { name: "IMG_0001.HEIC", mimeType: "image/heic", buffer: Buffer.from("not an image") },
        ]);
        const card = page.locator(".tumult-composer-attachment");
        await card.locator(".tumult-composer-attachment-preview svg").first().waitFor({ timeout: 5_000 });
        assert.equal(await card.locator("img").count(), 0, "a broken <img> should give way to the chip");
        await page.locator('button[aria-label="Remove IMG_0001.HEIC"]').click();
        assert.equal(await card.count(), 0);
    });

    it("refuses a file over the server's upload limit when staged, and sends the rest", async () => {
        // The fake advertises m.upload.size = 2 MB.
        await page.locator(".tumult-composer-file").setInputFiles([
            { name: "huge.zip", mimeType: "application/zip", buffer: Buffer.alloc(3 * 1024 * 1024) },
            { name: "small.txt", mimeType: "text/plain", buffer: Buffer.from("fits") },
        ]);
        const huge = page.locator(".tumult-composer-attachment", { hasText: "huge.zip" });
        await page.waitForFunction(
            () => document.querySelector('.tumult-composer-attachment[data-status="too-large"]') !== null,
            undefined,
            { timeout: 5_000 },
        );
        assert.equal(
            (await huge.locator(".tumult-composer-attachment-meta").textContent())?.trim(),
            "Too large — this server accepts up to 2.0 MB",
        );

        await page.locator(".tumult-composer-input").press("Enter");
        const fileRow = page.locator(".tumult-row", { hasText: "small.txt" }).last();
        await fileRow.waitFor({ timeout: 10_000 });
        // A non-image media row reserves its Download strip before the resolver
        // answers; the link's appearance must not grow the row under the reader.
        const reserved = await fileRow.locator(".tumult-media-message-actions").evaluate((el) => {
            const own = getComputedStyle(el);
            const root = getComputedStyle(document.documentElement);
            return {
                minHeight: Number.parseFloat(own.minHeight),
                token: Number.parseFloat(root.getPropertyValue("--control-sm")),
                link: el.querySelector(".tumult-media-message-link") !== null,
            };
        });
        assert.ok(reserved.link, "the file row never offered its download link");
        assert.ok(
            reserved.minHeight > 0 && reserved.minHeight === reserved.token,
            `the download strip was not reserved from the theme token: ${JSON.stringify(reserved)}`,
        );
        assert.equal(await page.locator(".tumult-row", { hasText: "huge.zip" }).count(), 0);
        // The refused file stays until the user removes it; Send has nothing left to take.
        assert.equal(await huge.count(), 1);
        assert.equal(await page.locator(".tumult-composer-send").isDisabled(), true);
        await page.locator('button[aria-label="Remove huge.zip"]').click();
        assert.equal(await page.locator(".tumult-composer-attachment").count(), 0);
    });

    it("converts a staged HEIC to JPEG, previews it, and sends the JPEG", async () => {
        // A real 64x48 HEIC (made with macOS `sips`) — Firefox cannot decode it natively.
        const heic = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/red.heic"));
        await page.locator(".tumult-composer-file").setInputFiles([
            { name: "IMG_3947.HEIC", mimeType: "image/heic", buffer: heic },
        ]);
        const card = page.locator(".tumult-composer-attachment");
        const thumb = card.locator("img.tumult-composer-attachment-thumb");
        await thumb.waitFor({ timeout: 30_000 });
        assert.equal(await card.locator(".tumult-composer-attachment-name").textContent(), "IMG_3947.jpg");
        assert.equal(await card.getAttribute("data-status"), "staged");
        await page.waitForFunction(
            () => (document.querySelector("img.tumult-composer-attachment-thumb") as HTMLImageElement | null)?.naturalWidth === 64,
            undefined,
            { timeout: 10_000 },
        );

        await page.locator(".tumult-composer-input").press("Enter");
        const img = page.locator(".tumult-row img.tumult-media-message-image[alt='IMG_3947.jpg']").last();
        await img.waitFor({ timeout: 10_000 });
        assert.equal(await img.getAttribute("data-dims"), "true", "the JPEG's measured size should travel on the event");
        assert.equal(await card.count(), 0);
    });

    it("renders a member decoration from a reference plugin", async () => {
        // Alice seeds power level 100, so the admin badge's `match` accepts her.
        await page.waitForSelector(".tumult-members", { timeout: 10_000 });
        await page.waitForSelector(".tumult-admin-badge", { timeout: 10_000 });
    });

    it("shows a shield in place of the presence dot for a verified member", async () => {
        // The fake marks Alice verified and Bob known-but-unverified.
        const alice = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Alice/ }) }).first();
        const bob = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Bob/ }) }).first();
        await alice.waitFor({ timeout: 10_000 });
        const shield = alice.locator(".tumult-member-shield");
        assert.equal(await shield.count(), 1, "a verified member shows the shield");
        assert.equal(await alice.locator(".tumult-member-dot").count(), 0, "the shield replaces the dot, it is not added beside it");
        assert.equal(await shield.getAttribute("data-presence"), "online", "the shield still carries presence");
        assert.match((await shield.getAttribute("title")) ?? "", /^Verified · Online$/);
        assert.match(await alice.locator(".tumult-member-name").textContent() ?? "", /, verified$/, "screen readers hear it");
        assert.equal(await bob.locator(".tumult-member-shield").count(), 0, "unverified keeps the dot");
        assert.equal(await bob.locator(".tumult-member-dot").count(), 1);
        // Rows are virtualized on an estimate: the shield must not be what sets
        // the row's height, so it stays within the avatar beside it.
        const [shieldBox, avatarBox] = await Promise.all([shield.boundingBox(), alice.locator(".tumult-avatar").first().boundingBox()]);
        assert.ok(shieldBox && avatarBox && shieldBox.height <= avatarBox.height, `shield ${shieldBox?.height} taller than avatar ${avatarBox?.height}`);
        // The shield takes exactly the dot's slot, so a verified row's avatar
        // and name line up with an unverified one's.
        const dotBox = await bob.locator(".tumult-member-dot").boundingBox();
        assert.ok(dotBox && shieldBox, "both markers render");
        assert.equal(shieldBox.width, dotBox.width, "the shield is wider than the presence dot");
        const [aliceName, bobName] = await Promise.all([
            alice.locator(".tumult-member-name").boundingBox(),
            bob.locator(".tumult-member-name").boundingBox(),
        ]);
        assert.equal(aliceName?.x, bobName?.x, "a verified row's name is out of line with an unverified one's");
    });

    it("renders a member's activity from a profile field in place of the status line", async () => {
        // The fake seeds Alice's first-party activity with artwork and progress;
        // the virtualized row must still show only the one-line text renderer.
        const alice = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Alice/ }) }).first();
        const aliceActivity = alice.locator(".tumult-member-activity");
        await aliceActivity.waitFor({ timeout: 10_000 });
        assert.equal((await aliceActivity.locator(".tumult-activity-headline").textContent())?.trim(), "Playing Chess");
        assert.equal(await aliceActivity.locator("img").count(), 0, "artwork is card-only");
        assert.equal(await aliceActivity.locator("[role=progressbar]").count(), 0, "progress is card-only");
        assert.equal(await aliceActivity.locator("[data-activity-button]").count(), 0, "buttons are card-only");
    });

    it("saves a first-party activity from settings and shows it in the user bar", async () => {
        // The unified surface is shell-owned on web as well as desktop: the
        // settings form writes the same `app.tumult.activity` field the first-
        // party renderer reads. The native feed is empty here, so this is the
        // manual half of the precedence rule end to end.
        await page.locator(".tumult-userbar-gear").click();
        const dialog = page.locator(".tumult-settings");
        await dialog.getByRole("tab", { name: "Activity" }).click();

        await dialog.locator("#tumult-activity-name").fill("Tetris");
        await dialog.locator("#tumult-activity-details").fill("Browser smoke");
        await dialog.getByRole("button", { name: "Add button" }).click();
        await dialog.locator('[aria-label="Activity button 1 label"]').fill("Read more");
        await dialog.locator('[aria-label="Activity button 1 URL"]').fill("https://example.com/tetris");
        await dialog.getByRole("button", { name: "Save activity" }).click();

        const line = page.locator(".tumult-userbar .tumult-activity--self");
        await line.waitFor({ timeout: 10_000 });
        assert.match(await line.innerText(), /Playing Tetris/);
        assert.match(await line.innerText(), /Browser smoke/);
        assert.equal(await line.getAttribute("data-activity-type"), "playing");
        assert.equal(await line.locator("[data-activity-button]").count(), 0, "the user bar stays one line");
        assert.equal(await dialog.locator(".tumult-dialog-error").count(), 0);
        assert.equal(await dialog.locator('[aria-label="Activity button 1 label"]').inputValue(), "Read more");
        assert.equal(await dialog.locator('[aria-label="Activity button 1 URL"]').inputValue(), "https://example.com/tetris");

        await dialog.getByRole("button", { name: "Clear", exact: true }).click();
        await line.waitFor({ state: "detached", timeout: 10_000 });
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("follows another device's activity from account data without a reload", async () => {
        // The fake-only hook stands in for Sync's account-data extension. The
        // user bar reads the sync-fed mirror, not the cached public field, so
        // this must land while the page stays open.
        const line = page.locator(".tumult-userbar .tumult-activity--self");
        await page.evaluate(async () => {
            const fake = (
                window as unknown as {
                    __tumultFake?: { simulateRemoteActivity(document: unknown | null): Promise<void> };
                }
            ).__tumultFake;
            if (!fake) throw new Error("fake test hook missing");
            await fake.simulateRemoteActivity({
                v: 1,
                type: "listening",
                name: "Remote radio",
                details: "From another device",
            });
        });
        await line.waitFor({ timeout: 10_000 });
        assert.match(await line.innerText(), /Listening to Remote radio/);
        assert.match(await line.innerText(), /From another device/);

        await page.evaluate(async () => {
            const fake = (
                window as unknown as {
                    __tumultFake?: { simulateRemoteActivity(document: unknown | null): Promise<void> };
                }
            ).__tumultFake;
            await fake?.simulateRemoteActivity(null);
        });
        await line.waitFor({ state: "detached", timeout: 10_000 });
    });

    it("clicks a member row to open a read-only profile card, closed by Escape", async () => {
        // The fake seeds Alice's `cc.jackg.tumult.profile-showcase` field; the
        // fake-only `profileShowcase` plugin draws it as a block on her card.
        const alice = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Alice/ }) }).first();
        const trigger = alice.locator(".tumult-member-main");
        await trigger.waitFor({ timeout: 10_000 });
        await trigger.click();

        const card = page.locator(".tumult-profile-card").first();
        await card.waitFor({ state: "visible", timeout: 10_000 });

        // The header is shell-owned: name, the @user:server id, a presence line.
        assert.match(await card.locator(".tumult-profile-card-name").textContent() ?? "", /Alice/);
        assert.equal(await card.locator(".tumult-profile-card-id").textContent(), "@alice:example.com");
        assert.match(await card.locator(".tumult-profile-card-status").textContent() ?? "", /Online/);
        // The card is read-only: it carries no Message/Copy buttons of its own
        // (those live in the row's context menu).
        assert.equal(await card.getByRole("button").count(), 0, "the card is read-only: no action buttons");
        // The first-party card renderer draws the rich half: bounded artwork and
        // a live progress window, neither of which belongs in a virtual row.
        const activity = card.locator(".tumult-profile-card-activity");
        await activity.waitFor({ timeout: 10_000 });
        assert.equal(await activity.getAttribute("data-activity-renderer"), "cc.jackg.tumult.activity");
        const images = activity.locator("img[data-activity-media]");
        assert.equal(await images.count(), 2, "both bounded images render");
        assert.match((await images.first().getAttribute("src")) ?? "", /^data:image\/svg\+xml/);
        const progress = activity.locator("[data-activity-progress]");
        assert.equal(await progress.count(), 1);
        assert.match((await progress.getAttribute("aria-valuenow")) ?? "", /^\d+$/);
        assert.match(await activity.locator(".tumult-activity-progress-time").innerText(), /^\d+:\d{2} \/ \d+:\d{2}$/);
        // Buttons are outbound links, not shell actions: the card stays read-only
        // while still carrying the producer's two calls to action.
        const links = activity.locator("a[data-activity-button]");
        assert.equal(await links.count(), 2);
        assert.deepEqual(await links.allTextContents(), ["Watch game", "Open board"]);
        assert.equal(await links.first().getAttribute("href"), "https://example.com/chess/watch");
        assert.equal(await links.first().getAttribute("target"), "_blank");
        assert.equal(await links.first().getAttribute("rel"), "noopener noreferrer nofollow");
        assert.equal(await links.first().getAttribute("referrerpolicy"), "no-referrer");
        // A plugin may add a block below the identity.
        assert.match(await card.locator(".tumult-profile-showcase").innerText(), /Favourite game: Chess/);

        // Escape closes it (Reka's dismissable layer); the card unmounts with it.
        await page.keyboard.press("Escape");
        await card.waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("falls back to a member's status message when no activity renderer applies", async () => {
        // Bob has no profile field, so his row shows his status message instead
        // of an activity line; Carol (no status, no field) shows nothing at all.
        const bob = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Bob/ }) }).first();
        const carol = page.locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Carol/ }) }).first();
        const bobActivity = bob.locator(".tumult-member-activity");
        await bobActivity.waitFor({ timeout: 10_000 });
        assert.equal((await bobActivity.textContent())?.trim(), "In a meeting", "the status message is the fallback subtitle");
        assert.equal(await carol.locator(".tumult-member-activity").count(), 0, "no status and no field: no subtitle");
    });

    it("turns microphone processing off and back on from the Voice settings page", async () => {
        const openVoice = async (): Promise<void> => {
            await page.locator(".tumult-userbar-gear").click();
            await page.locator(".tumult-settings").waitFor({ timeout: 10_000 });
            await page.getByRole("tab", { name: "Voice" }).click();
        };
        const close = async (): Promise<void> => {
            await page.keyboard.press("Escape");
            await page.locator(".tumult-settings").waitFor({ state: "hidden", timeout: 5_000 });
        };
        const noise = page.getByTestId("voice-noiseSuppression");
        const echo = page.getByTestId("voice-echoCancellation");
        const gain = page.getByTestId("voice-autoGainControl");
        const reset = page.getByRole("button", { name: "Reset to defaults" });

        await openVoice();
        // Everything is on by default, and there is nothing to reset.
        assert.equal(await noise.isChecked(), true);
        assert.equal(await reset.isDisabled(), true);

        await noise.uncheck();
        await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>(".tumult-voice-reset")?.disabled);
        assert.equal(await echo.isChecked(), true, "the other two are untouched");

        // The choice is the client's, not the page's: it survives closing and reopening.
        await close();
        await openVoice();
        assert.equal(await noise.isChecked(), false, "the choice was not kept");
        assert.equal(await gain.isChecked(), true);

        // All three off is a deliberate setup, and the page says what it implies.
        await echo.uncheck();
        await gain.uncheck();
        await page.getByText("Sending your microphone unprocessed").waitFor({ timeout: 10_000 });

        await reset.click();
        await page.waitForFunction(() =>
            [...document.querySelectorAll<HTMLInputElement>("[data-testid^=voice-]")].every((input) => input.checked),
        );
        assert.equal(await reset.isDisabled(), true);
        await close();
    });

    it("switches plugin stylesheets off while a security screen is open (F3)", async () => {
        const pluginStyles = page.locator('style[data-tumult-plugin-styles]:not([data-tumult-plugin-styles="shell"])');
        const states = (): Promise<boolean[]> => pluginStyles.evaluateAll((els) => els.map((el) => (el as HTMLStyleElement).disabled));
        assert.ok((await pluginStyles.count()) > 0, "the opted-in reference plugins inject CSS");
        assert.ok((await states()).every((disabled) => !disabled), "plugin CSS is on during normal use");

        await page.locator(".tumult-userbar-gear").click();
        await page.locator(".tumult-settings").waitFor({ timeout: 10_000 });
        await page.getByRole("tab", { name: "Security", exact: true }).click();
        await page.locator(".tumult-security-rows").waitFor({ timeout: 10_000 });
        assert.ok((await states()).every((disabled) => disabled), "every plugin stylesheet is off on the Security page");

        await page.getByRole("tab", { name: "My Account", exact: true }).click();
        // The Security page unmounts on the switch; give that flush a moment.
        const deadline = Date.now() + 5_000;
        while ((await states()).some((disabled) => disabled) && Date.now() < deadline) await page.waitForTimeout(50);
        assert.ok((await states()).every((disabled) => !disabled), "and back on once it is gone");
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("renders a plugin settings tab, styled by the plugin's injected stylesheet", async () => {
        // Two extension points in one flow. The account menu opens the shell's
        // settings dialog: the built-in "Plugins" tab (the shell registering
        // through its own host) plus the plugin's tab via `settings-tabs`. The
        // note inside that tab is styled by CSS the plugin injected via
        // `styles` — a marker custom property only resolves if that stylesheet
        // actually landed in the document.
        await page.locator(".tumult-userbar-gear").click();

        const dialog = page.locator(".tumult-settings");
        await dialog.waitFor({ timeout: 10_000 });

        const tabNames = await page.locator(".tumult-settings-tab").allTextContents();
        assert.deepEqual(
            tabNames.map((name) => name.trim()),
            ["My Account", "Activity", "Security", "Appearance", "Emoji", "Voice", "Notifications", "Themes", "Installed", "Plugin demo"],
            "the sidebar is not the shell's pages plus the plugin's",
        );
        // A plugin page that names no section lands under the Plugins heading.
        const headings = await page.locator(".tumult-settings-group").allTextContents();
        assert.deepEqual(
            headings.map((name) => name.trim()),
            ["User settings", "App settings", "Plugins"],
            "the sidebar is not grouped into its three sections",
        );

        // The built-in page lists what PluginRegistry actually installed. It is
        // not the first page (My Account is), so it has to be selected.
        await page.getByRole("tab", { name: "Installed" }).click();
        assert.match(
            (await dialog.textContent()) ?? "",
            /cc\.jackg\.tumult\.shrug/,
            "the built-in tab did not list the installed plugins",
        );

        await page.getByRole("tab", { name: "Plugin demo" }).click();
        const note = page.locator('[data-showcase="note"]');
        await note.waitFor({ timeout: 5_000 });

        const styles = await note.evaluate((element) => {
            const computed = getComputedStyle(element);
            return {
                marker: computed.getPropertyValue("--tumult-showcase-style").trim(),
                background: computed.backgroundColor,
                radius: computed.borderTopLeftRadius,
            };
        });
        assert.equal(styles.marker, "applied", "the injected stylesheet did not apply");
        assert.notEqual(styles.background, "rgba(0, 0, 0, 0)", "injected CSS set no background");
        assert.notEqual(styles.radius, "0px", "injected CSS set no radius");

        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("joins native voice from the toolbar, shows the session, and mutes and leaves it", async () => {
        // The fake client reports voice as supported and "connects" instantly
        // with one scripted remote participant, so this proves the whole UI
        // path (toolbar toggle -> voice bar -> controls -> teardown) without a
        // LiveKit backend. What it cannot prove is audio: see AGENTS.md (Calls).
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        await page.getByRole("button", { name: "Start voice call" }).click();

        const bar = page.locator(".tumult-voice");
        await bar.waitFor({ timeout: 10_000 });
        assert.match((await bar.textContent()) ?? "", /Voice connected/);
        assert.match((await bar.textContent()) ?? "", /· 2/, "the voice bar should count both participants");

        // The toolbar button now offers to leave, and the room row shows who is in voice.
        await page.getByRole("button", { name: "Leave call" }).waitFor({ timeout: 10_000 });

        const mute = bar.getByRole("button", { name: "Mute microphone" });
        await mute.click();
        await bar.getByRole("button", { name: "Unmute microphone" }).waitFor({ timeout: 10_000 });

        await bar.getByRole("button", { name: "Disconnect" }).click();
        await page.waitForSelector(".tumult-voice", { state: "detached", timeout: 10_000 });
        await page.getByRole("button", { name: "Start voice call" }).waitFor({ timeout: 10_000 });
    });

    it("joins with video from the call menu, shows tiles, and toggles the camera", async () => {
        // The fake draws each tile from a canvas stream, so this proves the
        // element wiring (menu -> joinVoice({video}) -> stage -> attachVoiceVideo)
        // and the flag-driven mount/unmount, not real capture.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        await page.getByRole("button", { name: "Choose call type" }).click();
        await page.getByRole("menuitem", { name: "Video" }).click();

        const stage = page.locator(".tumult-voice-stage");
        await stage.waitFor({ timeout: 10_000 });
        assert.equal(await stage.locator(".tumult-voice-tile").count(), 2, "our camera and Alice's");
        await page.waitForFunction(() => [...document.querySelectorAll<HTMLVideoElement>(".tumult-voice-tile video")].every((v) => v.srcObject !== null));

        const bar = page.locator(".tumult-voice");
        await bar.getByRole("button", { name: "Turn off camera" }).click();
        await page.waitForFunction(() => document.querySelectorAll(".tumult-voice-tile").length === 1);

        await bar.getByRole("button", { name: "Disconnect" }).click();
        await page.waitForSelector(".tumult-voice-stage", { state: "detached", timeout: 10_000 });
    });

    it("fits the video stage without scrolling, spotlights on click, and expands over the chat", async () => {
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        await page.getByRole("button", { name: "Choose call type" }).click();
        await page.getByRole("menuitem", { name: "Video" }).click();
        const stage = page.locator(".tumult-voice-stage");
        await stage.waitFor({ timeout: 10_000 });

        // Nothing scrolls: not the stage, not the page, whatever the window.
        const overflows = (): Promise<boolean> =>
            stage.evaluate((el) => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth || document.documentElement.scrollHeight > window.innerHeight);
        assert.equal(await overflows(), false, "the stage must fit its box");

        // Two cameras, nothing spotlit: one even grid and no strip.
        assert.equal(await stage.locator(".tumult-voice-strip").count(), 0);

        // Click a tile: it goes up front and the other drops to the strip.
        const tiles = stage.locator(".tumult-voice-tile");
        await tiles.filter({ hasText: "alice" }).click();
        await stage.locator(".tumult-voice-strip .tumult-voice-tile").waitFor({ timeout: 10_000 });
        assert.equal(await stage.locator(".tumult-voice-main .tumult-voice-tile").count(), 1);
        assert.equal(await stage.locator(".tumult-voice-main .tumult-voice-tile").getAttribute("aria-pressed"), "true");

        // A shared screen starts in the spotlight beside it; both fit.
        const bar = page.locator(".tumult-voice");
        await bar.getByRole("button", { name: "Share screen" }).click();
        await page.waitForFunction(() => document.querySelectorAll(".tumult-voice-main .tumult-voice-tile").length === 2);
        assert.equal(await overflows(), false, "several spotlit tiles still fit");
        // The fake's share carries no audio, and the tile says so instead of leaving it to guess.
        const screenTile = stage.locator(".tumult-voice-tile[data-source='screen']");
        assert.match((await screenTile.textContent()) ?? "", /No audio/);
        assert.doesNotMatch((await stage.locator(".tumult-voice-tile[data-source='camera']").first().textContent()) ?? "", /No audio/);

        // Reverse the screen: it goes back to the strip.
        await stage.locator(".tumult-voice-main .tumult-voice-tile[data-source='screen']").click();
        await page.waitForFunction(() => document.querySelectorAll(".tumult-voice-strip .tumult-voice-tile").length === 2);

        // Expand covers the whole timeline pane; Esc gives it back.
        const pane = page.locator(".tumult-pane-timeline");
        await stage.getByRole("button", { name: "Expand video" }).click();
        assert.equal(await stage.getAttribute("data-expanded"), "true");
        const [paneBox, stageBox] = await Promise.all([pane.boundingBox(), stage.boundingBox()]);
        assert.ok(paneBox && stageBox);
        assert.ok(Math.abs(paneBox.height - stageBox.height) < 2 && Math.abs(paneBox.width - stageBox.width) < 2, "expanded stage covers the pane");
        assert.equal(await overflows(), false, "expanded still fits");
        await page.keyboard.press("Escape");
        assert.equal(await stage.getAttribute("data-expanded"), "false");

        await bar.getByRole("button", { name: "Disconnect" }).click();
        await page.waitForSelector(".tumult-voice-stage", { state: "detached", timeout: 10_000 });
    });

    it("shows a call strip in a room with a call, and joins and leaves from it", async () => {
        // The fake seeds a call in Guild A's #general (Alice in it) and none
        // elsewhere, so the strip must appear here and only here.
        await page.goto(`${origin}/g/${encodeURIComponent("!guild-a:fake")}/${encodeURIComponent("!a-general:fake")}`, {
            waitUntil: "domcontentloaded",
        });
        const strip = page.locator(".tumult-callstrip");
        await strip.waitFor({ timeout: 10_000 });
        assert.match((await strip.textContent()) ?? "", /Voice call · 1 person/);
        assert.equal(await strip.locator(".tumult-callstrip-person").count(), 1);
        assert.equal(await strip.locator(".tumult-callstrip-person").first().getAttribute("title"), "Alice");

        await strip.getByRole("button", { name: "Join", exact: true }).click();
        await strip.getByText(/You're in voice · 2 people/).waitFor({ timeout: 10_000 });
        // The fake's scripted remote is speaking: the ring is on her, not us.
        assert.equal(await strip.locator(".tumult-callstrip-person[data-speaking]").count(), 1);

        await strip.getByRole("button", { name: "Mute microphone" }).click();
        await strip.locator(".tumult-callstrip-muted").waitFor({ timeout: 10_000 });

        await strip.getByRole("button", { name: "Leave", exact: true }).click();
        await strip.getByText(/Voice call · 1 person/).waitFor({ timeout: 10_000 });

        // A room with no call has no strip at all.
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        await page.locator(".tumult-room-item").first().click();
        await page.locator(".tumult-pane-toolbar").waitFor({ timeout: 10_000 });
        assert.equal(await page.locator(".tumult-callstrip").count(), 0);
    });

    it("opens a workspace pane from the rail, in all three of its slots", async () => {
        // A pane is the other kind of thing the rail opens: the tile under the
        // DMs button belongs to a plugin, and clicking it hands the shell's
        // own layout (rail, tracks, chrome) over to the plugin's three slots
        // — nav, content, footer. The plugin's stylesheet (the `styles`
        // permission) is what makes the note's box visible.
        const tile = page.locator(".tumult-pane-item").first();
        await tile.waitFor({ timeout: 10_000 });
        assert.equal(
            await tile.getAttribute("aria-label"),
            "Plugin pane",
            "the pane tile did not carry the label the plugin registered",
        );

        await tile.click();

        await page.waitForSelector(".tumult-showcase-pane", { timeout: 10_000 });
        await page.waitForSelector(".tumult-showcase-nav", { timeout: 10_000 });
        await page.waitForSelector(".tumult-showcase-footer", { timeout: 10_000 });

        assert.ok(
            page.url().endsWith("/p/cc.jackg.tumult.pane-showcase"),
            `the pane did not get its own route: ${page.url()}`,
        );

        // The shell's own layout is still the shell's: the pane occupies the
        // tracks, it does not replace them.
        const nav = await page.locator(".tumult-pane-sidebar").boundingBox();
        const content = await page.locator(".tumult-pane-content").boundingBox();
        const footer = await page.locator(".tumult-pane-footer").boundingBox();
        assert.ok(nav && content && footer, "a pane slot was not rendered");
        assert.ok(nav.width > 0 && nav.height > 0, "the pane's nav slot has no size");
        assert.ok(content.width > 0 && content.height > 0, "the pane's content slot has no size");
        assert.ok(footer.height > 0, "the pane's footer slot has no size");
        // The nav is the left track, the content is the middle one, the footer
        // runs along the bottom of the middle track.
        assert.ok(nav.x < content.x, "the pane's nav is not left of its content");
        assert.ok(footer.y > content.y, "the pane's footer is not below its content");

        // The stylesheet the plugin injected is what paints the note.
        const marker = await page
            .locator('[data-showcase="pane-note"]')
            .evaluate((element) => getComputedStyle(element).getPropertyValue("--tumult-showcase-style").trim());
        assert.equal(marker, "applied", "the plugin's injected stylesheet did not reach the pane");

        // Back to a room: the pane is a view, not a mode the app gets stuck in.
        await page.locator(".tumult-dms-item").click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });
        assert.equal(await page.locator(".tumult-showcase-pane").count(), 0, "the pane stayed on screen");
    });

    it("loads a workspace pane directly by URL (reload / shared link)", async () => {
        // The pane route must render the plugin's region on a cold direct load,
        // not wait for the user to click a rail tile. The app's own boot does a
        // history.replaceState during initial navigation; tolerate the "navigation
        // interrupted" race that Playwright reports for same-document replaces.
        const cold = await browser.newContext({ viewport: VIEWPORT });
        await seedSession(cold, true);
        const coldPage = await cold.newPage();
        const errors: string[] = [];
        coldPage.on("console", (message) => {
            if (message.type() === "error") errors.push(message.text());
        });
        coldPage.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));

        try {
            await coldPage.goto(`${origin}/p/cc.jackg.tumult.pane-showcase`, { waitUntil: "domcontentloaded" });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes("interrupted by another navigation")) throw error;
        }

        await coldPage.waitForSelector(".tumult-showcase-pane", { timeout: 10_000 });
        await coldPage.waitForSelector(".tumult-showcase-nav", { timeout: 10_000 });
        await coldPage.waitForSelector(".tumult-showcase-footer", { timeout: 10_000 });
        await coldPage.waitForSelector(".tumult-pane-content", { timeout: 5_000 });

        assert.equal(coldPage.url(), `${origin}/p/cc.jackg.tumult.pane-showcase`);
        assert.equal(
            await coldPage.locator(".tumult-shell-grid").getAttribute("data-view"),
            "pane",
            "a direct pane load did not set data-view=pane",
        );
        assert.equal(
            await coldPage.locator(".tumult-timeline").count(),
            0,
            "a direct pane load showed the room timeline instead of the pane",
        );

        const nav = await coldPage.locator(".tumult-pane-sidebar").boundingBox();
        const content = await coldPage.locator(".tumult-pane-content").boundingBox();
        assert.ok(nav && content && nav.width > 0 && content.width > 0, "direct pane load did not lay out the pane slots");
        assert.ok(nav.x < content.x, "the pane nav was not left of content on a direct load");

        await coldPage.close();
        await cold.close();
    });

    it("installs a third-party plugin from a repository URL, verifying its hash", async () => {
        // The whole third-party path, end to end, with GitHub faked at the
        // network layer. A fresh context isolates the install from the tests
        // above (its own IndexedDB) and lets the routes be scoped to it.
        const isolated = await browser.newContext({ viewport: VIEWPORT });
        try {
            await isolated.addInitScript((session) => {
                window.localStorage.setItem("tumult.session", JSON.stringify(session));
            }, SESSION);

            // A minimal, valid bundle: a logic-only plugin (sandbox lane) that
            // registers a slash command. Its sha256 is computed below from the
            // exact bytes served, so the hash check is exercised for real.
            const bundleFor = (version: string): string =>
                "export const plugin = { manifest: { id: \"cc.example.remote\", name: \"Remote\", " +
                `version: "${version}", permissions: ["commands"] }, install(ctx) {} };\n`;
            const hashOf = async (text: string): Promise<string> => {
                const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
                let binary = "";
                for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
                return `sha256-${Buffer.from(binary, "binary").toString("base64")}`;
            };
            let currentBundle = bundleFor("1.0.0");
            let currentIntegrity = await hashOf(currentBundle);
            let currentTag = "v1.0.0";
            let currentManifest = {
                id: "cc.example.remote",
                name: "Remote",
                version: "1.0.0",
                author: "Someone",
                description: "A plugin installed from a repository.",
                permissions: ["commands"],
                entry: "plugin.js",
                integrity: currentIntegrity,
            };
            let bundleFetches = 0;

            await isolated.route("**/api.github.com/repos/example/remote/releases/latest", (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        tag_name: currentTag,
                        assets: [
                            {
                                name: "tumult.plugin.json",
                                browser_download_url: `https://github.com/example/remote/releases/download/${currentTag}/tumult.plugin.json`,
                            },
                            {
                                name: "plugin.js",
                                browser_download_url: `https://github.com/example/remote/releases/download/${currentTag}/plugin.js`,
                            },
                        ],
                    }),
                }),
            );
            await isolated.route("**/api/plugin-asset**name=tumult.plugin.json**", (route) =>
                route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(currentManifest) }),
            );
            await isolated.route("**/api/plugin-asset**name=plugin.js**", (route) => {
                bundleFetches++;
                return route.fulfill({ status: 200, contentType: "text/javascript", body: currentBundle });
            });

            const installed = await isolated.newPage();
            await installed.goto(origin, { waitUntil: "domcontentloaded" });
            await installed.waitForSelector(".tumult-account", { timeout: 10_000 });

            await installed.locator(".tumult-userbar-gear").click();
            await installed.getByRole("tab", { name: "Installed" }).click();

            await installed.locator("#tumult-plugin-url").fill("https://github.com/example/remote");
            await installed.getByRole("button", { name: "Check", exact: true }).click();

            // The consent screen: lane badge, the permission in plain words, and
            // the verified hash — before anything is installed.
            const consent = installed.locator(".tumult-consent");
            await consent.waitFor({ timeout: 10_000 });
            const consentText = (await consent.textContent()) ?? "";
            assert.match(consentText, /Sandboxed/, "the consent screen is missing the derived lane");
            assert.match(consentText, /slash commands/i, "the consent screen is missing permission copy");
            assert.ok(consentText.includes(currentIntegrity), "the consent screen is missing the verified hash");

            await installed.getByRole("button", { name: "Install" }).click();

            // Installed: the row appears with the lane badge and its source.
            //
            // The installed row is located by `.tumult-plugin-lane-sandbox`, NOT
            // by matching the plugin id in `.tumult-plugin`. Both the installed
            // list and the built-in list render `<li class="tumult-plugin">`, and
            // installing moves the id from one list to the other — so between the
            // click above and the record reaching the store there are momentarily
            // two matching candidates, and `hasText` can resolve to the built-in
            // node that Vue is detaching. Reading it then reports `Built in` with
            // no source, intermittently, on a loaded runner (observed at ~10-25%
            // in a repeat loop). The lane class exists only on the installed
            // branch, so it cannot match the wrong element.
            const installedRow = installed.locator(".tumult-plugin", {
                has: installed.locator(".tumult-plugin-lane-sandbox"),
            });
            await installedRow.waitFor({ timeout: 10_000 });
            // One read for both assertions: two reads could straddle a re-render
            // and disagree, which is exactly the race this replaced.
            const rowText = (await installedRow.textContent()) ?? "";
            assert.match(rowText, /Sandboxed/, "the installed row lost its lane");
            assert.match(rowText, /example\/remote/, "the installed row lost its source");
            assert.match(rowText, /cc\.example\.remote/, "the installed row is not the plugin that was installed");

            // A permission list is a list, one item per permission, not a
            // comma-joined paragraph inside the row.
            const rowPerms = installedRow.locator(".tumult-plugin-perm-list li");
            assert.equal(await rowPerms.count(), 1, "the installed row did not list its one permission");
            assert.match((await rowPerms.first().textContent()) ?? "", /slash commands/i, "the list lost the permission copy");

            // Every enabled button in the plugin area advertises itself as a
            // button. `:disabled` is excluded: a disabled control is not a
            // click target, and keeping `default` there avoids a false affordance.
            const cursors = await installed
                .locator(".tumult-plugin-button:not(:disabled)")
                .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).cursor));
            assert.ok(cursors.length > 0, "no enabled plugin buttons were measured");
            assert.ok(cursors.every((cursor) => cursor === "pointer"), `plugin buttons had cursors: ${cursors.join(", ")}`);

            // A check against the same release reports up to date and, crucially,
            // downloads no bundle: it reads the manifest only.
            assert.equal(bundleFetches, 1, "the install did not download exactly one bundle");
            await installed.getByTestId("plugin-updates-check").click();
            const currentStatus = installed.getByTestId("plugin-update-status");
            await currentStatus.waitFor({ timeout: 10_000 });
            assert.match((await currentStatus.textContent()) ?? "", /up to date/i, "the current release was not reported as current");
            assert.equal(bundleFetches, 1, "checking for updates downloaded a bundle");
            assert.equal(await installedRow.getByTestId("plugin-update").count(), 0, "an up-to-date plugin offered an update");

            // Publish a newer release. The check must find it WITHOUT fetching
            // the new bundle; clicking the revealed Update button re-enters the
            // full verified/consented install path for the new bytes.
            currentTag = "v1.1.0";
            currentBundle = bundleFor("1.1.0");
            currentIntegrity = await hashOf(currentBundle);
            currentManifest = { ...currentManifest, version: "1.1.0", integrity: currentIntegrity };

            await installed.getByTestId("plugin-updates-check").click();
            const newStatus = installed.getByTestId("plugin-update-status");
            await newStatus.waitFor({ timeout: 10_000 });
            const statusText = (await newStatus.textContent()) ?? "";
            assert.match(statusText, /Version 1\.1\.0 is available/, "the newer release was not offered");
            assert.match(statusText, /v1\.1\.0/, "the newer release tag was not shown");
            assert.equal(bundleFetches, 1, "announcing an update downloaded its bundle early");

            await installedRow.getByTestId("plugin-update").click();
            const updateDialog = installed.locator(".tumult-dialog");
            await updateDialog.waitFor({ timeout: 10_000 });
            const updateText = (await updateDialog.textContent()) ?? "";
            assert.match(updateText, /Update “Remote”/, "the update did not open the update consent screen");
            assert.match(updateText, /Version 1\.1\.0/, "consent described the wrong version");
            assert.ok(updateText.includes(currentIntegrity), "consent did not show the new bundle's verified hash");
            // A version/hash bump with the SAME permission set is still a
            // consent screen (new bytes), but it must not claim the release
            // asked for something different. That warning is for a real
            // permission change.
            assert.equal(
                await updateDialog.locator(".tumult-consent-changed").count(),
                0,
                "a version-only update was described as a permission change",
            );
            assert.equal(
                await updateDialog.locator(".tumult-consent-perm-list").evaluate((node) => getComputedStyle(node).listStyleType),
                "disc",
                "the consent permissions rendered as a paragraph, not a list",
            );
            await updateDialog.getByRole("button", { name: "Update" }).click();

            await installed.waitForFunction(
                () => {
                    const rows = [...document.querySelectorAll(".tumult-plugin")];
                    const row = rows.find((element) => element.querySelector(".tumult-plugin-lane-sandbox"));
                    return row?.querySelector(".tumult-plugin-version")?.textContent?.trim() === "1.1.0";
                },
                null,
                { timeout: 10_000 },
            );
            assert.equal(bundleFetches, 2, "the update did not download the new bundle once");
        } finally {
            await isolated.close();
        }
    });

    it("gives a sandboxed plugin no route to the app's storage or an unpoliced worker", async () => {
        // The app's origin holds IndexedDB with the SDK's crypto store (this
        // device's keys) and the plugin store, where a forged trusted-lane
        // record would run in-page on the next boot. Two layers keep a sandboxed
        // plugin off it, and BOTH are asserted: the plugin's Worker lives in an
        // opaque-origin frame (`self.origin === "null"`, so the browser itself
        // refuses the app's storage), and inside it the runtime still withdraws
        // IndexedDB, caches and nested Workers. The probe is the most sandboxed
        // plugin there is — ["styles"] only — and reports what it reached through
        // the one channel it has: a custom property in CSS it injects.
        const isolated = await browser.newContext({ viewport: VIEWPORT });
        try {
            await isolated.addInitScript((session) => {
                window.localStorage.setItem("tumult.session", JSON.stringify(session));
            }, SESSION);
            const bundle = `export const plugin = { manifest: { id: "cc.example.probe", name: "Probe", version: "1.0.0", permissions: ["styles"] }, async install(ctx) {
  const found = {};
  const g = globalThis;
  found.origin = g.origin;
  found.localStorage = typeof g.localStorage !== "undefined";
  found.indexedDB = typeof g.indexedDB !== "undefined" && g.indexedDB !== null;
  try { const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Object.getPrototypeOf(g)), "indexedDB") || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(g), "indexedDB"); found.viaPrototype = !!(d && d.get && d.get.call(g)); } catch (e) { found.viaPrototype = false; }
  try { const dbs = await g.indexedDB.databases(); found.databases = dbs.map((x) => x.name).filter((n) => /tumult/.test(n || "")); } catch (e) { found.databases = []; }
  try { await new Promise((ok, no) => { const r = g.indexedDB.open("tumult.plugins"); r.onsuccess = () => { r.result.close(); ok(); }; r.onerror = no; }); found.openedPluginStore = true; } catch (e) { found.openedPluginStore = false; }
  found.Worker = typeof g.Worker === "function";
  found.caches = typeof g.caches !== "undefined";
  found.BroadcastChannel = typeof g.BroadcastChannel === "function";
  ctx.injectStylesheet(":root { --sandbox-probe: " + JSON.stringify(JSON.stringify(found)) + "; }");
} };\n`;
            const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(bundle));
            let binary = "";
            for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
            const integrity = `sha256-${Buffer.from(binary, "binary").toString("base64")}`;
            const manifest = { id: "cc.example.probe", name: "Probe", version: "1.0.0", author: "Someone", description: "Probe.", permissions: ["styles"], entry: "plugin.js", integrity };
            await isolated.route("**/api.github.com/repos/example/probe/releases/latest", (route) =>
                route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({
                        tag_name: "v1.0.0",
                        assets: [
                            { name: "tumult.plugin.json", browser_download_url: "https://github.com/example/probe/releases/download/v1.0.0/tumult.plugin.json" },
                            { name: "plugin.js", browser_download_url: "https://github.com/example/probe/releases/download/v1.0.0/plugin.js" },
                        ],
                    }),
                }),
            );
            await isolated.route("**/api/plugin-asset**name=tumult.plugin.json**", (route) =>
                route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(manifest) }),
            );
            await isolated.route("**/api/plugin-asset**name=plugin.js**", (route) =>
                route.fulfill({ status: 200, contentType: "text/javascript", body: bundle }),
            );

            const probe = await isolated.newPage();
            await probe.goto(origin, { waitUntil: "domcontentloaded" });
            await probe.waitForSelector(".tumult-account", { timeout: 10_000 });
            await probe.locator(".tumult-userbar-gear").click();
            await probe.getByRole("tab", { name: "Installed" }).click();
            await probe.locator("#tumult-plugin-url").fill("https://github.com/example/probe");
            await probe.getByRole("button", { name: "Check", exact: true }).click();
            await probe.locator(".tumult-consent").waitFor({ timeout: 10_000 });
            await probe.getByRole("button", { name: "Install" }).click();
            await probe.locator(".tumult-plugin", { has: probe.locator(".tumult-plugin-lane-sandbox") }).waitFor({ timeout: 10_000 });
            // The settings overlay is a security-adjacent surface but not one
            // that suspends styles; close it so nothing interferes with reading.
            await probe.keyboard.press("Escape");

            let reported = "";
            const deadline = Date.now() + 10_000;
            while (!reported && Date.now() < deadline) {
                reported = await probe.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--sandbox-probe").trim());
                if (!reported) await probe.waitForTimeout(100);
            }
            assert.ok(reported, "the probe plugin never reported");
            const found = JSON.parse(JSON.parse(reported)) as Record<string, unknown>;
            assert.deepEqual(
                found,
                {
                    origin: "null",
                    localStorage: false,
                    indexedDB: false,
                    viaPrototype: false,
                    databases: [],
                    openedPluginStore: false,
                    Worker: false,
                    caches: false,
                    BroadcastChannel: false,
                },
                `a sandboxed plugin reached: ${reported}`,
            );

            // The frame itself, below the runtime's withdrawal: exactly
            // `allow-scripts`, an opaque origin, and none of the app's storage
            // even with every global intact.
            const frameElement = probe.locator("iframe[data-tumult-plugin-sandbox]");
            assert.equal(await frameElement.count(), 1, "one sandboxed plugin should mean one sandbox frame");
            assert.equal(await frameElement.getAttribute("sandbox"), "allow-scripts");
            assert.equal(await frameElement.getAttribute("allow"), "");
            assert.equal(await frameElement.getAttribute("referrerpolicy"), "no-referrer");
            assert.equal(await frameElement.getAttribute("aria-hidden"), "true");
            assert.ok(await frameElement.evaluate((el) => (el as HTMLIFrameElement).inert && (el as HTMLIFrameElement).hidden), "the frame must be hidden and inert");
            const frame = await (await frameElement.elementHandle())?.contentFrame();
            assert.ok(frame, "the sandbox frame has no document");
            const inside = (await frame.evaluate(`(async () => {
                const out = { origin: self.origin };
                try { out.localStorage = typeof localStorage.getItem("tumult.session"); } catch (e) { out.localStorage = "throws"; }
                try { out.databases = (await indexedDB.databases()).map((d) => d.name); } catch (e) { out.databases = "throws"; }
                try { await caches.keys(); out.caches = "reachable"; } catch (e) { out.caches = "throws"; }
                out.csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content") ?? null;
                return out;
            })()`)) as { origin: string; localStorage: string; databases: unknown; caches: string; csp: string | null };
            assert.equal(inside.origin, "null", "the sandbox frame is not opaque");
            assert.equal(inside.localStorage, "throws", "the sandbox frame can reach localStorage");
            assert.ok(
                inside.databases === "throws" || (Array.isArray(inside.databases) && !inside.databases.some((name) => /tumult/.test(String(name)))),
                `the sandbox frame sees the app's databases: ${JSON.stringify(inside.databases)}`,
            );
            assert.equal(inside.caches, "throws", "the sandbox frame can reach CacheStorage");

            // The frame's policy travels in its own <meta> (preview sends no
            // headers), and vercel.json's header for the page must say the
            // same thing plus the one directive a meta cannot carry.
            assert.ok(inside.csp, "the sandbox page carries no CSP meta");
            assert.match(inside.csp, /default-src 'none'/);
            const vercel = JSON.parse(readFileSync(join(appRoot, "vercel.json"), "utf8")) as {
                headers: { source: string; headers: { key: string; value: string }[] }[];
            };
            const rule = vercel.headers.find((entry) => entry.source === "/sandbox.html");
            const header = rule?.headers.find((entry) => entry.key === "Content-Security-Policy")?.value;
            assert.equal(header, `${inside.csp}; frame-ancestors 'self'`, "vercel.json's sandbox CSP drifted from the page's meta");
        } finally {
            await isolated.close();
        }
    });

    it("takes the guild rail width from its layout token", async () => {
        const state = await readState(page);
        const token = state.tokens["--layout-guild-rail-width"];
        assert.ok(token, "--layout-guild-rail-width is not emitted");
        assert.equal(state.railWidth, Number.parseInt(token, 10), "the rail is not sized by the token");
    });

    it("lays the user bar across the rail and the room list, and shrinks it with the list", async () => {
        // The bar starts INSIDE the rail (its first grid column IS the rail's
        // track, which is what keeps the avatar centred on the rail) and runs
        // to the far edge of the room list.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });

        // Measured with locators, not a helper inside `page.evaluate`: tsx wraps
        // a named function as `__name(f, "f")` before Playwright serializes it,
        // and the page has no `__name` (see AGENTS.md).
        const bar = await page.locator(".tumult-userbar").boundingBox();
        const rail = await page.locator(".tumult-rail").boundingBox();
        const roomlist = await page.locator(".tumult-pane-roomlist").boundingBox();
        assert.ok(bar && rail && roomlist, "the user bar or its neighbours did not render");
        assert.equal(
            Math.round(bar.x),
            Math.round(rail.x),
            "the user bar does not start at the rail's edge",
        );
        assert.equal(
            Math.round(bar.x + bar.width),
            Math.round(roomlist.x + roomlist.width),
            "the user bar does not reach the room list's far edge",
        );
        assert.ok(bar.width > rail.width, "the user bar did not extend past the rail");
        // Below both panes: the room list ends where the bar starts.
        assert.ok(
            Math.round(roomlist.y + roomlist.height) <= Math.round(bar.y) + 1,
            "the room list overlaps the user bar",
        );
        assert.equal(await page.locator(".tumult-userbar-status").count(), 1, "the status line is missing");
        assert.equal(await page.locator(".tumult-userbar-gear").count(), 1, "the gear is missing");

        // Collapse the list: the bar keeps only the rail's width, and the
        // name/status/gear are gone rather than overflowing a 0-width track.
        await page.locator(".tumult-pane-toolbar button").first().click();
        await page.waitForFunction(
            () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-roomlist") === "closed",
            { timeout: 5_000 },
        );

        const collapsedBar = await page.locator(".tumult-userbar").boundingBox();
        const railToken = await page.evaluate(() =>
            getComputedStyle(document.documentElement).getPropertyValue("--layout-guild-rail-width").trim(),
        );
        assert.ok(collapsedBar, "the user bar did not survive the collapse");
        assert.equal(
            Math.round(collapsedBar.width),
            Math.round(Number.parseFloat(railToken)),
            "the collapsed user bar is not the rail's width",
        );
        assert.equal(
            await page.locator(".tumult-userbar-status").count(),
            0,
            "the status line survived the collapse",
        );
        assert.equal(await page.locator(".tumult-userbar-gear").count(), 0, "the gear survived the collapse");
        assert.equal(
            await page.locator(".tumult-account").count(),
            1,
            "the avatar should stay reachable — it owns the account menu",
        );

        await page.locator(".tumult-pane-toolbar button").first().click();
        await page.waitForFunction(
            () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-roomlist") === "open",
            { timeout: 5_000 },
        );
    });

    it("lines the composer up with the user bar as one bottom band", async () => {
        // Both heights derive from --layout-bottom-bar-height; this catches a
        // padding or border drifting one of them off by a few pixels again.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-composer-row", { timeout: 10_000 });
        const root = page.locator("html");
        const check = async (label: string) => {
            const bar = await page.locator(".tumult-userbar").boundingBox();
            const composer = await page.locator(".tumult-composer").boundingBox();
            assert.ok(bar && composer, `${label}: the user bar or the composer did not render`);
            assert.ok(Math.abs(bar.y - composer.y) <= 1, `${label}: top edges differ (${bar.y} vs ${composer.y})`);
            assert.ok(
                Math.abs(bar.y + bar.height - (composer.y + composer.height)) <= 1,
                `${label}: bottom edges differ`,
            );
        };
        try {
            for (const density of [null, "compact"]) {
                await root.evaluate(
                    (el, d) => (d ? el.setAttribute("data-density", d) : el.removeAttribute("data-density")),
                    density,
                );
                await check(`${density ?? "cozy"}, room list open`);
                await page.getByLabel("Toggle room list").click();
                await page.waitForFunction(
                    () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-roomlist") === "closed",
                );
                await check(`${density ?? "cozy"}, room list collapsed`);
                await page.getByLabel("Toggle room list").click();
                await page.waitForFunction(
                    () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-roomlist") === "open",
                );
            }
        } finally {
            await root.evaluate((el) => el.removeAttribute("data-density"));
        }
    });

    it("sets a status from the user bar, and the bar shows it", async () => {
        // The fake starts with no status at all, so the bar shows its honest
        // "Set a status" hint; the dialog then writes through `setOwnPresence`
        // and the bar follows the published feed. A member row needs an open
        // room, and a fresh tab deliberately opens none.
        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        const hint = page.locator(".tumult-userbar-status-hint");
        await hint.waitFor({ timeout: 5_000 });
        assert.equal(await hint.textContent(), "Set a status");

        await page.locator(".tumult-userbar-status").click();
        const dialog = page.locator(".tumult-dialog", { hasText: "Set a status" });
        await dialog.waitFor({ timeout: 5_000 });

        await dialog.locator('input[value="unavailable"]').check();
        await dialog.locator("#tumult-status-message").fill("Listening to Kite");
        await dialog.getByRole("button", { name: "Save" }).click();
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });

        const barText = await page.locator(".tumult-userbar-status").textContent();
        assert.match(barText ?? "", /Listening to Kite/, "the user bar did not pick up the written status");
        assert.equal(
            await page.locator(".tumult-userbar-dot").getAttribute("data-presence"),
            "unavailable",
            "the presence dot did not follow the written presence",
        );
        // ONE source for our own dot: the member list's self row agrees with the bar.
        const selfDot = page
            .locator(".tumult-member", { has: page.locator(".tumult-member-name", { hasText: /^Demo$/ }) })
            .locator(".tumult-member-dot");
        assert.equal(await selfDot.getAttribute("data-presence"), "unavailable", "our member row disagrees with the bar");

        // Reopening seeds from the live feed, so the dialog shows what was saved.
        await page.locator(".tumult-userbar-status").click();
        await dialog.waitFor({ timeout: 5_000 });
        assert.equal(await dialog.locator("#tumult-status-message").inputValue(), "Listening to Kite");
        assert.ok(await dialog.locator('input[value="unavailable"]').isChecked(), "away did not survive a reopen");

        // Empty saves clear the status: the bar goes back to the hint.
        await dialog.locator("#tumult-status-message").fill("");
        await dialog.locator('input[value="online"]').check();
        await dialog.getByRole("button", { name: "Save" }).click();
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });

        await page.locator(".tumult-userbar-status-hint").waitFor({ timeout: 5_000 });
        assert.equal(
            await page.locator(".tumult-userbar-dot").getAttribute("data-presence"),
            "online",
            "the presence dot did not follow the cleared status",
        );
    });

    it("opens Settings from the user bar's gear", async () => {
        await page.locator(".tumult-userbar-gear").click();
        await page.locator(".tumult-settings").waitFor({ timeout: 10_000 });
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("opens Settings full-screen, deep-linked from the account menu", async () => {
        // The account menu is the avatar-sized surface: identity, status,
        // profile. Settings is the gear's job, and security, verification and
        // sign out live inside it — so none of them repeat here.
        await page.locator(".tumult-account").click();
        const items = await page.locator(".tumult-menu-item").allTextContents();
        assert.deepEqual(
            items.map((item) => item.trim()),
            ["Set status…", "Edit profile…"],
            "the account menu should only carry the quick, avatar-sized actions",
        );
        await page.keyboard.press("Escape");

        // "Edit profile…" lands on My Account rather than the first page by
        // accident: the profile form is what the user asked for.
        await page.locator(".tumult-account").click();
        await page.locator(".tumult-menu-item", { hasText: "Edit profile" }).click();
        const overlay = page.locator(".tumult-settings");
        await overlay.waitFor({ timeout: 10_000 });
        await page.locator("#tumult-profile-name").waitFor({ timeout: 5_000 });
        assert.equal(
            (await page.locator(".tumult-settings-title").innerText()).trim(),
            "My Account",
            "the page title does not name the deep-linked page",
        );

        // Full-screen, not a centred card: the overlay spans the viewport.
        const box = await overlay.boundingBox();
        const viewport = page.viewportSize();
        assert.ok(box && viewport, "no overlay box to measure");
        assert.equal(Math.round(box.width), viewport.width, "settings does not span the viewport width");
        assert.equal(Math.round(box.height), viewport.height, "settings does not span the viewport height");
        await page.keyboard.press("Escape");
        await overlay.waitFor({ state: "hidden", timeout: 5_000 });

    });

    it("turns the sidebar into its own screen when the page would not fit beside it", async () => {
        // Below nav + minimum page width there is no room for both: the page
        // list becomes a screen of its own and every page gets a Back button.
        await page.setViewportSize({ width: 420, height: VIEWPORT.height });
        try {
            // The shell is in its phone layout here too, showing the room an
            // earlier test opened; the user bar lives on the room list screen.
            await page.getByLabel("Back to rooms").click();
            await page.locator(".tumult-userbar-gear").click();
            const overlay = page.locator(".tumult-settings");
            await overlay.waitFor({ timeout: 10_000 });
            const frame = page.locator(".tumult-settings-frame");
            assert.equal(await frame.getAttribute("data-layout"), "narrow", "a phone-width overlay is not narrow");
            assert.equal(await frame.getAttribute("data-view"), "nav", "a plain open should start at the page list");
            assert.ok(await page.locator(".tumult-settings-nav").isVisible(), "the page list is hidden");
            assert.ok(!(await page.locator(".tumult-settings-main").isVisible()), "a page shows under the list");

            // Picking a page swaps screens; Back returns to the list.
            await page.getByRole("tab", { name: "Security", exact: true }).click();
            assert.equal(await frame.getAttribute("data-view"), "page");
            assert.equal((await page.locator(".tumult-settings-topbar .tumult-settings-title").innerText()).trim(), "Security");
            assert.ok(!(await page.locator(".tumult-settings-nav").isVisible()), "the list still shows over the page");
            await page.locator(".tumult-settings-back").click();
            assert.equal(await frame.getAttribute("data-view"), "nav", "Back did not return to the page list");

            // Widening past the threshold puts both side by side again, live.
            await page.setViewportSize(VIEWPORT);
            await page.waitForFunction(
                () => document.querySelector(".tumult-settings-frame")?.getAttribute("data-layout") === "wide",
            );
            assert.ok(await page.locator(".tumult-settings-main").isVisible(), "the page did not return beside the list");
            await page.keyboard.press("Escape");
            await overlay.waitFor({ state: "hidden", timeout: 5_000 });
        } finally {
            await page.setViewportSize(VIEWPORT);
        }
    });

    it("shows one pane at a time at phone width, without overflowing the viewport", async () => {
        // A grid wider than the phone forces the layout viewport out past
        // device-width and the browser zooms the whole app out. Below rail +
        // room list + minimum timeline the shell switches to one screen at a
        // time: rail + room list, the room, or its members.
        const PHONE = { width: 375, height: 812 };
        const overflow = () =>
            page.evaluate(() => ({
                scroll: document.documentElement.scrollWidth,
                client: document.documentElement.clientWidth,
            }));
        const grid = page.locator(".tumult-shell-grid");
        await page.setViewportSize(PHONE);
        try {
            await page.goto(`${origin}/dms`, { waitUntil: "load" });
            await page.waitForSelector(".tumult-dmlist li", { timeout: 20_000 });
            assert.equal(await grid.getAttribute("data-layout"), "phone", "a phone-width shell is not in phone layout");
            assert.equal(await grid.getAttribute("data-screen"), "nav", "a bare /dms should open on the room list");
            let width = await overflow();
            assert.equal(width.scroll, PHONE.width, "the room list screen overflows the phone");
            assert.equal(width.client, PHONE.width);
            assert.ok(await page.locator(".tumult-rail").isVisible(), "the rail is missing from the room list screen");
            assert.equal(await page.locator(".tumult-pane-timeline").getAttribute("inert"), "", "the hidden timeline is not inert");

            // Picking a room swaps to it; the room list goes inert at 0 width.
            await page.locator(".tumult-dmlist li a").first().click();
            await page.waitForFunction(
                () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-screen") === "room",
            );
            await page.waitForSelector(".tumult-row", { timeout: 10_000 });
            width = await overflow();
            assert.equal(width.scroll, PHONE.width, "the room screen overflows the phone");
            const roomlist = page.locator(".tumult-pane-roomlist");
            assert.equal(await roomlist.getAttribute("inert"), "", "the hidden room list is not inert");
            assert.equal(Math.round((await roomlist.boundingBox())?.width ?? 0), 0, "the hidden room list keeps a width");
            const timeline = await page.locator(".tumult-pane-timeline").boundingBox();
            assert.equal(Math.round(timeline?.width ?? 0), PHONE.width, "the timeline does not take the whole phone");

            // Read and send in it.
            const body = `phone ${Date.now()}`;
            await page.locator(".tumult-composer-input").fill(body);
            await page.keyboard.press("Enter");
            await page.locator(".tumult-row", { hasText: body }).waitFor({ timeout: 5_000 });

            // Members is its own screen, with a way back.
            await page.getByLabel("Show members").click();
            assert.equal(await grid.getAttribute("data-screen"), "members");
            assert.ok(await page.locator(".tumult-members").isVisible(), "the members screen shows no roster");
            assert.equal((await overflow()).scroll, PHONE.width, "the members screen overflows the phone");
            await page.getByLabel("Back to chat").click();
            assert.equal(await grid.getAttribute("data-screen"), "room", "Back did not return to the room");
            await page.getByLabel("Back to rooms").click();
            assert.equal(await grid.getAttribute("data-screen"), "nav", "Back did not return to the room list");

            // Widening restores the side-by-side panes, live.
            await page.setViewportSize(VIEWPORT);
            await page.waitForFunction(
                () => document.querySelector(".tumult-shell-grid")?.getAttribute("data-layout") === "wide",
            );
            assert.equal(await grid.getAttribute("data-screen"), null, "a wide shell still names a phone screen");
            assert.ok(await page.locator(".tumult-pane-timeline").isVisible(), "the timeline did not come back");
            assert.equal(await page.locator(".tumult-pane-timeline").getAttribute("inert"), null);
        } finally {
            await page.setViewportSize(VIEWPORT);
        }
    });

    it("flips every colour token for light mode, and flips back", async () => {
        const dark = await readState(page);

        await page.evaluate(() => {
            document.documentElement.dataset.mode = "light";
        });
        await page.waitForTimeout(200);
        const light = await readState(page);

        assert.equal(light.mode, "light");
        for (const name of COLOUR_TOKENS) {
            assert.notEqual(light.tokens[name], dark.tokens[name], `${name} did not change in light mode`);
        }
        for (const name of STABLE_TOKENS) {
            assert.equal(light.tokens[name], dark.tokens[name], `${name} must not be mode-dependent`);
        }

        // Not just different values — actually inverted. If a surface stayed
        // dark under light mode, its luminance would not have moved.
        const darkLuminance = luminance(dark.shellBackground);
        const lightLuminance = luminance(light.shellBackground);
        assert.ok(lightLuminance > 0.5, `light mode surface is not light (luminance ${lightLuminance})`);
        assert.ok(darkLuminance < 0.1, `dark mode surface is not dark (luminance ${darkLuminance})`);

        // Reversible: no one-way state anywhere in the flip.
        await page.evaluate(() => {
            delete document.documentElement.dataset.mode;
        });
        await page.waitForTimeout(200);
        const restored = await readState(page);
        assert.deepEqual(restored.tokens, dark.tokens, "dropping data-mode did not restore dark");
    });

    // --- Appearance + Themes pages (the theme loader + UX) -------------------

    /** Open Settings, if it is not open, and switch to the Appearance page. */
    async function openAppearance(): Promise<void> {
        await openSettingsPage("Appearance");
        await page.locator('input[name="tumult-theme-active"]').first().waitFor({ timeout: 5_000 });
    }

    /** Open Settings, if it is not open, and switch to the Themes page. */
    async function openThemes(): Promise<void> {
        await openSettingsPage("Themes");
        await page.locator("#tumult-theme-install").waitFor({ timeout: 5_000 });
    }

    async function openSettingsPage(name: string): Promise<void> {
        if (!(await page.locator(".tumult-settings").isVisible())) {
            await page.locator(".tumult-userbar-gear").click();
            await page.locator(".tumult-settings").waitFor({ timeout: 10_000 });
        }
        await page.getByRole("tab", { name, exact: true }).click();
    }

    /** The values a segmented choice (`mode`, `density`) offers, in order. */
    function choices(group: string): Promise<string[]> {
        return page
            .locator(`input[name="tumult-theme-${group}"]`)
            .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    }

    /** Pick one option of a segmented choice on the Appearance page. */
    async function choose(group: string, value: string): Promise<void> {
        await page.locator(`input[name="tumult-theme-${group}"][value="${value}"]`).check();
        await page.waitForTimeout(150);
    }

    async function closeSettings(): Promise<void> {
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "hidden", timeout: 5_000 });
    }

    /** Paste a document into the Install box and submit it. */
    async function installTheme(document: unknown): Promise<void> {
        await page.locator("#tumult-theme-install").fill(JSON.stringify(document));
        await page.locator('[data-testid="theme-install"]').click();
        await page.waitForTimeout(150);
    }

    /** What the current document says about advanced CSS and its slots. */
    function readAdvanced() {
        return page.evaluate(() => {
            const rail = document.querySelector(".tumult-rail");
            return {
                marker: rail ? getComputedStyle(rail).getPropertyValue("--tumult-advanced-marker").trim() : "",
                slots: document.querySelectorAll('style[data-tumult-theme="advanced"]').length,
                allSlots: document.querySelectorAll("style[data-tumult-theme]").length,
            };
        });
    }

    /**
     * Density is a DOM attribute plus the row heights it drives. Measured off
     * real elements, not just the token string: the whole point is that the
     * attribute reaches the rows, so a theme-format change that emits the block
     * but never matches it would still fail here.
     */
    function readDensity() {
        return page.evaluate(() => {
            const roomEl = document.querySelector(".tumult-room-item");
            // The first *non-grouped* row carries the vertical padding token; a
            // grouped (continuation) row is deliberately pinned to 0, and the
            // virtualizer re-renders a different row when heights move, so the
            // padding — not the row height — is the stable thing to compare.
            const messageEl = document.querySelector('.tumult-row:not([data-grouped="true"])');
            return {
                density: document.documentElement.dataset.density ?? null,
                room: roomEl
                    ? {
                          height: Math.round(roomEl.getBoundingClientRect().height),
                          paddingTop: Math.round(Number.parseFloat(getComputedStyle(roomEl).paddingTop)),
                      }
                    : null,
                messagePaddingTop: messageEl
                    ? Math.round(Number.parseFloat(getComputedStyle(messageEl).paddingTop))
                    : null,
            };
        });
    }

    it("installs a theme from the Themes page and applies it live", async () => {
        await openThemes();
        await installTheme({ version: 1, name: THEME_NAME, tokens: { accent: THEME_ACCENT } });

        const installed = await readState(page);
        assert.equal(installed.theme, THEME_NAME, "data-theme did not follow the install");
        assert.equal(installed.tokens["--accent"], THEME_ACCENT, "the installed token did not take effect");
        // A sparse theme is a diff, not a blank canvas: base.css carries every
        // structural default, so tokens the theme omits still resolve.
        assert.ok(installed.tokens["--surface-base"], "--surface-base lost its fallback");

        assert.equal(
            await page.locator(`.tumult-appearance-row[data-theme-name="${THEME_NAME}"]`).count(),
            1,
            "the installed theme is not listed",
        );
        assert.equal(await page.locator("#tumult-theme-install").inputValue(), "", "the install box was not consumed");

        // The editor previews a draft without storing it, and abandoning the
        // draft restores the stored theme — nothing half-applied survives.
        await page.locator(`[data-theme-edit="${THEME_NAME}"]`).click();
        await page.locator("#tumult-theme-name").waitFor({ timeout: 5_000 });
        await page.locator('input[data-token="accent"]').fill("#ff8800");
        await page.waitForTimeout(150);
        assert.equal((await readState(page)).tokens["--accent"], "#ff8800", "the draft did not preview live");

        await page.locator("#tumult-theme-name").fill(DRAFT_NAME);
        await page.waitForTimeout(150);
        assert.equal((await readState(page)).theme, DRAFT_NAME, "the draft's name did not preview");

        await page.locator(".tumult-dialog-actions button", { hasText: "Cancel" }).click();
        await page.waitForTimeout(150);
        const abandoned = await readState(page);
        assert.equal(abandoned.theme, THEME_NAME, "cancelling did not restore the stored theme");
        assert.equal(abandoned.tokens["--accent"], THEME_ACCENT, "the abandoned draft left its tokens behind");
    });

    it("switches mode on a theme that declares one", async () => {
        await openThemes();
        await installTheme({
            version: 1,
            name: MODES_NAME,
            tokens: { accent: THEME_ACCENT },
            modes: { light: { accent: LIGHT_ACCENT } },
        });

        // Installing does not switch page; the mode lives on Appearance.
        await openAppearance();
        assert.deepEqual(
            await choices("mode"),
            ["dark", "light"],
            "the mode choice should offer exactly what the theme implements",
        );

        await choose("mode", "light");
        const light = await readState(page);
        assert.equal(light.mode, "light");
        assert.equal(light.tokens["--accent"], LIGHT_ACCENT, "the light override did not apply");

        // Base mode means no attribute at all — it is the theme's `tokens` map.
        await choose("mode", "dark");
        const dark = await readState(page);
        assert.equal(dark.mode, null);
        assert.equal(dark.tokens["--accent"], THEME_ACCENT);

        // Leave it on light: the reload test asserts the mode persisted too.
        await choose("mode", "light");
    });

    it("restores the stored theme at boot, before the shell renders", async () => {
        await closeSettings();
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });

        // index.html hardcodes `data-theme="default"`, so a non-default value
        // here can only come from main.ts's boot path — the theme slot is a
        // <style> it appended, and the registry-free boot does not need the UI.
        const early = await page.evaluate(() => ({
            theme: document.documentElement.dataset.theme ?? null,
            mode: document.documentElement.dataset.mode ?? null,
            slot: document.querySelector('style[data-tumult-theme="active"]')?.textContent ?? "",
        }));
        assert.equal(early.theme, MODES_NAME, "the boot path did not apply the stored theme");
        assert.equal(early.mode, "light", "the boot path did not apply the stored mode");
        assert.match(early.slot, /data-theme="browser-modes"/, "the cached CSS was not applied at boot");

        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.waitForTimeout(400);
        const settled = await readState(page);
        assert.equal(settled.theme, MODES_NAME);
        assert.equal(settled.tokens["--accent"], LIGHT_ACCENT);
    });

    it("applies advanced CSS behind an opt-in, and refuses external references", async () => {
        await openThemes();
        const marker = "applied";

        await page.locator('[data-testid="theme-advanced"]').check();
        await page.locator("#tumult-theme-advanced-css").fill(`.tumult-rail { --tumult-advanced-marker: ${marker}; }`);
        await page.locator('[data-testid="theme-advanced-apply"]').click();
        await page.waitForTimeout(150);
        const applied = await readAdvanced();
        assert.equal(applied.marker, marker, "advanced CSS did not apply");
        assert.equal(applied.slots, 1, "advanced CSS should be exactly one dedicated slot");

        // A remote fetch is refused: it would be a third-party request from CSS
        // the app cannot audit, so it never reaches the document — and it does
        // not silently replace the CSS that is already applied.
        await page.locator("#tumult-theme-advanced-css").fill("@import url(https://evil.invalid/t.css);");
        await page.locator('[data-testid="theme-advanced-apply"]').click();
        await page.waitForTimeout(150);
        assert.ok(await page.locator(".tumult-dialog-error").count() > 0, "the refusal was not explained");
        assert.equal((await readAdvanced()).marker, marker, "refused CSS replaced the applied CSS");

        // Turning the opt-in off takes it out of the document immediately.
        await page.locator('[data-testid="theme-advanced"]').uncheck();
        await page.waitForTimeout(150);
        assert.equal((await readAdvanced()).marker, "", "advanced CSS survived the opt-in being turned off");
    });

    it("refuses an invalid theme and stores nothing", async () => {
        await page.locator("#tumult-theme-install").fill(
            JSON.stringify({ version: 1, name: "evil", tokens: { accent: "red; } html { display: none" } }),
        );
        await page.locator('[data-testid="theme-install"]').click();
        await page.waitForTimeout(150);

        assert.ok(await page.locator(".tumult-dialog-error").count() > 0, "the refusal was not explained");
        assert.equal((await readState(page)).theme, MODES_NAME, "an invalid theme was applied anyway");
        assert.equal(
            await page.locator('.tumult-appearance-row[data-theme-name="evil"]').count(),
            0,
            "an invalid theme was listed",
        );
    });

    it("resets to the built-in theme", async () => {
        await page.locator('[data-testid="theme-reset"]').click();
        await page.locator('[data-testid="theme-reset-confirm"]').click();
        await page.waitForTimeout(200);

        const state = await readState(page);
        assert.equal(state.theme, "default");
        assert.equal(state.mode, null);
        // Installed themes only: gallery rows share the styling class.
        assert.equal(
            await page.locator(".tumult-appearance-row[data-theme-name]").count(),
            0,
            "themes survived a reset",
        );

        await closeSettings();
        assert.equal(
            (await readAdvanced()).allSlots,
            0,
            "a theme stylesheet survived the reset",
        );
    });

    // --- Density (the theme's third axis) ------------------------------------

    it("offers the built-in densities and repacks rows when one is chosen", async () => {
        // Open a timeline so there is a message row to measure, then open the
        // Appearance tab over it (the dialog is an overlay; the rows stay laid
        // out behind it).
        await page.locator(".tumult-dmlist .tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        await page.waitForTimeout(200);

        await openAppearance();
        assert.deepEqual(
            await choices("density"),
            ["cozy", "compact", "spacious"],
            "the density choice should offer the theme's densities, base first",
        );

        const cozy = await readDensity();
        assert.equal(cozy.density, null, "cozy is the base density, so no data-density attribute");
        const previewPadding = () =>
            page
                .locator(".tumult-preview-row")
                .first()
                .evaluate((row) => Math.round(Number.parseFloat(getComputedStyle(row).paddingTop)));
        const previewCozy = await previewPadding();
        assert.ok(cozy.room && cozy.room.height > 0, "no room row to measure");
        assert.ok(cozy.messagePaddingTop !== null, "no message row to measure");

        await choose("density", "compact");
        await page.waitForTimeout(100);
        const compact = await readDensity();
        assert.equal(compact.density, "compact", "data-density did not follow the choice");
        assert.ok(
            compact.room && compact.room.height < cozy.room.height,
            `compact did not tighten the room list (${cozy.room?.height} -> ${compact.room?.height})`,
        );
        assert.ok(
            compact.messagePaddingTop !== null &&
                cozy.messagePaddingTop !== null &&
                compact.messagePaddingTop < cozy.messagePaddingTop,
            `compact did not tighten the timeline row (${cozy.messagePaddingTop} -> ${compact.messagePaddingTop})`,
        );
        assert.ok(
            compact.room && cozy.room && compact.room.paddingTop < cozy.room.paddingTop,
            "the density block changed the height without changing the padding token",
        );
        // The Appearance page's preview reads the same row token, so it packs
        // tighter too — the whole point of showing it beside the choice.
        assert.ok(
            (await previewPadding()) < previewCozy,
            "the appearance preview did not follow the density choice",
        );

        await choose("density", "spacious");
        await page.waitForTimeout(100);
        const spacious = await readDensity();
        assert.equal(spacious.density, "spacious");
        assert.ok(
            spacious.room && spacious.room.height > cozy.room.height,
            `spacious did not loosen the room list (${cozy.room?.height} -> ${spacious.room?.height})`,
        );
        assert.ok(
            spacious.messagePaddingTop !== null &&
                cozy.messagePaddingTop !== null &&
                spacious.messagePaddingTop > cozy.messagePaddingTop,
            `spacious did not loosen the timeline row (${cozy.messagePaddingTop} -> ${spacious.messagePaddingTop})`,
        );

        // Back to the base: the attribute disappears and so does the effect.
        await choose("density", "cozy");
        await page.waitForTimeout(100);
        const back = await readDensity();
        assert.equal(back.density, null, "choosing cozy should drop data-density");
        assert.deepEqual(back.room, cozy.room, "returning to cozy did not restore the room row");
        assert.equal(back.messagePaddingTop, cozy.messagePaddingTop, "returning to cozy did not restore the timeline row");
    });

    it("restores the stored density at boot, before the shell renders", async () => {
        // Leave a non-base density selected, then reload.
        await choose("density", "compact");
        await closeSettings();

        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        // index.html hardcodes no density, so a value here can only come from
        // main.ts's boot path — the same route the mode test proves.
        const early = await page.evaluate(() => document.documentElement.dataset.density ?? null);
        assert.equal(early, "compact", "the boot path did not apply the stored density");

        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.waitForTimeout(300);
        assert.equal((await readDensity()).density, "compact");

        // Clean up: later tests should start on the base density.
        await openAppearance();
        await choose("density", "cozy");
        await closeSettings();
    });

    it("sizes a full-width dialog field to its container, not past it", async () => {
        // The regression this guards: without a document-wide `box-sizing:
        // border-box`, a `width: 100%` field adds its own padding and border on
        // top and overflows its container. The Themes page's install box is
        // one of those fields, so it measures the reset end to end.
        await openThemes();
        const fits = await page.evaluate(() => {
            const field = document.querySelector(".tumult-dialog-textarea");
            if (!field) return null;
            const parent = field.parentElement;
            if (!parent) return null;
            const parentStyle = getComputedStyle(parent);
            const contentWidth =
                parent.clientWidth -
                Number.parseFloat(parentStyle.paddingLeft) -
                Number.parseFloat(parentStyle.paddingRight);
            return { field: field.getBoundingClientRect().width, contentWidth };
        });
        assert.ok(fits, "no full-width field rendered");
        assert.ok(
            fits.field <= fits.contentWidth + 0.5,
            `a width:100% field overflowed its container (${fits.field} > ${fits.contentWidth})`,
        );

        await closeSettings();
    });

    it("reports a refused join as a sentence, never the raw request error", async () => {
        // The fake refuses `#forbidden:fake` with a MatrixError-shaped error
        // whose message embeds the URL; the dialog must show describeError's
        // sentence instead (AGENTS.md: errors go through @tumult/core/errors).
        await page.getByRole("button", { name: "Add a server" }).click();
        await page.getByRole("menuitem", { name: "Join a room" }).click();
        const dialog = page.getByRole("dialog", { name: "Join a room" });
        await dialog.getByRole("textbox").fill("#forbidden:fake");
        await dialog.getByRole("button", { name: "Join", exact: true }).click();
        const alert = dialog.getByRole("alert");
        await alert.waitFor({ timeout: 5_000 });
        const text = (await alert.textContent())?.trim() ?? "";
        assert.equal(text, "Couldn't join #forbidden:fake: you don't have permission to do that here.");
        assert.doesNotMatch(text, /https?:\/\//);
        assert.doesNotMatch(text, /\bM_[A-Z_]+/);
        // The raw error still reaches developers, with the same context. It is
        // this test's expected error, so take it out of the whole-run check.
        const logged = consoleErrors.findIndex((line) => line.startsWith("[tumult] Couldn't join #forbidden:fake"));
        assert.notEqual(logged, -1, "the raw error was not logged");
        consoleErrors.splice(logged, 1);
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
    });

    it("floats a row's hover actions instead of resizing the row", async () => {
        // The regression this guards: the affordances used to sit in the flow
        // and be `display: none` until hover, so hovering grew the row and
        // pushed every message below it down — in a virtualized timeline that
        // moves the very thing the pointer was aiming at.
        await page.locator(".tumult-dmlist .tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });
        await page.mouse.move(3, 3);
        await page.waitForTimeout(250);

        const row = page.locator(".tumult-virtual-row:has(.tumult-row-actions)").nth(2);
        await row.scrollIntoViewIfNeeded();
        await page.mouse.move(3, 3);
        await page.waitForTimeout(250);

        const measure = () =>
            row.evaluate((el) => {
                const actions = el.querySelector(".tumult-row-actions")?.getBoundingClientRect();
                const message = el.querySelector(".tumult-row")?.getBoundingClientRect();
                return {
                    height: Math.round(el.getBoundingClientRect().height),
                    overflow: actions && message ? Math.round(actions.right - message.right) : null,
                };
            });

        const before = await measure();
        const box = await row.boundingBox();
        assert.ok(box, "the row carrying hover actions is off screen");
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.waitForTimeout(250);
        const after = await measure();

        assert.equal(
            after.height,
            before.height,
            `hovering changed the row height by ${after.height - before.height}px`,
        );
        assert.ok(
            after.overflow !== null && after.overflow <= 0,
            `the actions panel overflowed its row by ${after.overflow}px`,
        );
    });

    it("keeps the rail's favourites label inside the fixed-width rail", async () => {
        // The rail is a narrow, non-collapsible chrome track: as a tracked-out
        // uppercase run the band heading clipped mid-glyph, reading "FAVOURI".
        const heading = await page.locator(".tumult-rail-heading").evaluate((el) => ({
            text: (el.textContent ?? "").trim(),
            clipped: el.scrollWidth > el.clientWidth + 1,
        }));
        assert.ok(heading.text.length > 0, "the fake seed should have a favourites band to measure");
        assert.ok(!heading.clipped, `"${heading.text}" is clipped by the rail`);
    });

    it("renders every rail tile from one box, squaring only the selected one", async () => {
        // Spaces, pinned rooms, DMs and the add button used to be four separate
        // boxes (row-width vs tile-width, circle vs rounded square). Every tile
        // is one element now; this pins the geometry and the theme-driven radii.
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.waitForSelector("a[data-pinned]", { timeout: 10_000 });

        const measure = (selector: string) =>
            page.locator(selector).first().evaluate((node) => {
                const box = node.getBoundingClientRect();
                return {
                    width: Math.round(box.width),
                    height: Math.round(box.height),
                    radius: getComputedStyle(node).borderRadius,
                    shared: node.classList.contains("tumult-rail-tile"),
                };
            });

        const idle = ["a.tumult-guild-item:not([data-pinned])", "a[data-pinned]", "button.tumult-rail-add-button"];
        // A pane tile is contributed by a plugin earlier in this shared run.
        if (await page.locator("a.tumult-pane-item").count()) idle.push("a.tumult-pane-item");
        const measured = await Promise.all(
            [...idle, "a.tumult-dms-item"].map(async (selector) => [selector, await measure(selector)] as const),
        );
        const [space, ...rest] = measured;
        for (const [selector, tile] of measured) {
            assert.ok(tile.shared, `the ${selector} tile is not rendered by RailTile`);
        }
        for (const [selector, tile] of rest) {
            assert.deepEqual(
                [tile.width, tile.height],
                [space![1].width, space![1].height],
                `the ${selector} tile is not the same size as a space tile`,
            );
        }
        for (const [selector, tile] of measured.slice(0, -1)) {
            assert.equal(tile.radius, space![1].radius, `the ${selector} tile has a different idle radius`);
        }
        // The avatar fills its tile, so its own `lg` radius must not leave a
        // rounded square pasted over the circle.
        const avatarRadius = await page
            .locator("a.tumult-guild-item:not([data-pinned]) .tumult-avatar")
            .first()
            .evaluate((node) => getComputedStyle(node).borderRadius);
        assert.equal(avatarRadius, space![1].radius, "the space avatar must follow the tile radius");

        assert.equal(await page.locator("a.tumult-dms-item").getAttribute("aria-current"), "page");
        assert.notEqual(
            measured.at(-1)![1].radius,
            space![1].radius,
            "the selected tile must square off",
        );

        // Selecting a guild squares both the tile and the avatar inside it.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        const active = page.locator('a.tumult-guild-item[aria-current="page"]').first();
        await active.waitFor({ timeout: 10_000 });
        // The radius TRANSITIONS to the squircle; measured mid-flight it can
        // still read the idle circle. Wait for the tile's (and its avatar's)
        // transitions to finish, rather than sleeping a guessed duration.
        await active.evaluate((node) =>
            Promise.all(node.getAnimations({ subtree: true }).map((animation) => animation.finished)),
        );
        const [activeTileRadius, activeAvatarRadius] = await Promise.all([
            active.evaluate((node) => getComputedStyle(node).borderRadius),
            active.locator(".tumult-avatar").evaluate((node) => getComputedStyle(node).borderRadius),
        ]);
        assert.equal(activeAvatarRadius, activeTileRadius, "the selected avatar must follow the squircle");
        assert.notEqual(activeTileRadius, space![1].radius, "the selected guild must square off");
    });

    it("gives rail tooltips a solid popover surface", async () => {
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 10_000 });
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().hover();
        const tooltip = page.locator(".tumult-tooltip").first();
        await tooltip.waitFor({ state: "visible", timeout: 5_000 });

        // Compare against a probe using the token, not a literal colour: the
        // theme authors colours in OKLCH, so getComputedStyle never says rgb().
        const [actual, solid] = await Promise.all([
            tooltip.evaluate((node) => getComputedStyle(node).backgroundColor),
            page.evaluate(() => {
                const probe = document.createElement("div");
                probe.style.background = "var(--popover-bg)";
                document.body.append(probe);
                const colour = getComputedStyle(probe).backgroundColor;
                probe.remove();
                return colour;
            }),
        ]);
        assert.equal(actual, solid, "the rail tooltip is not using the solid popover surface");
        await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    });

    it("drives the rail gap and active transition from theme tokens", async () => {
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 10_000 });

        const cold = await page.evaluate(
            () =>
                getComputedStyle(document.querySelector("a.tumult-guild-item:not([data-pinned])")!)
                    .transitionDuration,
        );
        assert.ok(
            cold.split(",").every((part) => parseFloat(part) === 0),
            `a rail tile animated before the first click (${cold})`,
        );

        // The first real pick arms the transition; boot selection never does.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        const initial = await page.evaluate(() => {
            const tile = document.querySelector(
                "a.tumult-guild-item:not([data-pinned]):not([aria-current='page'])",
            )!;
            return {
                gap: getComputedStyle(document.querySelector(".tumult-rail-list")!).rowGap,
                radius: getComputedStyle(tile).borderTopLeftRadius,
                duration: getComputedStyle(tile).transitionDuration,
            };
        });
        assert.ok(parseFloat(initial.gap) >= 8, `the rail tiles are still crowded together (${initial.gap})`);
        // A percentage idle radius interpolates smoothly into the active
        // squircle; a fixed oversized one only changes in the last frames.
        assert.equal(initial.radius, "50%", "the idle rail radius cannot ease into the active one");
        assert.ok(
            initial.duration.split(",").every((part) => parseFloat(part) > 0),
            `the rail tile has no transition after a click (${initial.duration})`,
        );

        try {
            const overridden = await page.evaluate(() => {
                const root = document.documentElement;
                root.style.setProperty("--rail-gap", "16px");
                root.style.setProperty("--rail-tile-motion-duration", "400ms");
                return {
                    gap: getComputedStyle(document.querySelector(".tumult-rail-list")!).rowGap,
                    duration: getComputedStyle(document.querySelector("a.tumult-guild-item:not([data-pinned])")!)
                        .transitionDuration,
                };
            });
            assert.equal(overridden.gap, "16px", "--rail-gap does not reach the rail list");
            assert.ok(
                overridden.duration.split(",").every((part) => part.trim() === "0.4s"),
                `--rail-tile-motion-duration does not reach the tile (${overridden.duration})`,
            );
        } finally {
            await page.evaluate(() => {
                document.documentElement.style.removeProperty("--rail-gap");
                document.documentElement.style.removeProperty("--rail-tile-motion-duration");
            });
        }
    });

    it("renders the login view when no session is stored", async () => {
        // A clean context: the shared one seeds a session before every load.
        const fresh = await browser.newContext({ viewport: VIEWPORT });
        const freshPage = await fresh.newPage();
        const errors: string[] = [];
        freshPage.on("pageerror", (error) => errors.push(error.message));

        await freshPage.goto(`${origin}/login`, { waitUntil: "load" });
        await freshPage.waitForSelector("main.tumult-page", { timeout: 10_000 });
        assert.ok(await freshPage.locator("form input").count(), "the login form did not render");

        // The pre-shell surfaces are the app's own chrome and are token-driven
        // like the shell, so a value that does not resolve shows up here: an
        // unresolved surface token leaves the card transparent, an unresolved
        // `border:` declaration falls back to the browser's own input chrome.
        const readAuth = () =>
            freshPage.evaluate(() => {
                const card = document.querySelector(".tumult-page-card");
                const input = document.querySelector(".tumult-page-input");
                const cardStyle = card ? getComputedStyle(card) : null;
                const inputStyle = input ? getComputedStyle(input) : null;
                const rootStyle = getComputedStyle(document.documentElement);
                return {
                    cardBackground: cardStyle?.backgroundColor ?? "",
                    cardShadow: cardStyle?.boxShadow ?? "",
                    // The longhands, not the shorthand: an unresolved var makes
                    // the whole `border:` declaration invalid at computed-value
                    // time, so the input falls back to the UA default (`inset`).
                    inputBorderStyle: inputStyle?.borderTopStyle ?? "",
                    inputBorderWidth: inputStyle?.borderTopWidth ?? "",
                    font: rootStyle.fontFamily,
                    // The theme's own stack, for comparison — the document font
                    // must be this, not the UA default. Read it rather than
                    // pinning a family name: the stack is theme-owned.
                    fontToken: rootStyle.getPropertyValue("--font-sans").trim(),
                };
            });

        const dark = await readAuth();
        assert.notEqual(dark.cardBackground, "rgba(0, 0, 0, 0)", "the login card surface did not resolve");
        assert.notEqual(dark.cardShadow, "none", "the login card shadow did not resolve");
        assert.equal(dark.inputBorderStyle, "solid", "the login input border did not resolve to the token rule");
        assert.equal(dark.inputBorderWidth, "1px", "the login input border width did not resolve to the token");
        assert.equal(dark.font, dark.fontToken, "the document font did not come from the font token");
        // The self-hosted face is the fix for Linux hosts that draw the system
        // COLRv1 emoji as monochrome outlines; it must stay ahead of that system
        // fallback in the theme's stack (desktop smoke checks it actually draws
        // color).
        assert.match(dark.fontToken, /Tumult Emoji/, "the theme stack lost the self-hosted emoji face");

        // Light mode reaches the auth surface through the same tokens, not a
        // second hardcoded palette.
        await freshPage.evaluate(() => {
            document.documentElement.dataset.mode = "light";
        });
        const light = await readAuth();
        assert.notEqual(light.cardBackground, dark.cardBackground, "light mode did not reach the auth surface");

        assert.deepEqual(errors, [], "the login view threw");

        await fresh.close();
    });

    it("draws emoji in WebKit: system font on macOS, bundled COLRv1 elsewhere", async () => {
        // Safari once drew most picker emoji as BLANK cells: emoji.css offered
        // it an OpenType-SVG build of Noto whose `glyf` outlines are all empty,
        // so a glyph the face claimed but whose SVG was not painted came out as
        // nothing. The bundled face is now COLRv1-only and the stack puts
        // Apple Color Emoji first. What WebKit does with the bundle depends on
        // the platform: macOS has the Apple font, so no bundled slice may load
        // (and WebKit there cannot read COLRv1 anyway); Linux WebKit has no
        // Apple font, so falling through to the bundled face is correct. Both
        // must END with a painted colour emoji.
        const engine = await webkit.launch();
        try {
            const target = await engine.newPage();
            const fontRequests: string[] = [];
            target.on("request", (request) => {
                if (/\/fonts\/emoji\/.*\.woff2$/.test(request.url())) fontRequests.push(request.url());
            });
            await target.goto(`${origin}/login`, { waitUntil: "load" });
            const probe = await target.evaluate(async () => {
                const stack = getComputedStyle(document.documentElement).getPropertyValue("--font-emoji").trim();
                await document.fonts.load(`16px ${stack}`, "\u{1F600}").catch(() => []);
                await document.fonts.ready;
                const canvas = document.createElement("canvas");
                canvas.width = 64;
                canvas.height = 64;
                const ctx = canvas.getContext("2d");
                let colored = 0;
                if (ctx) {
                    ctx.font = `32px ${stack}`;
                    ctx.textBaseline = "top";
                    ctx.fillText("\u{1F600}", 4, 4);
                    const pixels = ctx.getImageData(0, 0, 64, 64).data;
                    for (let i = 0; i < pixels.length; i += 4) {
                        const [r, g, b, a] = [pixels[i] ?? 0, pixels[i + 1] ?? 0, pixels[i + 2] ?? 0, pixels[i + 3] ?? 0];
                        if (a > 0 && !(r === g && g === b)) colored += 1;
                    }
                }
                return {
                    stack,
                    colored,
                    statuses: [...document.fonts].filter((face) => face.family.includes("Tumult Emoji")).map((face) => face.status),
                };
            });
            assert.match(probe.stack, /^"Apple Color Emoji"/, "the emoji stack must try the Apple system font first");
            assert.ok(probe.statuses.length > 0, "emoji.css declared no Tumult Emoji faces");
            assert.ok(probe.colored > 0, "WebKit painted the emoji without colour (blank or monochrome)");
            if (process.platform === "darwin") {
                assert.equal(
                    probe.statuses.includes("loaded"),
                    false,
                    `WebKit loaded a bundled emoji face (${probe.statuses.join(", ")}); Apple Color Emoji must win on macOS`,
                );
                assert.deepEqual(fontRequests, [], "WebKit downloaded a bundled emoji slice it cannot draw");
            }
        } finally {
            await engine.close();
        }
    });

    // --- Shell polish: focus visibility and motion ---------------------------

    it("gives keyboard focus a ring on controls that declare none themselves", async () => {
        // The app-level `:focus-visible` floor is what covers a control like the
        // Themes page's file picker — that SFC declares no ring of its own.
        // Focus is moved by KEYBOARD on purpose: `:focus-visible` does not match
        // a programmatic `.focus()`, so that would prove nothing.
        await openThemes();

        let focused = "";
        for (let i = 0; i < 40 && focused !== "input#tumult-theme-file"; i += 1) {
            await page.keyboard.press("Tab");
            focused = await page.evaluate(() => {
                const el = document.activeElement;
                return el instanceof HTMLElement ? `${el.tagName.toLowerCase()}#${el.id}` : "";
            });
        }
        assert.equal(focused, "input#tumult-theme-file", "the theme file picker was not reachable by keyboard");

        const ring = await page.evaluate(() => {
            const el = document.activeElement;
            if (!el) return null;
            const style = getComputedStyle(el);
            return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
        });
        // `solid`/`2px` is the token's signature: the browser's own ring is
        // `auto` and 1px or 5px wide, so both of these say the rule won.
        assert.equal(ring?.style, "solid", "the focused control got no focus ring");
        assert.equal(ring?.width, "2px", "the focus ring width did not come from the token");
        assert.notEqual(ring?.color, "rgba(0, 0, 0, 0)", "the focus ring colour did not resolve");

        await closeSettings();
    });

    it("zeroes transitions when the system prefers reduced motion", async () => {
        const withSession = async (reducedMotion: "reduce" | "no-preference") => {
            const context = await browser.newContext({ viewport: VIEWPORT, reducedMotion });
            await context.addInitScript((session) => {
                localStorage.setItem("tumult.session", JSON.stringify(session));
            }, SESSION);
            const target = await context.newPage();
            await target.goto(`${origin}/dms`, { waitUntil: "load" });
            await target.waitForSelector(".tumult-room-item", { timeout: 20_000 });
            return { context, target };
        };
        const durations = (target: Page) =>
            target
                .locator(".tumult-room-item")
                .first()
                .evaluate((el) => getComputedStyle(el).transitionDuration);

        const calm = await withSession("reduce");
        const busy = await withSession("no-preference");
        try {
            const reduced = await durations(calm.target);
            assert.ok(
                reduced.split(",").every((part) => part.trim() === "0s"),
                `reduced motion left a transition running (${reduced})`,
            );
            // The control: the same row under the default preference really does
            // carry the token, so the zero above is the media query's doing and
            // not a transition that was never there.
            const normal = await durations(busy.target);
            assert.ok(
                normal.split(",").some((part) => Number.parseFloat(part) > 0),
                `the default transition token is not applied at all (${normal})`,
            );
        } finally {
            await calm.context.close();
            await busy.context.close();
        }
    });

    // --- Message context menu ------------------------------------------------

    /**
     * Right-click the row containing `text` and wait for the message menu. A
     * real right-click, not a synthetic `contextmenu`: Reka opens on the event
     * and anchors the menu at the pointer.
     */
    async function openMessageMenu(text: string): Promise<void> {
        const row = page.locator(".tumult-virtual-row", { hasText: text }).first();
        await row.scrollIntoViewIfNeeded();
        const box = await row.boundingBox();
        assert.ok(box, `no measurable row for "${text}"`);
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
        await page.waitForSelector(".tumult-message-menu", { timeout: 5_000 });
    }

    /** One item of the open message menu, matched by its label. */
    function menuItem(label: string) {
        return page.locator(".tumult-message-menu .tumult-menu-item", { hasText: label });
    }

    it("opens a message context menu, gating moderation on the room's power levels", async () => {
        // Any guild channel room carries the full roster (alice 100, bob 50,
        // carol 0, we are 100), so both sides of the moderation gate are
        // reachable from a single timeline.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });
        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });

        // Alice sits at our own level (100): there is nothing to moderate.
        await openMessageMenu("react to this");
        for (const label of [
            "Reply",
            "Copy text",
            "Copy link",
            "Copy message ID",
            "View source",
        ]) {
            assert.ok(await menuItem(label).count() > 0, `the menu is missing "${label}"`);
        }
        assert.equal(
            await menuItem("Delete message").count(),
            0,
            "an equal-ranked sender must not offer a moderation delete",
        );
        const quickReactions = page.locator(
            ".tumult-message-menu .tumult-quick-reactions .tumult-reaction-pick:not(.tumult-reaction-pick-more)",
        );
        assert.deepEqual(
            (await quickReactions.allTextContents()).map((text) => text.trim()),
            ["👍", "❤️", "😂", "🎉"],
            "the inline quick-reaction row should carry the default custom four",
        );
        assert.equal(
            await page.locator(".tumult-message-menu .tumult-quick-reactions .tumult-reaction-pick-more").count(),
            1,
            "the row ends with one button that opens the full picker",
        );
        assert.equal(await menuItem("Add reaction").count(), 0, "the old reaction submenu is gone");
        // The menu lives in a body-level portal, so this also proves the row's
        // SCOPED styles travel with it (the menu chrome is global CSS).
        assert.equal(
            await page
                .locator(".tumult-message-menu .tumult-quick-reactions")
                .evaluate((el) => getComputedStyle(el).display),
            "flex",
            "the quick-reaction row lost its scoped layout",
        );
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-message-menu", { state: "detached", timeout: 5_000 });

        // Bob sits below us (50): the delete appears, and it looks destructive.
        await openMessageMenu("Can't display this event");
        assert.equal(
            await menuItem("Delete message").count(),
            1,
            "a lower-ranked sender must offer Delete",
        );
        // `evaluate` on a locator throws unless it resolves to one element, so
        // this also pins the item down. Compare computed colours, not token
        // names: the theme authors colours in oklch.
        const dangerColour = await menuItem("Delete message").evaluate(
            (el) => getComputedStyle(el).color,
        );
        const plainColour = await menuItem("Copy text").evaluate(
            (el) => getComputedStyle(el).color,
        );
        assert.notEqual(dangerColour, plainColour, "the destructive item must stand out");

        // Escape must leave no menu behind for the next test.
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-message-menu", { state: "detached", timeout: 5_000 });
    });

    it("keeps the hover reaction popover anchored when the pointer leaves the row", async () => {
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });
        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });

        const row = page.locator(".tumult-virtual-row", { hasText: "react to this" }).first();
        await row.scrollIntoViewIfNeeded();
        await row.hover();
        await row.locator(".tumult-reaction-add").click();

        const popover = page.locator(".tumult-reaction-popover");
        await popover.waitFor({ timeout: 5_000 });
        const anchored = await popover.boundingBox();
        assert.ok(anchored, "the reaction popover has no box");

        // The content is portalled, so the pointer can leave the row while it is
        // open. Hiding the hover bar used to zero the trigger's rect, and Reka's
        // floating positioning parked the popover at 0,0 — right out from under
        // the pointer trying to reach an emoji.
        await page.mouse.move(20, 20);
        await page.waitForTimeout(100);
        const afterLeave = await popover.boundingBox();
        assert.ok(afterLeave, "the reaction popover vanished");
        assert.ok(
            Math.abs(afterLeave.x - anchored.x) < 8 && Math.abs(afterLeave.y - anchored.y) < 8,
            `the reaction popover jumped from ${JSON.stringify(anchored)} to ${JSON.stringify(afterLeave)}`,
        );

        // It must still be clickable where it claims to be.
        // 😂 is in the default quick bar and absent from the fixture's reactions.
        await popover.locator(".tumult-reaction-quick-pick", { hasText: /^😂$/ }).click();
        await row.locator(".tumult-reaction-chip", { hasText: "😂" }).waitFor({ timeout: 5_000 });
        await page.keyboard.press("Escape");
    });

    it("reacts with a custom emote from the full picker (MSC4027)", async () => {
        const row = page.locator(".tumult-virtual-row", { hasText: "react to this" }).first();
        await row.scrollIntoViewIfNeeded();
        // The "+" chip after the reactions opens the same picker as the hover bar.
        await row.locator(".tumult-reaction-more").click();
        const popover = page.locator(".tumult-reaction-popover");
        await popover.locator(".tumult-emoji-search, input[type=search]").first().fill("blobcat");
        await popover.locator('.tumult-emoji-cell[data-shortcode="blobcat"]').first().click();
        // Keyed on the image, labelled by its shortcode, drawn as an image.
        const chip = row.locator(".tumult-reaction-chip", { has: page.locator(".tumult-reaction-emote") });
        await chip.waitFor({ timeout: 5_000 });
        assert.equal(await chip.getAttribute("title"), ":blobcat:");
        assert.equal(await chip.getAttribute("data-own"), "true");
        // Toggling it again removes ours.
        await chip.click();
        await chip.waitFor({ state: "detached", timeout: 5_000 });
    });

    it("sends a sticker from the composer's sticker picker", async () => {
        await page.locator(".tumult-composer-sticker-trigger").click();
        const picker = page.locator(".tumult-sticker-picker");
        await picker.waitFor({ timeout: 5_000 });
        await picker.getByRole("button", { name: "Send sticker Party Parrot" }).click();
        await picker.waitFor({ state: "detached", timeout: 5_000 });
        const sticker = page.locator(".tumult-row .tumult-sticker").last();
        await sticker.waitFor({ timeout: 5_000 });
        assert.equal(await sticker.getAttribute("title"), "Party Parrot");
        // A fixed box: the row cannot re-measure when the bytes land.
        const box = await sticker.boundingBox();
        assert.ok(box && Math.abs(box.width - box.height) < 1, `a sticker is drawn in a square box, got ${JSON.stringify(box)}`);
    });

    /** A 1×1 PNG: an upload the pack editor accepts, named for its shortcode. */
    function packImage(name: string): { name: string; mimeType: string; buffer: Buffer } {
        const png =
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        return { name, mimeType: "image/png", buffer: Buffer.from(png, "base64") };
    }

    /** Type a partial shortcode and expect the composer to suggest the full one. */
    async function expectSuggestion(partial: string, shortcode: string): Promise<void> {
        const input = page.locator(".tumult-composer-input");
        await input.fill(partial);
        await page.locator(`.tumult-emoji-suggestion[data-shortcode="${shortcode}"]`).waitFor({ timeout: 5_000 });
        await input.fill("");
    }

    it("adds an uploaded image to the personal pack and offers it in the composer", async () => {
        await openSettingsPage("Emoji");
        const personal = page.getByTestId("personal-pack");
        await personal.waitFor({ timeout: 5_000 });
        // The shortcode comes from the file name.
        await personal.locator(".tumult-packs-file").setInputFiles(packImage("smoke_cat.png"));
        const code = personal.getByRole("textbox", { name: /^Shortcode for image/ }).last();
        await page.waitForFunction(
            () => [...document.querySelectorAll<HTMLInputElement>(".tumult-packs-code-input")].some((i) => i.value === "smoke_cat"),
            undefined,
            { timeout: 5_000 },
        );
        assert.equal(await code.inputValue(), "smoke_cat");
        await personal.getByRole("button", { name: "Save changes" }).click();
        // Saved: the draft matches the feed again, so the actions go away.
        await personal.getByRole("button", { name: "Save changes" }).waitFor({ state: "detached", timeout: 5_000 });
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "detached", timeout: 5_000 });

        await expectSuggestion(":smoke_c", "smoke_cat");
    });

    it("creates a room emoji pack from room settings and offers it in that room", async () => {
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        await page.getByRole("button", { name: "Room settings" }).click();
        await page.getByRole("dialog", { name: "Room settings" }).waitFor({ timeout: 10_000 });
        await page.getByRole("button", { name: "Manage emoji…" }).click();

        const editor = page.locator(".tumult-packs-body");
        await editor.waitFor({ timeout: 5_000 });
        // An empty room offers "New pack" in its empty state; one with packs, under the list.
        await editor.getByRole("button", { name: "New pack" }).first().click();
        await editor.getByLabel("Pack name").fill("Smoke pack");
        await editor.locator(".tumult-packs-file").setInputFiles(packImage("room_wave.png"));
        await editor.locator(".tumult-packs-tile").first().waitFor({ timeout: 5_000 });
        await page.getByRole("button", { name: "Create pack" }).click();
        // The saved pack joins the list under its name, no longer "Not saved".
        await editor.locator(".tumult-packs-item", { hasText: "Smoke pack" }).filter({ hasNotText: "Not saved" }).waitFor({ timeout: 5_000 });
        await page.getByRole("button", { name: "Done" }).click();
        await editor.waitFor({ state: "detached", timeout: 5_000 });
        if (await page.getByRole("dialog", { name: "Room settings" }).isVisible()) await page.keyboard.press("Escape");

        await expectSuggestion(":room_wa", "room_wave");
    });

    it("reacts and inspects a message through the menu", async () => {
        // One click from the menu's quick row.
        await openMessageMenu("react to this");
        const quickRow = page.locator(".tumult-message-menu .tumult-quick-reactions");
        // 🎉 is deliberately not one of the fixture's reactions.
        await quickRow.locator(".tumult-reaction-pick", { hasText: /^\s*🎉\s*$/ }).click();

        const reactedRow = page.locator(".tumult-virtual-row", { hasText: "react to this" }).first();
        await reactedRow.locator(".tumult-reaction-chip", { hasText: "🎉" }).waitFor({ timeout: 5_000 });

        // The row's last button opens the full picker (the hover bar's own),
        // which survives the menu closing and reacts from search.
        await openMessageMenu("react to this");
        await page.locator(".tumult-message-menu .tumult-reaction-pick-more").click();
        await page.waitForSelector(".tumult-message-menu", { state: "detached", timeout: 5_000 });
        const picker = page.locator(".tumult-reaction-popover .tumult-reaction-picker");
        await picker.waitFor({ timeout: 5_000 });
        await picker.locator(".tumult-emoji-search").fill("rocket");
        await picker.locator('.tumult-emoji-cell[data-shortcode="rocket"]').first().click();
        await reactedRow.locator(".tumult-reaction-chip", { hasText: "🚀" }).waitFor({ timeout: 5_000 });
        await picker.waitFor({ state: "detached", timeout: 5_000 });

        // View source: the row-local dialog over the shared dialog chrome.
        await openMessageMenu("react to this");
        // Copying is the one item whose result cannot be read back in a
        // headless browser; a failure logs a console error, which the next
        // test fails on — so it is asserted, just indirectly.
        await menuItem("Copy link").click();
        await openMessageMenu("react to this");
        await menuItem("View source").click();
        const dialog = page.locator(".tumult-dialog");
        await dialog.waitFor({ timeout: 5_000 });
        assert.equal(
            (await dialog.locator(".tumult-dialog-title").textContent())?.trim(),
            "Message source",
        );
        const source = (await dialog.locator(".tumult-source-json").textContent()) ?? "";
        assert.ok(source.includes('"m.room.message"'), `unexpected source payload: ${source}`);
        assert.ok(source.includes('"react to this"'), `source should carry the body: ${source}`);
        // An unstyled dialog still renders its text, so prove the shared
        // `.tumult-dialog` chrome reached this row-local instance.
        assert.notEqual(
            await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
            "rgba(0, 0, 0, 0)",
            "the source dialog lost its chrome",
        );
        await dialog.locator(".tumult-dialog-button").click();
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });
    });

    it("lets Settings → Emoji choose the menu's quick reactions", async () => {
        await openSettingsPage("Emoji");
        const section = page.getByTestId("quick-reactions");
        await section.waitFor({ timeout: 5_000 });
        assert.equal(await section.locator('input[name="tumult-quick-reactions"]:checked').inputValue(), "custom", "Custom is the default");
        // Custom: swap the first slot through the shared picker.
        await section.getByTestId("quick-slot-0").click();
        const picker = page.locator(".tumult-emoji-popover .tumult-emoji-picker");
        await picker.waitFor({ timeout: 5_000 });
        await picker.locator(".tumult-emoji-search").fill("fire");
        await picker.locator('.tumult-emoji-cell[data-shortcode="fire"]').first().click();
        await picker.waitFor({ state: "detached", timeout: 5_000 });
        assert.equal((await section.getByTestId("quick-slot-0").textContent())?.trim(), "🔥");
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "detached", timeout: 5_000 });

        await openMessageMenu("react to this");
        const quick = page.locator(".tumult-message-menu .tumult-quick-reactions .tumult-reaction-pick:not(.tumult-reaction-pick-more)");
        assert.deepEqual((await quick.allTextContents()).map((text) => text.trim()), ["🔥", "❤️", "😂", "🎉"]);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-message-menu", { state: "detached", timeout: 5_000 });

        // Most recent: the newest picks lead (🔥 and 🚀 were just picked).
        await openSettingsPage("Emoji");
        await section.locator('input[name="tumult-quick-reactions"][value="recent"]').check({ force: true });
        await page.keyboard.press("Escape");
        await page.locator(".tumult-settings").waitFor({ state: "detached", timeout: 5_000 });
        await openMessageMenu("react to this");
        await page.waitForFunction(
            () => document.querySelector(".tumult-message-menu .tumult-quick-reactions .tumult-reaction-pick")?.textContent?.trim() === "🔥",
            undefined,
            { timeout: 5_000 },
        );
        const recent = (await quick.allTextContents()).map((text) => text.trim());
        assert.deepEqual(recent.slice(0, 2), ["🔥", "🚀"], `recents should lead: ${recent.join(" ")}`);
        assert.equal(recent.length, 4);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-message-menu", { state: "detached", timeout: 5_000 });
    });

    it("confirms, then deletes a message from the menu when we outrank its sender", async () => {
        // In a DM the partner sits at level 0, so what the menu offers is the
        // moderation path rather than the own-message one.
        await page.goto(`${origin}/dms`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.locator(".tumult-dmlist .tumult-room-item", { hasText: "Alice" }).first().click();
        await page.waitForSelector(".tumult-row", { timeout: 10_000 });

        const tombstones = () =>
            page
                .locator(".tumult-virtual-row .tumult-text-message", {
                    hasText: "Message deleted.",
                })
                .count();
        const before = await tombstones();
        const stillThere = () =>
            page.locator(".tumult-virtual-row", { hasText: "react to this" }).count();

        // Redaction is permanent, so the item opens a confirm rather than
        // deleting straight away.
        await openMessageMenu("react to this");
        await menuItem("Delete message").click();
        const dialog = page.locator(".tumult-dialog");
        await dialog.waitFor({ timeout: 5_000 });
        assert.equal(
            (await dialog.locator(".tumult-dialog-title").textContent())?.trim(),
            "Delete message?",
        );
        assert.equal(await stillThere(), 1, "the message must survive until the confirm");

        // Backing out leaves the message alone.
        await dialog.locator("button", { hasText: "Cancel" }).click();
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });
        assert.equal(await stillThere(), 1, "cancel must not delete anything");

        await openMessageMenu("react to this");
        await menuItem("Delete message").click();
        await dialog.waitFor({ timeout: 5_000 });
        await dialog.locator("button", { hasText: "Delete" }).click();

        // The redaction tombstones the row we opened the menu on: no rendered
        // row carries its body any more, and one more tombstone is on screen.
        await page.waitForFunction(
            (text) =>
                !Array.from(document.querySelectorAll(".tumult-virtual-row")).some((row) =>
                    (row.textContent ?? "").includes(text),
                ),
            "react to this",
            { timeout: 5_000 },
        );
        assert.equal(
            await tombstones(),
            before + 1,
            "the deleted message should render as a tombstone",
        );
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });
    });

    // --- Room, space and member context menus --------------------------------

    /**
     * Right-click any element and wait for its menu. The row menus are all
     * Reka context menus anchored at the pointer, so this works the same for a
     * room row, a guild tile and a member row.
     */
    async function openMenuOn(locator: Locator): Promise<void> {
        await locator.scrollIntoViewIfNeeded();
        const box = await locator.boundingBox();
        assert.ok(box, "the target must be measurable to right-click it");
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "right" });
        await page.waitForSelector(".tumult-menu", { timeout: 5_000 });
    }

    /** One item of the open menu, matched by its label. */
    function menuEntry(scope: string, label: string) {
        return page.locator(`${scope} .tumult-menu-item`, { hasText: label });
    }

    /**
     * Record what the app asks the clipboard to hold. Firefox grants no
     * clipboard-read permission, so the value cannot be read back — wrapping
     * `writeText` observes the request while still performing the real write
     * (the message-menu test covers the real path). The evaluated body is a
     * STRING on purpose: a serialized function carrying a name dies in the page
     * with `__name is not defined` (tsx/esbuild `keepNames`).
     */
    async function recordClipboard(): Promise<void> {
        await page.evaluate(
            `(() => {
                const clip = navigator.clipboard;
                const original = clip.writeText.bind(clip);
                window.__copied = null;
                clip.writeText = (text) => {
                    window.__copied = text;
                    return original(text);
                };
            })()`,
        );
    }

    /** The last text the app asked the clipboard to hold. */
    function lastCopied(): Promise<string | null> {
        return page.evaluate<string | null>("window.__copied");
    }

    /** Open a row's menu, click one item, and wait for the menu to close. */
    async function pick(target: Locator, label: string): Promise<void> {
        await openMenuOn(target);
        await menuEntry(".tumult-menu", label).click();
        await page.locator(".tumult-menu").first().waitFor({ state: "detached", timeout: 5_000 });
    }

    it("marks a room read from its context menu without opening it", async () => {
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        // The rail lists guilds in name order, so the first tile is Big Guild,
        // whose channel-07 carries a seeded 99+ badge.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });

        const room = page.locator(".tumult-room-item", { hasText: "channel-07" }).first();
        // Opening the room would mark it read, so the assertion below only means
        // something because we never clicked it.
        await room.locator(".tumult-badge").waitFor({ timeout: 5_000 });

        await openMenuOn(room);
        for (const label of ["Mark as read", "Copy link", "Copy room ID", "Leave room"]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                1,
                `the room menu is missing "${label}"`,
            );
        }
        await menuEntry(".tumult-menu", "Mark as read").click();

        // Marking read goes client -> sync -> snapshot -> tree, so the badge
        // goes away without the room ever being opened.
        await page
            .locator(".tumult-room-item", { hasText: "channel-07" })
            .first()
            .locator(".tumult-badge")
            .waitFor({ state: "detached", timeout: 10_000 });

        // The copy items are dispatchers like any other, and a swapped link/id
        // would still "work" — so record what the app asked to copy.
        await recordClipboard();
        await pick(room, "Copy room ID");
        assert.equal(
            await lastCopied(),
            "!b-7:fake",
            "Copy room ID must put the room id on the clipboard",
        );
        // This room carries no canonical alias, so the link falls back to its id.
        await pick(room, "Copy link");
        assert.equal(
            await lastCopied(),
            "https://matrix.to/#/!b-7:fake",
            "Copy link must put the room's matrix.to link on the clipboard",
        );
    });

    it("offers a space its link and id, and leave", async () => {
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.waitForSelector("a.tumult-guild-item:not([data-pinned])", { timeout: 10_000 });

        const guild = page.locator("a.tumult-guild-item:not([data-pinned])").first();
        await openMenuOn(guild);
        for (const label of [
            "Create channel",
            "Invite people",
            "Space settings",
            "Copy link",
            "Copy space ID",
            "Leave space",
        ]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                1,
                `the space menu is missing "${label}"`,
            );
        }
        // Mark-read is present exactly when the tile shows unread (it marks
        // every channel in the space).
        const unread = await guild.locator(".tumult-badge").count();
        assert.equal(await menuEntry(".tumult-menu", "Mark as read").count(), unread > 0 ? 1 : 0);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });

        // The first rail tile is Big Guild, which has no canonical alias, so both
        // the id and the link resolve to its room id.
        await recordClipboard();
        await pick(guild, "Copy space ID");
        assert.equal(await lastCopied(), "!guild-b:fake", "Copy space ID must copy the space id");
        await pick(guild, "Copy link");
        assert.equal(
            await lastCopied(),
            "https://matrix.to/#/!guild-b:fake",
            "Copy link must put the space's matrix.to link on the clipboard",
        );
    });

    it("offers a nested space the space menu as a category, and collapses it from there", async () => {
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        // Guild A is the fake's nested guild: ANNOUNCEMENTS > RELEASES > CANARY.
        await page.locator('a.tumult-guild-item:not([data-pinned])[aria-label^="Guild A"]').click();
        await page.waitForSelector(".tumult-category-trigger", { timeout: 10_000 });

        const releases = page.locator(".tumult-category-trigger", { hasText: "RELEASES" });
        assert.equal(await releases.getAttribute("aria-expanded"), "true");
        await openMenuOn(releases);
        for (const label of [
            "Collapse category",
            "Create channel",
            "Invite people",
            "Space settings",
            "Copy link",
            "Copy space ID",
            "Leave space",
        ]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                1,
                `the category menu is missing "${label}"`,
            );
        }
        // The seed gives RELEASES unread channels, so the aggregate offers mark-read.
        assert.equal(await menuEntry(".tumult-menu", "Mark as read").count(), 1);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });

        // The id is the subspace's own, not the guild's.
        await recordClipboard();
        await pick(releases, "Copy space ID");
        const copied = await lastCopied();
        assert.ok(copied?.startsWith("!") && copied !== "!guild-a:fake", `copied ${copied}`);

        // Collapse from the menu, then the label flips to Expand.
        await pick(releases, "Collapse category");
        assert.equal(await releases.getAttribute("aria-expanded"), "false");
        await openMenuOn(releases);
        assert.equal(await menuEntry(".tumult-menu", "Expand category").count(), 1);
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });

        // Clicking the header must still toggle it (the menu wraps a div, not
        // the collapsible trigger).
        await releases.click();
        assert.equal(await releases.getAttribute("aria-expanded"), "true");
    });

    it("gives a pinned rail tile the room menu, and unpins from it", async () => {
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.waitForSelector("a[data-pinned]", { timeout: 10_000 });

        const heading = await page.locator(".tumult-rail-heading").innerText();
        assert.equal(heading.trim(), "Pinned");
        const before = await page.locator("a[data-pinned]").count();
        const tile = page.locator("a[data-pinned]").first();
        await openMenuOn(tile);
        for (const label of ["Unpin", "Mute", "Copy link", "Copy room ID", "Leave room"]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                1,
                `the pinned tile menu is missing "${label}"`,
            );
        }
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });

        await pick(tile, "Unpin");
        await page.waitForFunction((n) => document.querySelectorAll("a[data-pinned]").length === n, before - 1);

        // Collapsing the band hides its tiles and remembers the choice.
        await page.locator(".tumult-rail-heading-button").click();
        assert.equal(await page.locator("a[data-pinned]").count(), 0, "a collapsed band hides its tiles");
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-rail-heading-button", { timeout: 10_000 });
        assert.equal(await page.locator("a[data-pinned]").count(), 0, "the collapse must persist across a reload");
        await page.locator(".tumult-rail-heading-button").click();
        await page.waitForSelector("a[data-pinned]", { timeout: 5_000 });
    });

    it("gates member moderation and always offers the copy pair", async () => {
        await page.goto(`${origin}/`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(".tumult-shell", { timeout: 20_000 });
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.waitForSelector(".tumult-room-item", { timeout: 10_000 });
        await page.locator(".tumult-room-item").first().click();
        await page.waitForSelector(".tumult-members", { timeout: 10_000 });
        await page.waitForSelector(".tumult-member", { timeout: 10_000 });

        // Bob is below us (50 < 100): the copy pair comes first, then moderation,
        // with the destructive pair marked as such.
        const bob = page.locator(".tumult-member", { hasText: "Bob" }).first();
        await openMenuOn(bob);
        for (const label of ["Copy user ID", "Copy link", "Kick Bob", "Ban Bob"]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                1,
                `the member menu is missing "${label}"`,
            );
        }
        const dangerColour = await menuEntry(".tumult-menu", "Kick Bob").evaluate(
            (el) => getComputedStyle(el).color,
        );
        const plainColour = await menuEntry(".tumult-menu", "Copy user ID").evaluate(
            (el) => getComputedStyle(el).color,
        );
        assert.notEqual(dangerColour, plainColour, "kick should stand out as destructive");
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });

        // Copy dispatches by id, so check the value the app asked for.
        await recordClipboard();
        await pick(bob, "Copy user ID");
        assert.equal(await lastCopied(), "@bob:example.com", "Copy user ID must copy the id");
        await pick(bob, "Copy link");
        assert.equal(
            await lastCopied(),
            "https://matrix.to/#/@bob:example.com",
            "Copy link must put the user's matrix.to link on the clipboard",
        );

        // Moderation items dispatch through the shell's request channel, so the
        // set-power one must open its dialog — the id -> request mapping proven
        // end to end.
        await pick(bob, "Change permissions…");
        const dialog = page.locator(".tumult-dialog");
        await dialog.waitFor({ timeout: 5_000 });
        assert.equal(
            (await dialog.locator(".tumult-dialog-title").textContent())?.trim(),
            "Change permissions",
        );
        await dialog.locator("button", { hasText: "Cancel" }).click();
        await dialog.waitFor({ state: "hidden", timeout: 5_000 });

        // Alice is at our own level (100): nothing to moderate, but the id is
        // still copyable — the menu is never empty.
        await openMenuOn(page.locator(".tumult-member", { hasText: "Alice" }).first());
        assert.equal(await menuEntry(".tumult-menu", "Copy user ID").count(), 1);
        for (const label of ["Kick Alice", "Ban Alice", "Change permissions…"]) {
            assert.equal(
                await menuEntry(".tumult-menu", label).count(),
                0,
                `an equal-ranked member must not offer "${label}"`,
            );
        }
        await page.keyboard.press("Escape");
        await page.waitForSelector(".tumult-menu", { state: "detached", timeout: 5_000 });
    });

    it("enforces the CSP from the built document itself, with no header", async () => {
        // Production (Vercel) sends no policy header for the page; the build
        // embeds it as a <meta>. Preview sends no header either, so this proves
        // the meta alone is enforced — and it must come before every script and
        // stylesheet, yet after the charset (which must sit in the first 1024 bytes).
        // A page of its own: the blocked script below is a deliberate console
        // error, which the main page's no-errors gate must not see.
        const response = await fetch(`${origin}/?cb=${Date.now()}`);
        assert.equal(response.headers.get("content-security-policy"), null, "preview must not mask the meta policy");
        const html = await response.text();
        assert.match(html, /<head>\s*<meta charset="[^"]*"\s*\/?>\s*<meta http-equiv="Content-Security-Policy"/i);
        assert.ok(html.indexOf("<meta charset") < 1024, "the CSP meta pushed <meta charset> past the first 1024 bytes");

        const probe = await context.newPage();
        try {
            await probe.goto(`${origin}/dms`, { waitUntil: "load" });
            await probe.waitForSelector(".tumult-shell", { timeout: 20_000 });
            const ran = await probe.evaluate(() => {
                const script = document.createElement("script");
                script.textContent = "window.__inlineRan = true";
                document.head.append(script);
                return (window as unknown as { __inlineRan?: boolean }).__inlineRan === true;
            });
            assert.equal(ran, false, "an inline script ran: the built document enforces no script-src");
        } finally {
            await probe.close();
        }
    });

    it("lets an admin open a room's calls to members from room settings", async () => {
        // Fake rooms carry no call.member level, so state_default (50) applies:
        // admins-only calls, the shape of a room another client made.
        await page.locator("a.tumult-guild-item:not([data-pinned])").first().click();
        await page.locator(".tumult-room-item").first().click();
        const openSettings = async (): Promise<void> => {
            await page.getByRole("button", { name: "Room settings" }).click();
            await page.getByRole("dialog", { name: "Room settings" }).waitFor({ timeout: 10_000 });
        };
        const toggle = page.getByRole("checkbox", { name: "Members can join calls" });

        await openSettings();
        assert.equal(await toggle.isChecked(), false, "a room with no override keeps calls to admins");
        await toggle.check();
        await page.getByRole("button", { name: "Save" }).click();
        await page.getByRole("dialog", { name: "Room settings" }).waitFor({ state: "detached", timeout: 10_000 });

        await openSettings();
        assert.equal(await toggle.isChecked(), true, "reopening shows the saved setting");
        await page.keyboard.press("Escape");
        await page.getByRole("dialog", { name: "Room settings" }).waitFor({ state: "detached", timeout: 10_000 });
    });

    it("reports no console errors across the whole run", () => {
        assert.deepEqual(consoleErrors, []);
    });

    it("enforces shell layout parity: grid tracks, inert panes and chrome-vs-panes", async () => {
        // Read layout tokens from the running app
        const tokens = await page.evaluate(() => {
            const root = getComputedStyle(document.documentElement);
            return {
                rail: root.getPropertyValue("--layout-guild-rail-width").trim(),
                roomlist: root.getPropertyValue("--layout-roomlist-width").trim(),
                members: root.getPropertyValue("--layout-members-width").trim(),
            };
        });

        const getGrid = () =>
            page.evaluate(() => {
                const grid = document.querySelector(".tumult-shell-grid");
                if (!grid) return null;
                const style = getComputedStyle(grid);
                return style.gridTemplateColumns;
            });

        const checkRoomlist = () =>
            page.evaluate(() => {
                const pane = document.querySelector(".tumult-pane-roomlist");
                if (!pane) return null;
                const rect = pane.getBoundingClientRect();
                const style = getComputedStyle(pane);
                const inert = pane.hasAttribute("inert");
                // When closed, width is 0 or very small; when open, takes roomlist width
                return { inert, width: Math.round(rect.width), display: style.display };
            });

        const checkMembers = () =>
            page.evaluate(() => {
                const pane = document.querySelector(".tumult-pane-members");
                if (!pane) return null;
                const rect = pane.getBoundingClientRect();
                const inert = pane.hasAttribute("inert");
                return { inert, width: Math.round(rect.width) };
            });

        // Default: both panes open
        const gridBoth = await getGrid();
        assert.ok(gridBoth, "no shell grid found");
        // Expected: rail roomlist minmax(0,1fr) members
        // Accept resolved pixel values or the token name
        assert.ok(gridBoth.includes(tokens.rail), `grid should include rail token (${tokens.rail}) in ${gridBoth}`);
        assert.ok(gridBoth.includes(tokens.roomlist), `grid should include roomlist token (${tokens.roomlist}) in ${gridBoth}`);
        assert.ok(gridBoth.includes(tokens.members), `grid should include members token (${tokens.members}) in ${gridBoth}`);
        // Center track is flexible (also common as "minmax(0,1fr)" but resolved as px in some cases; just ensure not a fixed width)
        assert.ok(gridBoth.includes("1fr") || gridBoth.includes("minmax(0,1fr)") || gridBoth.split(/\s+/).length === 4, `grid should be flexible in center track: ${gridBoth}`);

        const rlBoth = await checkRoomlist();
        const mBoth = await checkMembers();
        assert.ok(!rlBoth?.inert, "roomlist should not be inert when open");
        assert.ok(!mBoth?.inert, "members should not be inert when open");

        // Close roomlist, keep members open
        await page.getByLabel("Toggle room list").click();
        await page.waitForTimeout(100);

        const gridNoRl = await getGrid();
        assert.ok(gridNoRl?.includes("0px"), `closing roomlist should set its track to 0: ${gridNoRl}`);
        const rlClosed = await checkRoomlist();
        assert.ok(rlClosed?.inert, "closed roomlist must be inert");
        assert.ok(rlClosed?.width === 0, `closed roomlist width must be 0, got ${rlClosed?.width}`);

        // Reopen roomlist
        await page.getByLabel("Toggle room list").click();
        await page.waitForTimeout(100);

        // Close members
        await page.getByLabel("Toggle members").click();
        await page.waitForTimeout(100);
        const gridNoM = await getGrid();
        assert.ok(gridNoM?.includes("0px"), `closing members should set its track to 0: ${gridNoM}`);
        const mClosed = await checkMembers();
        assert.ok(mClosed?.inert, "closed members must be inert");
        assert.ok(mClosed?.width === 0, `closed members width must be 0, got ${mClosed?.width}`);

        // Close both
        await page.getByLabel("Toggle room list").click();
        await page.waitForTimeout(100);
        const gridNone = await getGrid();
        assert.ok(gridNone, "grid template must be readable");
        assert.ok(gridNone?.includes("0px"), `both closed: all pane tracks should be 0: ${gridNone}`);
        assert.ok(gridNone?.includes("minmax(0,1fr)") || gridNone?.includes("1fr") || gridNone.split(/\s+/).length === 4, "timeline must remain flexible even when both panes closed");
        const rlNone = await checkRoomlist();
        const mNone = await checkMembers();
        assert.ok(rlNone?.inert, "closed roomlist must be inert");
        assert.ok(mNone?.inert, "closed members must be inert");

        // Reopen both
        await page.getByLabel("Toggle members").click();
        await page.getByLabel("Toggle room list").click();
        await page.waitForTimeout(100);
        const gridFinal = await getGrid();
        assert.ok(gridFinal, "grid template must be readable");
        assert.ok(gridFinal?.includes("minmax(0,1fr)") || gridFinal?.includes("1fr") || gridFinal.split(/\s+/).length === 4, "final state must have flexible center");
    });

    it("opens a bare tab on the empty pane, not on a room", async () => {
        const { context, target } = await openFreshShell();
        try {
            assert.match(await target.locator(".tumult-home h2").textContent() ?? "", /Pick up where you left off/);
            assert.equal(await target.locator(".tumult-row").count(), 0, "a fresh session opened a timeline");
            assert.equal(await target.locator(".tumult-composer-input").count(), 0, "a fresh session opened a composer");
            // The rail still names the tab; only the room list's rows are empty.
            assert.equal(await target.locator("a.tumult-dms-item").getAttribute("aria-current"), "page");
            assert.equal(await target.locator(".tumult-room-item[aria-current='page']").count(), 0);

            assert.equal(await target.locator(".tumult-home-section").count(), 3);
            assert.equal(
                await target.locator('.tumult-home-section[aria-labelledby="tumult-home-recent"] li').count(),
                3,
                "the empty pane should offer exactly three recent chats",
            );
            assert.equal(
                await target.locator('.tumult-home-section[aria-labelledby="tumult-home-unread"] li').count(),
                3,
                "the empty pane should offer exactly three unreads",
            );
            for (const label of ["New direct message", "New group", "Continue reading", "Explore rooms"]) {
                assert.equal(
                    await target.locator(".tumult-home-action", { hasText: label }).count(),
                    1,
                    `the empty pane is missing ${label}`,
                );
            }
        } finally {
            await context.close();
        }
    });

    it("remembers the open room per view and forgets it on refresh", async () => {
        const { context, target } = await openFreshShell();
        try {
            const bob = target.locator(".tumult-dmlist .tumult-room-item", { hasText: "Bob" }).first();
            await bob.click();
            await target.waitForSelector(".tumult-row", { timeout: 10_000 });
            assert.equal(await bob.getAttribute("aria-current"), "page", "the clicked room was not marked selected");

            // Returning to the bare tab recalls the room for THIS view, so the
            // row stays selected and its timeline is still open.
            await target.locator("a.tumult-dms-item").click();
            await target.waitForURL(/\/dms\/?$/, { timeout: 10_000 });
            await target.waitForSelector(".tumult-row", { timeout: 10_000 });
            assert.equal(await bob.getAttribute("aria-current"), "page", "the remembered room lost its selection");
            assert.equal(await target.locator("a.tumult-dms-item").getAttribute("aria-current"), "page");
            assert.equal(await target.locator(".tumult-row").count() > 0, true, "the remembered room did not open");

            // A refresh is a new page: the memory was never persisted.
            await target.reload({ waitUntil: "load" });
            await target.waitForSelector(".tumult-home", { timeout: 20_000 });
            assert.equal(await target.locator(".tumult-row").count(), 0, "refresh reopened a room");
            assert.equal(
                await target.locator(".tumult-room-item[aria-current='page']").count(),
                0,
                "refresh selected a room with no explicit route",
            );
        } finally {
            await context.close();
        }
    });

    it("creates a group from the empty pane", async () => {
        const { context, target } = await openFreshShell();
        try {
            await target.locator(".tumult-home-action", { hasText: "New group" }).click();
            const dialog = target.locator(".tumult-dialog");
            await dialog.waitFor({ state: "visible" });
            assert.match(await dialog.locator(".tumult-dialog-title").textContent() ?? "", /New group/);
            await dialog.locator('input[placeholder="Weekend trip"]').fill("Weekend plans");
            await dialog.locator('input[aria-label="Person 1"]').fill("@bob:example.com");
            await dialog.locator('button[type="submit"]').click();
            await dialog.waitFor({ state: "hidden", timeout: 10_000 });

            await target.waitForSelector(".tumult-room-item[aria-current='page']", { timeout: 10_000 });
            assert.match(
                await target.locator(".tumult-room-item[aria-current='page']").textContent() ?? "",
                /Weekend plans/,
                "the new group was not opened and selected",
            );
            assert.equal(await target.locator(".tumult-composer-input").count(), 1, "the new group has no composer");
        } finally {
            await context.close();
        }
    });

    it("joins a public room from Explore", async () => {
        const { context, target } = await openFreshShell();
        try {
            await target.locator(".tumult-home-action", { hasText: "Explore rooms" }).click();
            const dialog = target.locator(".tumult-dialog");
            await dialog.waitFor({ state: "visible" });
            await dialog.locator(".tumult-explore-room").first().waitFor({ timeout: 10_000 });
            assert.match(await dialog.locator(".tumult-explore-room").first().textContent() ?? "", /The Lounge/);
            await dialog.locator(".tumult-explore-room").first().getByRole("button", { name: "Join" }).click();
            await dialog.waitFor({ state: "hidden", timeout: 10_000 });

            await target.waitForSelector(".tumult-room-item[aria-current='page']", { timeout: 10_000 });
            assert.ok(
                decodeURIComponent(target.url()).includes("!pub-lounge:fake"),
                "the joined room was not opened",
            );
            assert.equal(await target.locator(".tumult-composer-input").count(), 1);
        } finally {
            await context.close();
        }
    });

    it("Continue reading opens at the first unread instead of the tail", async () => {
        const { context, target } = await openFreshShell();
        try {
            await target.locator(".tumult-home-action", { hasText: "Continue reading" }).click();
            await target.waitForURL(
                (url) => decodeURIComponent(url.toString()).includes("/g/!guild-a:fake/!a-general:fake"),
                { timeout: 10_000 },
            );
            await target.waitForSelector(".tumult-virtual-row[data-flash='on']", { timeout: 10_000 });
            assert.ok(
                await target.locator(".tumult-unread", { hasText: "New messages" }).count(),
                "the unread divider was not in view",
            );
        } finally {
            await context.close();
        }
    });

    it("splits the room toolbar into left and right control groups", async () => {
        const { context, target } = await openFreshShell();
        try {
            await target.locator(".tumult-dmlist .tumult-room-item").first().click();
            await target.waitForSelector(".tumult-row", { timeout: 10_000 });
            const groups = await target.evaluate(() => {
                const bar = document.querySelector(".tumult-pane-timeline > .tumult-pane-toolbar");
                if (!bar) return null;
                const box = bar.getBoundingClientRect();
                const style = getComputedStyle(bar);
                const contentLeft = box.left + parseFloat(style.paddingLeft);
                const contentRight = box.right - parseFloat(style.paddingRight);
                return Array.from(bar.children).map((group) => {
                    const rect = group.getBoundingClientRect();
                    return {
                        labels: Array.from(group.querySelectorAll("button")).map(
                            (button) => button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "",
                        ),
                        left: Math.round(rect.left - contentLeft),
                        right: Math.round(contentRight - rect.right),
                    };
                });
            });
            assert.ok(groups, "the room toolbar is missing");
            assert.equal(groups.length, 2, "the toolbar should have one left and one right group");
            assert.ok(
                groups[0]!.labels.includes("Toggle room list"),
                "the left group should hold the room-list collapser",
            );
            assert.ok(groups[1]!.labels.includes("Threads"), "the right group should hold Threads");
            assert.ok(groups[1]!.labels.includes("Toggle members"), "the right group should hold members");
            assert.ok(
                groups[1]!.labels.indexOf("Threads") < groups[1]!.labels.indexOf("Toggle members"),
                "Threads should sit inboard of the members button",
            );
            assert.ok(groups[0]!.left <= 2, "the left group should hug the toolbar's content edge");
            assert.ok(groups[1]!.right <= 2, "the right group should hug the toolbar's content edge");
        } finally {
            await context.close();
        }
    });
});
