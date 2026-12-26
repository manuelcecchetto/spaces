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
  a click elsewhere (screen capture is denied to the agent's shell). Windows has an icon of its own, without the panel (below).
- Windows' icon in the notification area (2026-12-05, `src/tray_windows.rs`). Off a Mac GPUI quits when the last
  window closes (`QuitMode::Default`), so the close button ended Spaces and its brain: updaters, a paired phone and
  running work stopped. Now `on_window_should_close` hides the window (`ShowWindow(SW_HIDE)`, off the taskbar too) and
  an icon stays: a left click (or the balloon's) shows and activates the window, a right click offers Open Spaces and
  Quit Spaces, which is the only way to end it. The icon belongs to a hidden top-level window of class `SpacesTray`
  named after the home; its procedure runs inside GPUI's message loop (same thread) and only posts to a channel the
  kernel reads. A second start on a held home finds that window (`FindWindowW`) and posts it a message, so the Start
  menu shortcut brings the hidden window back instead of ending silently; a start with a link does the same after
  leaving the link. The first close shows one balloon ("Spaces is still running"), remembered in `<home>/tray.told`.
  If `Shell_NotifyIconW` refuses the icon the window closes as before: never hidden with no way back. The icon is
  added again on `TaskbarCreated` (Explorer restarted) and removed in `on_app_quit`. It uses the `windows` crate at
  the version gpui-fast-windows already builds. Tried on the Windows PC, a release build on a scratch home in the
  desktop session, driven by messages (WM_CLOSE to the window, the icon's callback message, keys to the menu's own
  window): close keeps the process and node.exe, click and a second start show the window in front, Quit ends both.
  Not tried: a real mouse on the icon, the balloon's look, sign-out and shutdown with the window hidden, the
  installer replacing a hidden Spaces (`CloseApplications`), the notch panel (the Mac's `tray.js`) under this icon.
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
- 2026-12-08, a browser (spike, branch `web-share`, `spike/`; not part of any build): one space of a published app
  (Usage, its script unchanged) drew in Chrome over WebGPU with the app's own renderer, script runtime and QuickJS
  as `wasm32-unknown-unknown`; a click changed its figures and a value pushed from the page redrew it. What it took:
  - the rustup toolchain with the wasm32 target (Homebrew's has no wasm std) and `RUSTC_BOOTSTRAP=1` (`wasm_thread`,
    a dependency of gpui-fast-web, uses a nightly feature);
  - gpui-shell without `reqwest`, `tungstenite` and its `host` module on wasm (so no `fetch`, no WebSocket, no web
    images there), `instant::Instant` where it used std's (which panics in a browser), and its remaining `std::fs`
    reads (module loading, the manifest, localStorage) through `src/files.rs`, which on wasm reads a map of files in
    memory. That map is the spike's stand-in for cap-std (`spike/shims/cap-std`); `fs2`, `wait-timeout` and `smol`
    are stand-ins too, patched in by the spike's own Cargo.toml;
  - QuickJS with the wasip1 bindings copied over the wasm32-unknown-unknown ones (the shipped ones lack the JIT ABI
    types gpui-shell names), one import supplied from Rust (`__rquickjs_host_now_us`), and the wasm stack raised to
    8 MB (`-zstack-size`): with the default 1 MB QuickJS's own 1 MB limit wraps and every call is
    "Maximum call stack size exceeded";
  - fonts added by hand (a page has no system fonts; "Inter" added to gpui-fast's last-resort list on wasm, or it
    panics on `.SystemUIFont`), and only the icons the scripts name packed in;
  - stand-ins for the kernel's modules: `brain` (`watch` answered from packed data, again on a pushed change),
    `bus`, `host` (`theme` applied to the component theme, the rest inert).
  Size: 58 MB raw, 11 MB brotli, with 5 MB of scripts, fonts and data inside and nothing shrunk (no wasm-opt, every
  component and syntect in). Not tried: Safari, Firefox, WebGL fallback, light mode, a phone's browser, text fields
  and the keyboard, a space's own web page. Trap while picturing it: port 9333 is the browser-harness QA Chrome of
  other work; a script that attaches to "the first page" there drives someone else's tab (`spike/shot.mjs` uses 9477).
- 2026-12-10, the browser spike as a share of any space (branch `pulse-spaces-web-share-link`, `spike/README.md`):
  one build for every space, which fetches `share.json` (scripts followed by their imports, icons, the space's own
  data keys) and its pictures and fonts at run time; `share.py <space>` exports it, `compare.py` sets it beside the
  app's `look`. Usage, Groceries, Football and a match page drew the same as the app (2 to 4.5% of pixels apart,
  all glyph anti-aliasing), links to pages and back work, and light mode follows the browser. What it took beyond
  the spike: QuickJS's wasm shim answered `localtime_r` with offset 0, so every time was UTC; it now asks the page
  (`__rquickjs_host_tz_offset_min`). `wasm-opt -Oz` needs `--detect-features`, not `--all-features`: the latter
  emits compact imports Chrome refuses ("Invalid import kind 127"). In headless Chrome, emulate a retina scale with
  `--force-device-scale-factor`: `Emulation.setDeviceMetricsOverride` makes gpui-web lay out at device pixels, twice
  too large. Size: 26.5 MB of wasm, 8 MB sent with brotli; drawn in 0.4 to 0.6 s locally, 2 to 3.7 s at 50 Mbit/s.
- 2026-12-10, live shares (branch `live-shares`, `share/relay/README.md`, `push/README.md`): Share… in a space's menu
  makes a live link in one of four modes (Watch, Collect, Review, Co-edit) through the person's own share relay, a
  Cloudflare Worker with a Durable Object room per link. The key lives only in the link's `#fragment` (HKDF → AES-GCM
  for values, HMAC for topic names), so the relay forwards bytes it cannot read; the Mac (`seed/brain/shares.mjs`)
  checks every visitor change against the mode and keeps it as `share:<id>`. The renderer asks the page for any
  brain method it does not answer itself (`window.spacesCall`, `page_call` in `share/web/src/lib.rs`), which is how
  writes, `watch` and presence reach the relay. Visitors get a mood-and-animal name and one of 16 avatars
  (`seed/assets/people/`), kept in their browser. Tried with two headless Chromes against `wrangler dev` and a scratch
  home: each mode does what it says, revoke empties the room (410), every share reconnects after a restart. What it
  cost: Cloudflare serves at most 25 MiB a file, so the renderer goes gzipped and the page unpacks it
  (`DecompressionStream`). A browser lends the renderer no system fonts, so the relay serves Inter. `deleteAll()` in
  a SQLite Durable Object drops its tables, so they are made again before the room says it was taken back. Two starts
  at once opened two sockets per share and the older one's close marked it "off", so a share is claimed before the
  first await. A view made with `cx.new` for a dialog, in a press or in `init`, is released before the dialog draws,
  so Share… is a dialog function over plain state redrawn with `window.refresh()`. The push gateway (`push/`) is the
  one Worker Spaces runs for everyone, because only it may hold the iPhone app's APNs key. `seed/brain/push.mjs` sends
  a phone's notifications through it, sealed with the phone's own key, while the phone is not connected. It was tried
  against a stand-in for Apple: ES256 token verified, wrong sender refused, a gone phone forgotten, the sealed body
  opened with the phone's key. Not tried: deployed Cloudflare, Safari and phones, and the iPhone side of pushes (needs
  the APNs key and a notification extension).
