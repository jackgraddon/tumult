/**
 * Build `apps/web` for the mobile app (Capacitor): the web app's own Vite config,
 * with `VITE_MOBILE=1` (see `apps/web/vite.config.ts` / `apps/web/src/chat.real.ts`)
 * and the output written to `apps/mobile/www/`, which Capacitor serves.
 *
 *   node scripts/build-web.ts          → www/       (real client; needs VITE_CLIENT_URI)
 *
 * Requires `VITE_CLIENT_URI` in the repo-root env (see `.env.example`).
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = join(appRoot, "..", "..");

for (const pkg of ["@tumult/core", "@tumult/theme"]) {
    const dep = spawnSync("pnpm", ["--filter", pkg, "build"], {
        cwd: repoRoot,
        stdio: "inherit",
        env: process.env,
    });
    if (dep.status !== 0) process.exit(dep.status ?? 1);
}

const res = spawnSync(
    "pnpm",
    ["--filter", "@tumult/web", "exec", "vite", "build", "--outDir", join(appRoot, "www")],
    {
        cwd: repoRoot,
        stdio: "inherit",
        env: { ...process.env, VITE_MOBILE: "1" },
    },
);
if (res.status !== 0) process.exit(res.status ?? 1);
console.log("built www/ (VITE_MOBILE=1)");
