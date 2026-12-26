#!/bin/sh
# Installs Spaces for this person, with no administrator: the folder this script is in is copied to
# ~/.local/lib/spaces (an older copy replaced), and a desktop entry in ~/.local/share/applications puts it in the
# launcher and claims spaces:// links, so a pairing link opened in the browser connects this computer
# (src/kernel.rs, `hand_over_link`). Works on an immutable system such as Bazzite or SteamOS: nothing outside the
# home is touched. Run it from the unpacked folder:
#   sh Spaces/install.sh            install, and start Spaces
#   sh Spaces/install.sh --remove   take it away (the spaces and data in ~/.local/share/Spaces stay)
set -eu
FROM=$(cd "$(dirname "$0")" && pwd)
LIB="$HOME/.local/lib/spaces"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/512x512/apps"
ENTRY="$APPS/dev.pigna.spaces.desktop"

if [ "${1:-}" = "--remove" ]; then
  rm -rf "$LIB" "$ENTRY" "$ICONS/dev.pigna.spaces.png" "$HOME/.local/bin/spaces"
  update-desktop-database "$APPS" 2>/dev/null || true
  echo "Spaces is removed. Your spaces stay in ${XDG_DATA_HOME:-$HOME/.local/share}/Spaces."
  exit 0
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Spaces keeps your app in Git and cannot start without it. Install git with your system's package manager, then run this again." >&2
  exit 1
fi

if [ "$FROM" != "$LIB" ]; then
  mkdir -p "$(dirname "$LIB")"
  rm -rf "$LIB.new"
  cp -a "$FROM" "$LIB.new"
  rm -rf "$LIB"
  mv "$LIB.new" "$LIB"
fi

mkdir -p "$APPS" "$ICONS" "$HOME/.local/bin"
cp "$LIB/spaces.png" "$ICONS/dev.pigna.spaces.png"
ln -sf "$LIB/spaces" "$HOME/.local/bin/spaces"
cat > "$ENTRY" <<EOF
[Desktop Entry]
Type=Application
Name=Spaces
Comment=The app that you build
Exec="$LIB/spaces" %u
Icon=dev.pigna.spaces
Terminal=false
Categories=Utility;
MimeType=x-scheme-handler/spaces;
StartupWMClass=dev.pigna.spaces
StartupNotify=true
EOF
update-desktop-database "$APPS" 2>/dev/null || true
xdg-mime default dev.pigna.spaces.desktop x-scheme-handler/spaces 2>/dev/null || true
echo "Spaces is installed in $LIB."
if [ "${1:-}" != "--no-start" ]; then
  nohup "$LIB/spaces" >/dev/null 2>&1 &
fi
