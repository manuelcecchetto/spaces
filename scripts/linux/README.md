# Spaces on Linux

Built and tried on x86_64 with KDE Plasma under Wayland (Bazzite 43, a Fedora). It needs a desktop with Vulkan.

## Build

On Fedora, or in a Fedora distrobox on an immutable system (Bazzite, Silverblue, SteamOS):

```sh
sudo dnf install gcc gcc-c++ clang cmake pkgconf-pkg-config perl git rsync \
  gtk3-devel webkit2gtk4.1-devel libsoup3-devel javascriptcoregtk4.1-devel \
  libxkbcommon-devel libxkbcommon-x11-devel wayland-devel vulkan-loader-devel \
  libX11-devel libxcb-devel alsa-lib-devel fontconfig-devel freetype-devel openssl-devel dbus-devel libzstd-devel
curl -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
```

Node 24 or later on the PATH (nodejs.org's tarball works), then from the repository:

```sh
npm --prefix brain ci
CARGO_BUILD_JOBS=6 sh scripts/linux/package.sh   # fewer jobs on a machine with little memory
```

That writes `target/linux/Spaces/` and `target/linux/Spaces-<version>-linux-x86_64.tar.gz`.

## Install

Unpack the tarball anywhere and run `sh Spaces/install.sh`. It needs no administrator: the app goes to
`~/.local/lib/spaces`, a launcher entry to `~/.local/share/applications` (which also opens `spaces://` links, so a
pairing link from another computer connects this one), and `spaces` to `~/.local/bin`. `sh ~/.local/lib/spaces/install.sh --remove`
takes it away; the spaces stay in `~/.local/share/Spaces`.

It needs Git. The runtime libraries it uses (GTK 3, WebKitGTK 4.1, xkbcommon, Vulkan) come with most desktops.
