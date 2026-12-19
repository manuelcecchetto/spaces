# gpui-fast 0.1.15, patched

A copy of gpui-fast 0.1.15 from crates.io, used through `[patch.crates-io]` in the root `Cargo.toml`.

## A preview does not open the browser or use the clipboard (2026-12-15)

`App::block_clipboard_and_links` in `src/app.rs` opts a detached checker out of platform URL opens
and clipboard, primary selection and Find pasteboard access. Script permissions alone miss native
inputs and clickable links. Drop once the platform offers this policy to isolated renderers.

## A div paints only the children it prepainted

`Div::prepaint` in `src/elements/div.rs` records whether it walked its children (`children_prepainted`), and
`Div::paint` skips them when it did not.

Both decide on their own whether to skip the children, from a style each computes anew, with the hover, press and
focus of the moment. The hit test changes between the two passes, so a child shown on hover (`hidden()` and a
`group_hover` that sets `flex()`) could be skipped by prepaint and then painted, which panics with "must call prepaint
before paint" and ends the program: the window simply closed while the pointer moved over a mail list's rows
(2026-11-16). Now such a child is drawn from the next frame on. The brain refuses a publish with a display set in a
state style (`brain/src/hazards.ts`), because what such a style shows still does not show reliably.

Remove it when gpui-fast decides the children's display once per frame: reproduce with a virtual list whose rows have
`.group(g)` and a child `.hidden().group_hover(g, |s| s.flex())`, moving the pointer over the rows, without the patch.

## A fling coasts only while it moves something

`Window::schedule_touch_momentum_tick` in `src/window.rs` ends a touch fling (`TouchGestureRecognizer::stop_momentum` in
`src/gestures.rs`) when a step of it moved no scroll container: the div and list scroll listeners call
`Window::note_scroll_moved` when their offset changes, and a step that made any view draw again (`NOTIFIED` in
`src/app.rs`) moved something too: gpui-base's bounce moves its scroll area itself, and the first version, with only
the offsets, stopped every fling in a space after one frame (2026-11-18, "it only scrolls while my finger is down").

The recognizer starts momentum after every quick release, whether or not anything scrolls, and a touch that lands
during momentum catches the fling instead of tapping. A pan that pulled out a drawer, or a list already at its end,
left a fling no one could see coasting for about two seconds, and the next tap in that time did nothing (2026-11-18,
Spaces on iOS: a tap on the Ask tab 1.2 seconds after a swipe was swallowed; 3 seconds after it, it worked). A script
that moves something of its own with `on_scroll_wheel` gets no coasting now; it has the release.

Remove it when gpui-fast's momentum belongs to the container it scrolls: reproduce by flicking across a view with no
horizontal scroller and tapping a button within a second.

## A scroll container that moves takes the scroll

The div and list scroll listeners call `cx.stop_propagation()` when their offset changed. Without it a pan across a
table that scrolled it also reached the window's own listener for pans across, which pulled out the sidebar's drawer
on a phone. A container that cannot move further lets the scroll on, so an outer one, or a gesture of the window,
continues from its end.

A container that scrolls one way only takes the other way's scroll only from a wheel's lines (`!event.delta.precise()`
in the div scroll listener). A finger's pan, or a trackpad's, stays on its own axis: a pan up over a table that scrolls
sideways scrolled the table and, taking the scroll, kept the page from scrolling.

`PasteControl`, `PlatformWindow::set_paste_control` and `Window::show_paste_control`/`hide_paste_control`
(`platform.rs`, `window.rs`): a drawn edit menu asks for the platform's own paste button over its Paste item. The
request stays until its owner hides it, so a frame that reuses the owner's paint keeps it. gpui-ios lays a
`UIPasteControl` there whose target is its hidden text view (`pasteItemProviders:` inserts the text as typed); iOS
refuses any other clipboard read without a prompt.


## A list row with no size yet is estimated, not 0

`ListState::splice_focusable` and `StateInner::estimate_unknown_heights` in `src/elements/list.rs` give a row that
has not been measured the average height of the measured rows (once there are some), where it was 0. A transcript of
long work is hundreds of rows, most never laid out: at 0 the list was far shorter than its content, a scroll up could
only move into what had been laid out and stalled (240,000 px of wheel moved 126 of 570 steps), and the phone showed
what looked like the same thinking without end. With the estimate a scroll moves about a step per 650 px both ways
(2026-11-19). Remove it when GPUI's list estimates unmeasured rows itself.

