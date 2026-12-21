import { createChatClient } from "@tumult/core";
import type { ChatClient } from "@tumult/core";

import { DESKTOP_REDIRECT_URI } from "./desktop.ts";
import { customSchemeFor } from "./mobile.ts";

/**
 * MAS will not accept a loopback address as `client_uri`, so it cannot be
 * derived from `window.location` during local development. It identifies the
 * *application*, not the instance, so it is configuration.
 *
 * Set `VITE_CLIENT_URI` in `.env.local` at the repo root — see `.env.example`
 * (Vite reads env from there via `envDir`; see `apps/web/vite.config.ts`).
 */
const clientUri = import.meta.env.VITE_CLIENT_URI;

/**
 * Narrowed once at the call site. The build is supposed to guarantee this (see
 * `vite.config.ts`): a production build without `VITE_CLIENT_URI` fails, so a
 * deployed bundle cannot reach the throw below. It stays as a defensive check
 * rather than being deleted, because silently proceeding without a client URI
 * would mis-register the app with the IdP.
 *
 * It is deliberately inside `createChat()` and NOT at module scope: a module
 * scope throw runs during import, before the app mounts, so the page renders
 * nothing at all (the failure that produced a blank site is documented in
 * `vite.config.ts`). Here it surfaces as a mount error the shell can report.
 */
const appClientUri: string = clientUri ?? "";

/**
 * Optional: the call app to embed. Unset leaves calls off rather than guessing
 * a public instance — the call app needs a LiveKit backend advertised by the
 * user's homeserver, which only the operator knows exists.
 */
const elementCallUrl = import.meta.env.VITE_ELEMENT_CALL_URL;

/**
 * Native audio voice (MatrixRTC + LiveKit, no iframe) is on by default: no
 * deployment-specific focus is needed (the user's homeserver advertises one,
 * and a call already running in a room is joined with ITS focus). `VITE_VOICE=0`
 * opts out for a deployment that cannot offer MatrixRTC.
 */
const voiceEnabled = import.meta.env.VITE_VOICE !== "0";

/**
 * The desktop build (`VITE_DESKTOP=1`, built by `apps/desktop`) is served from
 * `app://tumult`, which MAS will not take as a redirect URI. It registers a
 * loopback URI instead, which the Electron main process intercepts and turns
 * back into this app's own callback route (see `desktop.ts`).
 */
const desktop = import.meta.env.VITE_DESKTOP === "1";

/**
 * The mobile build (`VITE_MOBILE=1`, built by `apps/mobile`) runs inside a
 * Capacitor WebView.
 *
 * The redirect shape differs by platform:
 *
 * - Android uses an HTTPS App Link on the client URI host, verified with
 *   `/.well-known/assetlinks.json`. No homeserver/MAS configuration is needed.
 * - iOS uses a private-use scheme, the client URI hostname in reverse-DNS
 *   notation with no authority (`cc.jackg.tumult:/auth/callback`). A Universal
 *   Link would need the associated-domains entitlement, which requires a paid
 *   Apple Developer team; sideloading is the primary install method, so that
 *   path is parked. MAS accepts this scheme shape only (RFC 8252), and rejects
 *   an arbitrary scheme or one with an authority (`invalid_redirect_uri`).
 *
 * `mobile.ts` normalizes whichever URL comes back to `/auth/callback`.
 *
 * Both platforms open the authorization URL in Capacitor Browser (a Chrome
 * Custom Tab on Android, an SFSafariViewController sheet on iOS) rather than
 * navigating the app's WebView. The browser is where the redirect is handed
 * back to the OS. Navigating the WebView itself keeps the flow inside the
 * WebView, so the OS never sees the callback and `appUrlOpen` never fires.
 */
const mobile = import.meta.env.VITE_MOBILE === "1";

