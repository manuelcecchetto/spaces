#!/bin/sh
# Portable source installs, one empty destination per role. No changes to the running installation.
set -eu
cd "$(dirname "$0")/.."
role=${1:-both}
out=${2:?usage: components.sh brain|client|both /absolute/new-directory}
case "$out" in /*) ;; *) echo 'Use an absolute destination' >&2; exit 2;; esac
case "$role" in client|brain|both) ;; *) exit 2;; esac
node -e 'if(parseInt(process.versions.node)<24) throw Error("Node 24 or later required")'
if [ "$role" != brain ]; then
  exe=${SPACES_KERNEL:-target/release/spaces}
  test -x "$exe" || { echo 'Build the native kernel with cargo build --release first' >&2; exit 1; }
fi
umask 077
mkdir "$out"
mkdir -p "$out/bin" "$out/brain/src"
if [ "$role" != brain ]; then cp "$exe" "$out/bin/kernel"; fi
if [ "$role" = client ]; then
  mkdir -p "$out/ui" "$out/brain/src/connections"
  mkdir "$out/client"
  cp client/navigation.ts client/main.ts "$out/client/"
  echo 'import "../../client/main.ts";' > "$out/brain/src/main.ts"
  for f in rpc device system home look topics; do cp "brain/src/$f.ts" "$out/brain/src/"; done
  for f in protocol turn setup-contract session wire validate recipes jobs isolate portable render guest tree; do cp "brain/src/connections/$f.ts" "$out/brain/src/connections/"; done
  cp client/main.js seed/gpui-shell.json seed/ui.js seed/theme.js seed/parts.js seed/motion.js "$out/ui/"
  mkdir -p "$out/brain/node_modules"
  cp -R brain/node_modules/quickjs-wasi "$out/brain/node_modules/"
  ln -s ui "$out/seed"
  cp -R seed/lib "$out/ui/"
  if [ -d seed/spaces/shared ]; then
    mkdir -p "$out/ui/spaces/shared/pages"
    if [ -d seed/spaces/shared/workflows ]; then cp -R seed/spaces/shared/workflows "$out/ui/spaces/shared/"; fi
    if [ -f seed/spaces/shared/workflow.json ]; then cp seed/spaces/shared/workflow.json "$out/ui/spaces/shared/"; fi
    for page in connections workspace; do
      if [ -f "seed/spaces/shared/pages/$page.js" ]; then cp "seed/spaces/shared/pages/$page.js" "$out/ui/spaces/shared/pages/"; fi
    done
  fi
else
  test -d brain/node_modules || { echo 'Install brain dependencies first' >&2; exit 1; }
  rsync -a --exclude-from=.gitignore --exclude=test seed brain "$out/"
  rsync -a --exclude=.cache brain/node_modules/ "$out/brain/node_modules/"
fi
printf '#!/bin/sh\nset -eu\nrole=%s\n' "$role" > "$out/spaces"
cat >> "$out/spaces" <<'SH'
base=$(cd "$(dirname "$0")" && pwd)
export SPACES_HOME=${SPACES_HOME:-"$HOME/.spaces/$role"}
export SPACES_BRAIN_DIR="$base/brain"
umask 077
mkdir -p "$SPACES_HOME"
if [ "$role" = client ] && [ -e "$SPACES_HOME/brain.sqlite" ]; then echo 'Choose a dedicated client home' >&2; exit 1; fi
if [ "$role" != client ] && [ -e "$SPACES_HOME/connections.json" ]; then echo 'Choose a dedicated brain home' >&2; exit 1; fi
if [ "$role" = brain ]; then
  export SPACES_HEADLESS=1
  exec node "$base/brain/src/main.ts" "$@"
fi
exec "$base/bin/kernel" "$@"
SH
chmod +x "$out/spaces"
