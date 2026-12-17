import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
    appId: "io.github.jackgraddon.tumult",
    appName: "Tumult",
    webDir: "www",
    bundledWebRuntime: false,
    android: {
        // Android 15+ enforces edge-to-edge. Capacitor's default ("disable")
        // leaves the WebView under the status/navigation bars, where CSS
        // env(safe-area-inset-*) resolves to 0 in Android WebView. Forcing
        // margins insets the WebView itself so the whole app stays tappable.
        adjustMarginsForEdgeToEdge: "force",
    },
};

export default config;
