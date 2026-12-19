# The agent's look and pictures

## 2026-12-15 · Phone Preview

For unpublished local work, use `phone_test` in the agent or Phone Preview in a desktop space’s
row menu. This does **not** go through `app.look`: that stage shares authority with the live window.
`seed/brain/phone.mjs` snapshots the draft shell and one local space’s native scripts, not the live
tree, into a private directory. Each checker has a fresh runtime, bus and disposable storage; it
answers watch and basic data operations itself. No RPC client, updaters or real media/file host.
Only use trusted local scripts: this is not an OS sandbox for downloaded code. Use `inspect_shared`
for a portable view.

`check-views` with `--phone-window` opens a window for the person, or `--phone-preview` keeps it
hidden for a conversation and optional comparison lane. Only the creating chat can address its
hidden checker. The checker reads bounded input batches from its parent's pipe; EOF or window
close ends it. The parent removes its copy, stops stalled requests and expires idle hidden windows.
Real phone layout and safe areas, drawn tab bar, no UIKit, system keyboard or web pages.

GPUI’s centered bounds clipped the 874-point frame to 845 points on a laptop even with no
title bar. The hidden checker uses explicit bounds. A visible one zooms to fit the display. Hidden
windows also need explicit draws and reduced motion or the first frame can have only the dock.
`node --test scripts/test-phone-preview.mjs` after `cargo build` compares the actual PNG aspect
ratio and drives two checkers through different rows, an edit, rejection and reopening.


How `look` and `app.look` draw a space off screen, and what that costs.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- The agent's `look({ space })` never moves the person's window. The kernel opens a stage (`follow_stage`,
  `open_stage`, `Stage` in `src/kernel.rs`): a window that is never shown, with the published copy's
  `look.js` mounted as an application of its own (a new generation, so its modules are not the window's),
  draws it until the space has come in, and takes one picture a sheet high per page by moving the content up
  between them. A GPUI view is only rendered again when notified: change what the stage shows through its
  entity with `cx.notify()`, or every page is the same frame. Do not cut pictures with `sips --cropOffset`: it
  is ignored when the crop reaches the bottom edge, and the whole image comes back.
- `app.look` waits in the same queue as the agent's own `look`, which an agent calls right after it publishes,
  so a picture asked for at a publish arrives seconds late (7.5 s once): anything brief after a publish (the
  sidebar's green mark) is missed. Record the screen instead (`pgd-shots/film-pid.sh`, with `FILM_PID` for a
  scratch home other than the main one).
- The agent's looks are queued in `brain/src/look.ts`: the host draws one stage at a time and its topics hold only
  the newest request, so looks asked for together used to overwrite each other and time out.
- `window.resize` does nothing to a window that is never shown (the look stage): its viewport and
  `render_to_image` keep the size it was opened with. A shorter picture is cut from a whole one
  (`look::capture`'s `height`). Evidence: 2026-11-15, the last page of every look and every short space was a
  full page, repeating the bottom of the page before.
- A look waits for `look.js` to say `host.ready("stage")` (it holds motion, so the space is drawn as it ends up),
  draws once to ask for its pictures, waits 250 ms, then captures each page at once. Before, it forced 28 frames
  45 ms apart and waited 250 ms a page, and the brain ran `sips` on every page: 5.6 s for four pages of Analytics,
  0.8 s now in a release build. `save` in `src/look.rs` resizes to 1400 px before it lays the glass over grey;
  in a debug build that loop takes about a second a page, so time looks in release.
- Pictures for `look` are drawn by the window's own Metal renderer: `window.draw(cx).clear(cx)` builds the frame
  and `Window::render_to_image()` draws it into a texture and reads it back (`picture` in `src/look.rs`). Nothing
  is read off the screen, so macOS never asks for Screen Recording, and a covered or hidden window pictures as
  well as a visible one. `render_to_image` needs gpui-kit's `test-support` feature, which adds functions and
  changes nothing at run time (the gated paths run only in GPUI's test mode). Only the window's own renderer
  can draw its frame: a separate headless renderer has its own glyph atlas, so text would be missing. Glass has
  nothing behind it in such a picture, so `save` lays it over a plain grey of the window's appearance.
- A window shown at (-30000, -30000) is pulled back by macOS until an edge of it is on the display: the stage
  showed a 40-point strip at the top left, over everything, during each look. The stage is opened hidden.
- `node brain/bin/call.ts app.look` answers `{ jpeg }`, the same picture the agent's `look` tool gets
  (`src/look.rs`). It needs no activation, no permission, and works on a covered window, so prefer it to
  `screencapture` for checking a change, for the installed app too. It does not show the real blur of the glass
  or the traffic lights, which macOS draws: only a region capture of the frontmost window does.

2026-12-12 · A fresh stage still has the personal side’s authority. On a scratch Mac an off-screen click saved a shared counter and spent its last grant. Never declare native `look` safe to replay. To simulate a portable interaction, use [inspection](../connections.md#inspect-a-portable-interaction), not a screenshot.

### 2026-12-16 · Web views in Mac pictures

Rendering the whole scene and then pasting WebKit snapshots erased the part of a popup
over a web page. The live window already had the right order. For frames with visible
pages, use GPUI's composition ranges and match each attachment to the WKWebView's
parent NSView before compositing. A page hosted by a dialog can itself sit above the
overlay. The hidden Mac stage needs a transparent clear for these separate renders;
an opaque clear would hide the page even where the overlay paints nothing. Metal
pixels are premultiplied; WebKit's decoded picture is not.

After building and installing the brain dependencies, run `python3 scripts/test-look-webview.py`
with Pillow in a scratch checkout. It writes the JPEGs under target and tests a bare page,
one popup, two overlapping popups, and a hidden-stage capture. Eight overlap samples
failed before the change; all 24 samples passed after. These are renderer captures,
not screen recordings; macOS refused a separate window capture.

2026-12-19 · The decoded GPUI resource outlives a script generation. Remove side-prefixed changed raster paths before even a quiet swap; compare same-path pictures on successive looks.

2026-12-19 · Verified with a scratch window and two promotions: a green profile-bearing PNG became magenta at the same path without restarting.

2026-12-19 · A scratch web button with a file-backed event handler changes on a stage click. AppKit hit-testing keeps overlays on the native path. Only ordinary left clicks enter the document, not drags or trusted gestures.

2026-12-19 · A 386-point three-tile view previously clamped an open menu to every tile. Only the tile with its trigger now paints it, with no deferred hitbox on later tiles.

2026-12-19 · A cold scratch view populated after 690 ms appeared blank unless a wait was supplied. Sample the interior, excluding stage edges, and retry a uniform frame once after 550 ms. This is not a readiness signal for arbitrary jobs.
