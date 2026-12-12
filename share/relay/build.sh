#!/bin/sh
# Fills relay/public with what every link of a relay serves alike: the page, its scripts, the renderer (compressed:
# Cloudflare refuses a static file over 25 MiB), the Lucide icons and the
# visitors' avatars, and Inter (OFL), the font a page draws with when a share brings none: a browser lends no system
# fonts to the renderer. Run ../build.sh first. Then `npx wrangler deploy` (README.md).
cd "$(dirname "$0")" || exit 1
ICONS=${ICONS:-$(ls -d "$HOME"/.cargo/registry/src/*/gpui-kit-assets-0.9.1/assets/icons 2>/dev/null | head -1)}
[ -f ../web/dist/spaces_web_bg.wasm ] || { echo "no renderer: run share/build.sh first" >&2; exit 1; }
[ -d "$ICONS" ] || { echo "no Lucide icons (ICONS=<gpui-kit-assets>/assets/icons)" >&2; exit 1; }
command -v brotli > /dev/null || { echo "no brotli (brew install brotli)" >&2; exit 1; }
# Everything a page loads but the page itself goes under public/v/<version>/, the version a hash of the renderer and
# the scripts: those addresses never change, so a browser keeps them for a year and asks for none of it on the next
# link (only the 2 KB page is asked again). The renderer is compressed once here, brotli and gzip, and the Worker sends
# it as application/wasm (src/index.js, /w/<version>.wasm), so the browser compiles it while it downloads.
# The one-shot preview worker and the small QuickJS interpreter it runs the snapshot in. Bundle only trusted
# code from this checkout; all share JS stays in the interpreter. Ship its MIT notice beside it.
QJS=node_modules/@jitl/quickjs-wasmfile-release-sync
QWASM=$QJS/dist/emscripten-module.wasm
[ -f "$QWASM" ] || { echo "install the relay's packages first: npm ci" >&2; exit 1; }
TEMP=$(mktemp -d) || exit 1
WORKER=$TEMP/worker.js
trap 'rm -f "$WORKER" "$TEMP/fonts"; rmdir "$TEMP"' EXIT
# Compress the three Inter faces together. Brotli can then reuse matching tables between them. The viewer
# splits at each uint32 byte count before putting the three unchanged files into the renderer's memory.
FONTS=${FONTS:-$HOME/Library/Application Support/Spaces/live/fonts}
node -e '
  for (const weight of ["Regular", "Medium", "SemiBold"]) {
    const bytes = require("node:fs").readFileSync(`${process.argv[1]}/Inter-${weight}.ttf`);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(bytes.length);
    process.stdout.write(size);
    process.stdout.write(bytes);
  }' "$FONTS" > "$TEMP/fonts" || exit 1
node_modules/.bin/esbuild web/preview-worker.js --bundle --platform=browser --target=es2022 --format=esm --minify --outfile="$WORKER" || exit 1
V=$(cat ../web/dist/spaces_web_bg.wasm ../web/dist/spaces_web.js web/client.js web/crypto.js web/frame.js web/preview.js "$WORKER" "$QWASM" "$TEMP/fonts" | shasum -a 256 | cut -c1-16)
rm -rf public && mkdir -p public/people public/w "public/v/$V/icons" || exit 1
sed "s/__V__/$V/g" web/index.html > public/index.html &&
cp web/client.js web/crypto.js web/frame.js web/preview.js ../web/dist/spaces_web.js "public/v/$V/" &&
cp "$WORKER" "public/v/$V/preview-worker.js" &&
cp "$QJS/LICENSE" "public/v/$V/quickjs-license.txt" &&
gzip -9 -c "$QWASM" > "public/w/${V}preview.wasm.gz" &&
brotli -q "${BROTLI:-11}" -w 24 -c "$QWASM" > "public/w/${V}preview.wasm.br" &&
gzip -9 -c ../web/dist/spaces_web_bg.wasm > "public/w/$V.wasm.gz" &&
brotli -q "${BROTLI:-11}" -w 24 -c ../web/dist/spaces_web_bg.wasm > "public/w/$V.wasm.br" &&
cp ../../seed/assets/people/*.png public/people/ &&
gzip -9 -c "$TEMP/fonts" > "public/w/$V.fonts.gz" &&
brotli -q "${BROTLI:-11}" -w 24 -c "$TEMP/fonts" > "public/w/$V.fonts.br" &&
cp "$ICONS"/*.svg "public/v/$V/icons/" || exit 1
# The names the page may ask for, so a share sends the words of its scripts and the page fetches only real icons.
(cd "public/v/$V/icons" && ls *.svg | sed 's/\.svg$//' | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>process.stdout.write(JSON.stringify(t.trim().split("\n"))))') > "public/v/$V/icons.json" || exit 1
printf '/v/*\n  Cache-Control: public, max-age=31536000, immutable\n/people/*\n  Cache-Control: public, max-age=86400\n' > public/_headers
ls -la "public/w/$V.wasm.br" "public/w/$V.wasm.gz" | awk -v v="$V" '{print "renderer", v, $5, "bytes", $9}'
