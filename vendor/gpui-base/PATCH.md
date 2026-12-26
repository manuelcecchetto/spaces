# gpui-base 0.9.1, patched

A copy of gpui-base 0.9.1 from crates.io, used through `[patch.crates-io]` in the root `Cargo.toml`.

## The text field reports its length

`InputBaseState` in `src/input/base/state.rs` implements `EntityInputHandler::text_length_utf16`. The iOS backend
(`vendor/gpui-ios/src/ios/text_input.rs`, `document_range`) lets its hidden text view become first responder only when
the handler reports the document's length or an editable range; without it a tapped field took focus and showed a caret
but the keyboard never appeared (2026-11-18).

Remove it when gpui-base implements `text_length_utf16` itself.

## The retained text layouts are swept as the table grows

`sweep_retained_layouts` in `src/text/inline.rs` walked the whole thread-local table of retained paragraph layouts
whenever it held 4,096 entries or more, and it runs at every insert. With more live paragraphs than that (a long
conversation with its work open: 570 steps, 6,000 paragraphs of thinking) no walk removed anything, so every paragraph
drawn walked every other one: 3 to 5 seconds a frame, 80 % of the main thread in that walk (2026-11-19). The table is
now swept for its size only once it has doubled since the last sweep (`SWEEP_AT_LEN`); a dropped state still sweeps at
once. The same scroll takes about 32 ms a frame. A test is in `retained_layout_tests` (the crate is not in the
workspace, so it runs only from a checkout of gpui-base). Report it upstream; remove it when gpui-base sweeps this way.

## A text view out of sight is not drawn

`TextView::prepaint` in `src/text/text_view.rs` skips its content's prepaint, and `paint` its content, when the view's
bounds are wholly outside the visible clip and it holds no selection, no pending reveal and no line limit. A list
row that holds a whole conversation turn (thousands of paragraphs of open work) drew every paragraph at every frame:
300 to 430 ms a frame of a trackpad scroll before, paint 7.5 to 3.3 ms after (2026-11-19). Remove it when gpui-base
culls off-screen text itself.

The input's Cut, Copy, Paste and Select All are bound to `cmd` on iOS as on macOS, so the system edit menu's items (sent as ⌘ keys by gpui-ios) reach them (2026-11-22).

## A popover on a touch screen leaves the keyboard in its field

`PopoverState::transition_to` in `src/popover.rs` focuses the popover (or the handle it tracks) when it opens. On iOS
and Android, when something already has focus and the popover tracks no handle of its own, it now leaves focus where
it is: a phone has no keys to steer a popover with, and taking focus from the prompt field put the keyboard away when
its model menu opened, and the field shrank to its one-line pill under the menu (2026-11-24). Dismissal is a press
outside (`on_mouse_down_out`), which does not need focus. Remove it when gpui-base keeps focus on touch screens itself.

## A plain field draws styles a script gives it, and says when its selection moved

`InputBaseState::set_text_styles` / `text_styles` (`src/input/base/state.rs`) keep one list of `TextDecoration`s on every
mode, plain inputs and textareas too; the code editor's decoration collections were the only styled ranges before. The
renderer composes the list after the mode's own layers (`decoration_layers().chain([text_styles])` in `element.rs`),
and every edit slides it as a decoration slides (`slide_text_styles` in `editor/decorations.rs`); `set_value` and a mask
rewrite clear it. `InputEvent::Select` is emitted from prepaint when the active selection differs from the last frame's
(`last_selected_range`), while events are on. Together they let a script build a rich composer (2026-11-27,
text-styles). Not upstream; remove when gpui-base gives plain fields styled ranges and a selection event.

## A scroll area at its end hands the wheel to the one around it

`src/scroll_bounce.rs` (`ScrollBounce`, the capture listener that calls `claim_scroll`). An inner area took every wheel
packet over it while it could scroll at all, so an opened tool call's output in the conversation (a `TextView` with
`scrollable(true)` inside the `MessageScroller`) kept the wheel at its top and bottom and only stretched: the
conversation could not be scrolled from over it. Now it claims a packet only when it can move that way, when it is
stretched past an edge, or when the gesture already moved it (`latched`, cleared by a `Started` phase or a pause of
`MOMENTUM_GAP`), as macOS and browsers chain nested scrolls. Its offset rests a fraction off its end, so "can move"
has half a point of slack. Tests: `a_gesture_that_starts_at_the_inner_end_scrolls_the_outer_area`,
`a_mouse_wheel_at_the_inner_end_scrolls_the_outer_area` (both fail on the old claim). Remove it when gpui-base chains
nested scroll areas itself.

