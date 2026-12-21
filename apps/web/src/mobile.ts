/**
 * Mobile (Capacitor) deep link handling for OAuth callbacks.
 *
 * When the OS hands back the OAuth callback, Capacitor fires `appUrlOpen`. The
 * URL shape is platform-specific:
 *
 * - Android: an HTTPS App Link on the client URI host
 *   (`https://…/auth/callback?...`), verified by `assetlinks.json`.
 * - iOS: a private-use scheme, the client URI hostname in reverse-DNS
 *   notation with no authority (`cc.jackg.tumult:/auth/callback#...`). A
 *   Universal Link would need the associated-domains entitlement, which needs
 *   a paid Apple Developer team — sideloading is the primary install method,
 *   so iOS uses the scheme instead. MAS's registration policy requires this
 *   reverse-DNS shape for a non-http scheme (RFC 8252).
 *
 * We normalize either to an in-app path (`/auth/callback?...`) and navigate
 * the router there so `CallbackView` can call `completeLogin()`.
 */
import type { Router } from "vue-router";

function envClientUri(): string | undefined {
    return (import.meta as { env?: { VITE_CLIENT_URI?: string } }).env?.VITE_CLIENT_URI;
}

function getAppLinkHost(clientUri: string | undefined = envClientUri()): string | null {
    if (!clientUri) return null;
    try {
        const parsed = new URL(clientUri);
        return parsed.protocol === "https:" ? parsed.hostname : null;
    } catch {
        return null;
    }
}

/**
 * The private-use URL scheme for a client URI: its hostname reversed, e.g.
 * `https://tumult.jackg.cc` → `cc.jackg.tumult`.
 *
 * MAS only accepts such a scheme as a `native` redirect when it is the
 * reverse-DNS of the client URI host and carries NO authority, so the redirect
 * is `cc.jackg.tumult:/auth/callback` (single slash), never
 * `cc.jackg.tumult://auth/callback`.
 */
export function customSchemeFor(clientUri: string | undefined = envClientUri()): string | null {
    const host = getAppLinkHost(clientUri);
    return host ? host.split(".").reverse().join(".") : null;
}

const CALLBACK_PATH = "/auth/callback";

/** The in-app callback path for a parsed callback URL, or null if it is not one. */
function callbackAppPath(parsed: URL): string | null {
    if (parsed.pathname !== CALLBACK_PATH && !parsed.pathname.endsWith(CALLBACK_PATH)) return null;
    return `${CALLBACK_PATH}${parsed.search}${parsed.hash}`;
}

export function normalizeToAppPath(url: string, clientUri?: string): string | null {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return null;
    }
    // Android HTTPS App Link on the configured client host.
    const appLinkHost = getAppLinkHost(clientUri);
    if (appLinkHost && parsed.protocol === "https:" && parsed.hostname === appLinkHost) {
        return callbackAppPath(parsed);
    }
    // iOS private-use scheme, reverse-DNS of the configured client host, in
    // the authority-free form MAS registers (`scheme:/path`).
    const scheme = customSchemeFor(clientUri);
    if (scheme && parsed.protocol === `${scheme}:` && !parsed.host) {
        return callbackAppPath(parsed);
    }
    return null;
}

export type MobileBackHandler = () => boolean;

type BackRouter = {
    options: { history: { state?: { back?: unknown } | null } };
    back: () => void;
};

export function shouldHandleMobileBack(
    router: BackRouter,
    onBack?: () => boolean,
): "consumed" | "back" | "noop" {
    if (onBack?.()) return "consumed";
    const state = router.options.history.state as { back?: unknown } | undefined;
    if (state?.back != null) return "back";
    return "noop";
}

let backHandler: (() => boolean) | undefined;
let deepLinksSetup = false;

export function setMobileBackHandler(handler?: () => boolean): void {
    backHandler = handler;
}

export function setupMobileDeepLinks(router: Router): void {
    const isMobile = import.meta.env.VITE_MOBILE === "1";
    if (!isMobile || deepLinksSetup) return;
    deepLinksSetup = true;

    void import("@capacitor/app")
        .then(({ App }) => {
            const handleUrl = (url: string): void => {
                const appPath = normalizeToAppPath(url);
                if (!appPath) return;
                // Both platforms log in through Capacitor Browser outside the
                // WebView; dismiss the tab/sheet before completing the callback.
                if (appPath.startsWith("/auth/callback")) {
                    void import("@capacitor/browser")
                        .then(({ Browser }) => Browser.close())
                        .catch(() => undefined);
                }
                void router.replace(appPath);
            };

            // Cold start: app opened via URL
            void App.getLaunchUrl()
                .then((res: { url?: string } | undefined) => {
                    if (res?.url) handleUrl(res.url);
                })
                .catch(() => {
                    // ignore
                });

            App.addListener("appUrlOpen", (event: { url: string }) => {
                handleUrl(event.url);
            });

            // Android hardware/system back button: let the app consume it first.
            // Treat back like Escape: close in-app surfaces, navigate back in
            // router history when possible, but never exit/minimize the app.
            App.addListener("backButton", () => {
                const action = shouldHandleMobileBack(router, backHandler);
                if (action === "back") router.back();
            });
        })
        .catch(() => {
            // Capacitor App plugin not available (e.g. plain web build in some contexts)
        });
}
