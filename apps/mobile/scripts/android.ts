/**
 * Convenience: build web (mobile), cap sync android, then open Android Studio
 * or run. This is a thin wrapper; you can also run the steps manually.
 */
import { spawnSync } from "node:child_process";

function run(cmd: string, args: string[]) {
    const res = spawnSync(cmd, args, { stdio: "inherit", shell: false });
    if (res.status !== 0) process.exit(res.status ?? 1);
}

run(process.execPath, ["scripts/build-web.ts"]);
run("npx", ["cap", "sync", "android"]);
console.log("Done. Next: npx cap open android (or npx cap run android)");
