#!/bin/sh
# Release builds keep the debug map even when Xcode also writes dSYMs.
# Leave both build products and dSYMs in DerivedData, outside Payload.
set -eu
[ ! -e "$2" ] || { echo "Watch staging destination already exists" >&2; exit 1; }
# A symlink in the input must never route strip or signing back into the build.
python3 -I -c 'import shutil, sys; shutil.copytree(sys.argv[1], sys.argv[2])' "$1" "$2"
strip_copy() {
  if codesign -d "$1" 2>/dev/null; then
    echo "Expected an unsigned Watch executable: ${1##*/}" >&2
    exit 1
  fi
  before=$(xcrun dwarfdump --uuid "$1")
  xcrun strip -S "$1"
  after=$(xcrun dwarfdump --uuid "$1")
  [ -n "$before" ] && [ "$before" = "$after" ] || { echo "Watch UUID mismatch" >&2; exit 1; }
}
strip_copy "$2/SpacesWatch"
widget=$2/PlugIns/SpacesWidgets.appex
if [ -d "$widget" ]; then strip_copy "$widget/SpacesWidgets"; fi
