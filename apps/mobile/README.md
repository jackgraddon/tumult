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

## OAuth redirect (HTTPS App Link)
- Mobile uses redirect URI `https://<VITE_CLIENT_URI host>/auth/callback` and registers as `native`.
- This avoids custom-scheme redirects (`tumult://` is not accepted by MAS by default), so no homeserver/MAS configuration is required by the person using the client.
- Android catches the callback via an App Links intent filter (`android:autoVerify`, `https://tumult.jackg.cc/auth/callback`) in `android/app/src/main/AndroidManifest.xml`. The host must serve `/.well-known/assetlinks.json` with this app's signing certificate fingerprint.
- The web app listens for deep links via `@capacitor/app` (`App.getLaunchUrl` / `appUrlOpen`) and normalizes them to `/auth/callback`.

## Android APK output names
`android/app/build.gradle` renames the output APKs so they carry the project
identity instead of the default `app-debug.apk` / `app-release.apk`:
- release → `Tumult.apk`
- debug → `Tumult-debug.apk`

## iOS icon variants (dark + tinted)
The `AppIcon.appiconset` ships three variants so iOS 18+ can apply the
home-screen customization (dark/tinted appearance, the analog of Android
Material You):
- default (`AppIcon-512@2x.png`) — full-color icon on the opaque background
- dark (`AppIcon-512@2x-dark.png`) — glyph on a transparent background so the
  system-provided dark background shows through
- tinted (`AppIcon-512@2x-tinted.png`) — grayscale glyph on a transparent
  background so the system can tint it with the user's chosen color

Both variants are generated from the default icon's glyph by
`scripts/generate-icons.py` — re-run it whenever the default icon changes.
Full Liquid Glass layered icons (Icon Composer `.icon` files) are a separate,
design-tool-driven step.

## iOS IPA + SideStore/LiveContainer source
`scripts/build-ipa.sh` builds the web app, syncs Capacitor for iOS, archives
the app (unsigned — **SideStore signs IPAs on device**, so no development
team or distribution certificate is configured) and packages it as
`ios/build/Tumult.ipa`.

```sh
cd apps/mobile
bash scripts/build-ipa.sh
```

The resulting `ios/build/Tumult.ipa` is what gets published to the GitHub
Release and listed by the SideStore source:

1. **Publish the IPA** — push a `v*` tag; `.github/workflows/ipa.yml` builds
   the IPA on a macOS runner, attaches it to the GitHub Release, and
   regenerates `source.json` (downloadURL, size, sha256) from the built IPA.
2. **Add the source in SideStore/LiveContainer** — in SideStore, go to
   **Sources → +** and paste the raw URL of `source.json`:
   `https://raw.githubusercontent.com/jackgraddon/tumult/main/source.json`
   (or the `sidestore://source?url=...` link). The source must be publicly
   reachable — the repo and its releases need to be **public** for this to
   work, since SideStore fetches the IPA from the release URL on-device.
3. **Regenerate the manifest after a manual build** — after running
   `build-ipa.sh` and publishing the IPA to a release, run
   `node scripts/update-source.mjs --version <semver> --tag <tag>` to update
   `source.json` (size/sha256/version) so it always matches the published
   asset.

`source.json` at the repo root is the SideStore/AltSource manifest. Do not
hand-edit the size/sha256 fields — they are computed by `update-source.mjs`.

## Notes
- This is Milestone A scaffolding: “runs, logs in, can chat” is the goal; polish, notifications, and iOS are follow-ups.
- Crypto/WASM + IndexedDB behavior on WebView must be validated on real devices/emulators.
