# gpui-shell 0.9.1, patched

A copy of gpui-shell 0.9.1 from crates.io (`src/` and `Cargo.toml`; the integration test target is taken out of
the manifest because its files are not copied). Eleven changes, below.

## The JavaScript runtime stays on its interpreter

`shell_jit_config` in `src/engine/quickjs/mod.rs` keeps every build on QuickJS's interpreter tier. Upstream does that only in debug builds; release builds tier hot
functions up to native code with quickjs-jit.

Why: in a release build the window grew slower with every publish. A publish loads the app's modules anew; after a
few, one render of the root view (`main.js`) took 2 to 21 s of JavaScript, the main thread stayed at 100 % and a
click took over 5 s. The same app on the interpreter (any debug build) renders in milliseconds. Reproduced
2026-11-15 by replaying an agent building a space on a scratch home with the release build, with and without this
patch (`docs/notes/runtime.md`).

Remove it when a gpui-shell release keeps a long-running runtime fast across application generations with the JIT
on: rerun that replay against the new version without the patch, and drop the `[patch.crates-io]` entry in the
root `Cargo.toml` and this directory.

## Spinners and shimmering text on a steady clock

`Spinner` and a repeating `ShimmerText` (`src/components/shell/paced.rs`, wired in `spinner.rs` and `chat.rs`) move
about twelve steps a second instead of at every display refresh. gpui-component's versions animate with
`with_animation`, which asks for the next frame; that frame marks the view they are in and every view around it dirty,
so one spinner in the sidebar redrew the whole window at the display's rate. While an agent worked that took 17 to
22 % CPU, wherever the person was looking; with these, 4 to 5 % (8.7 % while an answer streams in, which also lays the
growing text out). The spinner is drawn as eight spokes, the brightest stepping round, as the system's is; `icon` with
`loader_circle` turns that icon in steps, and `ease` is accepted and ignored. A shimmer with `once(true)` is still
gpui-component's: it stops asking for frames when it ends. The shimmer's painting is gpui-component 0.9.1's
`ShimmerGlyphs` (Apache-2.0), copied unchanged but for where its phase comes from.

Each one is also a view of its own (`own` in `paced.rs`), kept in its element's state, so a step notifies only it
and gpui-fast splices it into the window drawn again from the last frame. As an element drawn straight into the
script view it sat in, each step built that whole view again: about 15 ms a step for the window's `main.js` (6 to
12 ms of it prepaint, measured with `SPACES_RENDER_LOG`), which kept the window at 21 % of a core while an updater ran
and 27 % while an agent worked (2026-11-16). It is not kept with `use_keyed_state`, which has the view around it
observe the state and so drawn again at each step.

Remove it when gpui or gpui-component lets an animation repaint without redrawing the views around it, or caps an
element's frame rate: measure the window's CPU with an agent working (a `sleep 60` turn) with and without it.

## A text view's text color is its body color

`materialize.rs` gives every `TextView` an explicit `TextViewStyle` from the theme, so the view never follows the color
its container sets, and `.text_color()` on the view itself changed nothing: the chat's thinking, asked for in the muted
color, was drawn in the body color. A text color set on the view now becomes the style's foreground. Remove it when
gpui-shell does the same, or lets a text view inherit its container's color.

## Script views draw again on a host's call

`repaint_scripts` in `src/lib.rs` (and `repaint` in `src/theme_tokens.rs`, whose snapshot key gains an `epoch`) makes
every script view run its script again on its next render and refreshes every window, as a palette change does. A
view's snapshot is replayed until a theme token changes, and the app's own colours (`window`, `pane` in `theme.js`)
are not tokens: a space's look that differs only in them (`wear` in `theme.js`) would not show. `host.theme` calls it
(`src/theme.rs`). Remove it when gpui-shell lets a host invalidate script snapshots, or keys them on more than its
tokens.

## `Dissolve`: a picture of the window falling apart

`src/components/shell/dissolve.rs` registers `Dissolve.new(key, src)` with `.piece(points)`: laid where something
was, it paints that something from a picture of the window (the host's `window.snapshot`, a PNG at the window's size)
and lets it go, the left side first, each piece drifting up and to the right and shrinking away. It takes only what
stands out from the place's commonest colour, so the background under it shows through. One element paints every
piece from one texture with `paint_image` and has no layout of its own: pieces built as script elements (three
elements and five transitions each) kept the window's main thread 83 % busy at 1,400 pieces of 10 points; this one,
24 % at pieces of 3 and 4 points over a page and four sidebar rows. It is new, not a change to upstream code; remove
it with the space deletion it serves, or when gpui-shell has an equivalent.

