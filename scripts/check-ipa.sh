#!/bin/sh
# Read back the signed archive, not the build directory. Use a fresh extraction.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd -P)
mkdir "$2"
/usr/bin/ditto -x -k "$1" "$2"
cd "$2"
app=Payload/Spaces.app
watch=$app/Watch/SpacesWatch.app
widget=$watch/PlugIns/SpacesWidgets.appex
if [ -d "$widget" ]; then codesign --verify --strict "$widget"; fi
if [ -d "$watch" ]; then codesign --verify --strict --deep "$watch"; fi
codesign --verify --strict --deep "$app"

# Scan raw bytes (all slices, including paths after NULs). Never print the match.
python3 -I - "$root" <<'PY'
import os, sys
from pathlib import Path

roots = [os.fsencode(p) + b'/' for p in (
    '/Users', '/Volumes', '/var/folders', '/DerivedData', '/Build/Intermediates.noindex',
    Path.home(), sys.argv[1],
)]
failed = False
for path in Path('.').rglob('*'):
    if path.is_file():
        data = path.read_bytes()
        if any(root in data for root in roots):
            print(f"Private build path in {path}")
            failed = True
if failed:
    raise SystemExit(1)
PY
