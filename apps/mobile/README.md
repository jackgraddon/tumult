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
- Android catches the callback via an App Links intent filter (`android:autoVerify`, `https://tumult.jackg.cc/auth/callback`) in `android/app/src/main/AndroidManifest.xml`. The host must serve `/.well-known/assetlinks.json` with this app's signing certificate fingerprint(s).
- The web app listens for deep links via `@capacitor/app` and routes them to `/auth/callback`.

## iOS

```sh
cd apps/mobile
pnpm build:web
npx cap sync ios
cd ios/App && pod install
```

Then open `apps/mobile/ios/App/App.xcworkspace` in Xcode.

### OAuth redirect (iOS)
- Redirect URI: `tumult://auth/callback` (custom scheme), registered as a native OAuth client.
- Login opens the homeserver/MAS authorization page in an in-app `SFSafariViewController` sheet (`@capacitor/browser`).
- When iOS opens `tumult://auth/callback?...`, the app receives it via `@capacitor/app`, closes the browser sheet, and routes to `/auth/callback` to complete login.
- `tumult://` is declared in `ios/App/App/Info.plist` (`CFBundleURLTypes`).

## CI / releases
- `.github/workflows/mobile.yml` builds Android + iOS on `v*` tags and attaches packages to the GitHub release draft (raw assets).
- Android: APK (release-signed when signing secrets are configured, otherwise debug).
- iOS: unsigned `.ipa` for sideloading/testing (no Apple signing required). Signed/TestFlight distribution would need Apple certificates/profiles.

## Notes
- This is Milestone A scaffolding: “runs, logs in, can chat” is the goal; polish and notifications are follow-ups.
- Crypto/WASM + IndexedDB behavior on WebView must be validated on real devices.
