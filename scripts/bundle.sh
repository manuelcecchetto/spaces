#!/bin/sh
# Builds Spaces.app, which runs on its own: the kernel, the brain with its packages and its own Node, the
# original app it starts from, and the icon. It is signed ad hoc, or for notarization with the Developer ID that
# SPACES_SIGN_IDENTITY names (scripts/sign.sh; scripts/dmg.sh notarizes).
# Usage: scripts/bundle.sh [release|debug]   (release by default)   →   target/<profile>/Spaces.app
set -eu
cd "$(dirname "$0")/.."
PROFILE=${1:-release}
case $PROFILE in
  # A release is given to other people: Rust's own file paths in it (where a panic happened) name no folder of this
  # Mac. A later prefix wins, so the home folder comes first and the more precise ones after it.
  release) RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/home --remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$HOME/.rustup=/rustup --remap-path-prefix=$PWD=/spaces" cargo build --release ;;
  debug) cargo build ;;
  *) echo "usage: scripts/bundle.sh [release|debug]" >&2; exit 2 ;;
esac

NODE=${SPACES_NODE:-$(command -v node || true)}
[ -n "$NODE" ] || { echo "no node on the PATH: install Node 24 or later, or set SPACES_NODE" >&2; exit 1; }
# The brain is TypeScript that Node runs as it is, which needs Node 24 or later.
"$NODE" -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error(`${process.execPath} is Node ${process.version}; the brain needs 24 or later`); process.exit(1) }'
[ -d brain/node_modules ] || { echo "the brain's packages are missing: run npm --prefix brain install" >&2; exit 1; }

VERSION=$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml | head -n 1)
APP="target/$PROFILE/Spaces.app"
NEW="$APP.new"
RES="$NEW/Contents/Resources"
rm -rf "$NEW"
mkdir -p "$NEW/Contents/MacOS" "$RES"
cp "target/$PROFILE/spaces" "$NEW/Contents/MacOS/Spaces"
cp assets/icon.icns "$RES/icon.icns"
cp "$NODE" "$RES/node"
# The brain finds the original app at brain/../seed, as in the repository. What .gitignore leaves out (generated
# types, logs, pid files) stays out; the packages are copied whole, without the type declarations.
rsync -a --exclude-from=.gitignore seed brain "$RES/"
# Not /node_modules inside it: `ln -s` onto a folder that is there leaves a link to another checkout in it, and the
# signature check refuses an app with a link out of it. Not jiti's compile cache (.cache): it names the path of the Mac that filled it. The trailing slash copies what node_modules holds, also when it is a link to another checkout's (a worktree).
rm -rf "$RES/brain/node_modules"
rsync -a --exclude=@types --exclude=.cache --exclude=/node_modules brain/node_modules/ "$RES/brain/node_modules/"
# A git for a Mac without one (scripts/git.sh, brain/src/git.ts).
GIT=$(sh scripts/git.sh)
rsync -a "$GIT/" "$RES/git/"
# Tools the agent's shell reaches for that a Mac does not have: ripgrep (scripts/rg.sh). Last on the PATH.
RG=$(sh scripts/rg.sh)
mkdir -p "$RES/bin"
rsync -a "$RG/" "$RES/bin/"
# The licences of everything compiled or copied in (scripts/licenses.mjs), and Spaces' own.
"$NODE" scripts/licenses.mjs "$RES/THIRD-PARTY-LICENSES.txt"
cp LICENSE NOTICE "$RES/"
# No Swift toolchain needed on the person's Mac. sign.sh re-signs every Mach-O for a distribution build.
sh scripts/on-device.sh "$RES/bin"

cat > "$NEW/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Spaces</string>
  <key>CFBundleDisplayName</key><string>Spaces</string>
  <key>CFBundleIdentifier</key><string>dev.pigna.spaces</string>
  <key>CFBundleExecutable</key><string>Spaces</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <!-- A space's web page may ask for them (a call, a recorder): WebKit asks the person first, then macOS once. Without
       these macOS ends the app at the first request. -->
  <key>NSCameraUsageDescription</key><string>A space you open may use the camera, such as for a call.</string>
  <key>NSMicrophoneUsageDescription</key><string>A space you open may use the microphone, such as for a call or a voice note.</string>
  <!-- spaces://pair#… links open Spaces: Settings › Devices on another computer copies one (src/kernel.rs, connect). -->
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key><string>dev.pigna.spaces.pair</string>
      <key>CFBundleURLSchemes</key><array><string>spaces</string></array>
    </dict>
  </array>
</dict>
</plist>
PLIST

if [ -n "${SPACES_SIGN_IDENTITY:-}" ]; then sh scripts/sign.sh "$NEW"; else codesign --force --sign - "$NEW"; fi
rm -rf "$APP"
mv "$NEW" "$APP"
echo "$APP ($(du -sh "$APP" | cut -f1))"
