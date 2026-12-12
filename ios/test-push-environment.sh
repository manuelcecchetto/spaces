#!/bin/sh
# Local signing regression on macOS. No provisioning profile, Apple account or device.
set -eu
route=$(dirname "$0")/push-environment.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
app=$work/Example.app
info=$app/Info.plist
ent=$work/entitlements.plist
mkdir -p "$app"
plutil -create binary1 "$info"
plutil -insert CFBundleExecutable -string Example "$info"
plutil -insert CFBundleIdentifier -string example.test "$info"
printf 'int main(void) { return 0; }\n' | xcrun clang -Os -x c - -o "$app/Example"
plutil -create xml1 "$ent"
reject() {
  if "$route" "$@" >/dev/null 2>&1; then echo "unexpectedly accepted: $1" >&2; exit 1; fi
}
sign() { codesign --force --sign - --timestamp=none --entitlements "$ent" "$app"; }
reject prepare "$app" "$ent" production
plutil -insert aps-environment -string unknown "$ent"
reject prepare "$app" "$ent" production
for service in development production; do
  plutil -replace aps-environment -string "$service" "$ent"
  if [ "$service" = development ]; then reject prepare "$app" "$ent" production; fi
  "$route" prepare "$app" "$ent" "$service"
  sign
  "$route" verify "$app"
done
# Same executable and valid signature, but a stale production route after re-signing.
plutil -replace aps-environment -string development "$ent"
sign
codesign --verify --strict "$app"
reject verify "$app"
echo "Verified both routes. Missing, invalid and mismatched signing values rejected."
