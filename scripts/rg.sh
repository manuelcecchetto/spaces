#!/bin/sh
# ripgrep for the agent's shell: its guide searches the app with `rg`, which a Mac does not have. The release build,
# pinned and checked against its checksum, with its licences; cached in target/rg/<version> and copied into the
# bundle's bin/ by bundle.sh, which the brain puts last on the PATH (`brain/src/git.ts`). Prints the folder.
# Usage: scripts/rg.sh
set -eu
cd "$(dirname "$0")/.."

VERSION=15.2.0
FILE="ripgrep-$VERSION-aarch64-apple-darwin.tar.gz"
SHA=3750b2e93f37e0c692657da574d7019a101c0084da05a790c83fd335bad973e4
OUT="target/rg/$VERSION"

if [ -x "$OUT/rg" ]; then
  echo "$OUT"
  exit 0
fi
WORK="target/rg/work"
rm -rf "$WORK" "$OUT"
mkdir -p "$WORK"
curl -fsSL -A 'spaces-build/1.0' -o "$WORK/$FILE" "https://github.com/BurntSushi/ripgrep/releases/download/$VERSION/$FILE"
echo "$SHA  $WORK/$FILE" | shasum -a 256 -c - >/dev/null || { echo "the ripgrep download does not match its checksum" >&2; exit 1; }
tar -xzf "$WORK/$FILE" -C "$WORK"
mkdir -p "$OUT"
DIR="$WORK/ripgrep-$VERSION-aarch64-apple-darwin"
cp "$DIR/rg" "$OUT/rg"
cp "$DIR/LICENSE-MIT" "$OUT/LICENSE-ripgrep-MIT"
cp "$DIR/UNLICENSE" "$OUT/UNLICENSE-ripgrep"
"$OUT/rg" --version >/dev/null
rm -rf "$WORK"
echo "$OUT"
