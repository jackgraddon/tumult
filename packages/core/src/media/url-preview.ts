import { Method, type MatrixClient } from "matrix-js-sdk";

import type { ClientContext } from "../client-context.ts";
import { previewFromOpenGraph } from "../contract.ts";
import type { UrlPreview, UrlPreviewRequest } from "../contract.ts";
import { reportError } from "../errors.ts";
import { isTerminalMediaError } from "./classify.ts";

/** Preview requests in flight at once; the rest wait their turn. */
export const MAX_PREVIEW_REQUESTS = 4;

/** A network/5xx failure may be asked again after this long. */
export const PREVIEW_RETRY_AFTER_MS = 60_000;

/** Cached answers per session; the oldest fall off so scrolling cannot grow it unbounded. */
export const MAX_CACHED_PREVIEWS = 500;

type Entry =
    | { kind: "pending"; promise: Promise<UrlPreview | null> }
    | { kind: "done"; preview: UrlPreview | null }
    | { kind: "retry"; at: number };

/** The slice of the SDK client this module touches (narrow, so tests can stub it). */
export type PreviewClient = Pick<MatrixClient, "getRoom" | "isVersionSupported" | "http">;

/**
 * Normalize a link the way the cache keys it: http(s) only, no fragment (the
 * fragment never reaches a server, so it cannot change the preview). Returns
 * null for anything that is not an absolute http(s) URL.
 */
export function normalizePreviewUrl(url: string): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    parsed.hash = "";
    return parsed.toString();
}

/**
 * Link previews from the homeserver's URL preview API. The homeserver fetches
 * the page, never the browser (CORS, and the reader's IP would reach every
 * linked site). One instance per `MatrixChatClient`, built in its
 * constructor; the cache belongs to ONE SDK client and is dropped when the
 * lifecycle swaps it (a new start, a different account).
 */
export class UrlPreviews {
    private readonly ctx: Pick<ClientContext, "matrix">;
    private readonly now: () => number;
    private owner: PreviewClient | null = null;
    private readonly cache = new Map<string, Entry>();
    private active = 0;
    private readonly waiting: Array<() => void> = [];
    private authenticated: Promise<boolean> | null = null;

    public constructor(ctx: Pick<ClientContext, "matrix">, now: () => number = Date.now) {
        this.ctx = ctx;
        this.now = now;
    }

    public async preview(request: UrlPreviewRequest): Promise<UrlPreview | null> {
        const url = normalizePreviewUrl(request.url);
        const client = this.ctx.matrix() as PreviewClient | null;
        if (!url || !client) return null;
        if (!request.allowEncrypted && this.isEncrypted(client, request.roomId)) return null;
        if (client !== this.owner) this.reset(client);

        const entry = this.cache.get(url);
        if (entry?.kind === "done") return entry.preview;
        if (entry?.kind === "pending") return entry.promise;
        if (entry?.kind === "retry" && this.now() < entry.at) return null;

        const promise = this.load(client, url, request.url);
        this.remember(url, { kind: "pending", promise });
        return promise;
    }

    /** Drop everything (stop/logout). In-flight answers land in a cache nobody reads. */
    public clear(): void {
        this.reset(null);
    }

    /**
     * An unknown room counts as encrypted: refusing is the safe answer when
     * the state that would say otherwise is missing.
     */
    private isEncrypted(client: PreviewClient, roomId: string): boolean {
        const room = client.getRoom(roomId);
        if (!room) return true;
        try {
            return room.hasEncryptionStateEvent();
        } catch {
            return true;
        }
    }

    private reset(client: PreviewClient | null): void {
        this.owner = client;
        this.cache.clear();
        this.authenticated = null;
    }

    private remember(url: string, entry: Entry): void {
        this.cache.delete(url);
        this.cache.set(url, entry);
        while (this.cache.size > MAX_CACHED_PREVIEWS) {
            const oldest = this.cache.keys().next().value as string;
            this.cache.delete(oldest);
        }
    }

    private async load(client: PreviewClient, url: string, original: string): Promise<UrlPreview | null> {
        await this.slot();
        try {
            const og = await this.request(client, url);
            const preview = previewFromOpenGraph(og, original);
            if (this.owner === client) this.remember(url, { kind: "done", preview });
            return preview;
        } catch (error) {
            if (this.owner === client) {
                // 4xx is the server's verdict on this URL (blocked, unreachable
                // for it, not HTML): remembered. Network/5xx/408/429: later.
                this.remember(
                    url,
                    isTerminalMediaError(error)
                        ? { kind: "done", preview: null }
                        : { kind: "retry", at: this.now() + PREVIEW_RETRY_AFTER_MS },
                );
            }
            // Logged for developers; the UI shows nothing for a missing preview.
            reportError(error, "Couldn't load a link preview");
            return null;
        } finally {
            this.release();
        }
    }

    private async request(client: PreviewClient, url: string): Promise<unknown> {
        this.authenticated ??= client.isVersionSupported("v1.11").catch(() => false);
        const authenticated = await this.authenticated;
        return client.http.authedRequest<unknown>(
            Method.Get,
            "/preview_url",
            { url },
            undefined,
            { prefix: authenticated ? "/_matrix/client/v1/media" : "/_matrix/media/v3", priority: "low" },
        );
    }

    private slot(): Promise<void> {
        if (this.active < MAX_PREVIEW_REQUESTS) {
            this.active += 1;
            return Promise.resolve();
        }
        return new Promise((resolve) => {
            this.waiting.push(() => {
                this.active += 1;
                resolve();
            });
        });
    }

    private release(): void {
        this.active -= 1;
        this.waiting.shift()?.();
    }
}
