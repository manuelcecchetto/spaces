#!/bin/sh
# Builds Spaces for Linux (x86_64): the program, the brain with its packages and its own Node, the original app it
# starts from and ripgrep for the agent's shell, as one folder, and a tarball of it with an installer. The Linux
# counterpart of scripts/bundle.sh and scripts/windows/package.ps1. Run it from the repository on Linux:
#   sh scripts/linux/package.sh [--no-build]
# Needs: Rust, Node 24 or later on the PATH (it is copied in), the brain's packages for this system
# (npm --prefix brain ci), and the development files of GTK 3, WebKitGTK 4.1, xkbcommon, Wayland and Vulkan
# (scripts/linux/README.md). Writes target/linux/Spaces/ and target/linux/Spaces-<version>-linux-x86_64.tar.gz.
set -eu
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
VERSION=$(sed -n 's/^version = "\(.*\)"$/\1/p' Cargo.toml | head -n 1)

if [ "${1:-}" != "--no-build" ]; then
  # A release names no folder of the machine that built it in its panics, as on a Mac (bundle.sh).
  RUSTFLAGS="${RUSTFLAGS:-} --remap-path-prefix=$HOME=/home --remap-path-prefix=$ROOT=/spaces" cargo build --release
fi

NODE=${SPACES_NODE:-$(command -v node || true)}
[ -n "$NODE" ] || { echo "no node on the PATH: install Node 24 or later, or set SPACES_NODE" >&2; exit 1; }
"$NODE" -e 'if (Number(process.versions.node.split(".")[0]) < 24) { console.error(`${process.execPath} is Node ${process.version}; the brain needs 24 or later`); process.exit(1) }'
[ -d brain/node_modules ] || { echo "the brain's packages are missing: run npm --prefix brain ci" >&2; exit 1; }

OUT="$ROOT/target/linux"
APP="$OUT/Spaces"
rm -rf "$APP"
mkdir -p "$APP/bin"
cp target/release/spaces "$APP/spaces"
cp "$(readlink -f "$NODE")" "$APP/node"
cp assets/icon.png "$APP/spaces.png"
cp scripts/linux/install.sh "$APP/install.sh"
# The brain finds the original app at brain/../seed, as in the repository. What .gitignore leaves out (generated
# declarations, logs) stays out.
rsync -a --exclude-from=.gitignore --exclude=test seed brain "$APP/"
# Not jiti's compile cache (.cache): it names the path of the computer that filled it.
rm -rf "$APP/brain/node_modules"
rsync -a --exclude=@types --exclude=.cache --exclude=/node_modules brain/node_modules/ "$APP/brain/node_modules/"

# ripgrep, which the agent's guide searches with. Last on the PATH (SPACES_BIN).
RG_VERSION=15.2.0
RG_FILE="ripgrep-$RG_VERSION-x86_64-unknown-linux-musl.tar.gz"
CACHE="$OUT/cache"
mkdir -p "$CACHE"
if [ ! -f "$CACHE/$RG_FILE" ]; then
  curl -fsSL -A 'spaces-build/1.0' -o "$CACHE/$RG_FILE" "https://github.com/BurntSushi/ripgrep/releases/download/$RG_VERSION/$RG_FILE"
fi
tar -xzf "$CACHE/$RG_FILE" -C "$CACHE"
RG_DIR="$CACHE/ripgrep-$RG_VERSION-x86_64-unknown-linux-musl"
cp "$RG_DIR/rg" "$APP/bin/rg"
cp "$RG_DIR/LICENSE-MIT" "$APP/bin/LICENSE-ripgrep-MIT"
"$APP/bin/rg" --version >/dev/null

TARBALL="$OUT/Spaces-$VERSION-linux-x86_64.tar.gz"
tar -czf "$TARBALL" -C "$OUT" Spaces
ls -la "$TARBALL"