A scroll up into a row known only by its estimate keeps its place from the row's bottom edge, the edge already on
screen (`PendingScroll::FromEnd`: set in `StateInner::scroll`, resolved at the top of `layout_items` from the real
heights, across the rows above when one step passes the whole row). From the top of the estimate, a short row (a tool
step, a picture) estimated at the average of long thinking rows put the view thousands of points down into the row
below once it was measured: on a phone a long transcript jumped back and forth while scrolled up (2026-12-04). Held by
`src/list_scroll_test.rs`, which fails without it. Remove it with the estimate above.

`NativeEditMenu`, `PlatformWindow::set_edit_menu`/`on_edit_menu_dismissed` and `Window::show_edit_menu`/`hide_edit_menu`/`take_edit_menu_dismissed` (`platform.rs`, `window.rs`): a text field asks for the platform's own edit menu over its touch selection; gpui-ios shows `UIEditMenuInteraction` and says when it went away by itself. Platforms without one return false and the field draws its own (2026-11-22).

## A window zooms as a whole

`Window::set_zoom` and `Window::zoom` in `src/window.rs` zoom everything a window draws, as a browser zooms a page: the
scale factor is the display's times the zoom, so it is drawn crisp at its new size, and the viewport, the pointer's
place, the visual viewport and the insets (`WindowInsets::scale` in `src/platform.rs`) are divided by it, so layouts
reflow as in a smaller or larger window. Every event from the platform goes through `Window::dispatch_platform_event`,
which takes its positions and pixel scroll deltas into the zoomed points (`zoomed_input`); what the window hands back
to the platform (the IME's place, the window menu) is multiplied again. `rem_size` alone was no way to do it: the
Spaces app sizes in points, which it does not scale. gpui-webview follows it (`composition.rs`: frames in AppKit points,
WebKit's page zoom times the window's). The new size reaches the window and its bounds observers at the end of
the effect cycle (`defer`), not inside `set_zoom`: called while a view's update is running (a script's `init`), an
observer of that view was leased twice and the app aborted at start (2026-11-26).

Remove it when gpui-fast has a zoom of its own: try ⌘= in Spaces, click a row and check it opens what is under the
pointer, and open a space with a web page.

## A tap on something pressable keeps the keyboard (iOS, Android)

`paint_mouse_listeners` in `src/elements/div.rs`: on a touch build, a press on an element with a click listener calls
`prevent_default` before the element's own focus transfer runs. So the element does not take focus, a focusable parent
does not, and gpui-shell's root (`blur_on_background_press`) does not blur the field being typed in; the click still
fires. A press on nothing pressable still blurs it, which is how a tap beside a field puts the keyboard away.

Why: a tap on a prompt field's send button, "+" or context meter took the keyboard from the field, the keyboard went
down, the field closed to its resting shape, and what was tapped was gone or redrawn before it opened (Spaces,
2026-11-24). A UIKit button does not become first responder; this is that.


## Text and icons turn inside an element

`Window::with_rotation(angle, center, f)` in `src/window.rs` paints what `f` paints turned around a window point, and
`element_transformation` holds the turn (composed when nested). `paint_glyph`, `paint_glyph_in_run`
(`src/fast/glyphs.rs`) and `paint_svg` give it to their sprites: `MonochromeSprite` and `SubpixelSprite` already carry a
`TransformationMatrix` that every renderer's shader applies, which upstream used only for an svg's own transformation.
Quads, paths, images and emoji have no transform and stay upright; the hit test is the element's unturned box.

gpui-shell's `rotate(radians)` on a plain element (`Turned` in its `src/materialize.rs`) paints the element inside
`with_rotation` around its centre. The native canvas space turns a shape's label with it (2026-11-25, owner's ask:
labels of rotated shapes on a whiteboard). Tried in a scratch window: labels and text of shapes at 0.2 to 0.5 rad, and
live with the rotate handle.

Remove it when gpui-fast gives elements a transform of their own.

## Letter spacing

