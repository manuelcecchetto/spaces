#!/bin/sh
# Local packaging regression: unsigned Release-watchos product and a fresh scratch directory.
set -eu
source=$1
mkdir "$2"
out=$(cd "$2" && pwd)
app=$out/Payload/Spaces.app
watch=$app/Watch/SpacesWatch.app
widget=PlugIns/SpacesWidgets.appex
mkdir -p "$app/Watch"
# A minimal device host lets codesign seal and verify the whole hierarchy without distribution keys.
echo 'int main(void) { return 0; }' | xcrun --sdk iphoneos clang -target arm64-apple-ios17 -x c - -o "$app/Spaces"
cp ios/Info.plist "$app/"
sign_archive() {
  for bundle in "$watch/$widget" "$watch" "$app"; do
    codesign --force --timestamp=none --sign - "$bundle"
  done
  (cd "$out" && ditto -c -k --sequesterRsrc --keepParent Payload "$1.ipa")
}
cp -R "$source" "$watch"
sign_archive original
if sh scripts/check-ipa.sh "$out/original.ipa" "$out/before" > "$out/rejected.log"; then
  echo "Expected original build paths" >&2
  exit 1
fi
for exe in SpacesWatch "$widget/SpacesWidgets"; do
  rg -Fx "Private build path in Payload/Spaces.app/Watch/SpacesWatch.app/$exe" "$out/rejected.log"
done
mv "$watch" "$out/original.app"
sh scripts/stage-watch.sh "$source" "$watch"
sign_archive staged
sh scripts/check-ipa.sh "$out/staged.ipa" "$out/after"
python3 -I - "$source" "$out" <<'PY'
import os, subprocess, sys
from pathlib import Path
source, out = map(Path, sys.argv[1:])
def uuids(p):
    rows = subprocess.check_output(['xcrun','dwarfdump','--uuid',p]).splitlines()
    return {tuple(row.split()[1:3]) for row in rows}
for bundle, exe in [('SpacesWatch.app', Path('SpacesWatch')),
                    ('SpacesWidgets.appex', Path('PlugIns/SpacesWidgets.appex/SpacesWidgets'))]:
    shipped = out/'after/Payload/Spaces.app/Watch/SpacesWatch.app'/exe
    symbols = source.parent/(bundle+'.dSYM')
    ids = uuids(source/exe)
    assert ids and ids == uuids(shipped) == uuids(symbols)
    root = os.fsencode(Path.cwd())
    before = (source/exe).read_bytes().count(root)
    after = shipped.read_bytes().count(root)
    print(f'{exe.name}: checkout paths {before} -> {after}; {len(ids)} UUIDs match dSYM')
    assert before and not after
PY
