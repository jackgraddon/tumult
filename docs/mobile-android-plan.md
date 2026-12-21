# Android (and later iOS) mobile plan — Tumult

> **Status: historical plan, partly superseded.** The `tumult://` redirect
> described below was rejected by MAS (`invalid_redirect_uri`). The current
> design is Android over a verified HTTPS App Link and iOS over the
> reverse-DNS custom scheme `cc.jackg.tumult:/auth/callback` (no authority),
> because sideloading is the primary iOS install method and Universal Links
> need a paid Apple Developer team. See `apps/mobile/README.md` and
> `apps/web/src/mobile.ts` for the current contract; the rest of this document
> is kept for the build/tooling notes.

Branch: `feat/mobile-android` (created from `main`).

This document is the working plan for making Tumult buildable/runnable on **Android** first, with **iOS** later. It is written against the repo state at the time (Vite + Vue 3 web app, Electron desktop shell, MAS/OIDC auth).

## Goals and non-goals

### Goals (Milestone A — “buildable” on Android)
- A dedicated `apps/mobile` (Capacitor) that produces an **Android app** that **runs on a device/emulator**.
- **Working auth** via MAS/OIDC using a mobile redirect scheme: `tumult://...` (exact path chosen during implementation; examples below use `tumult://auth/callback`).
- After login, user can reach the main UI, **sync**, see rooms/timeline, and **send/receive text messages** (baseline chat).
- Basic usability is acceptable if not perfect (phone layout paths already exist in `packages/ui/src/shell/TumultShell.vue`).

### Non-goals for Milestone A
- Pixel-perfect mobile UI across all screens.
- Full parity for calls/media/voice beyond what happens to work; treat as validation items.
- **Notifications**: expected to be unreliable/non-trivial on iOS (“not quite possible yet”) and may need work on Android; **do not block Milestone A**.
- iOS build/release plumbing (planned for later milestone).

## Why Capacitor (chosen)
- Matches current stack: **Vite + Vue 3 + TypeScript** in `apps/web`, reuse of `packages/*`.
- Mirrors the existing pattern of “web build + native shell + glue” (desktop already does this with `app://tumult`).
- Avoids Tauri mobile risk noted in repo history (desktop rejected Tauri partly due to Linux WebRTC/webview concerns); mobile webviews add more variability.
- Avoids full rewrites (RN/Flutter) that conflict with “rock-solid modular web UI first”.

Rejected/secondary for now: Tauri mobile, Cordova, RN, Flutter, PWA-only as the primary packaging path.

## Current repo facts (relevant constraints)
- Web app: `apps/web` (Vite). Router: `createWebHistory()` in `apps/web/src/router.ts`. Auth callback route: `/auth/callback` (`CallbackView.vue`).
- Auth/client config: `apps/web/src/chat.real.ts`
  - Requires `VITE_CLIENT_URI` (public https URL you control; MAS rejects localhost as client URI). Build fails in non-fake mode if missing (`apps/web/vite.config.ts`).
  - Desktop mode: `VITE_DESKTOP=1` uses `DESKTOP_REDIRECT_URI = http://127.0.0.1/auth/callback` (registered as `native`) and Electron intercepts it (`apps/desktop/src/auth.ts`, `apps/web/src/desktop.ts`).
  - Web (non-desktop): `redirectUri = window.location.origin + "/auth/callback"`, `applicationType` is `web` if served over https else `native` for localhost http dev.
- Desktop serves built web from privileged `app://tumult` (custom scheme) with custom protocol handler; mobile (Capacitor) typically uses a WebView origin like `https://localhost` (verify per platform/config) — this changes CSP/origin assumptions vs desktop.
- CSP is defined in `apps/web/vite.config.ts` (meta injected at build; dev headers also set). Allows `wasm-unsafe-eval`, `blob:` script/workers/images/media patterns, `connect-src` includes `https/http/ws/wss`. Plugin sandbox uses `/sandbox.html` + `/sandbox.js` with its own CSP — must be revalidated in WebView.
- Crypto/WASM: `@matrix-org/matrix-sdk-crypto-wasm` is excluded from Vite optimizeDeps in dev and must remain an explicit dependency in `apps/web`. IndexedDB + “one MatrixClient per IndexedDB” is critical (AGENTS.md). Mobile WebView storage persistence/eviction is a **high-risk area** to test early.
- Calls/RTC: `livekit-client`, optional `VITE_ELEMENT_CALL_URL` iframe, native voice path toggled by `VITE_VOICE` (default on in real builds) — validate carefully on Android (permissions, background constraints).
- Phone/responsive: `TumultShell.vue` already has `data-layout="phone"` behavior; use it as the baseline for mobile UX.

