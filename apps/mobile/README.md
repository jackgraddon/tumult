# Tumult Mobile (Capacitor)

Android/iOS shell wrapping `apps/web` (Vite + Vue). This is the **mobile** build mode (`VITE_MOBILE=1`).

## Prereqs
- Node 22+ (repo root) and pnpm
- Android Studio + SDK for Android builds
- Xcode + CocoaPods for iOS builds (macOS)
- A public **`VITE_CLIENT_URI`** (https) set in repo-root `.env.local` (see repo root `.env.example`). MAS rejects localhost as `client_uri`.

## Build web for mobile
From repo root:

```sh
pnpm --filter @tumult/mobile build:web
```

This writes the production web build to `apps/mobile/www/` (gitignored except `.gitkeep`).

## Android

```sh
cd apps/mobile
pnpm build:web
npx cap sync android
npx cap open android
```

Or use the helper:

```sh
pnpm --filter @tumult/mobile android
```

### OAuth redirect (Android)
- Redirect URI: `https://<VITE_CLIENT_URI host>/auth/callback` (HTTPS App Link), registered as a native OAuth client.
- No custom-scheme/MAS config is required by end users.
- Login opens the authorization URL in a Chrome Custom Tab via `@capacitor/browser`, not in the app's WebView. Navigating the WebView would keep the flow inside it, so the OS would never see the App Link and `appUrlOpen` would never fire.
- Android catches the callback via an App Links intent filter (`android:autoVerify`, `https://tumult.jackg.cc/auth/callback`) in `android/app/src/main/AndroidManifest.xml`. The host must serve `/.well-known/assetlinks.json` with the signing certificate fingerprint(s) of the **installed** APK (debug and release signers differ; sideloaded APKs are verified like any other). Check with `adb shell pm get-app-links io.github.jackgraddon.tumult` and compare `keytool -printcert -jarfile <apk>` SHA-256 against the file.
- The web app listens for deep links via `@capacitor/app`, closes the browser tab, and routes to `/auth/callback`.

## iOS

```sh
cd apps/mobile
pnpm build:web
npx cap sync ios
cd ios/App && pod install
```

Then open `apps/mobile/ios/App/App.xcworkspace` in Xcode.

### OAuth redirect (iOS)
- Redirect URI: `cc.jackg.tumult:/auth/callback` (custom scheme), registered as a native OAuth client. The scheme is the `VITE_CLIENT_URI` hostname in reverse-DNS notation with **no authority** (single slash) — `tumult.jackg.cc` → `cc.jackg.tumult` — the only shape MAS accepts for a private-use scheme (RFC 8252). The web app derives it from `VITE_CLIENT_URI` (`customSchemeFor` in `apps/web/src/mobile.ts`), but `ios/App/App/Info.plist` (`CFBundleURLTypes`) is static: if the client URI host changes, update both together.
- Login opens the homeserver/MAS authorization page in the Safari sheet (`SFSafariViewController`) via `@capacitor/browser`, outside the app's WebView.
- When iOS hands the callback back to the app, the app receives it via `@capacitor/app`, closes the browser sheet, and routes to `/auth/callback` to complete login.
- Universal Links are **parked**: they need the associated-domains entitlement, which needs a paid Apple Developer team. Sideloading (SideStore/Sideloadly, signed on device) is the primary iOS install method, so the custom scheme is the iOS path. No entitlement is needed for it.

## CI / releases
- `.github/workflows/mobile.yml` builds Android + iOS on `v*` tags and attaches packages to the GitHub release draft (raw assets).
- Android: APK (release-signed when signing secrets are configured, otherwise debug).
- iOS: unsigned `.ipa` for sideloading/testing (no Apple signing required). Signed/TestFlight distribution would need Apple certificates/profiles.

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
`ios/build/Tumult-unsigned.ipa`.

```sh
cd apps/mobile
bash scripts/build-ipa.sh
```

In CI (`.github/workflows/mobile.yml`, on a `v*` tag) the IPA is built the same
way but packaged as `Tumult-unsigned.ipa` and attached to the GitHub Release.
The SideStore source lists that asset:

1. **Publish the IPA** — push a `v*` tag; `.github/workflows/mobile.yml` builds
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
   `node scripts/update-source.mjs --version <semver> --tag <tag> [--ipa <path>] [--assetName <name>]`
   to update `source.json` (size/sha256/version) so it always matches the
   published asset.

`source.json` at the repo root is the SideStore/AltSource manifest. Do not
hand-edit the size/sha256 fields — they are computed by `update-source.mjs`.

## Notes
- This is Milestone A scaffolding: “runs, logs in, can chat” is the goal; polish is a follow-up.
- Crypto/WASM + IndexedDB behavior on WebView must be validated on real devices.
- **Notifications (Android):** the Web Notifications API is not available in Android WebView, so notifications use the `@capacitor/local-notifications` plugin (native local notifications — no external servers). The web app's `NotificationTracker` wraps the Web API where it works (desktop/browser) and falls back to the plugin on Android. Notification taps dispatch the same `tumult:notification-click` event, so the existing room-navigation handler works on both paths (a cold-start tap is held until the client has started, so it still routes to the room's guild).
  - These are LOCAL notifications: they only fire while the app process and its sync loop are alive. There is no push gateway/FCM, so once Android freezes or kills the backgrounded app, nothing arrives until it is reopened. OS push is deliberately out of scope.
  - The `tumult-messages` channel is created natively in `MainActivity.java` with `IMPORTANCE_HIGH`, vibration, and the user's **default notification sound** (`RingtoneManager`). The plugin cannot do that: its `createChannel` only accepts a sound file bundled in `res/raw`, so the system default URI has to be set from native code. The plugin's `createChannel` call is a no-op fallback.
  - Channel settings are immutable after creation. That is why the channel id is versioned: an install from before the native channel keeps its old silent channel unless a new id is used, and `MainActivity` deletes the legacy `tumult` channel on launch. Changing the sound or importance again means another new id.
  - The first run asks for the Android 13+ `POST_NOTIFICATIONS` permission. Settings → Notifications shows the current state and offers Enable when it is still undetermined; after a denial the OS prompt may not return, so the system settings page is the only way back.
  - iOS still cannot deliver notifications (APNs are paywalled); the plugin is installed and synced for iOS but is not wired up there.
