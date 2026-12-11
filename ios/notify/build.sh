#!/bin/sh
# Builds the notification extension (main.swift) into <app>/PlugIns/SpacesNotify.appex, unsigned: the caller signs it
# with its profile before the app (scripts/ipa.sh, or a device build's bundle script). Usage: ios/notify/build.sh <app>
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
APP=$1; [ -d "$APP" ] || { echo "usage: build.sh <Spaces.app>" >&2; exit 1; }
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
X=$APP/PlugIns/SpacesNotify.appex
rm -rf "$X"; mkdir -p "$X"
# Swift for CryptoKit (see main.swift); iOS 17 carries the Swift runtime, so nothing is embedded.
xcrun --sdk iphoneos swiftc -target arm64-apple-ios17.0 -O -parse-as-library -application-extension \
  -Xlinker -e -Xlinker _NSExtensionMain \
  "$HERE/main.swift" -o "$X/SpacesNotify"
cp "$HERE/Info.plist" "$X/Info.plist"
[ -n "${VERSION:-}" ] && /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$X/Info.plist"
[ -n "${BUILD:-}" ] && /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$X/Info.plist"
plutil -convert binary1 "$X/Info.plist"
echo "$X"
