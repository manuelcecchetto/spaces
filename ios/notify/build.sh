#!/bin/sh
# Builds the notification extension (main.m) into <app>/PlugIns/SpacesNotify.appex, unsigned: the caller signs it
# with its profile before the app (scripts/ipa.sh, or a device build's bundle script). Usage: ios/notify/build.sh <app>
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
APP=$1; [ -d "$APP" ] || { echo "usage: build.sh <Spaces.app>" >&2; exit 1; }
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
X=$APP/PlugIns/SpacesNotify.appex
rm -rf "$X"; mkdir -p "$X"
xcrun --sdk iphoneos clang -fobjc-arc -arch arm64 -mios-version-min=17.0 -O2 \
  -fapplication-extension -e _NSExtensionMain \
  -framework Foundation -framework UserNotifications -framework Security \
  "$HERE/main.m" -o "$X/SpacesNotify"
cp "$HERE/Info.plist" "$X/Info.plist"
[ -n "${VERSION:-}" ] && /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$X/Info.plist"
[ -n "${BUILD:-}" ] && /usr/libexec/PlistBuddy -c "Set :CFBundleVersion $BUILD" "$X/Info.plist"
plutil -convert binary1 "$X/Info.plist"
echo "$X"
