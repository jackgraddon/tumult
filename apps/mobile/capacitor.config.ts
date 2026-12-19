import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
    appId: "io.github.jackgraddon.tumult",
    appName: "Tumult",
    webDir: "www",
    bundledWebRuntime: false,
    plugins: {
        LocalNotifications: {
            // Small icon shown in the status bar (drawable in the app resources).
            smallIcon: "ic_stat_icon",
        },
    },
};

export default config;