## Proposed layout
Create a dedicated workspace app, for example:
- `apps/mobile/`
  - `package.json` (Capacitor deps + scripts)
  - `capacitor.config.ts` (or `.json`)
  - `android/` (generated; decide commit policy when created)
  - web output target: e.g. `apps/mobile/www` (common) **or** a repo-level dir like `apps/mobile-dist` — pick one and document it. Prefer keeping output inside `apps/mobile` for clarity.

Workspace: `pnpm-workspace.yaml` already includes `apps/*`, so `apps/mobile` is covered.

## Build/output strategy
Match the “web build + shell” pattern:

- Add a **mobile build mode** for `apps/web` (parallel to `VITE_DESKTOP=1`), e.g. **`VITE_MOBILE=1`**.
- Build command (conceptual): build `apps/web` with mobile env into the Capacitor `webDir`.
  - Example flow: `pnpm --filter @tumult/web build` run with `VITE_MOBILE=1` and a configurable output directory, OR a script in `apps/mobile` that sets env and runs the build with `--outDir`/Vite config override.
- Desktop remains unchanged (`VITE_DESKTOP=1` + `apps/desktop/scripts/build-web.ts`).

### Router/base path (must decide early)
`apps/web/src/router.ts` uses `createWebHistory()`. In a wrapped WebView this can be fragile depending on setup.

Options:
1. **Hash history** (`createWebHashHistory()`) — fastest to “it runs”; avoids some deep-link/base issues. Easiest first pass.
2. **History + `base: './'`** in Vite and `createWebHistory(import.meta.env.BASE_URL)` — cleaner URLs but needs careful validation (deep links, refresh behavior in WebView).

**Recommendation for Milestone A:** start with **hash history** if it unblocks quickly; revisit later if desired. If you prefer clean URLs, do (2) but plan extra testing time.

## OAuth / login redirect (`tumult://`) — core design

### Chosen scheme
- Use custom scheme: **`tumult://`** (per user decision).
- Proposed redirect URI (pick one, use consistently): **`tumult://auth/callback`**  
  (alternative: `tumult://callback` — confirm once before implementing and update all places.)

### `chat.real.ts` / platform branches (conceptual)
In `apps/web/src/chat.real.ts`, introduce a third mode alongside desktop/web:

- `const mobile = import.meta.env.VITE_MOBILE === "1";`
- `redirectUri`:
  - desktop: `DESKTOP_REDIRECT_URI` (`http://127.0.0.1/auth/callback`, intercepted by Electron)
  - mobile: `tumult://auth/callback` (or chosen value)
  - web: `${window.location.origin}/auth/callback`
- `applicationType`:
  - mobile: treat as **`native`** (custom app scheme; aligns with “native client” behavior like desktop’s native registration strategy for loopback). Confirm against MAS expectations for your deployment.
  - desktop: `native`
  - web: `web` if `https:` else `native` for localhost http dev (existing behavior)

Also ensure `VITE_CLIENT_URI` remains required (public https) for non-fake builds — unchanged.

### Handling the redirect in the app (Capacitor)
- Add plugin: `@capacitor/app` (for `appUrlOpen`, `getLaunchUrl`).
- On `appUrlOpen` (e.g. `tumult://auth/callback?code=...&state=...` or fragment form — **verify actual OIDC response shape** used by your MAS/IdP flow; current web flow uses the callback route as implemented in `CallbackView.vue`):
  - Parse URL and extract auth params.
  - Navigate the SPA to the callback route with the same query/fragment semantics the existing `CallbackView.vue` expects (or adapt `CallbackView.vue` to also accept params passed programmatically if needed).
- On cold start: call `App.getLaunchUrl()` and if it matches the callback, route into the same handler before/alongside normal app init.

### Android manifest (intent filter) — sketch
Add an intent filter for the scheme (exact host/path depends on chosen URI), e.g. for `tumult://auth/callback`:
- scheme: `tumult`
- host: `auth` (if using `tumult://auth/callback`) or adjust to match chosen URI

(Concrete XML to be added during implementation in `apps/mobile/android/.../AndroidManifest.xml`.)

### iOS notes (later)
- URL scheme or Universal Links/App Links equivalent; out of scope for Milestone A except keeping redirect design flexible.

