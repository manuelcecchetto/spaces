#!/bin/sh
# Builds Spaces.app and packs it in a disk image to share: target/release/Spaces-<arch>.dmg, for Macs of
# this one's kind (it carries this Mac's Node). With SPACES_SIGN_IDENTITY set to the Developer ID (and
# SPACES_SIGN_KEYCHAIN to its keychain), the app and the image are signed, the image is notarized by Apple with the
# notarytool profile SPACES_NOTARY_PROFILE (spaces-notary by default) and the ticket stapled to it, so another Mac
# opens it at once. Without, it is signed ad hoc and not notarized: on another Mac the first open is refused, and
# System Settings › Privacy & Security › Open Anyway lets it in (Control-click › Open no longer does from macOS 15).
# It carries no path of this Mac: bundle.sh remaps Rust's own, and the kernel compiles in none.
# The image opens as a window of its own: assets/dmg (drawn by scripts/dmg_art.py) behind the two icons.
# Usage: scripts/dmg.sh
set -eu
cd "$(dirname "$0")/.."
sh scripts/bundle.sh release
OUT="target/release/Spaces-$(uname -m).dmg"
rm -f "$OUT"
# The window the image opens as (its picture, its size, the app and Applications on their spots) is written by
# dmgbuild from scripts/dmg_settings.py: it writes Finder's .DS_Store itself, so no Finder is scripted. It is a Python
# package, kept at a fixed version in a virtual environment of its own under target/ (the first run needs the network).
# It still calls hdiutil, which macOS 27 calls deprecated on every run and still runs.
TOOLS=target/dmg-tools
if [ ! -x "$TOOLS/bin/dmgbuild" ]; then
  python3 -m venv "$TOOLS"
  "$TOOLS/bin/pip" install --quiet --disable-pip-version-check dmgbuild==1.6.5 ds_store==1.3.4 mac_alias==2.2.4
fi
"$TOOLS/bin/dmgbuild" -s scripts/dmg_settings.py -D "app=$PWD/target/release/Spaces.app" -D "root=$PWD" Spaces "$OUT"
if [ -n "${SPACES_SIGN_IDENTITY:-}" ]; then
  if [ -n "${SPACES_SIGN_KEYCHAIN:-}" ]; then
    codesign --force --timestamp --sign "$SPACES_SIGN_IDENTITY" --keychain "$SPACES_SIGN_KEYCHAIN" "$OUT"
  else
    codesign --force --timestamp --sign "$SPACES_SIGN_IDENTITY" "$OUT"
  fi
  # Apple's notary is asked with a stored profile, or, where there is no keychain to store one in (a build server),
  # with an App Store Connect key: SPACES_NOTARY_KEY (the .p8 file), SPACES_NOTARY_KEY_ID and SPACES_NOTARY_ISSUER.
  if [ -n "${SPACES_NOTARY_KEY:-}" ]; then
    set -- --key "$SPACES_NOTARY_KEY" --key-id "$SPACES_NOTARY_KEY_ID" --issuer "$SPACES_NOTARY_ISSUER"
  else
    set -- --keychain-profile "${SPACES_NOTARY_PROFILE:-spaces-notary}"
    if [ -n "${SPACES_SIGN_KEYCHAIN:-}" ]; then set -- "$@" --keychain "$SPACES_SIGN_KEYCHAIN"; fi
  fi
  # A refusal prints its id; `xcrun notarytool log <id> <profile>` says which file and why.
  xcrun notarytool submit "$OUT" "$@" --wait --timeout 1h | tee target/release/notarize.log
  rg -q "status: Accepted" target/release/notarize.log || { echo "Apple did not accept $OUT" >&2; exit 1; }
  xcrun stapler staple "$OUT"
  spctl --assess --type open --context context:primary-signature -v "$OUT"
fi
echo "$OUT ($(du -h "$OUT" | cut -f1))"
