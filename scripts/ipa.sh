#!/bin/sh
# Builds the iPhone app for the App Store and TestFlight: target/ios/Spaces.ipa, signed with the team's Apple
# Distribution certificate and its App Store profile. With UPLOAD=1 it also sends it to App Store Connect.
#
# Needs: the iOS release binary (cargo build --release --target aarch64-apple-ios --bin spaces, with the private
# toolchain AGENTS.md names), Xcode, and in ~/.spaces-signing (SPACES_SIGNING): appstore.mobileprovision, asc.json and
# its AuthKey_<id>.p8 (App Store Connect API key), keychain-password for SPACES_SIGN_KEYCHAIN, and
# notify-appstore.mobileprovision (the notification extension, app.usespaces.phone.notify).
# The version is Cargo.toml's; the build number is the time (BUILD=<n> to choose one), since every upload needs a
# higher one. Usage: sh scripts/ipa.sh
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SIGNING=${SPACES_SIGNING:-$HOME/.spaces-signing}
KEYCHAIN=${SPACES_SIGN_KEYCHAIN:-$HOME/Library/Keychains/spaces-codesign.keychain-db}
# The first Apple Distribution identity in the signing keychain, unless SPACES_IOS_IDENTITY names one: no person's
# name is written here.
IDENTITY=${SPACES_IOS_IDENTITY:-$(security find-identity -v -p codesigning "$KEYCHAIN" 2>/dev/null | sed -n 's/.*"\(Apple Distribution: .*\)"$/\1/p' | head -n 1)}
[ -n "$IDENTITY" ] || { echo "no Apple Distribution identity in $KEYCHAIN: set SPACES_IOS_IDENTITY" >&2; exit 1; }
BINARY=${SPACES_IOS_BINARY:-$ROOT/target/aarch64-apple-ios/release/spaces}
export DEVELOPER_DIR=${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}
OUT=$ROOT/target/ios; WORK=$OUT/work; APP=$WORK/Payload/Spaces.app
P=/usr/libexec/PlistBuddy
VERSION=$(sed -n 's/^version = "\(.*\)"/\1/p' "$ROOT/Cargo.toml" | head -1)
BUILD=${BUILD:-$(date -u +%Y%m%d%H%M)}

[ -f "$BINARY" ] || { echo "No iOS binary at $BINARY" >&2; exit 1; }
rm -rf "$WORK"; mkdir -p "$APP" "$OUT"
cp "$BINARY" "$APP/Spaces"
cp "$ROOT/ios/Info.plist" "$ROOT/ios/PrivacyInfo.xcprivacy" "$APP/"
cp "$SIGNING/appstore.mobileprovision" "$APP/embedded.mobileprovision"

# The icon: an asset catalog of the one 1024-pixel picture, which actool turns into Assets.car and the sizes iOS
# reads from the bundle; its partial Info.plist names them.
CAT=$WORK/Assets.xcassets; mkdir -p "$CAT/AppIcon.appiconset"
cp "$ROOT/ios/AppIcon.png" "$CAT/AppIcon.appiconset/AppIcon.png"
printf '{"info":{"author":"xcode","version":1}}' > "$CAT/Contents.json"
printf '{"images":[{"filename":"AppIcon.png","idiom":"universal","platform":"ios","size":"1024x1024"}],"info":{"author":"xcode","version":1}}' \
  > "$CAT/AppIcon.appiconset/Contents.json"
xcrun actool "$CAT" --compile "$APP" --platform iphoneos --minimum-deployment-target 17.0 \
  --target-device iphone --app-icon AppIcon --output-partial-info-plist "$WORK/icon.plist" \
  --output-format human-readable-text --notices --warnings --errors > "$WORK/actool.txt" || { cat "$WORK/actool.txt"; exit 1; }

# What the App Store reads of the bundle besides ios/Info.plist: the version, the platform and the SDK it was built
# with, iPhone only, and the icon actool made.
I=$APP/Info.plist
$P -c "Set :CFBundleShortVersionString $VERSION" -c "Set :CFBundleVersion $BUILD" "$I"
$P -c "Delete :CFBundleIcons" "$I"
$P -c "Merge $WORK/icon.plist" "$I"
SDK=$(xcrun --sdk iphoneos --show-sdk-version)
XCODE=$(xcodebuild -version | sed -n 's/^Xcode \([0-9]*\)\.\([0-9]*\).*/\1\20/p')
for kv in "CFBundleSupportedPlatforms array" "UIDeviceFamily array"; do $P -c "Add :${kv% *} ${kv#* }" "$I"; done
$P -c "Add :CFBundleSupportedPlatforms:0 string iPhoneOS" -c "Add :UIDeviceFamily:0 integer 1" "$I"
# The SDK and Xcode it was built with, which the App Store requires of the app and of every extension in it.
built_with() { # <Info.plist>
  $P -c "Add :DTPlatformName string iphoneos" -c "Add :DTPlatformVersion string $SDK" \
    -c "Add :DTSDKName string iphoneos$SDK" -c "Add :DTSDKBuild string $(xcrun --sdk iphoneos --show-sdk-build-version)" \
    -c "Add :DTPlatformBuild string $(xcrun --sdk iphoneos --show-sdk-build-version)" \
    -c "Add :DTXcode string $XCODE" -c "Add :DTXcodeBuild string $(xcodebuild -version | sed -n 's/^Build version //p')" \
    -c "Add :DTCompiler string com.apple.compilers.llvm.clang.1_0" \
    -c "Add :BuildMachineOSBuild string $(sw_vers -buildVersion)" "$1"
}
built_with "$I"
plutil -convert binary1 "$I"
plutil -lint "$I" >/dev/null

