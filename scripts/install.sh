#!/bin/sh
# Builds Spaces.app and puts it in /Applications, or in SPACES_INSTALL_DIR. Run it again to update: the app
# then merges the new original into the person's own copy at its next start, keeping what the agent changed.
#
# Usage: scripts/install.sh [--restart] [--no-build]
#   --restart   quit the app if it is open, install, open it again, and check that it runs the new build
#   --no-build  install target/release/Spaces.app as it is
#
# The app can be opened again by something else while it is being installed (a tool that finds it by its bundle id
# launches it): it then runs the old build from the folder being replaced, and opening the app only brings that one
# to the front. So the check for a running app is made right before the swap, and with --restart the running
# executable is compared with the installed one afterwards. Evidence: 2026-11-16, an app relaunched between the quit
# and the swap ran from Spaces.app.old for an hour, without the new original merged in.
#
# The app was called pigna-spaces until 2026-11-16. Installed over that one, this quits it like its own older build
# and moves its bundle to the Trash: two apps with one bundle id confuse the system. Its home is not touched; the new
# app copies it at its first start (src/moved.rs).
set -eu
cd "$(dirname "$0")/.."
DEST=${SPACES_INSTALL_DIR:-/Applications}
APP="$DEST/Spaces.app"
EXE="$APP/Contents/MacOS/Spaces"
BEFORE="$DEST/pigna-spaces.app"
ID=dev.pigna.spaces
RESTART=0
BUILD=1
for arg in "$@"; do
  case $arg in
    --restart) RESTART=1 ;;
    --no-build) BUILD=0 ;;
    *) echo "usage: scripts/install.sh [--restart] [--no-build]" >&2; exit 2 ;;
  esac
done

# The pid of the app running from $DEST, or nothing.
running() { pgrep -f "$DEST/(Spaces|pigna-spaces).app[^/]*/Contents/MacOS/(Spaces|pigna-spaces)\$" | head -1; }

quit() {
  osascript -e "tell application id \"$ID\" to quit" >/dev/null 2>&1 || true
  for _ in $(seq 1 30); do
    [ -z "$(running)" ] && return 0
    sleep 1
  done
  echo "Spaces did not quit within 30 s" >&2
  exit 1
}

if [ "$BUILD" = 1 ]; then sh scripts/bundle.sh release; fi
# Copied beside the old one first, so a copy that fails leaves the installed app as it was.
rm -rf "$APP.new"
ditto target/release/Spaces.app "$APP.new"
if [ -n "$(running)" ]; then
  if [ "$RESTART" = 0 ]; then
    rm -rf "$APP.new"
    echo "Spaces is open from $DEST: quit it (⌘Q) and run this again, or pass --restart" >&2
    exit 1
  fi
  quit
fi
rm -rf "$APP.old"
[ -e "$BEFORE" ] && mv "$BEFORE" "$HOME/.Trash/pigna-spaces $(date +%Y%m%d-%H%M%S).app"
[ -e "$APP" ] && mv "$APP" "$APP.old"
mv "$APP.new" "$APP"
rm -rf "$APP.old"
echo "installed $APP"
[ "$RESTART" = 1 ] || exit 0

# Opens the app and answers whether the process that runs is the installed executable, by inode: one that runs
# from a replaced folder has the old file open under a path that is gone.
want=$(stat -f %i "$EXE")
opened() {
  # By path: by bundle id, Launch Services may pick the copy the build left in target/release (2026-11-16).
  open -g "$APP"
  for _ in $(seq 1 30); do
    pid=$(running)
    if [ -n "$pid" ]; then
      have=$(lsof -a -p "$pid" -d txt -Fi 2>/dev/null | sed -n 's/^i//p' | head -1)
      [ "$have" = "$want" ] && return 0
      [ -n "$have" ] && return 1
    fi
    sleep 1
  done
  return 1
}
if opened; then
  echo "Spaces runs the new build"
  exit 0
fi
echo "Spaces runs an older build, opened while it was installed: opening it again" >&2
quit
if opened; then
  echo "Spaces runs the new build"
  exit 0
fi
echo "Spaces still does not run the installed build: quit it and open it by hand" >&2
exit 1