function mobilePlatform(): "ios" | "android" | "web" {
    const cap = (globalThis as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor;
    const p = cap?.getPlatform?.();
    if (p === "ios" || p === "android") return p;
    return "web";
}

const mobilePlatformName = mobilePlatform();

function mobileRedirectUri(clientUri: string): string {
    const u = new URL(clientUri);
    if (u.protocol !== "https:") {
        throw new Error("VITE_CLIENT_URI must be https for mobile App Link / custom-scheme redirects.");
    }
    if (mobilePlatformName === "ios") {
        const scheme = customSchemeFor(clientUri);
        if (!scheme) throw new Error(`Cannot derive a custom URL scheme from ${JSON.stringify(clientUri)}.`);
        // No authority (single slash): MAS requires the private-use scheme to be
        // the reverse-DNS of the client URI host with no host/port of its own.
        return `${scheme}:/auth/callback`;
    }
    return `${u.origin}/auth/callback`;
}

/** Redirect URI for the OAuth callback. */
const redirectUri = desktop
    ? DESKTOP_REDIRECT_URI
    : mobile
      ? mobileRedirectUri(appClientUri || "https://tumult.jackg.cc")
      : `${window.location.origin}/auth/callback`;

/**
 * A browser app served over http can only be on loopback, and MAS only permits
 * a loopback redirect for a `native` client. So the application type follows
 * from how this instance is actually served: https deployment registers as
 * `web`, local dev registers as `native`. The desktop is `native` by definition.
 * Mobile registers as `native`: Android redirects over an HTTPS App Link, iOS
 * over a private-use scheme (both are native-app redirects, not web ones).
 */
const applicationType = mobile || desktop || window.location.protocol !== "https:" ? "native" : "web";

/**
 * The single ChatClient for this window.
 *
 * One instance per renderer is a hard requirement, not a convenience: the
 * crypto stack is not thread-safe, and two MatrixClients against the same
 * IndexedDB will corrupt the store and break decryption.
 */
export function createChat(): ChatClient {
    if (!appClientUri) {
        throw new Error(
            "VITE_CLIENT_URI is not set. It must be a public https URL you control " +
                "(MAS rejects http and rejects localhost). See .env.example at the repo root.",
        );
    }
    const mobileApp = mobile && mobilePlatformName !== "web";
    return createChatClient({
        // Classic /sync by default. A warm refresh with sliding sync has to
        // re-pull the whole window from scratch (the SDK keeps its window
        // cursor loop-local and does not persist it), so the first sync is a
        // full resync — measured ~1.64 MB on a 92-room account, the thing the
        // cache-first seed had to hide. Classic instead resumes incrementally
        // from the persisted IndexedDBStore token, so the first refresh is a
        // delta (measured 193 B for a quiet account) and the start is warm with
        // no collapse. The cost is a heavier steady-state body (all room state
        // per long-poll vs SSS's window), negligible for a personal account. The
        // SSS-only trackers (UnreadTracker, PresencePoller) are gated off in
        // classic mode in core, where the server supplies exact unread counts and
        // sync-carried presence instead.
        syncMode: "classic",
        ...(elementCallUrl ? { elementCallUrl } : {}),
        // LiveKit encrypts media frames in a worker; only this bundler can build
        // it. Dynamic + inline: it is fetched on the first join (never in the
        // main chunk) and is a blob: worker, which the CSP's `worker-src blob:`
        // already allows.
        ...(voiceEnabled
            ? {
                  createE2EEWorker: async (): Promise<Worker> =>
                      new (await import("livekit-client/e2ee-worker?worker&inline")).default(),
              }
            : {}),
        ...(mobileApp
            ? {
                  navigator: {
                      // Open the authorization URL in Capacitor Browser, not the
                      // WebView. The OS hands the verified HTTPS link back to the
                      // app from the Custom Tab/Safari sheet. In the WebView the
                      // OS never sees the redirect, so `appUrlOpen` never fires.
                      redirect: async (url: string): Promise<void> => {
                          const { Browser } = await import("@capacitor/browser");
                          await Browser.open({ url });
                      },
                  },
              }
            : {}),
        clientMetadata: {
            clientName: "Tumult",
            clientUri: appClientUri,
            redirectUri,
            applicationType,
        },
    });
}
