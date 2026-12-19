# The script runtime (gpui-shell, GPUI)

- 2026-12-15 · An empty manifest does not block a widget’s own clipboard access or the browser
  behind a link. The disconnected phone checker also opts out at the GPUI app boundary
  (`vendor/gpui-fast/PATCH.md`), before mounting the draft. Ordinary windows are unchanged.
  See [Phone Preview](look.md) and `phone_preview::tests`.

How scripts behave on the vendored runtime: rendering, presses, focus, memory, JIT, telemetry, and its traps.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- A scroll box inside the conversation hands the wheel on at its ends (2026-11-28, tool-steps; `vendor/gpui-base/PATCH.md`):
  an opened tool call's output kept every scroll over it and only stretched at its top and bottom. A gesture that starts
  with the box at its end goes to the conversation; one that moved the box keeps it to the end. Tried in a scratch
  window with "synthetic 40 3000".
- A view is made with `cx.new` in `init` or an event handler, never in `render`: there it throws ("cx.new(Class,
  props) cannot run during render"). The checks render each view once with no data, so they miss a branch that
  only some brain state reaches, such as the welcome. Run that state for real: `pgd-first` style, a new
  `SPACES_HOME`, an empty `PI_CODING_AGENT_DIR` and a PATH without `~/.local/bin` (where `claude` is),
  which is a Mac that has never run the app.
- The window reports what it holds, a line a minute, to `~/Library/Logs/Spaces/window-telemetry.jsonl`
  (`src/telemetry.rs`, `ShellRuntime::memory` in vendor/gpui-shell): the script heap as QuickJS counts it, script views
  and copies of the app alive, handlers, the frames GPUI drew that minute and its live layout nodes. The owner's Monitor
  space reads it beside `footprint`. `SPACES_TELEMETRY_DIR` and `SPACES_TELEMETRY_EVERY` (seconds) send a scratch
  window's lines elsewhere and sooner. First finding (2026-11-22, scratch window, eight `app.undo` reloads): copies of the
  app alive went 1 to 9 and the script heap 8.8 to 53 MB, never freed: QuickJS keeps every module ever loaded, and each
  load of the app is a new generation of all of them (`AppModules` in `engine/quickjs/mod.rs`). So every publish grows
  the window for good, by the size of the whole app's scripts. An idle window drew 0 frames a minute.
  Fixed the same day: each copy of the app after the first, and each `look` stage, gets a runtime of its own
  (`Kernel::fresh`), freed with the copy (`PATCH.md`, "A runtime per copy of the app"); 40 publishes on a copy of the
  owner's app went 245 to 611 MB before and 208 to 223 MB after. Application generations are numbered across the
  process: numbered per runtime, the copies had the same number and `keep.rs` handed over no text or keyboard.
- Runtime (bt-native, vendored gpui-shell and gpui-fast, PATCH.md): `object_fit` and `grayscale` on `image`, web
  pictures checked against `network.hosts` (`text_view::web_image`, a blocking client: the host's GPUI http client is
  the null one), script drag and drop (a drag's end matched by payload: the element is drawn anew with a new handler
  id), file drop on an element, `ScrollHandle` (`on_scroll` read at prepaint, since the area's wheel listener stops the
  event), `window.measure_text`, `font_features`, more motion properties (colours, padding, rotate), force touch, aux
  clicks, the back gesture, `host.pointer`, and `letter_spacing` (applied after shaping, keyed on the asked font ids:
  keyed on shaped runs it tracked every label of the family). Not built: real transforms, backdrop blur, radial
  gradients, masks (they need a vendored gpui-fast-apple). `bindings_test.rs` holds them to the declarations.