## Render counts on request

`src/render_log.rs`, called from `call_render_once` in `src/engine/quickjs/mod.rs` and from `ScriptView::render` in
`src/view.rs`. With `SPACES_RENDER_LOG` naming a file, a line every ten seconds says how often each view class's
script rendered and how long that took, how many views were drawn again from their description without the
script, and GPUI's own counters for the window (`Window::layout_stats`, there with gpui's `test-support`): frames,
views built and reused, and the time of each phase. Without the variable nothing is counted. Open the installed app with it:
`open -g --env SPACES_RENDER_LOG=<file> /Applications/Spaces.app`.

Why: a stack sample of the release build shows that frames run scripts, not which view's script. The CPU of the
window while an updater ran or an agent worked (21 and 27 % on 2026-11-16) could only be traced to its views this way.

Remove it when gpui-shell can say which views rendered and why on its own.

The same file names a slow render (2026-12-11): the warning a render over 100 ms logs while it runs (`deadline` in
`src/engine/quickjs/sandbox.rs`) says whose render it is ("a script render call of CodeReviewer has run for over
100 ms"), and a render that ends after 100 ms logs its time as it ends ("a script render of CodeReviewer took
136 ms"), with or without the variable. Both go to the agent's `app_errors`. Each log line's `views` also gives the
slowest render of each class. Before, the warning named neither the view nor the time, so it could not be acted on.

## Memory on request

`ShellRuntime::memory()` in `src/engine/quickjs/mod.rs` reads what the runtime holds: QuickJS's own count of its heap
(`JS_ComputeMemoryUsage`: bytes, objects, strings, functions, arrays), the retained handles (`EntityStore::records_len`),
callbacks (`CallbackArena::live_len`) and nested views, and from counters in `src/render_log.rs` that are always on the
script views alive (`ScriptView` construction and drop), the application copies alive (`ApplicationGeneration` new and
drop) and every script render and draw since the start. The kernel writes it once a minute (`src/telemetry.rs`).

Why: before a release the window's memory had to be followed to its cause, and `footprint` only says how much. The
first reading named one: a copy of the app is never freed (eight reloads, copies alive 1 to 9, script heap 8.8 to
53 MB), because QuickJS cannot unload a module and each load tags every module with a new generation (`AppModules`).

Remove it when gpui-shell reports its memory itself.

## A runtime per copy of the app

`ShellRuntime::make_default` and process-wide application numbers (`next_application_id` in
`src/engine/quickjs/mod.rs`). The kernel loads every copy of the app after the first, and every stage of the agent's
`look`, into a runtime of its own (`Kernel::fresh` in `src/kernel.rs`), and makes it the default when the copy takes
the window; the copy before is freed with its runtime. Application generations are numbered across the process
because `keep.rs` tells the copy shown from the one replacing it by that number: numbered per runtime, both were 1,
and typed text and the keyboard were not handed over.

Why: QuickJS never unloads a module, and each load of the app was a new generation of all of them in one runtime.
Measured on a copy of the owner's app (2026-11-22), 40 publishes: 245 to 611 MB before, 208 to 223 MB after.

Remove it when gpui-shell frees an application generation's modules.

## Elements can occlude what lies behind them

`occlude()` on a plain element (`materialize.rs`, the method tables in `typings.rs` and `engine/quickjs/mod.rs`) is
GPUI's `InteractiveElement::occlude`. A surface laid over content stopped a scroll in the bubble phase, but a scroll
area behind it counted as hovered and took the scroll in its capture phase first: on a phone, a swipe on the drawer
scrolled the conversation behind it (2026-11-18). Spaces' `solid()` uses it.

`EditMenu` (`materialize/components/edit_menu.rs`) draws the touch selection's edit menu under every `Input` and
`Textarea` (`materialize.rs`, `components/textarea.rs`). gpui-base computes the menu and leaves drawing it to a styled
layer; gpui-component's layer is private to its own `Input`. Its Paste item asks the window for the platform's paste
control over itself (`show_paste_control`, a gpui-fast addition), because iOS reads the clipboard only for that
button's tap (2026-11-18).

`InputState.new` and `TextareaState.new` take `suggestions: true` (`entity_api.rs`, `engine/quickjs/mod.rs`,
`typings.rs`, `entities.rs`): gpui-base's `autocorrect(true)` and sentence capitals, which a phone keyboard turns into
corrections and suggested words.

`ShimmerText`'s band (`shimmer_highlight_color`, `components/shell/paced.rs`) is the text's colour taken 60% toward
white over dark text and toward black over light text. gpui-component mixes 20% toward the theme's background or
foreground, and on a phone those tokens left the band exactly the text's colour, so nothing shimmered (2026-11-18).


## A message scroller's room between rows

`MessageScroller.row_gap(n)` (`src/components/shell/chat.rs`) sets the room gpui-component leaves under each row but
the last (32 by default), through its row style. The chat sets 0 and spaces its turns itself, so the steps of long
work can be rows of their own as close together as in their fold (2026-11-19).

## Scroll positions and fields outlive a copy of the app loaded anew

`src/keep.rs`, called from `scroll_position` (`materialize/components/scrollbar.rs`), `scroll_handle_for` (`scroll.rs`),
the `Input` and `Textarea` arms of `materialize_component` and `ScriptView::render` (`note_view`). A publish mounts a
new application generation beside the shown one, and the host swaps them when it is ready. GPUI keeps element state
under the full id path, which holds `ElementId::View(<entity>)` of every script view above, so in the new copy every
scroll area started at the top and every field was empty and without the keyboard (the person, 2026-11-19: "publishing
resets every single scroll position"). Each scroll area and field is also noted under a lasting name, its path without
view ids and without description addresses (`NamedInteger("gpui-shell", _)`), and the host calls
`keep::hand_over(shown, incoming)` at the swap (`take_over` in the kernel), with the field that had the keyboard noted
before the new copy loads (`note_focus`), because the copy takes the keyboard as it starts. An offset the new copy's
content cannot hold yet is given again every 50 ms for 4 s, until reached or the person scrolls. A field whose text
was carried emits `Change`, so the script's own listeners (a search that narrows its list) run.

Tested 2026-11-19 in a scratch window, published by Undo: a page scrolled to row 30 with "abc" in a focused field came
back at row 30, the field held "abc" and the next key went into it; a search field kept "corner" and its table stayed
narrowed. Without the patch the same steps came back at the top, with the field empty. Remove it when gpui-shell keeps
element state across application generations itself.


`EditMenu` asks the window for the platform's own edit menu first (`show_edit_menu`) and draws its own only where there is none; a menu the platform dismissed closes the field's (2026-11-22).


## An element can turn the text and icons in it

`rotate(radians)` on a plain `div` (`"rotate"` in the behaviour lists of `src/engine/quickjs/mod.rs` and
`src/typings.rs`, `Behavior::rotate` and `Turned` in `src/materialize.rs`) paints the element inside the patched
gpui-fast's `Window::with_rotation`, around its centre: the glyphs and icons in it turn, its boxes, paths and pictures
do not, and it is laid out and hit tested unturned. For the labels of rotated shapes on the native canvas
(2026-11-25). A script tells whether a runtime has it with `typeof div().rotate === "function"`.

## A script reads a field's selection and styles its text

`InputState` and `TextareaState` gain `selected_range()` (UTF-16 `{ start, end, reversed }`), `set_styles([...])` and
`styles()` (`TextStyleRange`: `{ start, end, bold?, italic?, underline?, strike?, color?, background?, fade? }`; an
unknown key or a colour that is not `#rgb`/`#rrggbb(aa)` is refused by name), in `METHODS` of `src/input_tokens.rs`
and the bridge's `tokenStateMethods`; and `on("select")` (`InputEventName::Select` in `entities.rs`), from gpui-base's
`InputEvent::Select`. Typings in `typings.rs`. Needs the gpui-base patch of the same name. 2026-11-27, text-styles.

## An element takes a finger's drag

`on_touch_drag(handler)` on a plain element (`"on_touch_drag"` in the behaviour lists of `src/engine/quickjs/mod.rs`
and `src/typings.rs`, `Behavior::on_touch_drag` and `touch_drag_layer` in `src/materialize.rs`, `dispatch_touch_drag`).
gpui-fast offers every touch as a `TouchDragEvent` when it lands, before it becomes a tap, a long press or a scroll
locked to one axis; base's slider, scrollbar and text selection claim it with `prevent_default`, and a script could
not, so a finger reached a script only as that scroll and nothing could be drawn or dragged on a phone (2026-11-27,
the native canvas). The layer is a canvas child filling the element, as the slider's: a touch drag is not an event
`Interactivity` carries. The handler gets `{ phase, position, local_position, bounds, start_position }`; `false`
returned from `started` leaves the touch to GPUI. A script tells whether a runtime has it with
`typeof div().on_touch_drag === "function"`.

Tried 2026-11-27 in a scratch window with played touches (`dev.input` `touch`, `swipe`): a diagonal swipe on the
canvas drew a diagonal line, a rectangle and a pan; on the build before, the same swipe scrolled the board along one
axis. Not yet tried on a phone or its simulator. A test for it (`a_script_takes_a_fingers_drag`, written against
`tests/render.rs`) was not kept: the vendored crate's tests do not build outside its own workspace.

## A path keeps its triangles

`PathBuilder.build()` hands its commands to the host once (`__path_geometry`, `ScriptPath` in
`src/engine/quickjs/mod.rs`), and the `Path` a script holds is that native geometry (`PathGeometry` in `src/path.rs`),
shared with every description that draws it (`Component::Path::geometry`). `window.paint_path` is then one call, and
prepaint moves the triangles kept from the last draw to the element's corner instead of parsing, building and
tessellating again; they are made anew only for another fill or stroke width, or another size when a coordinate is a
percentage. Before, a path was a JavaScript array of commands, sent one call per command on every render and
tessellated on every frame. A script gains only by keeping its `Path` between renders.

Measured 2026-11-27 in a scratch window (debug build), a board of 385 shapes panned for 9 s: 6.1 s of CPU before,
4.6 s after, 60 frames a second in both. So it saves work but was not what made the owner's board lag; do not
quote it as the fix for that.

## Pictures that fill, grey, and come from the web

`object_fit(fit)` and `grayscale(on)` on an `image` (`Behavior::object_fit`/`grayscale` and the `Component::Image` arm in
`src/materialize.rs`) are gpui-fast's own `StyledImage::object_fit` and `grayscale`; before, the arm was `img(path)` and
its style, so a space faked cover with padding and cropped files. `image(url)` with an `http(s)` address goes through
`text_view::web_image` (`src/materialize/text_view.rs`): checked against the grant of the script that described it
(`capabilities.network`, the same `image_url` a TextView's pictures use, redirects re-checked, no step down from https,
8 MiB, 30 s), fetched once per address as a GPUI asset over a blocking reqwest client on `smol::unblock`, because the
host's GPUI http client is gpui-fast's null one. An address not granted is not loaded and logged once. A space in Spaces
is granted only `127.0.0.1` by the seed's manifest, so a web picture there needs its host added to `gpui-shell.json`.
Tried 2026-11-28 in a scratch window: a cover, a contained and a grey picture of a tall file, one from a local http
server, and an ungranted host left empty with one warning.

## Drag and drop between elements, and files dropped on one

`draggable(payload, handler?)`, `on_drop`, `on_drag_move`, `drag_over(declare)` and `on_file_drop` on a plain element
(`with_extra_input`, `ScriptDrag`, `DRAGGING` in `src/materialize.rs`; `dispatch_drag`, `dispatch_file_drop` in the
engine). A script drag is GPUI's own `on_drag` with a value of the type `ScriptDrag` (the payload as JSON text), so
only script drop targets take it and a dock's tabs never see it. Nothing is drawn under the pointer (`NoGhost`): the
script draws the drag from its events. Its end is heard by a capture listener of the mouse up inside and outside the
element, matched by payload, because the element is drawn anew at each step with a new handler id. `on_file_drop` is
GPUI's `on_drop::<ExternalPaths>`: an element that takes files stops them before the kernel's window-wide drop (which
hands them to the notch). Tried with played input: a card dragged between two columns (started, dropped, ended), and
`dev.input` `drop` on the files box.

## Scroll areas a script reads and moves

`ScrollHandle.new()` (`Record::Scroll` in `src/entities.rs`, `__scroll_*` in `entity_api.rs`) is gpui's `ScrollHandle`
kept as an entity: `offset`, `max_offset`, `viewport`, `children_count`, `top_item`, `bounds_for_item`, `set_offset`
(clamped), `scroll_to_item`, `scroll_to_bottom`. `track_scroll(handle)` on an `overflow_*_scroll` area takes it
(`track_scroll_handle`, `track_held_scroll` in `components/scrollbar.rs`, which also gives it to a `Scrollbar` of the same
name). `on_scroll(handler)` is told the offset after it changed, read at prepaint and sent after the frame
(`scroll_with_seen`): the area's own wheel listener stops the event before the element's others. Offsets are positive
down and right (GPUI's negated). Not kept across a publish by `keep.rs`, as the keyed position is: the new copy makes
its own handle. Tried: wheel (told 60), Back to top (0), scroll_to_item(20).

## More of an element moves

`MotionProperty` (`MOTION_PROPERTIES`, `__motionProperties` for the prelude's check) adds `right`, `bottom`,
`background` (a solid fill), `border_color`, `text_color`, `padding` (each side set in pixels) and `rotate` (the
`rotate(radians)` above; `apply_motion_turning`). Colours meet through `Hsla`'s interpolation; a spring of a colour is a
transition over the spring's response, since a spring moves one number. Tried: a button's fill fading to green, a
label swinging on `spring("rotate")`.

## Text measured, with features and tracking

`window.measure_text(text, options)` (`measure_text` in `window_api.rs`) shapes with the window's text system and
style, wrapped at `width`. `font_features("tnum, ss01, liga 0")` and `letter_spacing(em)` are parametric styles
(`src/style.rs`); letter spacing is carried in the font features under a pseudo tag (gpui-fast PATCH.md). Tried: tabular
figures, a 0.2 em tracked label, and a measure that grows by the tracking.

## Input the engine had

`on_mouse_pressure`, `on_aux_click`, `on_mouse_exit` and `on_back_gesture` on a plain element: gpui-fast's own
listeners (`with_extra_input`), each event carried to the script (`dispatch_pressure`, `dispatch_mouse_button`,
`dispatch_pointer`, `dispatch_back_gesture`). Tried with `dev.input` `pressure`, `exit`, `back` and a middle click.

A test in the app's own binary (`src/bindings_test.rs`) holds every binding above to the declarations, since this
crate's tests do not build from the workspace; it fails when one is taken out (tried).

## A drag carries files out of the window, and a host knows its script's window

`draggable(payload, handler, { files })`: the full paths of files that are there, handed to GPUI's own
`external_drag_payload` (`drag_files` in `src/materialize.rs`), so a script drag that leaves the window becomes the
platform's file drag and can be let go in Finder, Mail or any app. Without `files` a drag is as before. `with_current`
is exported beside `with_current_app`, so a host function sees the window its script runs in (Spaces' `host.phone()`
answers as an iPhone in a phone stage only).

## Two applications' files

Spaces shows several applications in one window, one after the other: its own app and the app of each computer it is
paired with (`docs/seamless-switch.md`). Each is loaded under a `Policy` of its own, so their host modules, their
`localStorage` and their `sessionStorage` were already apart. Two things were missing:

- `policy::use_default(Rc<Policy>)` makes a policy the host kept the default again, as it is (`set_default` takes a
  new one by value), so the host loads and mounts each application under its own and `export_module`,
  `set_capabilities` and `set_storage_path` meanwhile land on that one.
- `Policy::with_asset_prefix(prefix)`: the path a script gives `image()`, `svg()`, `Image` and `Dissolve` is told to
  the host's `AssetSource` with that prefix before it (`Policy::asset`, at the constructor, where the calling frame's
  policy is known; an `http(s)` address is left alone). The host strips it and reads that application's folder. GPUI
  keeps a decoded picture by its path, so without it the second application's `assets/logo.png` was the first's.

A policy without a prefix behaves as before.

## Bytes across the bridge, and images a host draws

Spaces gives scripts pixels in memory and video (`src/media.rs` in the app). Two things were missing here:

- `HostValue::Bytes(Vec<u8>)`. A host argument that is a typed array of any kind (a `Float32Array` of sound too), a
  `DataView` or an `ArrayBuffer` arrives as one copy of its bytes (`bytes_of` in `engine/quickjs/host_modules.rs`), and `Bytes` returned to a script
  is a new `Uint8Array`. Before, a typed array was walked as a plain object (a frame of pixels as a million fields)
  and an array of numbers was capped at 10,000 items. The typings add `Uint8Array` to `HostValue`.
- `image_source::set(resolver)`: a host's function asked first for each path `image()` is given that is not a web
  address (`Component::Image` in `materialize.rs`). Its `ImageSource` (`Render`, `Custom`) is drawn as a file's would
  be, with object-fit, corners and grayscale. Without a resolver, or when it answers `None`, the path is a file.

`scope::current_runtime` is exported too, so a host function can tie what it makes to the runtime of the script that
asked (a player stops when its copy of the app is freed). Drop all three when upstream gpui-shell has binary values
and a host image source.


## Read-only selection menu from the platform (2026-12-03)

`root.rs` `read_only_selection_menu`: the window's read-only selection opens the platform's edit menu (`editable:
false`) and its magnifier while a handle is dragged, handling Copy and Select All; the root re-renders on touch
selection changes. `edit_menu.rs` marks a field's menu `editable: true`. Drop with the gpui-ios patch of the same date.


## A page from the host (2026-12-05)

`src/page_scheme.rs`: a host names a URL scheme and a handler (`page_scheme::serve`) before the first page is made;
`Page::new` in `src/components/shell/media/webview.rs` gives every page that scheme
(`with_asynchronous_custom_protocol`), and `may_load`, `require_url` and the message check let such an address
through beside granted `http` and `https` ones. The handler is called on the window's thread and answers from any
thread; the page is told on the window's thread, where the web view's task lives, and a request dropped unanswered
gets 502. Spaces shows another computer's pages this way (`src/pages_proxy.rs`): a page loaded from a server on the
device's own 127.0.0.1 was white on an iPhone once iOS had suspended the app, since the listener did not survive it.
Only tried on macOS's and iOS's WKWebView; WebView2 and WebKitGTK rewrite or restrict custom schemes, and Spaces
does not use the scheme there. Drop it when gpui-shell lets a host answer a page's requests.

## A render that fails is logged (2026-12-10)

`ScriptView::rebuild` in `src/view.rs` logs `render failed: <error>` with `tracing::error!` when a script's render
throws, once per failed build (a failed view is not built again every frame). Upstream only draws the failure in the
view, so neither the agent's `app_errors` nor a crash report (`brain/src/crash-reports.ts`) heard of it. Drop it when
gpui-shell reports render failures itself.


## Fix this on a view that threw (2026-12-23)

`on_fix_request` in `src/runtime.rs` (exported from `lib.rs`): the host says what `Fix this` does on a view whose
render threw. `error_banner` and `error_overlay` show the button, and plainer words, only when it is installed;
reload failures and `failure_surface` stay as they were. Spaces has the agent fix the view (`fix-view` in
`seed/lib/bus.js`). Before, the only way out of a crashed space was to copy the error by hand. Drop it when
gpui-shell lets a host add an action to its failure surfaces.


## Grids and mixed text (2026-12-24)

`grid_cols`, `grid_rows`, `col_span`, `row_span`, `col_start`, `col_end`, `row_start` and `row_end` in `src/style.rs`:
GPUI had them, and scripts got only the no-argument half (`grid()`, `col_span_full`), so a script grid had one column.
Counts are whole, 1 to 100; lines count from 1, or back from -1. GPUI's columns are all of one width, so uneven ones
are spans over 12. `rich_text(parts)` in `src/rich_text.rs`: GPUI's `StyledText` with highlights, one wrapped
paragraph whose parts differ in colour, weight, italic, underline, strike or background. An unknown key throws. Drop
each when gpui-shell binds it.

## A field's submit and focus from a script (2026-12-24)

`submit()` and `focus()` on `InputState` and `TextareaState` (`src/input_tokens.rs`, the prelude, `typings.rs`): the
button beside a field could not do what Enter does, nor put the keyboard in it. Drop each when gpui-shell binds it.

## Toasts under a phone's clock

`src/root.rs` adds the window's top safe area to the place of the toast stack. Upstream pins it to the window's top edge,
where on an iPhone its first line lay under the clock and the camera. Nothing changes where there is no safe area.
Remove it when gpui-shell places toasts within the safe area.