`FontFeatures::with_letter_spacing(em)` and `letter_spacing()` (`src/text_system/font_features.rs`) carry tracking as a
pseudo OpenType tag (`xlsp`, thousandths of an em), so it rides on `Font` and `TextStyle` without a new field (whose
literals other crates build) and a tracked font resolves to a font id of its own. `track` in `src/fast/text.rs`, on the
one path every line is shaped (`shape_line_uncached`), moves each glyph whose text was asked in a tracked font by the
spacing times the tracked glyphs before it and widens the line, so wrapping, measuring and hit testing agree. Keyed on
the asked runs' font ids (`TRACKED`, filled by `resolve_font`), not on the shaped runs': the platform maps a shaped
run back to an id by PostScript name, which every variant of a family shares, and keyed on that the tracking spread to
all text of the family (seen in a scratch window, fixed). The platforms ignore the unknown tag. Not measured on
Windows. Remove it when gpui-fast's text style has tracking of its own.

## What the engine does not have (2026-11-28, triage runtime-transforms-absent)

Not built: a transform of boxes, paths and pictures (quads and images carry no matrix; `with_rotation` turns only
glyph and svg sprites), backdrop blur of an element (only the window's material), radial gradients (`Background` has
one gradient kind and a shader branch per kind in every renderer), and masks beyond the rounded rectangle clip. Each
needs a field on the scene's primitive and the shader change in each renderer (Metal in gpui-fast-apple, the others).

## A click is the innermost element's

`Window::click_taken` in `src/window.rs`, reset with each event, and the click listeners of `Interactivity` in
`src/elements/div.rs`: the first element whose click handlers run for a mouse up (or a keyboard Enter/Space) takes the
click, and the elements holding it that also listen for clicks are not called. Upstream every pressable ancestor under
the pointer heard the same click, so a checkbox, a "+" or any element a script drew inside a row that opens a page
pressed the row too, unless the inner one was gpui-base's `Button`, which stops the mouse down itself (2026-11-28,
"buttons do not stop propagation", everywhere in spaces). Only elements with click listeners take it, so a press on
plain text inside a row still opens the row. Tried in a scratch window with a row holding a `check`, an `iconButton`
and a plain `div` with `on_click`: the row counted 3 presses on the old engine and 1 on this one.

Remove it when gpui-fast gives clicks a default of the innermost element, or a script can say an element passes its
click on.


## Platform edit menu and magnifier for read-only text (2026-12-03)

`platform.rs`/`window.rs`: `NativeEditMenu.editable`, `EditMenuAction` (Copy, SelectAll) reported back through
`take_edit_menu_action`, `show_loupe`/`hide_loupe`, and `native_text_interaction()` (false by default; iOS says true).
Lets a script-drawn selection use the platform's menu and magnifier. Drop with the gpui-ios patch of the same date.

## A finger shows what it presses

`TouchGestureRecognizer::pressing_at` (`src/gestures.rs`), `Window::touch_pressing_at` (`src/window.rs`) and the end of
`Interactivity::compute_style_internal` (`src/elements/div.rs`): while a touch rests within the tap slop (not panning,
not a long press, not a caught fling), elements under it draw their `active` and `group_active` styles. A tap's mouse
down and up are only sent together when the finger lifts, so before this nothing looked pressed under a finger on
iOS: every press answered on release, the "website" feel (2026-12-04, UI polish). A pan past the slop clears it.

Remove it when gpui-fast sends a touch's press when the finger lands.

## Draw time and live nodes for a scratch window

With test-support, `SPACES_FRAME_LOG` asks `Window::draw` (`src/window.rs`, `src/fast/stats.rs`) for a CSV
line per frame: Unix µs at end, window, total draw µs, live nodes, build/prepaint/paint µs, views built. Time
includes retained draws, not presenting to the display or writing the line. No reset of telemetry counters;
do not enable the separate aggregate render log in the same run (it can reset them during a frame). Drop
when upstream exposes a completed-frame callback with these timings and node count.

## Require fresh paint for this draw only (2026-12-15)

A script inspecting painted geometry needs child views to paint even when
their contents are unchanged. Window::require_fresh_paint sets the existing
per-draw refresh bit from layout, without scheduling a loop or disabling
retention for future frames. Drop when there is an upstream equivalent.

## Pictures preserve native surface order (2026-12-16)

With test-support, `Window::render_to_image_layers` in `src/fast/composition.rs` replays the
same composition ranges as presentation, returning paint images and native handle slots in
tree order. A transparent window is needed for independent paint layers. Drop when upstream
can capture a composed frame with native snapshots; check with `scripts/test-look-webview.py`.