That choice was still made packet by packet, so scrolling the conversation past an opened tool call handed the wheel
to the box the moment it slid under the pointer: the box scrolled to its end mid-gesture and kept it, and the
conversation seemed not to scroll at all (2026-11-29, tool-scroll). Now the area is chosen once per gesture, as a
browser latches it (`Gesture`, a global): at the gesture's first packet that moves, the innermost area under the
pointer that can move that way, else the outermost; it keeps the gesture, momentum included, while it stays under the
pointer. Each event is read by every area's claiming listener before any acts on it, so `Gesture::open` tells one
event from the next without an id. Tests: `an_inner_area_that_slides_under_the_pointer_does_not_take_the_gesture`,
`a_mouse_wheel_keeps_scrolling_the_page_over_a_box_that_slides_in` (both fail before). The crate's tests run with
`[workspace] members = [".", "vendor/gpui-base"]` added to the root Cargo.toml for the run, and
`cargo test -p gpui-base --features test-support --lib scroll`.


## Native selection on iOS (2026-12-03)

`text_selection.rs`: `set_platform_menu` / `platform_touch_selection`; while the platform shows the menu,
`touch_selection()` reports it closed so gpui-component's drawn menu stays away. A dragged handle on one line decides
which end it holds within half a line, not by exact y (the drag showed the wrong end). `input/base`: a focused field
whose window runs native text interaction skips its own caret and selection paint, and answers
`selection_bounds_for_range` (`TextElement::range_rects`) so iOS can draw the highlight. `touch_selection.rs`:
`with_menu_open` is public. Drop with the gpui-ios patch of the same date.

## A late leave does not hide the next trigger's tooltip (2026-12-04)

`src/tooltip.rs` and gpui-shell's `materialize/components/tooltip.rs`: moving the pointer from one tooltip trigger
to the next, the next one's enter can arrive before the last one's leave. The enter switched the tooltip at once
(the grace period), and the late leave then hid it, so along a row of icon buttons no label showed at all. A leave
now goes through `TooltipOverlay::request_hide_from(trigger)`, which hides only when the tooltip shown (or
waiting to show) is that trigger's. Drop it if upstream keys hides by trigger.

## A view's first text is parsed at once (2026-12-05)

`increment_update` in `src/text/state.rs` parsed a full text at once only up to 4 KB (`MAX_SYNC_FULL_REPLACE_BYTES`);
longer text went to the background parser, and until that answered the view had no blocks and no height. A view's
state lives only while it is drawn, so a row of a virtual list that scrolled out and back made a new one: a turn of the
conversation with one long block of thinking (a local model writes 10 to 20 KB at a time) was measured a few hundred
points tall, then grew by thousands a frame later. Scrolling down into such a turn, the list took the short row for
its end and followed the tail; scrolling up out of one landed thousands of points away. The first text of a state
(`revision == 1`) is now parsed at once up to 256 KB (`MAX_SYNC_FIRST_PARSE_BYTES`); a replacement keeps the 4 KB
limit, since the old document stands in for it. Tests `the_first_text_of_a_view_is_parsed_at_once` and the changed
`large_markdown_and_html_full_replacements_wait_for_background_executor` run only from a checkout of gpui-base.
Report it upstream; remove it when a `TextView` keeps a height while its first parse runs.

## Native keyboard ownership when an input takes focus on Mac

`input/base/state.rs` returns the keyboard from a WKWebView to GPUI on input focus, and on an explicit focus
request for an already focused field. `input/base/native.rs` only does this when the window’s current AppKit
responder is the web view or one of its subviews. Do not do it every paint: clicking back into the page must work.
The web view’s mouse hit test alone cannot cover focus handed to a field by script or shortcut.

Remove when the platform synchronizes the native responder on text focus. Click into a scrolling page, focus the
notch without a second mouse press, then send native a, Space, b. Inspect the actual draft, not OCR.

2026-12-19 · Skip hitboxes and paint for popups whose trigger is vertically outside the viewport. A tall stage used to clamp a menu to the top of every subsequent tile. Drop when upstream tracks popup trigger visibility.

## A tooltip goes with its trigger (2026-12-24)

`src/tooltip.rs` (`TooltipTrigger`, `TooltipRequest::with_trigger`, `TooltipOverlay::watch`) and gpui-shell's
`materialize/components/tooltip.rs`: a hide had to name the bounds the tooltip was shown with (the section above), so a trigger
that moved or changed size while its tooltip was up could not hide it: the tooltip stayed over whatever came next, the
next space too. An element taken away under the pointer may get no leave at all. The trigger now keeps a
`TooltipTrigger` in its element state, written at each paint; the overlay holds it weakly and looks every 100 ms while a
tooltip is up: gone, it hides at once; not under the pointer (scrolled away), after the grace period; moved a little,
the tooltip follows. Hides are keyed by trigger, not by bounds. Drop it if upstream ties a tooltip to its element.