- Memory grows about 2.5 MB per publish and 1 MB per look (release, JIT off, measured with `app.undo` loops): one
  `ShellRuntime` loads every copy of the app as a new application generation, and QuickJS keeps a loaded module for
  the life of its context. A fix needs a runtime per copy (dialogs live on the default runtime's root), not a
  change in the app.
- Thin lines in GPUI: a left (or any single) border on a square box draws one device pixel whatever its width,
  while the same border on a box with a corner radius draws its full width; draw a straight line as a filled bar
  (`.w(1.5).bg(color)`), and keep it on whole device pixels. A see-through line colour shows every place two pieces
  meet: use a solid one (`blend` in `main.js`). Evidence: 2026-11-16, the sidebar's tree lines looked detached; pixel
  columns of a 2x `window.snapshot` showed 3 px curves and 1 px straight runs. Measure such things in that snapshot
  (taken after one `look` so a covered window has drawn), not by eye in a scaled picture. ⌘⌥R in a scratch window did
  not load a `main.js` copied into its `live/` in 3 of 4 tries that day: restart the window to test a change.
- Cancelling a task (`cx.spawn(...).cancel()`) does not abandon a brain call it is waiting on: when the answer comes,
  the rest of the task runs. `follow` in `lib/brain.js` stops itself after every wait for this reason. Evidence:
  2026-11-15, New chat and a message while another conversation streamed showed the old one's answer over the new.
- A markdown `TextView` does not take its container's text color: set `.text_color()` on the view itself
  (`vendor/gpui-shell/PATCH.md`).
- Anything animated with GPUI's `with_animation` redraws the view it is in and every view around it at the display's
  rate: one `Spinner` in the sidebar kept the window at 17 to 22 % CPU while an agent worked, wherever the person
  looked. `vendor/gpui-shell` draws `Spinner` and repeating `ShimmerText` on a clock of about twelve steps a second
  (`paced.rs`, `PATCH.md`): 4 to 5 %, 8.7 % while an answer streams. A view that animates continuously in its own
  code (a timer that calls `cx.notify()` every frame) costs the same; step it slowly. Found by swapping both for static
  elements in a scratch copy (0.3 to 0.8 %), after timing the chat's JavaScript showed 0 ms an update.
- A release build used to grow slower with every publish until a click took over 5 s; a debug build never did.
  gpui-shell runs QuickJS on the interpreter in debug builds and tiers hot functions up with quickjs-jit in release
  builds, and with the JIT on, each copy of the app a publish loads made one render of `main.js` slower (2 to 21 s of
  JavaScript, main thread at 100 %). `vendor/gpui-shell` keeps every build on the interpreter (`PATCH.md` says when to
  remove it). A slowness the person sees in the installed app is reproduced with a release build only: run
  `target/release` (or a build with `CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=line-tables-only`
  for `sample`) on a scratch home holding a copy of their `app/`, replay an agent turn that publishes a few times, and
  time clicks through `dev.input`. Evidence: 2026-11-15, unpatched 3 to 5 s per click after the first publish;
  patched, 65 to 140 ms per click over eight publishes and 0.3 % CPU when idle.
- `.line_height(22)` is 22 times the font size. Write `"22px"` or a multiplier.
- A "gpui-component" element accepts only some style methods; an unknown one throws when the view renders.
- A render failure in a nested view is drawn in the window, and since 2026-12-10 logged as `render failed: …` once per
  failed build (`vendor/gpui-shell/PATCH.md`), so `app_errors` and crash reports see it. The publish gate still checks
  every `export default class … extends View` module, since a view the gate does not render is never built.
- `gpui_kit::assets::Assets` embeds only the icons the component library uses; `AllAssets` is most of Lucide but not
  all of it (no `history`, no `messages-square`). An icon name it lacks draws nothing and reports nothing, and the
  publish gate does not catch it: check the name in `~/.cargo/registry/src/*/gpui-kit-assets-*/assets/icons/`.
  Evidence: 2026-11-14, the History button of a space's top strip was an empty gap until `clock` replaced `history`.
- Scripts cannot focus a text field by name (no `focus()` on `InputState`/`TextareaState` yet);
  `window.focus_next()` reaches the first field of a dialog.
- Two pressable elements with the same id in one window take each other's clicks: the press shows (it flashes)
  and no `on_click` runs. An id drawn once per item of a list carries the item's id (`account-add-${provider.id}`).
  Test a control by clicking it with `dev.input`, in a state where every list it is drawn in has more than one
  item: calling its brain method proves nothing about the button. Evidence: 2026-11-17, "Add account" did nothing
  once ChatGPT and Claude were both connected; every scratch test had one of them and called `addAccount`.
- In a task, `cx` speaks for the view whose turn is running. A continuation woken by a promise another view
  resolved runs in that view's turn, so its `cx.notify()` and `cx.spawn()` are the other view's and the nested
  view never re-renders. This is why `seed/lib/bus.js` goes through the brain's `ui` topic.
- A box shadow is drawn under the element's fill and shows through a translucent one.
- GPUI gives a press to every element under the pointer, the one laid over and the one under it. The script runtime
  has no `occlude()`, so a surface drawn over other content stops it with `solid` from `seed/ui.js` (a mouse-down
  and scroll handler that calls `cx.stop_propagation()`; its children still get the press first). Without it the
  column over a space's edge pressed the space's links under it. Elements made `invisible()` take no pointer, so the
  trail's earlier pages are safe.
- A state (`InputState`) made in an event handler is released before a dialog opened there is drawn; make it
  in `init`.
- A dialog is a script view of its own (`window.open_dialog`), and a promise started in its turn (a click on its
  button) is owned by it: closing the dialog drops every wait still pending there, with nothing logged. So a button
  that called `window.close_dialog()` and then awaited (`data.get` then `data.set`) stopped after the close. On the
  Mac the brain answers fast enough that it seldom showed; on a phone, whose brain is across the network, it always
  did: Canvas's board delete, Slack's channel delete and a PR merge never happened. The app's `dialogButton` runs its
  `onClick` from `cx.timer.after(0, …, { owner: null })` (`outlive` in `seed/ui.js`). Evidence: 2026-11-29, a probe
  in a scratch phone's Canvas wrote "closed" and never "got"; with the close moved last, or `outlive`, the board went.
  The runtime fix would be to let a dialog's tasks outlive it (or own them by the view that opened it).
- A publish never blanks the window. `Kernel::mount` loads the new copy and draws it hidden (`invisible()`, which
  takes no pointer) behind the copy the person sees; `main.js` says `host.ready("window")` (`src/ready.rs`) once its
  spaces and chats are in and the trail is restored, waiting for a pause in typing, and `take_over` swaps it in, or
  after ten seconds. While it restores, `hold(true)` from `motion.js` makes what it draws already be in place, so
  nothing comes in again; it lets go 150 ms after the swap, before the publish mark (announced 800 ms after the
  load). Drafts of the prompt fields live in `sessionStorage` (`draft:<place>`), which outlives the copy. The
  runtime caches modules per application generation and resolves paths canonically, so one space cannot be reloaded
  inside a running copy; the hidden swap is what makes a publish look like only that space changed. Verified:
  2026-11-14, the frame before and the first frame after a swap on Analytics were pixel-identical.
- `WindowBackgroundAppearance::Blurred` blurs the whole window; GPUI has no per-element backdrop blur.
- 2026-11-29: the one shared `watch` per topic (`latest` in `seed/lib/brain.js`) broke that rule: a second view
  following the same data key woke in the first view's turn, so `data_add` to `diet/meals` redrew Life and left
  Diet stale until it was navigated. A view that waited on another's request now asks `watch` once more itself
  from its own revision (answered at once), so its continuation and `cx.notify()` are its own.
- 2026-11-30 (publish sweep): every reload kept the previous app copy alive. Pending host-module futures held their
  `TaskState.application`, an `Rc` of the retired generation; it is now a `RefCell<Option<…>>` released in `finish`
  and the cancels. One copy stays alive after four reloads (was one more each).
- 2026-11-30: a `ScrollHandle` the script holds (`ScrollHandle.new`, an owned virtual list) is noted with
  `note_held` (scrollbar.rs) as a keyed entity clone, so `keep.rs` carries its offset like a keyed one.
- 2026-11-30: pixels and video for views, natively (`src/media.rs`, the `media` module). A view had no pixels to
  change and no video, so an editor of either needed a web page. Now `media.pixels(w, h)` is a picture in memory a
  script writes bytes into, and `media.open(path)` a player (play, pause, exact seek, speed, volume, frame as bytes);
  `image(px.src)` and `image(video.src)` draw them, so fit, corners, grayscale and `look` come for free. How:
  - Bytes cross the bridge as one copy (`HostValue::Bytes`, vendor/gpui-shell PATCH.md): a `Uint8Array`,
    `Uint8ClampedArray` or `ArrayBuffer` in, a `Uint8Array` out. Before, a typed array arrived as an object with a
    field per byte and arrays stopped at 10,000 items. `bytes_of` must not ask QuickJS for an ArrayBuffer of any
    other object: `JS_GetArrayBuffer` raises a TypeError and every view failed with "ArrayBuffer object expected";
    it tells the kind by the constructor's name first.
  - `image_source::set` (gpui-shell) lets the kernel answer `pixels:` and `video:` paths with a `RenderImage`. GPUI's
    atlas has no update in place: each write or new frame is a new `RenderImage`, and the one before is dropped two
    frames later (`KEEP_RETIRED`), or the atlas grows by a frame per frame. A whole-picture re-upload per write; a
    write of a `rect` still uploads the whole picture (an atlas update in place is the fix, in gpui-fast).
  - Video is alhazen-core 0.7.3 (Apache-2.0): VideoToolbox, Media Foundation, NVDEC and VA-API, pure-Rust AV1
    (rav1d), VP8, VP9 and ProRes, and the person's ffmpeg as a program for the rest; no FFmpeg linked. HTTP and HLS
    are left out. Frames come as BGRA; a playing video asks for the next animation frame from the resolver, and a
    paused one looks for two seconds after a change (`SETTLE`), so a seek while paused shows its frame.
  - Lifetime: each picture and player keeps a `Weak` of the runtime that made it (`gpui_shell::current_runtime`); a
    sweep every two seconds drops those whose copy of the app is gone, which stops the player. Tried: three
    publishes and undos with a video playing, threads and memory back to the same level each time.
  - Tried in a scratch window: H.264, HEVC, ProRes and VP9 on VideoToolbox, AV1 and VP8 on the native decoders,
    rect writes read back exactly, a frame grabbed at 5.00 s after a paused seek. Trap: ffmpeg's `testsrc` encoded
    to VP9 without `-pix_fmt yuv420p` is RGB VP9, which only ffmpeg decodes; it looked like a broken VP9 player. AVI
    is no container alhazen reads.
- 2026-11-30: what an editor needs besides playing (`src/media/reader.rs`, `src/media/encode.rs`, example
  `docs/examples/editor-space.js`). `probe`, `frameAt` (the exact frame at a time, as bytes; a reader is kept per file
  and decodes on for times asked in order, seeking only back or far ahead: 25 frames in order in about 110 ms),
  `thumbnails`, `peaks` (how loud, in parts) and `samples` (the sound of a stretch, resampled, silence where there is
  none). Export is `encode` → `addFrame`/`addPixels`/`addSound` → `finish`, on AVAssetWriter (H.264/HEVC + AAC MP4)
  on a thread of its own; elsewhere it says it needs a Mac for now (Media Foundation's sink writer is the Windows
  way). The timeline is the space's data, so the agent edits it with `data_set`; no editor logic in the kernel.
  - Trap: AVAssetWriter interleaves its inputs and stops taking one that runs ahead of the other. A script that
    hands a clip's sound in one piece and then its frames left the sound input full for good ("the encoder stopped
    taking frames"). The encoder thread now cuts sound into tenths of a second, writes the earliest of the two heads,
    and writes to an input only when it says it is ready, waiting a moment otherwise; it never blocks inside the
    writer. Test: `sound_in_long_pieces_ahead_of_the_frames` (5 s of sound, then 150 frames, three times).
  - Trap: `bytes_of` took only `Uint8Array`, `Uint8ClampedArray` and `ArrayBuffer`; a `Float32Array` of sound was
    refused. Any typed array or `DataView` is now its bytes from the buffer's offset.
  - Trap: an export started from a press must run in `cx.spawn((cx) => …)`: the press's `cx` is dead after the first
    `await`, and the loop stopped there with an empty file in Downloads.
  - Tried in a scratch window: three clips of two files exported 13 s of 1280×720 with sound in 37 s on a debug
    build; a frame from each cut matched its source at its in-point (mean grey difference under 3 of 255). An edit
    written with `data.set` (what the agent does) redraws the timeline, thumbnails and preview at once.
- 2026-11-30: overlays and transitions (`src/media/compose.rs`). `media.compose(layers, target)` draws one frame on
  the CPU with tiny-skia and resvg (already built for the window, so nothing new is compiled): video frames at exact
  times, pictures, SVG (titles in the system's fonts, loaded once) and colour, each placed, fitted, faded, turned and
  clipped, into a picture, an export or bytes. The editor example builds layers from its data each frame (wipe, fade,
  slide and zoom between clips; titles, boxes and pictures with fade/rise/slide/pop and keyframes) and mixes the
  clips' sound with crossfades in the script. The preview composes at 640 wide.
  - Trap: one reader per file sought back and forth when a frame read the same file twice (a transition within one
    clip, a picture-in-picture): 410 ms a frame. A file now has up to three readers, each picked by being just behind
    the time asked: 79 ms for a 720p frame with video, a second video and a title (debug build; decoding is most of
    it). A 10.4 s showreel with four transitions and three overlays exported in 40 s.
  - An SVG title is drawn at the project's size and scaled to its box; drawn at the preview's half size its text
    stayed full size and was cut off.

- 2026-12-11: macOS has two focus systems. A GPUI field taking focus now reclaims the native keyboard from
  WebKit (gpui-base `input/base/native.rs` and `state.rs`), including when a press refocuses the same field.
  The earlier overlay hit test only covers mouse routing. See the native event check in `testing.md`.

2026-12-12 · The readiness waiter for a client host change matches the incoming side, not just the word
`window`. Cold clicks wait on their own side. Forget and revocation clear its cached native presentation.
Rust tests cover startup and notification buffering. Consecutive revocations on a phone still need device QA.

### Painted script elements (2026-12-15)

A script builder's stack is available only while it builds the spec. The
window opts in for the duration of picking; tracing transitions invalidate
retained script snapshots. Geometry comes from paint, after clipping, never
a list's speculative layout. A popup (including the notch) paints as another
root; clearing on every parentless element left only the notch selectable.
Clear at the outer render instead, and defer the occluding selector above
popups. A retained view can replay a child without visiting its paint hooks:
in a scratch window the second number was present at click, absent three
seconds later when the field's caret blinked. Require fresh paint while tracing
and on exit. Test with a pause before Enter, not just a click followed by
immediate submission.
