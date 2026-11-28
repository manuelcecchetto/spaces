#!/bin/sh
# Signs a built Spaces.app for notarization with the Developer ID that SPACES_SIGN_IDENTITY names, found in
# SPACES_SIGN_KEYCHAIN when it is set. Apple's notary refuses an app with any program inside that is not signed
# with that identity, the hardened runtime and a secure timestamp, so every program is signed first, inside out,
# then Node and the app with what their engines need (scripts/entitlements).
# Usage: scripts/sign.sh <Spaces.app>
set -eu
cd "$(dirname "$0")/.."
APP=$1
RES="$APP/Contents/Resources"
: "${SPACES_SIGN_IDENTITY:?name the Developer ID to sign with}"
set -- --force --options runtime --timestamp --sign "$SPACES_SIGN_IDENTITY"
if [ -n "${SPACES_SIGN_KEYCHAIN:-}" ]; then set -- "$@" --keychain "$SPACES_SIGN_KEYCHAIN"; fi

# Apple's timestamp server now and then answers nothing ("A timestamp was expected but was not found"), so a
# signature is tried three times.
sign() {
  for TRY in 1 2 3; do
    if codesign "$@" 2>/dev/null; then return 0; fi
    sleep "$TRY"
  done
  codesign "$@"
}

# The programs are found by their first bytes (Mach-O, thin or universal), so one a package adds is not missed.
LIST=$(mktemp)
python3 scripts/macho.py "$RES" > "$LIST"
while IFS= read -r FILE; do
  [ "$FILE" = "$RES/node" ] && continue
  sign "$@" "$FILE" || { echo "could not sign $FILE" >&2; rm -f "$LIST"; exit 1; }
done < "$LIST"
echo "signed $(wc -l < "$LIST" | tr -d ' ') programs inside" >&2
rm -f "$LIST"
sign "$@" --entitlements scripts/entitlements/node.plist "$RES/node"
sign "$@" --entitlements scripts/entitlements/spaces.plist "$APP"
codesign --verify --strict --deep "$APP"
