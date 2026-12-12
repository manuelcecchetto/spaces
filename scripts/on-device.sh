#!/bin/sh
# Build the one-request Foundation Models bridge. Also usable on its own for a development window.
set -eu
cd "$(dirname "$0")/.."
out=${1:-target/bin}
mkdir -p "$out"
# Spaces itself still runs on macOS 13; only the helper, launched on 26 and later, links FoundationModels.
xcrun swiftc -O -parse-as-library -target arm64-apple-macosx26.0 scripts/on-device.swift -o "$out/spaces-foundation"
codesign --force --sign - "$out/spaces-foundation"
