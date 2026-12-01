# Windows, Linux and the menu bar

What differs on Windows and Linux, and the Mac's menu bar notch.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- On Windows the system draws its title bar, and an element marked `window_control_area("drag")` is a caption to it
  (`HTCAPTION` in gpui-fast-windows' hit test), so the system takes every press there, even on a button drawn over it:
  the sidebar's button sat in the drag band of the traffic lights and did nothing on Windows (2026-11-24). `main.js`
  marks no drag area there (`WINDOWS`, from `platform()` of "os") and puts the button at the left edge (`LIGHTS`). The
  sidebar's edge drags its width (`sideEdge`, 200 to 420, kept as `sideWidth` in localStorage); what moves with it
  glides only when it is not being dragged (`glide()`). Seen on a Mac in a scratch window; not yet on the PC.
- A space's web page on Windows (2026-11-24) is drawn into GPUI Fast's composition like the Mac's: WebView2 through a
  composition controller (`with_composition_visual_target` in `vendor/lb-wry`, PATCH.md) whose root visual is the
  native surface's DirectComposition visual, which the engine stacks between the window's content and its overlays.
  Before, wry made it a child window, which covers everything, so the notch, menus and dialogs went under the page.
  A visual gets no input from Windows: `vendor/gpui-webview/src/windows_composition.rs` registers the surface's
  `on_input`, which the engine calls only for the pointer over the page and not under an overlay, and sends it on with
  `SendMouseInput` (device pixels from the page's corner); a press gives the page the keyboard (`MoveFocus`), and the
  page's cursor (`CursorChanged`) is set on each move. `GPUI_DISABLE_DIRECT_COMPOSITION=true` falls back to the child
  window. Tried on the PC with a scratch home's test page: the open notch over the page, a click on the notch's field
  stayed the notch's and the same spot pressed the page's button once it closed; hover, typing, wheel and a resize
  worked; with composition off the page covered the notch again. A right-click menu and a dialog over a page were not
  opened there (they are the same overlay layer as the notch).
- The menu bar's notch (2026-11-24, Mac): `src/tray.rs` puts the app's ring in the menu bar (`NSStatusItem`, a
  template PNG `assets/tray.png`, so macOS tints it). A click opens a `WindowKind::PopUp` panel (non-activating: the
  app in front stays in front) under the icon, mounting the published copy's `seed/tray.js` in a runtime of its own,
  as a stage is (`open_tray` in `kernel.rs`). `tray.js` is `Notch` with `tray: true` (`alone` in `notch.js`): always
  open, no space, writing to a conversation of no space, kept in `localStorage` `tray:chat`; History and New chat are
  home's conversations. The panel measures its content (`Panel`, `on_children_prepainted`) and resizes to it. It closes
  on a second click, Esc (`host.tray("close")`), losing the key window, and "Open it in the window" (`host.tray("open")`).
  The two copies share the process's bus, so the panel's notch ignores `notch` and `attach` messages. For tests:
  `dev.input {"type":"tray"}` clicks the icon, `"tray": true` on any input plays it into the panel, and
  `app.look {"tray": true}` pictures the panel. Tried in a scratch window with the synthetic model: opened, typed,
  sent, answered and grew, Esc closed, reopened on the same conversation. Not yet tried: a real click on the icon and
  a click elsewhere (screen capture is denied to the agent's shell). Windows' tray is not built.
- Linux (2026-11-28, linux-port; tried on a ROG Ally running Bazzite 43, KDE Plasma on Wayland, over Tailscale). Linux is
  "any Unix but Apple's" (`LINUX` in `src/paths.rs` and `brain/src/system.ts`): state in `$XDG_DATA_HOME/Spaces`
  (`~/.local/share`), logs in `$XDG_STATE_HOME/Spaces/logs`, files opened with `xdg-open` (detached: some openers
  wait), shown with the file manager's `org.freedesktop.FileManager1.ShowItems` over `gdbus` (folder opened if none
  answers), pictures made smaller with ImageMagick (`magick`, else `convert`) in `brain/src/files.ts`, and the agent's
  shell `$SHELL` or bash. The installed folder holds the program beside `brain/`, `seed/`, `node` and `bin/rg`, as on
  Windows (`resources()` in `src/brain.rs`); restart and crash reopen run the program itself. Off a Mac the system
  draws the title bar (`appears_transparent` only on macOS, `WINDOWS` in `seed/main.js` is "not macOS"), the shortcuts
  are Ctrl (`key!` in `kernel.rs`; `secondary-` in scripts already is), and the hints say so (`keys()` in
  `seed/ui.js`, "Ctrl+Alt+Z" for ⌥⌘Z, Windows too). Notifications are `notify_toast.rs` (GPUI's Linux notifications
  over D-Bus), the window's app id is `dev.pigna.spaces` (the desktop entry's `StartupWMClass`). Two fixes were needed
  to compile: `TCP_KEEPIDLE` for Apple's `TCP_KEEPALIVE` (`remote.rs`), and gpui-webview's page zoom, which only the
  Mac's surface has (`vendor/gpui-webview/PATCH.md`). Bazzite is immutable: build in a Fedora distrobox with the
  `-devel` packages of `scripts/linux/README.md`; the program then runs on the host, whose GTK 3, WebKitGTK 4.1 and
  Vulkan libraries are there. Compiling with 16 jobs on its 11 GB froze the Ally (out of memory): `-j 6`. Over ssh,
  `nohup` and `setsid` did not outlive the session there; `systemd-run --user` does, and is how a window is started
  on the desktop from ssh. A whole-black picture from `spectacle` was the display asleep, not the app:
  `kscreen-doctor --dpms on`. Tried: the introduction drew; paired with a scratch home on a Mac it showed that Mac's
  spaces; as a brain of its own, a Mac paired with it and connected. Not tried: a space's web page (WebKitGTK is
  X11-only in gpui-webview, so it runs under XWayland), notifications, the file dialog, `xdg-open` of a link, the
  gamepad, Game Mode (gamescope) rather than the desktop, an ARM machine. Self-update is off (DMG only).
- 2026-11-30: video in views (`src/media.rs`, alhazen-core) builds its AV1 decoder (rav1d) with assembly on x86_64,
  which needs `nasm` to build: on the Windows PC `winget install NASM.NASM` and `C:\Program Files\NASM` on PATH; the
  release workflow's Windows and Linux jobs need it installed too (`choco install nasm`, `apt-get install nasm`). Audio
  on Linux is ALSA through cpal (`libasound2-dev`, already in the list). Decoding there is VA-API or NVDEC when the
  machine has them, else the pure-Rust decoders and the person's ffmpeg.
