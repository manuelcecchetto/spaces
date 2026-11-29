# The phone and other devices

iPhone builds, pairing, remote, standalone clients, sides, gestures, keyboard, photos, TestFlight.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- The phone's floating buttons (2026-11-29): the Ask button wore Lucide's sparkle and a stock spinner, on a black disc
  under a translucent `glass` fill, which read as another app's. Now `ringMark` in `seed/ring.js` is the agent's mark
  (the ring, band 36 of 340 so it reads at 20 wide), `ring(..., { thick, quiet: 0 })` is the loader on the button and
  the pull-to-update cue fills the ring with the finger; `afloat` is a soft disc 36 across (`raised` over the sheet's `pane`, no outline, no shadow), picked by the owner from four tops drawn side by side.
  Native Liquid Glass was weighed and left out: it is drawn by iOS, so no theme could restyle it, and Windows, Linux
  and older systems would need this drawn button anyway. Seen with `look({ phone: true })` on a card drawing each state.
- A phone that folds open (2026-11-28, tried on the iPhone Duo simulator): `main.js` lets a phone whose screen is squat
  (`SQUAT`, long side over short under 1.7; a phone is 2 and more) turn sideways with `host.orientations`, and at
  `DOCKED` (820) wide the sidebar stands beside the sheet (`docked()`), with no menu button, scrim or drawer pan. An
  upright-only app on a screen held sideways is drawn by iOS scaled down in the middle, and `UIScreen.bounds` and
  `nativeBounds` both report that box, so the screen's size cannot tell the inner screen; its shape can. Closed, the
  cover screen sideways (678 wide) keeps the drawer. The simulator's fold and rotation are Device Hub's buttons
  (`simctl` has none); `simctl io screenshot --display 1` is the cover screen and `--display 3` the inner one.
- Settings › Devices is listed on a phone too (2026-11-28): 0.1.26 shipped it for desktops only, and with no sidebar
  on a phone nothing there listed, switched or added a computer. On a phone the section is `connected()` in
  `seed/settings/phone.js`: the computers with Show and Forget, and "Scan a code…". Not yet tried on a phone.
- Devices (bt-devices): `files.read` refuses a device the app's home (but `live/`, `uploads/`) and the usual credential
  places, compared resolved and case-folded (`kept` in `open.ts`; a deny list, since linked files are anywhere).
  `handle(…, about, { hostOnly })` in `rpc.ts`, checked in `dispatch` and `invoke` (so `brain.call` and relays too):
  `remote.pair`, `remote.unpair`, `secrets.set`, `secrets.remove`, `app.reset`, `dev.input`, `providers.logout`. No
  roles. A device's web page writes as that device (`pagesRoot` runs `fromDevice(from, () => as(from, …))`). Topics
  `here/devices` (every window's place and `active`, `ui.ts`; `here.active` stays the host's) and
  `notifications/all` (with `device`/`except`; `host/notify` is the Mac's share). `remote/devices` has `connections`
  and `lastRequest` (`TOLD_EVERY`, a minute). `mirror.json` in the app decides what a phone copies (`mirrorRules`,
  `MIRROR` the default, `seed/mirror.json` equal to it). Tests: `remote`, `devices` (a profile never reaches the prompt;
  pairing and refusals stay where they are).
- Kernel and phone (bt-native): a host module `native` (`src/native.rs`: menus, Dock, windows of their own, hot keys,
  login item, accent, sounds, clipboard beyond text, the tray item), deep links (`src/links.rs`, held until
  `ready("window")`, routed by `seed/lib/links.js`, which opens only `spaces://space/<id>`), notification sounds,
  threads, levels and actions (`extraOf` in `updates.ts`, a `UNNotificationCategory` per set in `src/notify.rs`, answers
  on `notifications/answered`), `look` with `steps` (played by `dev::play` into the stage, 180 ms between) and
  `phone: true` (`theme::pose`, 402×874), a file drag out (`drag_files` in the vendored `materialize.rs`). The phone:
  QuickLook and the share sheet (`src/phone.rs`; `openHere` no longer refuses there), haptics, one location fix
  (`NSLocationWhenInUseUsageDescription`, no "always"), web pages through `pages_proxy.rs` for every remote window,
  stepping aside under `COVERS` (`seed/lib/page.js`), notifications aimed at a device (`notify::follow_device`, while
  its app runs: no push relay), and `host.orientations` (vendor/gpui-ios `set_orientations`). Not tried: haptics and a
  banner on a device, a link from Launch Services, a real file drag, Windows. The welcome and stopped screens stay Rust:
  no copy of the app exists yet when they show. `kernel-native`, `kernel-kept` (recovery stays in the kernel), `phone`
  tests and `cargo test --bin spaces`.
- iPhone simulator (spike, branch `spike/ios`): the phone is a window of the Mac's brain. `SPACES_BRAIN_SOCK` makes
  `Brain::spawn` connect to a running brain's `brain.sock` instead of starting node, and `crate::DESKTOP` switches
  off AppKit, WebKit backdrop, pictures, file dialogs, notifications and window placement. Build with the private
  toolchain and `cargo build --target aarch64-apple-ios-sim --bin spaces`, put the binary in a `.app` as `Spaces` with
  `ios/Info.plist` and `ios/AppIcon60x60@*.png`, `codesign --sign -`, then `xcrun simctl install` and
  `SIMCTL_CHILD_SPACES_HOME=<home> SIMCTL_CHILD_SPACES_BRAIN_SOCK=<home>/brain.sock xcrun simctl launch`. A
  simulator process reads Mac paths, so the home and socket are the Mac's. `SIMCTL_CHILD_SPACES_DEV_INPUT=1` lets
  `dev.input` click it in points. Evidence: 2026-11-17, a copy of the person's spaces rendered, and a `data.set` of
  `diet/meals` showed on the phone within 0.6 s.
- A phone reaches the Mac's brain over the network, with no server in between (`brain/src/remote.ts`,
  `src/remote.rs`): `remote.pair` gives it a device id, a 32-byte key and the Mac's addresses (its `.local` name, LAN
  and Tailscale addresses) for `<phone home>/pairing.json`; each session derives a key per direction from the device
  key and two fresh nonces (HKDF-SHA256) and seals every JSON line with ChaCha20-Poly1305 and a counter. The phone
  mirrors `live/` and `uploads/` (`src/mirror.rs`) and runs the app's scripts itself; it connects in the background,
  because iOS stops an app that holds its main thread while a scene connects. Covered by `brain/test/remote.test.ts`
  (a stranger, a wrong key, a tampered frame, an unpaired phone and paths outside the app are refused).