- 2026-12-11, live shares leak hunt (branch `pulse-live-share-leak-hunt`, `share/relay/SECURITY-REVIEW.md`): every way a
  link could give more than its space and mode, tried against the Worker under wrangler's `unstable_startWorker`
  (`share/relay/test/relay.test.mjs`, `npm test` there; a temporary wrangler.json per run, so nothing deployed is
  named). Seven fixed, each with a test that failed first: a Co-edit or Collect link could write other spaces' keys
  its scripts name (the Mac now keeps only `<space>/…`); Pause left visitors already on the link connected; Collect
  answers waiting at the relay went to every visitor once the link became Review or Co-edit; values kept for one mode
  were handed out in the next; waiting changes could hold 1.25 GB; Collect told visitors who else was there; a
  visitor's animal and colour were kept unchecked. Miniflare's own constructor no longer takes `modules`/`scriptPath`
  (it wants `workers[].config`): start the Worker with `unstable_startWorker` instead.
- 2026-12-11, share links on a phone (branch `pulse-share-link-instant-on-phone`, `share/bench/README.md`): Fast 4G,
  390-wide phone, the Groceries example. Second visit 1.59 s → 0.61 s, first 12.1 s → 8.4 s. Assets under
  `/v/<build>/` and `/w/<build>.wasm` are kept a year, the renderer is brotli `application/wasm` (streamed compile),
  the Mac gzips the snapshot before sealing when `/health` says `packed`, and the relay writes it into the page.
  A first visit stays bound by the 6.9 MB renderer (about 7 s at 1 MB/s). Wrangler's dev engine re-encodes to the
  first coding Chrome lists (gzip): the benchmark's proxy asks for brotli first, as Cloudflare's edge sends it.