## Capacitor project setup (concrete steps)
1. Create `apps/mobile/` with its own `package.json`.
2. Install dependencies (pin versions thoughtfully later): `@capacitor/core`, `@capacitor/cli`, `@capacitor/android`, `@capacitor/app`.
3. `npx cap init` (name/id — consider aligning with desktop `appId` style, e.g. `io.github.jackgraddon.tumult`, unless you prefer a different mobile id).
4. `npx cap add android`.
5. Configure `capacitor.config.ts`:
   - `webDir` → mobile web build output (inside `apps/mobile` or a clear path).
   - adjust `appId`/`appName` as chosen.
6. Scripts (examples):
   - `build:web`: build `apps/web` with `VITE_MOBILE=1` into `webDir`
   - `sync`: `cap sync android`
   - `open:android`: `cap open android`
   - `android`: build web + sync + run (or document steps)
7. Optional root scripts in repo root `package.json` for convenience.

## Validation checklist (Milestone A)
- [ ] Android debug build installs and launches on emulator and/or physical device.
- [ ] Login screen loads; can start MAS login.
- [ ] `tumult://` redirect returns to app and completes login (`CallbackView`/`completeLogin` flow succeeds).
- [ ] App reaches main shell (`TumultShell`) after restore/start.
- [ ] Sync works; rooms list/timeline render (phone layout acceptable).
- [ ] Can send a text message and receive one (basic round-trip).
- [ ] App restarts: session persistence behaves reasonably (document any known quirks).
- [ ] Crypto/WASM loads on device; no obvious IndexedDB/WASM startup failures in logs.

## High-risk / verify early (Android)
- **Crypto + WASM + IndexedDB**: `@matrix-org/matrix-sdk-crypto-wasm`, persistence, eviction, “one client per DB”. Test early on real hardware.
- **WebView origin/CSP**: confirm WASM (`wasm-unsafe-eval`), blob workers/scripts, plugin sandbox frame behavior under Capacitor origin.
- **Lifecycle/background**: backgrounding/kill behavior and reconnect (don’t over-engineer A, but note issues).
- **Permissions**: camera/mic only if testing calls; Android 13+ notification permission model (notifications deferred).
- **Cleartext**: Android network security defaults usually block cleartext HTTP; ensure homeservers are HTTPS in normal use (dev http may need extra config — avoid if possible).
- **Deep links**: cold start + warm start via `tumult://` both work.

## Milestone B (hardening, Android) — later
- Lifecycle/resume/sync reliability improvements.
- Storage/crypto persistence guidance and mitigations for eviction.
- Permissions UX (calls, media) and notification exploration (with realistic expectations).
- Performance on lower-end devices (WASM init, large rooms).

## Milestone C (iOS) — later
- Add iOS target via same Capacitor app once Android is stable.
- Expect WebView/platform differences and stricter background constraints.
- **Push notifications**: still a major constraint per current Matrix/Apple realities in practice for third-party clients; document limitations explicitly (do not promise parity).
- Universal Links/App Links + associated domains for deep links/callbacks.

## Open decisions to confirm during implementation
- Exact mobile redirect URI path: `tumult://auth/callback` vs `tumult://callback`.
- Router strategy: hash vs history+base for Milestone A.
- Whether to commit `apps/mobile/android/` to git (common for reproducible builds) or treat as generated.
- Final Android `applicationId` / app name strings.
- Whether to add any mobile-specific Vite config file vs env flags in existing `vite.config.ts`.

## Files likely touched (implementation reference)
- `apps/web/src/chat.real.ts` (add `VITE_MOBILE` branch for redirect URI + app type)
- `apps/web/src/router.ts` (only if changing history mode)
- `apps/web/vite.config.ts` (mobile mode env handling, possibly base/output notes; keep desktop/web behavior intact)
- New: `apps/mobile/*` (Capacitor config, scripts, Android project)
- New/edited: Android manifest for intent filter
- Docs: this file (`docs/mobile-android-plan.md`) and later `apps/mobile/README.md`

## References (in-repo)
- `AGENTS.md` (Matrix/OAuth traps, desktop/mobile scope notes, build gotchas)
- `apps/web/src/chat.real.ts`, `apps/web/vite.config.ts`, `apps/web/src/router.ts`
- `apps/desktop/src/auth.ts`, `apps/desktop/src/desktop.ts`, `apps/web/src/desktop.ts`
- `packages/ui/src/shell/TumultShell.vue` (phone layout)