- A phone follows the Mac to new addresses (2026-11-27). The addresses in `pairing.json` were those of the day it was
  paired, so after the owner's Mac restarted and Tailscale signed it in as a new machine (a new 100.x address, the old
  one offline) the phone could no longer reach it. Now the Mac sends `{ hosts, port }`, sealed and with no `id`, as its
  first message of every session (`serveConnection`), and the phone keeps it in its pairing (`remote::moved`, through
  `read_replies`' handler of unasked messages in `brain.rs`): any one address that still answers is enough to learn the
  rest. A phone that already lost every address must be paired again once. Older phones read past the message (no
  `id`). `brain/test/remote.test.ts` (fails with the send taken out) and `a_pairing_follows_the_mac_to_its_new_addresses`;
  tried with a scratch Mac (`SPACES_REMOTE_PORT=47901`) and a desktop client whose pairing held a dead address and
  127.0.0.1: after one connection it held the Mac's `.local`, LAN and Tailscale addresses and connected by the LAN one.
- Pairing is Settings › Phone on the Mac (`seed/settings/phone.js`): a QR code (`brain/src/qr.ts`) of the link
  `spaces://pair#p=<port>&i=<id>&k=<key, base64url>&h=<hosts>`, which the iPhone's Camera opens Spaces with
  (`ios/Info.plist` claims the scheme; `Pairing::from_link` and `on_open_urls` in `kernel.rs` keep it as
  `pairing.json`). An unpaired phone shows how to pair instead of exiting; its connection waits for the file. A new
  code replaces one never scanned, the list is the topic `remote/devices` with `connected`, and Forget closes the
  phone's connections at once; a phone the Mac refuses twice sets its pairing aside and asks to be paired again. A
  new link ends the phone's connection (`remote::drop_link`), so it reaches the Mac of the new pairing at once. The
  QR encoder is checked against Apple's Vision decoder (every version, damaged copies, encoder mutants), which a
  test cannot run; `brain/test/qr.test.ts` pins its structure. `xcrun simctl openurl` stops at iOS's "Open in
  Spaces?" alert, which only the Simulator app (gone in Xcode 27) could answer: write `pairing.json` to test after it.
- Clients are standalone (2026-11-27, the owner: "you click stuff on clients and stuff happens in the pc"). The rule,
  said in `brain/src/device.ts`, `src/local.rs`, `seed/DESIGN.md` (Principles) and `seed/prompts/app.md` ("Every window
  is a Spaces of its own"): the brain holds the state, and the window a person presses in does the act. Before, a
  picture pressed in a chat on the PC opened Preview on the Mac, a file link opened in the Mac's app, the "+" opened the
  Mac's file dialog, ⌘P wrote the PDF to the Mac's Downloads and opened it there, a sign-in opened the Mac's browser, and
  a web page's save and reveal acted on the Mac. Now a request from a paired device is marked for everything it sets
  off (`fromDevice`, an `AsyncLocalStorage` of its own that `as()` does not take away; set in `answer` and, for a
  page's request forwarded from a device, by a one-use pass header in `pages.ts`), and `openWith`, `reveal` and
  `choose` call `onlyHere`, which throws for a device: a leak written later fails loudly instead of popping up on the
  other computer. The window does the act itself: `host.away`, `host.save` (Downloads under a free name, or a copy
  under `<home>/opened/`, cleared at each start), `host.open`, `host.reveal`, `host.pick` (`src/local.rs`, which owns
  one channel to the app's thread); `files.read` gives a file's bytes (100 MB), `space.export` answers a device with
  the PDF's bytes; `pages_proxy.rs` answers a page's save, reveal and `files.pick` on the client. A sign-in started on
  a client opens its page with `cx.open_url` from the `login` topic (`providers.openPage`). What is only the brain
  computer's is not offered on a client (`away()` in `seed/lib/bus.js`): Show folder, Show in Finder, Open settings
  file, Cua Driver's permissions, adding instructions and skills, the macOS notification row. The other way round was
  leaking too: a click on the Mac's notification and Help › Show Introduction went through `ui.emit`, which every
  window follows; they now post to the window's own bus. And `here` was one place for everyone: `whereIs(by)` keeps one
  per window, the `here` topic stays this computer's. An addition gets `brain.device()` and `brain.onlyHere()`.
  `brain/test/remote.test.ts` (fails with `fromDevice` taken out of `answer`), `local.rs` tests. Tried with a scratch
  host and a client window of it, each with a `HOME` of its own (`SPACES_DEV_OPENS=<file>` logs what would be handed
  to the system; `"window":"client"` on a `dev.input` plays it only there): a picture and a file link opened the
  client's copies, ⌘P put Spending.pdf in the client's Downloads and none in the host's, a folder link was refused
  with its sentence. Not tried: the file dialog and a web page's save (nothing can press a system dialog here), a
  sign-in on a client, Windows, and a phone, which still cannot open a file (`open_with_system` does nothing on iOS).
- A desktop is paired with another computer's Spaces by its link (2026-11-22): `spaces://pair#…` reaches it through
  `on_open_urls` (Mac, `CFBundleURLTypes` in `bundle.sh`) or as the program's argument (Windows, the installer's
  `HKCU\Software\Classes\spaces`; `hand_over_link`), or from the clipboard (the Spaces menu, Settings › Devices
  "Paste link…"). Every link asks (`Kernel::connect`, a system prompt) before the pairing is kept; `host.connect`,
  where the person pasted it themselves, does not. The installer's `pairing.link` is taken in at start
  (`sides::take_pairing_link`). The program holds the lock of its own home and of each paired home.
- One window, every Spaces it knows (2026-11-28, `src/sides.rs`, `docs/seamless-switch.md`; before, 2026-11-25, a
  switch started a second app on the other home and quit the first, which the owner found too disruptive, and a
  device held one pairing). A **side** is one Spaces a window can show: this computer's own ("here", a desktop) with
  its brain a child of the program, and one for each paired computer, in `<own> Client`, `<own> Client 2`, … (a phone:
  its home, then `<home> 2`), each with its sealed link (`Brain::paired`) connected from the start and its copy of
  that app mirrored there. Everything a copy of an app reaches is its side's: a `Policy` per side (gpui-shell
  PATCH.md, "Two applications' files") holds its `brain`, `host`, `bus` and `native` modules, its `localStorage`
  (`<home>/data/store.json`), its `sessionStorage` (kept while the program runs, which is how a side comes back on the
  space it was left on) and the `@<side>/` prefix of its file paths, which `Assets` in `kernel.rs` strips. Load or
  mount anything of a side inside `sides::under(side, …)`, never bare, or it gets the shown side's modules.
  `Kernel::show_side` loads the other side hidden as `incoming` and `take_over` swaps it in on `host.ready("window")`,
  as a publish does; `Kernel::shown` then moves what is the window's (theme tokens and backdrop kept per side in
  `theme.rs`, appearance, menus, `bus::show`, `log::route`, `host.active`, the file `<own home>/side`).
  `crate::remote()` now means "the side shown is a paired one" and changes at a swap: code that has a side or a brain
  asks `side.here` or `brain.away()`. The own brain starts at launch only when its home has `app/` or is the side
  shown (`Brain::own`, `wake`), so a computer installed only as a client starts none until asked. `host.spaces()`,
  `show(id)`, `forget(id)`, `scanPairing()` are the script's side of it (`computers()` in `seed/lib/bus.js`, the
  sidebar's `switcher`, Settings › Devices); `sides()`, `switchTo`, `connection()`, `disconnect()` stay for a paired
  computer's older `main.js`. `brain.stay`/`brain.hold` are no longer called (an older Spaces' staying brain is still
  taken up at `wake`). Tried with three scratch homes on one Mac (`SPACES_REMOTE_PORT` 47901/47902, pairings with
  host 127.0.0.1, `dev.input {"type":"link","url":…}` to open a pairing link without the system's question): own →
  A → C → A → own in one process, Settings left open on C was there on return, C forgotten while shown fell back to
  own, paired again from its link while running, and a restart opened on the side shown last. `scratch.sh look`
  pictures whatever the window shows (the own brain answers), so a paired side can now be pictured too.
  The same three-way swap was tried on the Windows PC (a release build started in the desktop session with a
  scheduled task `/IT`, driven by `brain\bin\call.ts dev.input`) and on the ROG Ally (Bazzite, `systemd-run --user`),
  each paired with two scratch Macs: one process throughout, and back to its own Spaces, which Windows could never do
  before. The iPhone compiles (`cargo check --target aarch64-apple-ios`) and was not run: a phone build is of main.
  Not tried: a notification's click opening another side, a phone with two pairings, a paired computer running an
  older Spaces whose `main.js` only knows `host.sides()`.
- The iOS keyboard needs the text field to report its length: gpui-base's `InputBaseState` did not implement
  `text_length_utf16`, so the hidden UIKit text view never became first responder (`vendor/gpui-base/PATCH.md`).
  The keyboard's height is `host.phone().keyboard`; the kernel runs every view's script again when it or the safe
  area changes (`gpui_shell::repaint_scripts`), since an inset change alone only redraws.
- On a phone (`host.phone()` is not null) `main.js` draws the Mac's window at a phone's size: the glass with the
  sheet, the sidebar as a drawer behind a menu button at the top left, no stock iOS controls. It keeps clear of the
  safe area the phone reports and gives the sheet's bottom corners the screen's radius less the gutter
  (`cornerBottom`, read with `effectiveRadiusForCorner`). Measured on an iPhone 17 Pro and the iPhone 18 Pro
  simulator (402x874 pt, safe area 62/34, corners 62): the sheet's edge stays 8.1-8.3 pt from the screen's curve.
  While the keyboard is up the sheet ends a gutter above it. The notch rises from the bottom of the sheet (`dock` in
  `notch.js`), the first screen keeps its field at the bottom, and keyboard hints are left out. Anything laid over the
  sheet takes the press with `solid()`: without it a tap on the drawer or the notch also pressed the space under it.
  A navigation row is `ROW` tall (`ui.js`): 40 on a phone, where a finger chooses it, and the sidebar's tree lines
  follow it. The sheet starts 4 points under the status bar; the menu button (40 points, a 22-point icon, glass) floats
  in its top-left corner over what scrolls, and `page()` puts the title on the same line, beside it
  (`MENU_BUTTON` and `LEAD` in `ui.js`). A page with a way back puts that link on the button's line and the title
  under it; a space that fills the sheet puts it beside the button (`levels` in `main.js`). `backLink` is
  `self_start`, so it is re-centred there with `self_center()`. Closed, the notch is its match in the bottom-right corner (`knob` in
  `notch.js`): sparkles, a spinner while the agent works, an amber, green or red dot for a question, done or stopped;
  a tap or a pan up opens it, concentric with the sheet's corner. It replaced a tab at the bottom's middle that read
  as awkward. Both stand on `afloat` (`ui.js`), opaque paper with a hairline: the glass colour alone is meant over
  the blurred window and let the page's text show through. A band above the sheet held the button alone and cost about 50 points of
  every screen. The space's scroller adds no top room on a phone, so a space's title and Settings' stand level with
  the button alike (measured: the title's capitals and the icon centred within 2 points). `check-views` renders the
  Mac's layout, so it does not run `phone()`: a name clash there (a second `MENU` in `main.js`) only showed on the
  phone, as "This view could not be rendered".
- Gestures on a phone: GPUI turns a finger's pan into scroll events locked to its first direction, delivered where
  the pan started, with phases (`on_scroll_wheel`'s `touch_phase`) and coasting after a quick release. `Pan`
  (`ui.js`) follows a pan along one axis: across, a pan to the right that starts within 28 points of the screen's left edge pulls the drawer out and follows
  the finger (from anywhere it fought every sideways gesture, and the user found it unbearable), a pan to
  the left on it or beside it pushes it back, and a flick or more than half decides where it settles (`slide` in
  `main.js`). While a finger holds it the drawer is drawn with a zero-length transition, which records where it
  is, so the glide on release starts there. A touch that catches a fling starts with no movement: decide on the
  first step that moves. The Ask panel is a sheet with a grabber (`grip` in `notch.js`): a pan up on the tab brings
  it up under the finger, a pan down on its grabber and title row takes it down and it goes past 96 points or on a
  flick, and a press on the space only drops the keyboard. Every step of a pan goes to what is under the point it
  started at, so its place (`notch-place`) takes the pan and stays put while only what is drawn in it moves: when
  the moving layer took the pan, it slid out from under the finger at the first step and the space got the rest.
  The height to pull it up by is its place's, read from the event's `bounds`. UIKit itself drops the keyboard on a pan down of 24 points (`gpui-ios`'s `handle_keyboard_dismiss_touch`).
  GPUI let a fling no one could see (a pan that moved a drawer) coast for two seconds and swallowed the next tap as
  a catch; a fling now coasts only while it moves a scroll container (`vendor/gpui-fast/PATCH.md`). Try gestures in
  the simulator with `dev.input`'s `touch` (one phase) and `swipe` (a whole touch over `ms`), which go through GPUI's
  own recognizer; a tap within a second of a flick is the check for coasting.
- Pull to update on a phone is for the open scrolling space with an updater. Its inner listener sees touch
  start/end and owns the pull once it starts; the outer listener only sees scroll packets GPUI couldn't use.
  Count downward travel there, not the travel that scrolls back to the top or the coasting after release.
  Check a real in-flight update, not just `check-views`: the latter misses the running branch of `freshness`.
  `ShimmerText.new` takes only the text; give it a stable id with `.id(...)`.
- What is set into the bottom of a phone's sheet a gap in has bottom corners of the sheet's radius less the gap
  (`sheetFoot` in `ui.js`), and reaches down over the home bar with its controls above it: the open notch, and the
  field of the first screen and of a conversation (`Composer`'s `docked`). Measured: 13 pt from the sheet's side and
  13 pt from its end.
  On a phone a page keeps a 12-point margin (`MARGIN`) and starts 20 points under the sheet's top, a `card` keeps
  12 inside, a `table` too wide for the sheet scrolls sideways (`across` in `parts.js`, a column without a width
  counts 140 points), and a `segmented` gives each option the width of its own words. A scroller that moves keeps
  the pan, and a pan stays on its own axis (`vendor/gpui-fast/PATCH.md`): with neither, a pan across a table also
  pulled out the drawer, and a pan up over it scrolled it sideways instead of the page. The user wants wide tables
  to scroll, not to lose columns (2026-11-18).
  Narrow layout is `page`, `setting` and `column`'s job (a title keeps 200 pt and its actions wrap under it, a
  control wraps under 180 pt of words, a column's minimum is capped at the screen), and the agent's guidance
  (`prompts/app.md`, `DESIGN.md`, the space-design skill) has spaces checked with `look({ space, width: 386 })`.
- A space's web page does not show on a phone: the brain serves pages on 127.0.0.1, which on the iPhone is the
  phone (in the simulator it is the Mac, so it worked there and was white on the device). `lib/page.js` says the
  page is on the Mac instead. Showing it would take serving the page through the sealed link (a custom URL scheme
  in the WKWebView). wry's `set_bounds` does nothing on iOS (`vendor/gpui-webview/PATCH.md` frames it), and native
  views stand over all GPUI content, so such a page would also have to step aside under the drawer and the notch.
- A real iPhone: debug builds need `rust-embed`'s `debug-embed` (the icons are otherwise read off the Mac's disk), and
  a free personal team signs with a certificate whose key is in a keychain of its own, because the login keychain's
  password can differ from the Mac's. Install and read with `xcrun devicectl device install app`, `process launch`
  (`DEVICECTL_CHILD_<VAR>` for its environment), `capture screenshot`, and `copy from --domain-type
  appDataContainer` for `Library/Application Support/Spaces/spaces.log`, where a phone's stderr goes. Uninstalling
  the team's last app takes back the phone's trust in it (Settings › General › VPN & Device Management). A locked
  phone takes an install but refuses `process launch`.
- Photos on a phone: the "+" of a field opens a menu of the photo library, the camera and Files (`photoMenu` in
  `ui.js`), and `files.pick()` there is the library, so a space's own "add a photo" works unchanged. `host.photos(source)`
  (`src/photos.rs`) presents the system's pickers: PHPicker for the library (up to 20, ordered; PNG/JPEG/GIF kept,
  HEIC and the rest sent as JPEG), `UIImagePickerController` for the camera, `UIDocumentPickerViewController` (as
  copies, several) for Files. objc2-photos-ui binds PHPicker for macOS only, so it is reached by class name and
  `msg_send!`, and its delegate method is declared by name on the delegate. It resolves with names and base64; the phone
  sends it with `files.receive`, which keeps it as `keep` keeps a file (`brain/test/receive.test.ts`). The Mac's
  `files.pick` asks the Mac's window through `host/pick`, which a phone does not answer: the dialog would open on the
  Mac. `UIApplication.keyWindow` is nil in an app with scenes, so the picker is presented from the scene's key
  window; with the application's the picker never appeared. The camera needs `NSCameraUsageDescription`. The
  simulator has no camera, and `dev.input` cannot tap inside the system's picker: a pick is tried on the iPhone.
- TestFlight (2026-11-23): `sh scripts/ipa.sh` makes `target/ios/Spaces.ipa` from the iOS release binary (the private
  toolchain, `cargo build --release --target aarch64-apple-ios --bin spaces`), signed with the Apple Distribution identity
  `SPACES_IOS_IDENTITY` names, from `spaces-codesign.keychain-db` with the App Store profile in `~/.spaces-signing`; `UPLOAD=1` validates
  and uploads it with altool. The version is Cargo.toml's, the build number the UTC minute. The icon is
  `ios/AppIcon.png` (1024, the scene with no corners or rim; `scripts/icon.py`), turned into `Assets.car` by actool;
  `ios/PrivacyInfo.xcprivacy` declares file timestamps (C617.1). Apple refused the first upload until
  `UIRequiredDeviceCapabilities` held `arm64`. `node scripts/asc.mjs <METHOD> <path> [json]` is the App Store Connect
  API with the key in `~/.spaces-signing/asc.json` (it times out now and then: try again). The app record is
  "Spaces - The app you build" (id 6838434960; "Spaces" was taken), its internal group "Team" gets every build.
  Nothing goes to external testers without the owner's yes.
- A phone that was never paired opens on a welcome (`welcome` in `kernel.rs`): what Spaces on an iPhone is, three
  steps, and "Scan the code", the app's own QR scanner (`src/scan.rs`, AVFoundation by class name as PHPicker is), which
  keeps the first Spaces link it reads as `pairing.json`. A paired phone that cannot reach the Mac offers "Scan a new
  code" under its message. The simulator has no camera, so the scanner is tried on the iPhone.
- A phone back from sleep: a conversation's watch (`chats.follow` in `seed/lib/brain.js`) ended at the first lost
  connection, unlike `follow`, so chats stood still after the phone slept until the app was killed (2026-11-22, the
  owner). It now waits and asks again. The link also has TCP keepalive (20 s idle, 10 s apart, 4 probes;
  `keep_alive` in `remote.rs`), and the kernel drops it when the app comes back after 20 s away (`ASLEEP`), since a
  connection a NAT forgot may never error.
- A phone opening: the window is up in 0.1 s; the time is the Mac. It tries every address of the pairing at once
  (`remote::connect`): one after another, each that did not answer (the home network's, away from home) cost its
  3 s timeout. With a copy of the app it opens with that copy and brings it up to date behind it (`kernel.rs`), and
  `mirror.rs` writes the fetched files together at the end, so the copy that is loading is never half new. The Mac
  lists only what a phone runs (`listFiles` in `remote.ts`): no `*.d.ts`, `jsconfig.json`, `*.md` or space web
  pages, and of the uploads only pictures; 3.9 MB of a 44 MB published app in 2026-11. A file is stamped by a hash
  of what it holds, since a publish writes every file of `live/` anew. The runtime no longer writes its editor
  declarations into a published copy (`set_editor_files`, 35 MB of `gpui-kit.d.ts` there): only a development
  source folder gets them. Waiting, the screen shows the icon and a spinner from the first frame, what it needs
  after 4 s, and a bar while a first copy comes over (`mirror::FETCHED`/`WANTED`).
- A touch fling coasts while each step of it moves something: a scroll offset, or any view told to draw again
  (`NOTIFIED` in gpui-fast's `app.rs`). With only the offsets, gpui-base's bounce (which wraps `overflow_y_scrollbar`
  areas and moves itself) never counted, and nothing coasted after the finger lifted. `solid()` occludes what lies
  behind it (`occlude()`, added to gpui-shell): a scroll area behind the phone's drawer took swipes in its capture
  phase, so the drawer's list did not scroll over a conversation. Occluding, a surface hidden but still laid out
  blocks the window: the drawer's backdrop is solid only while it shows.
- Messages between views (`lib/bus.js`) stay in their copy of the app (`src/bus.rs`, the `bus` host module): they
  went through the brain's `ui` topic, so a press in a phone's sidebar showed the space on the Mac too and did
  nothing while the phone's connection was being made again. What the brain sends (the agent's `show`, a drop on
  the Mac's window) is passed on to every copy (`bus::follow`); "here" goes only to the brain. A watch fails when
  the connection goes: `follow` in `lib/brain.js` and `bus::follow` wait a second and read the topic afresh, where
  they used to stop and leave the view as it was until the app started again. The kernel's own watch of the
  published app does the same on a phone, and mounts again only when the copy changed meanwhile: it used to end at
  the first lost connection, so the phone took no publish until it was started again (an iPhone suspends a
  backgrounded app's connection; 2026-11-18 a conversation stayed at "Working" after it had finished).
- Since 2026-11-22 the phone shows the system's own edit menu (`UIEditMenuInteraction` on gpui-ios's hidden text
  view, `Window::show_edit_menu`/`NativeEditMenu` in gpui-fast): its items send the field ⌘X/⌘C/⌘V/⌘A as key presses
  (gpui-base binds them with `cmd` on iOS too), so the kernel's `Paste` capture runs as on a Mac, and a tap on the
  system's Paste reads the clipboard with no prompt. `read_from_clipboard` on iOS returns a picture as PNG, which the
  kernel sends with `files.receive` and posts on this copy's bus as `drop`: a pasted picture attaches. The menu needs
  the text view to be first responder, which it is while the keyboard is up. The drawn menu below is the fallback
  where the platform has none. Simulator `dev.input` touches toggle the keyboard, so try paste on the iPhone.
- Before that, a long press in a text field on the phone opened an edit menu drawn by the app: Cut and Copy over a selection, Paste, Select All
  (`EditMenu` in gpui-shell's `materialize/components/edit_menu.rs`, drawn by every script `Input` and `Textarea`).
  gpui-base worked out the selection and the menu but drew nothing, so there was no way to paste. iOS refuses an
  app's own clipboard read ("Paste denied silently" in the `pasted` log) unless the person taps the system's paste
  button, so a `UIPasteControl` lies over the drawn Paste item (`Window::show_paste_control`, gpui-fast;
  `set_paste_control` and `pasteItemProviders:` in gpui-ios) and pastes as typed text. A script cannot tap that
  button: `dev.input` `{"type":"paste","text":…}` hands text to the field the way it does.
- A space whose conversation is working has its name shimmer in the sidebar (`busy` on `navRow`), and a folded
  space or a rail icon does for the spaces within it, so a running chat shows without scrolling down to the
  conversations. gpui-shell's `ShimmerText` drew its band in the text's own colour on a phone (it read the band's
  colour from theme tokens that were not the app's) and only 20% off it on the Mac; the band now goes 60% from the
  text's own lightness toward the far end (`shimmer_highlight_color` in `components/shell/paced.rs`).
- Fields for prose ask for keyboard suggestions (`suggestions: true` on `InputState.new`/`TextareaState.new`): the
  chat's composer, the Ask field and a question's own answer. gpui-base keeps correction and suggestions off unless
  asked, so the phone's keyboard offered none.
- A phone copies the uploads when it connects, so a picture a conversation made since (the agent's screenshots, a
  picture a tool read, `shown-*` in `files.ts`) was an empty frame. `Assets::load` in `kernel.rs` now fetches a
  missing upload from the Mac when it is first drawn (`mirror::upload`, blocking: images load off the main thread).
  A picture in a conversation is never wider than a phone's column (`picture` in `chat.js`).
- Only the Mac answers what is drawn off screen and sizes it: a phone neither follows `host/stage` (the agent's look
  of a space, a PDF's pages) nor reports `host.window`. A connected phone reported its 402x874 as the window, so a
  PDF made on the Mac came out at the narrowest width, 560, in the layout a narrow sheet gets, and the phone also
  answered the stage, with "render_to_image not implemented" (2026-11-18). Both are `crate::DESKTOP` in `kernel.rs`.
- A scratch brain for a phone checks the merged app with `SPACES_HOST_EXE`: point it at a build that has the host
  functions the seed imports (`host.phone`), or every publish is refused with "Could not find export".
