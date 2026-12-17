# Tumult Mobile (Capacitor)

Android/iOS shell wrapping `apps/web` (Vite + Vue). This is the **mobile** build mode (`VITE_MOBILE=1`): redirects use `tumult://auth/callback`, app type is `native`.

## Prereqs
- Node 22+ (repo root) and pnpm
- Android Studio + SDK for Android builds
- A public **`VITE_CLIENT_URI`** (https) set in repo-root `.env.local` (see repo root `.env.example`). MAS rejects localhost as `client_uri`.

## Build web for mobile
From repo root:

```sh
pnpm --filter @tumult/mobile build:web
```

This writes the production web build to `apps/mobile/www/` (gitignored except `.gitkeep`).

## Add/sync Android
After the web build exists:

```sh
cd apps/mobile
npx cap add android   # only first time
npx cap sync android
npx cap open android
```

Or use the helper (build + sync):

```sh
pnpm --filter @tumult/mobile android
```

## OAuth redirect (tumult://)
- Mobile uses redirect URI `tumult://auth/callback` and registers as `native`.
- Android intent filter should be configured for scheme `tumult` (host `auth`, path `/callback`) — add in `android/app/src/main/AndroidManifest.xml` when setting up the native project.
- The web app listens for deep links via `@capacitor/app` (`App.getLaunchUrl` / `appUrlOpen`) and routes to `/auth/callback`.

## Notes
- This is Milestone A scaffolding: “runs, logs in, can chat” is the goal; polish, notifications, and iOS are follow-ups.
- Crypto/WASM + IndexedDB behavior on WebView must be validated on real devices/emulators.
