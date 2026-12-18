#!/usr/bin/env bash
# Build the Tumult iOS IPA for SideStore/LiveContainer.
#
# SideStore signs IPAs on device, so this produces an UNSIGNED IPA — do not
# add a development team or distribution certificate here. The archive is
# built with CODE_SIGNING_ALLOWED=NO and packaged as-is.
#
# Output: apps/mobile/ios/build/Tumult-unsigned.ipa
#
# Requires: Xcode (with the iOS platform), CocoaPods (`pod`), Node 22+, pnpm,
# and VITE_CLIENT_URI in the repo-root env (see .env.example).
set -euo pipefail

MOBILE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "$MOBILE_DIR/../.." && pwd)"
IOS_DIR="$MOBILE_DIR/ios"
BUILD_DIR="$IOS_DIR/build"
SCHEME="App"
WORKSPACE="$IOS_DIR/App/App.xcworkspace"
ARCHIVE="$BUILD_DIR/Tumult.xcarchive"
IPA="$BUILD_DIR/Tumult-unsigned.ipa"

echo "==> Building web (VITE_MOBILE=1)"
cd "$REPO_ROOT"
pnpm --filter @tumult/mobile build:web

echo "==> Syncing Capacitor (iOS)"
cd "$MOBILE_DIR"
npx cap sync ios

echo "==> Archiving (unsigned; SideStore signs on device)"
mkdir -p "$BUILD_DIR"
rm -rf "$ARCHIVE"
xcodebuild \
    -workspace "$WORKSPACE" \
    -scheme "$SCHEME" \
    -configuration Release \
    -destination 'generic/platform=iOS' \
    -archivePath "$ARCHIVE" \
    archive \
    CODE_SIGNING_ALLOWED=NO \
    CODE_SIGN_IDENTITY=

echo "==> Packaging IPA"
rm -rf "$BUILD_DIR/Payload"
rm -f "$IPA"
mkdir -p "$BUILD_DIR/Payload"
# The Xcode project names the app "App"; SideStore reads the bundle from
# Info.plist, but the payload dir is conventionally named after the app, so
# rename it to Tumult.app.
cp -R "$ARCHIVE/Products/Applications/App.app" "$BUILD_DIR/Payload/Tumult.app"
(cd "$BUILD_DIR" && zip -q -r -y "$IPA" Payload)
rm -rf "$BUILD_DIR/Payload"

echo "Done: $IPA"
