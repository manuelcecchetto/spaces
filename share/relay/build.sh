#!/bin/sh
# Fills relay/public with what every link of a relay serves alike: the page, its scripts, the renderer (gzipped:
# Cloudflare refuses a static file over 25 MiB, and every browser unpacks gzip itself), the Lucide icons and the
# visitors' avatars, and Inter (OFL), the font a page draws with when a share brings none: a browser lends no system
# fonts to the renderer. Run ../build.sh first. Then `npx wrangler deploy` (README.md).
cd "$(dirname "$0")" || exit 1
ICONS=${ICONS:-$(ls -d "$HOME"/.cargo/registry/src/*/gpui-kit-assets-0.9.1/assets/icons 2>/dev/null | head -1)}
[ -f ../web/dist/spaces_web_bg.wasm ] || { echo "no renderer: run share/build.sh first" >&2; exit 1; }
[ -d "$ICONS" ] || { echo "no Lucide icons (ICONS=<gpui-kit-assets>/assets/icons)" >&2; exit 1; }
rm -rf public && mkdir -p public/people public/icons || exit 1
cp web/index.html web/client.js web/crypto.js web/frame.js ../web/dist/spaces_web.js public/ &&
gzip -9 -c ../web/dist/spaces_web_bg.wasm > public/spaces_web_bg.wasm.gz &&
cp ../../seed/assets/people/*.png public/people/ &&
mkdir -p public/fonts && cp "${FONTS:-$HOME/Library/Application Support/Spaces/live/fonts}"/Inter-*.ttf public/fonts/ &&
cp "$ICONS"/*.svg public/icons/ || exit 1
# The names the page may ask for, so a share sends the words of its scripts and the page fetches only real icons.
(cd public/icons && ls *.svg | sed 's/\.svg$//' | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>process.stdout.write(JSON.stringify(t.trim().split("\n"))))') > public/icons.json || exit 1
# A gzip file must not be sent with content-encoding (the page unpacks it): Cloudflare sends it as it is.
printf '/spaces_web_bg.wasm.gz\n  Content-Type: application/octet-stream\n  Cache-Control: public, max-age=86400\n/*.js\n  Cache-Control: no-cache\n' > public/_headers
ls -la public/spaces_web_bg.wasm.gz | awk '{print "renderer", $5, "bytes gzipped"}'