# Signed with the profile's own entitlements (beta-reports-active lets TestFlight take it), the keychain groups
# narrowed to the app's own and the one it shares with its notification extension (the push sealing key, src/push.rs).
SHARED=SZZ5WBV4PY.app.usespaces.shared
security cms -D -i "$APP/embedded.mobileprovision" > "$WORK/profile.plist"
$P -x -c "Print :Entitlements" "$WORK/profile.plist" > "$WORK/entitlements.plist"
$P -c "Delete :keychain-access-groups" -c "Add :keychain-access-groups array" -c "Add :keychain-access-groups:0 string SZZ5WBV4PY.app.usespaces.phone" \
  -c "Add :keychain-access-groups:1 string $SHARED" "$WORK/entitlements.plist"
"$ROOT/ios/push-environment.sh" prepare "$APP" "$WORK/entitlements.plist" production
security unlock-keychain -p "$(cat "$SIGNING/keychain-password")" "$KEYCHAIN"
# The notification extension (ios/notify), which opens pushes sealed by the Mac, with its own App Store profile.
NX=$(VERSION=$VERSION BUILD=$BUILD "$ROOT/ios/notify/build.sh" "$APP")
built_with "$NX/Info.plist"; $P -c "Add :UIDeviceFamily array" -c "Add :UIDeviceFamily:0 integer 1" "$NX/Info.plist"
cp "$SIGNING/notify-appstore.mobileprovision" "$NX/embedded.mobileprovision"
security cms -D -i "$NX/embedded.mobileprovision" > "$WORK/notify-profile.plist"
$P -x -c "Print :Entitlements" "$WORK/notify-profile.plist" > "$WORK/notify-entitlements.plist"
$P -c "Delete :keychain-access-groups" -c "Add :keychain-access-groups array" -c "Add :keychain-access-groups:0 string $SHARED" "$WORK/notify-entitlements.plist"
codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" --entitlements "$WORK/notify-entitlements.plist" "$NX"
codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" --entitlements "$WORK/entitlements.plist" "$APP"
codesign --verify --strict --deep "$APP"

# The Apple Watch app (watch/, built with xcodebuild for watchos): a companion, signed with its own App Store
# profile, inside the phone app's Watch folder. Set WATCH_APP to the built SpacesWatch.app to include it.
if [ -n "${WATCH_APP:-}" ]; then
  WA=$APP/Watch/SpacesWatch.app
  mkdir -p "$APP/Watch"
  sh "$ROOT/scripts/stage-watch.sh" "$WATCH_APP" "$WA"
  security unlock-keychain -p "$(cat "$SIGNING/keychain-password")" "$KEYCHAIN"
  # The watch app and its complications (PlugIns/SpacesWidgets.appex) share their cache through one keychain group:
  # each is signed with its profile's entitlements, its keychain groups narrowed to that one (the profile allows any
  # group of the team).
  GROUP=SZZ5WBV4PY.app.usespaces.shared
  sign_watch() { # <bundle> <profile file> <name>
    cp "$SIGNING/$2" "$1/embedded.mobileprovision"
    $P -c "Set :CFBundleShortVersionString $VERSION" -c "Set :CFBundleVersion $BUILD" "$1/Info.plist"
    security cms -D -i "$1/embedded.mobileprovision" > "$WORK/$3-profile.plist"
    $P -x -c "Print :Entitlements" "$WORK/$3-profile.plist" > "$WORK/$3-entitlements.plist"
    $P -c "Delete :keychain-access-groups" -c "Add :keychain-access-groups array" -c "Add :keychain-access-groups:0 string $GROUP" "$WORK/$3-entitlements.plist"
    codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" --entitlements "$WORK/$3-entitlements.plist" "$1"
  }
  if [ -d "$WA/PlugIns/SpacesWidgets.appex" ]; then
    sign_watch "$WA/PlugIns/SpacesWidgets.appex" watch-widgets-appstore.mobileprovision widgets
  fi
  sign_watch "$WA" watch-appstore.mobileprovision watch
  codesign --force --timestamp --keychain "$KEYCHAIN" --sign "$IDENTITY" --entitlements "$WORK/entitlements.plist" "$APP"
  codesign --verify --strict --deep "$APP"
fi

# The optional Watch step signs the phone again. Check the signature that will actually ship.
"$ROOT/ios/push-environment.sh" verify "$APP"
# Only promote the exact archive that passed the privacy and nested signature checks.
(cd "$WORK" && /usr/bin/ditto -c -k --sequesterRsrc --keepParent Payload Spaces.ipa)
sh "$ROOT/scripts/check-ipa.sh" "$WORK/Spaces.ipa" "$WORK/extracted"
mv -f "$WORK/Spaces.ipa" "$OUT/Spaces.ipa"
echo "$OUT/Spaces.ipa $VERSION ($BUILD)"

# altool reads the key as AuthKey_<id>.p8 from API_PRIVATE_KEYS_DIR.
if [ "${UPLOAD:-0}" = 1 ]; then
  KEY=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["keyId"])' "$SIGNING/asc.json")
  ISSUER=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["issuerId"])' "$SIGNING/asc.json")
  API_PRIVATE_KEYS_DIR=$SIGNING xcrun altool --validate-app -f "$OUT/Spaces.ipa" -t ios --apiKey "$KEY" --apiIssuer "$ISSUER"
  API_PRIVATE_KEYS_DIR=$SIGNING xcrun altool --upload-app -f "$OUT/Spaces.ipa" -t ios --apiKey "$KEY" --apiIssuer "$ISSUER"
fi
