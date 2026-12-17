/**
 * Mobile (Capacitor) deep link handling for OAuth callbacks.
 *
 * When the OS opens `tumult://auth/callback?...`, Capacitor fires `appUrlOpen`.
 * We normalize the URL to an in-app path (`/auth/callback?...`) and navigate
 * the router there so `CallbackView` can call `completeLogin()`.
 */
import type { Router } from "vue-router";

function getAppLinkHost(): string | null {
    const uri = import.meta.env.VITE_CLIENT_URI;
    if (!uri) return null;
    try {
        const parsed = new URL(uri);
        return parsed.protocol === "https:" ? parsed.hostname : null;
    } catch {
        return null;
    }
}

function normalizeToAppPath(url: string): string | null {
    try {
        const parsed = new URL(url);
        const appLinkHost = getAppLinkHost();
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

export function setupMobileDeepLinks(router: Router): void {
    const isMobile = import.meta.env.VITE_MOBILE === "1";
    if (!isMobile) return;

    void import("@capacitor/app")
        .then(({ App }) => {
            // Cold start: app opened via URL
            void App.getLaunchUrl()
                .then((res: { url?: string } | undefined) => {
                    if (!res?.url) return;
                    const appPath = normalizeToAppPath(res.url);
                    if (appPath) void router.replace(appPath);
                })
                .catch(() => {
                    // ignore
                });

            App.addListener("appUrlOpen", (event: { url: string }) => {
                const appPath = normalizeToAppPath(event.url);
                if (!appPath) return;
                void router.replace(appPath);
            });
        })
        .catch(() => {
            // Capacitor App plugin not available (e.g. plain web build in some contexts)
        });
}
