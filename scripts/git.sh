#!/bin/sh
# The git the app carries, for a Mac that has none: a Mac without Apple's Command Line Tools has only the stub
# /usr/bin/git, which offers to install them and fails, and the brain keeps the app's history in git. It is
# dugite-native's build (the git GitHub Desktop ships), pinned and checked against its checksum, without what the app
# does not use (Git Credential Manager, git-lfs, scalar), with git's licence and where its source is. It is cached in
# target/git/<version> and copied into the bundle by bundle.sh; the brain uses it only when the Mac has no git of its
# own (`brain/src/git.ts`). Prints the folder.
# Usage: scripts/git.sh
set -eu
cd "$(dirname "$0")/.."

VERSION=2.56.1
BUILD=238326e
ARCH=arm64
FILE="dugite-native-v$VERSION-$BUILD-macOS-$ARCH.tar.gz"
SHA=a882ec6882416b57d212a22bac845ae27944f96cf73453a864f6a12c17863a79
COPYING_SHA=5b2198d1645f767585e8a88ac0499b04472164c0d2da22e75ecf97ef443ab32e
OUT="target/git/$VERSION-$ARCH"

if [ -x "$OUT/bin/git" ] && [ -f "$OUT/COPYING" ]; then
  echo "$OUT"
  exit 0
fi

WORK="target/git/work"
rm -rf "$WORK" "$OUT"
mkdir -p "$WORK/unpacked"
# A generic client name: nothing about the person who builds goes out with the request.
curl -fsSL -A 'spaces-build/1.0' -o "$WORK/$FILE" "https://github.com/desktop/dugite-native/releases/download/v$VERSION/$FILE"
echo "$SHA  $WORK/$FILE" | shasum -a 256 -c - >/dev/null || { echo "the git download does not match its checksum" >&2; exit 1; }
curl -fsSL -A 'spaces-build/1.0' -o "$WORK/COPYING" "https://raw.githubusercontent.com/git/git/v$VERSION/COPYING"
echo "$COPYING_SHA  $WORK/COPYING" | shasum -a 256 -c - >/dev/null || { echo "git's licence does not match its checksum" >&2; exit 1; }
tar -xzf "$WORK/$FILE" -C "$WORK/unpacked"

# Only git: the credential manager is a .NET program with its own runtime, and the app uses neither LFS nor scalar.
CORE="$WORK/unpacked/libexec/git-core"
find "$CORE" -maxdepth 1 -type f ! -name 'git*' -delete
rm -rf "$CORE"/git-credential-manager* "$CORE/git-lfs" "$CORE/scalar" "$WORK/unpacked/bin/scalar" "$WORK/unpacked/share/bash-completion"
"$WORK/unpacked/bin/git" --version >/dev/null

cp "$WORK/COPYING" "$WORK/unpacked/COPYING"
cat > "$WORK/unpacked/README" <<README
This is git $VERSION, unmodified, as built by dugite-native v$VERSION ($BUILD) for macOS $ARCH, without the files
of Git Credential Manager, Git LFS and Scalar. Git is free software under the GNU General Public License, version 2,
in COPYING. Its source: https://github.com/git/git/tree/v$VERSION
How this build was made: https://github.com/desktop/dugite-native/tree/v$VERSION
README
mkdir -p "$(dirname "$OUT")"
mv "$WORK/unpacked" "$OUT"
rm -rf "$WORK"
echo "$OUT"
