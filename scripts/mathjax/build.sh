#!/bin/sh
# Bundles MathJax 3 (Apache-2.0) into one file the brain imports: seed/lib/mathjax.js. Run again to update it.
set -e
cd "$(dirname "$0")"
npm install --no-audit --no-fund --silent
npx esbuild entry.mjs --bundle --platform=neutral --main-fields=module,main --format=esm --minify --target=es2022 --tsconfig-raw='{"compilerOptions":{"useDefineForClassFields":false}}' --legal-comments=none --outfile=../../seed/lib/mathjax.js
cp node_modules/mathjax-full/LICENSE ../../seed/lib/mathjax.LICENSE