- 2026-12-11, first readable share (`share/README.md`, First open on Fast 4G): the heavy renderer still streams;
  the relay page opens the sealed snapshot and subscribes before it finishes. Queue the small QuickJS preview
  **before** the big download or it can sit behind the HTTP/2 backlog. Only the interpreter sees the guest code;
  the parent draws bounded text and boxes. Bundle all three Inter faces together to offset the extra transfer.
  A cached start must cancel a late preview. With a visible preview, hold the entrance animation through the first
  full draw (`share/web/src/entry.js`), or half the rows disappear at handoff. Five local Groceries pairs per build:
  first readable median 8,639 → 1,207 ms, full frame 8,639 → 8,502 ms. Never use preview time for interactivity.

2026-12-12 · The Windows installer records explicit deployment choice in `desktop-role` without erasing
paired credentials. A silent upgrade without a choice leaves the existing role alone. An existing personal
home is never replaced. Tested role hints and installer link handling on the Mac; Inno Setup not run.

2026-12-12 · Browser renderer builds: stripping debug information does not remove Rust panic sites or
QuickJS's C `__FILE__` strings. `share/build.sh` remaps both and checks the final bytes before packaging.
Use the target's extra flags, not global RUSTFLAGS, or the stack setting in `web/.cargo/config.toml` is
lost. The control was the previous renderer; remapping just the Rust compilation still left four C paths.
Compare both compressed versions with the uncompressed build, and check a cold preview through handoff
and a cached visit with the local relay before deploying. Leave the public catalogue disabled.

2026-12-26 · Link pages keep each change’s basis (including pending edits) before encryption. Serialize both
socket directions: a small reply used to overtake a larger value. A frame returns the delivery number it saw;
never diff against a newer parent value. Keep five deliveries per framed key and the last push for the renderer.
Send each path’s new value only in the merge patch and digest large comparisons. A tab restores unsent or
unconfirmed data drafts for copying, not retransmission. `sent` is queueing, not success. `share/result` is a sealed owner topic for the sequence, with conflict references into the refreshed,
narrowed data topics. An unconfirmed save is not resubmitted automatically. Old pages still send only legacy
patches; old owners ignore the extra comparisons and refuse the new batch. Check `brain/test/shares-reconnect.test.ts`.

2026-12-26 · Drain the sender before switching modes. The relay clears the old snapshot and topics and refuses
late Collect topics even from older senders. Pause holds pending writes; expiry still allows an authenticated
owner to drain them. `shares-room.test.ts` exercises the room with SQLite and `shares-reconnect.test.ts` holds
a decision open during the switch. No live relay required.

2026-12-26 · The relay includes the room’s creation time in the owner welcome so a recreated room can reuse sequences. Older relays stamp admissions: a later admission with a reused or lower sequence can start a new stream. A forgotten outcome is `unknown`, not a refusal. Collect never shows the waiting list, so after reconnect its visitor keeps an unconfirmed answer for copying rather than resending. Covered by the room and visitor reconnect tests.
