#!/bin/sh
# Builds the browser renderer once, for every space: web/dist/spaces_web.js and spaces_web_bg.wasm.
# Needs the rustup toolchain with the wasm32 target (TOOLCHAIN, a RUSTUP_HOME/CARGO_HOME pair) and wasm-bindgen 0.2.130
# in tools/bin (`cargo install wasm-bindgen-cli --version 0.2.130 --root tools`); wasm-opt in tools/binaryen if wanted.
cd "$(dirname "$0")" || exit 1
# Homebrew's Rust has no wasm std: TOOLCHAIN names a rustup home (with rustup/ and cargo/) that has the target.
if [ -n "$TOOLCHAIN" ]; then export RUSTUP_HOME=$TOOLCHAIN/rustup PATH=$TOOLCHAIN/cargo/bin:$PATH; fi
export PATH=/opt/homebrew/opt/llvm/bin:$PATH CARGO_TARGET_DIR=$PWD/target RUSTC_BOOTSTRAP=1
# Append to the target flags in web/.cargo/config.toml: overriding RUSTFLAGS would drop QuickJS's stack.
export CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="${CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:-} --remap-path-prefix=$HOME=/home --remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=${PWD%/*}=/spaces"
# QuickJS embeds __FILE__ in C, outside rustc's path remapping.
export CFLAGS_wasm32_unknown_unknown="${CFLAGS_wasm32_unknown_unknown:-} -ffile-prefix-map=${PWD%/*}=/spaces"
(cd web && cargo build --target wasm32-unknown-unknown --release) > build.log 2>&1 || { rg -n '^error' -A14 build.log | head -80; exit 1; }
tools/bin/wasm-bindgen --target web --out-dir web/dist target/wasm32-unknown-unknown/release/spaces_web.wasm || exit 1
# Smaller by half with binaryen's wasm-opt (tools/binaryen, from its GitHub release), 30 s more; skipped without it.
OPT=tools/binaryen/bin/wasm-opt
if [ -x $OPT ]; then $OPT -Oz --detect-features --strip-debug --strip-producers -o web/dist/spaces_web_bg.wasm web/dist/spaces_web_bg.wasm || exit 1; fi
ls -la web/dist/spaces_web_bg.wasm
# Rust embeds source locations even with debug information stripped. Stop before packaging a personal build.
if LC_ALL=C rg -a -F -q -- "$HOME/" web/dist/spaces_web_bg.wasm web/dist/spaces_web.js; then
  echo "the browser renderer still contains a local home path" >&2
  exit 1
else
  [ "$?" = 1 ] || exit 1
fi
