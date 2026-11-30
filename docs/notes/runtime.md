# The script runtime (gpui-shell, GPUI)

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
- A render failure in a nested view is drawn in the window but not logged, so neither the kernel nor the agent's
  `app_errors` sees it. The publish gate checks every `export default class … extends View` module for this reason.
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
