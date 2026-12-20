/**
 * Mobile (Capacitor) deep link handling for OAuth callbacks.
 *
 * When the OS hands back the OAuth callback — Android's HTTPS App Link or
 * iOS's `https://…/auth/callback` Universal Link — Capacitor fires `appUrlOpen`. We normalize
 * the URL to an in-app path (`/auth/callback?...`) and navigate the router
 * there so `CallbackView` can call `completeLogin()`.
 */
import type { Router } from "vue-router";

function getAppLinkHost(
    clientUri: string | undefined = (import.meta as { env?: { VITE_CLIENT_URI?: string } }).env?.VITE_CLIENT_URI,
): string | null {
    if (!clientUri) return null;
    try {
        const parsed = new URL(clientUri);
        return parsed.protocol === "https:" ? parsed.hostname : null;
    } catch {
        return null;
    }
}

export function normalizeToAppPath(url: string, clientUri?: string): string | null {
    try {
        const parsed = new URL(url);
        const appLinkHost = getAppLinkHost(clientUri);
        // HTTPS App Link: https://<VITE_CLIENT_URI host>/auth/callback?...
        if (appLinkHost && parsed.protocol === "https:" && parsed.hostname === appLinkHost) {
            if (parsed.pathname === "/auth/callback" || parsed.pathname.endsWith("/auth/callback")) {
                return `/auth/callback${parsed.search || ""}${parsed.hash || ""}`;
            }
        }
        // Legacy/custom scheme (kept for flexibility)
        if (parsed.protocol === "tumult:") {
            const path = parsed.pathname || "/";
            const search = parsed.search || "";
            const hash = parsed.hash || "";
            let appPath = "/auth/callback";
            if (parsed.host === "callback" || path === "/callback" || path.endsWith("/callback")) {
                appPath = "/auth/callback";
            } else if (parsed.host === "auth" && (path === "/callback" || path === "/")) {
                appPath = "/auth/callback";
            } else if (path.startsWith("/")) {
                appPath = path;
            }
            return `${appPath}${search}${hash}`;
        }
        return null;
    } catch {
        return null;
    }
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
