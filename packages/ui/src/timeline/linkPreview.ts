import { inject, ref, type InjectionKey, type Ref } from "vue";
import type { UrlPreview, UrlPreviewRequest } from "@tumult/core";
// Value imports come from the SDK-free subpath: the root would drag
// matrix-js-sdk into the fake build (see AGENTS.md, voice settings).
import { BEEPER_LINK_PREVIEWS_KEY, previewFromOpenGraph } from "@tumult/core/contract";

/**
 * Where link previews come from, in the order a row asks:
 *
 * 1. The sender's own preview on the event (`com.beeper.linkpreviews`) — no
 *    request at all. Present-and-empty means the sender sent none.
 * 2. The homeserver's preview API, through `ChatClient.urlPreview` — only for
 *    the FIRST http(s) link in the body, and gated by the device preference
 *    (and, in core, by room encryption).
 *
 * The browser never fetches a linked page itself.
 */

/** The device preference. Never cleared on logout: it says nothing about the account. */
export const LINK_PREVIEWS_KEY = "tumult.linkPreviews";

export interface LinkPreviewPrefs {
    /** Show link previews at all. Default on. */
    enabled: boolean;
    /**
     * Also ask for them in encrypted rooms. Default OFF: the homeserver learns
     * the URL, which an end-to-end encrypted room exists to avoid.
     */
    encrypted: boolean;
}

export const DEFAULT_LINK_PREVIEW_PREFS: Readonly<LinkPreviewPrefs> = { enabled: true, encrypted: false };

/** Pure: what storage handed back, coerced to preferences (anything odd → defaults). */
export function parseLinkPreviewPrefs(raw: unknown): LinkPreviewPrefs {
    let value: unknown = raw;
    if (typeof raw === "string") {
        try {
            value = JSON.parse(raw);
        } catch {
            return { ...DEFAULT_LINK_PREVIEW_PREFS };
        }
    }
    if (!value || typeof value !== "object") return { ...DEFAULT_LINK_PREVIEW_PREFS };
    const { enabled, encrypted } = value as { enabled?: unknown; encrypted?: unknown };
    return {
        enabled: typeof enabled === "boolean" ? enabled : DEFAULT_LINK_PREVIEW_PREFS.enabled,
        encrypted: typeof encrypted === "boolean" ? encrypted : DEFAULT_LINK_PREVIEW_PREFS.encrypted,
    };
}

export function readLinkPreviewPrefs(): LinkPreviewPrefs {
    try {
        return parseLinkPreviewPrefs(globalThis.localStorage?.getItem(LINK_PREVIEWS_KEY) ?? null);
    } catch {
        return { ...DEFAULT_LINK_PREVIEW_PREFS };
    }
}

export function writeLinkPreviewPrefs(prefs: LinkPreviewPrefs): void {
    try {
        globalThis.localStorage?.setItem(LINK_PREVIEWS_KEY, JSON.stringify(prefs));
    } catch {
        // Blocked storage: the in-memory choice still holds for this session.
    }
}

const TRAILING = /[.,;:!?'"]+$/;

/**
 * The first http(s) URL in a message body, or null. Trailing sentence
 * punctuation is not part of the link, and a closing bracket only belongs to
 * it when the URL opened one (`…/Foo_(bar)` keeps its `)`; `(see https://x.y)`
 * loses it).
 */
export function firstHttpUrl(body: string): string | null {
    const match = /https?:\/\/[^\s<>]+/i.exec(body);
    if (!match) return null;
    let url = match[0];
    const count = (text: string, char: string): number => text.split(char).length - 1;
    for (;;) {
        url = url.replace(TRAILING, "");
        const last = url.slice(-1);
        const open = last === ")" ? "(" : last === "]" ? "[" : last === "}" ? "{" : null;
        if (open === null || count(url, open) >= count(url, last)) break;
        url = url.slice(0, -1);
    }
    try {
        const parsed = new URL(url);
        return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : null;
    } catch {
        return null;
    }
}

/**
 * The sender's own preview from the event content.
 *
 * `undefined` = the event carries none (ask the homeserver); `null` = it
 * carries the key but nothing displayable (the sender chose no preview, or
 * sent one we cannot draw): ask NOBODY, honour it.
 */
export function embeddedPreview(content: Readonly<Record<string, unknown>>, fallbackUrl: string | null): UrlPreview | null | undefined {
    const raw = content[BEEPER_LINK_PREVIEWS_KEY];
    if (!Array.isArray(raw)) return undefined;
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue;
        const matched = (entry as { matched_url?: unknown }).matched_url;
        const url = typeof matched === "string" && matched !== "" ? matched : fallbackUrl;
        if (!url) continue;
        const preview = previewFromOpenGraph(entry, url);
        if (preview) return preview;
    }
    return null;
}

/** Previews held for synchronous reads, so a remounted virtualized row paints its card at once. */
const MEMO_LIMIT = 300;

/**
 * Per-shell link preview state: the preference and the resolved-preview memo.
 * Provided by the shell (never a module singleton, like the registries), so
 * two shells never share a preference ref or a memo.
 */
export class LinkPreviewController {
    public readonly prefs: Ref<LinkPreviewPrefs>;
    private readonly ask: ((request: UrlPreviewRequest) => Promise<UrlPreview | null>) | null;
    private readonly memo = new Map<string, UrlPreview | null>();

    public constructor(
        ask: ((request: UrlPreviewRequest) => Promise<UrlPreview | null>) | null,
        initial: LinkPreviewPrefs = readLinkPreviewPrefs(),
    ) {
        this.ask = ask;
        this.prefs = ref({ ...initial });
    }

    public set(patch: Partial<LinkPreviewPrefs>): void {
        this.prefs.value = { ...this.prefs.value, ...patch };
        writeLinkPreviewPrefs(this.prefs.value);
    }

    /** True when the client can answer at all (the real one and the fake can). */
    public get available(): boolean {
        return this.ask !== null;
    }

    private key(request: UrlPreviewRequest): string {
        return `${request.allowEncrypted ? "e" : "p"}|${request.roomId}|${request.url}`;
    }

    /** The answer already held, `undefined` when not asked yet. */
    public peek(request: UrlPreviewRequest): UrlPreview | null | undefined {
        return this.memo.get(this.key(request));
    }

    public async load(request: UrlPreviewRequest): Promise<UrlPreview | null> {
        const held = this.peek(request);
        if (held !== undefined) return held;
        if (!this.ask) return null;
        const preview = await this.ask(request);
        // Only a real answer is held: null may be a transient failure core
        // will retry later, and a memoised null would hide that forever.
        if (preview) {
            this.memo.delete(this.key(request));
            this.memo.set(this.key(request), preview);
            while (this.memo.size > MEMO_LIMIT) this.memo.delete(this.memo.keys().next().value as string);
        }
        return preview;
    }
}

export const LinkPreviewsKey: InjectionKey<LinkPreviewController> = Symbol("tumult/link-previews");

/** The shell's controller, or null outside a shell (tests, stories): then no previews. */
export function useLinkPreviews(): LinkPreviewController | null {
    return inject(LinkPreviewsKey, null);
}
