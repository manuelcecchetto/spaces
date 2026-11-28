# Launch sweep: the window workstream

What was wrong, what changed where, and how it was tried. Scratch windows ran the click-through binary on a home of
their own with the synthetic model; brain tests are `node --test brain/test/*.test.ts`.

### sidebar-delete-chat-leaves-space
`remove` in `seed/main.js` emitted `select(undefined)` whenever the deleted conversation was `chatId`, which `open`
never clears, so deleting it while a space was in sight cut the trail and showed home. Now `remove` only deletes, and
`listed` leaves for home only when the sheet shows that conversation (no trail, no Settings); otherwise it just forgets
`chatId`. Tried: chat A open in full, then Reading, A deleted from its menu: Reading stayed.

### sidebar-edge-drag-sticks
The root's `on_mouse_up` hears a release only over the window, so a drag of the sidebar's edge let go outside it never
ended. The edge is now also `draggable`, whose `ended` is told wherever the button comes up, and calls `sized`. Tried:
down on the edge, drag past the left edge, up outside, moves: the width stopped and was kept; with the line taken out
the sidebar went on following the pointer.

### sidebar-deleted-chat-stays-in-notch
`listed` dropped an `attached` entry only when its conversation moved into the space. It now drops one whose
conversation is gone too, and hands the notch the space's own again. Tried: `beside`+`open` brought chat 2 to Reading,
`chat.remove` 2: the `here` topic's chat went to null and the window stayed in Reading.

### sidebar-chat-actions-silent
Rename and delete of a conversation now go through `attempt`, as the space menu's actions do, so a refusal shows a
dialog with the brain's words, and delete no longer moves the window before it is confirmed. Read, and the brain's
refusal ("there is no chat 999") checked by call.

### sidebar-back-in-settings
`back` returns `leave(cx)` while Settings is open, as the sidebar's Back row does. Tried: Settings, ⌘[: it left.

### sidebar-export-busy-silent
`exportPdf` now says "<space> is still being exported as a PDF. Try again once it is in Downloads." (`action-error`)
instead of returning silently. Read only.

### publish-hidden-copy-steals-keyboard
The start-up focus in `init` of `seed/main.js` ran in a copy loaded by a publish too, while it was hidden. It is gated
on `this.launch`; a new copy takes the keyboard when shown (`loaded`). Tried: typing while `app.undo` swapped copies:
every letter kept; with the old line, three letters typed during the load were lost.

### publish-reset-deletes-assets-additions
`reset` in `brain/src/app.ts` replaced every top-level folder of the seed and went live unchecked. It now lays the
original's files over HEAD in an index of its own (files the original does not ship stay), checks the views the change
reaches (`checkReset`), refuses with "Nothing was changed: …" when one would no longer load, and checks out only the
files put back. `brain/test/undo-reset.test.ts`.

### publish-undo-blocked-untracked
`undo` checks `git status --untracked-files=no`, as `takeInOriginal` does. `brain/test/undo-reset.test.ts` (fails on
the old code).

### publish-undo-reverts-update
`undo` and `revert` refuse a commit whose second parent is on the `original` branch (Spaces' own update taken in at
start), saying it cannot be taken back. A Start over (its message `RESET`) is still undone, as its dialog promises.
Decision: refuse rather than revert and set `behind`, since reverting leaves the merge in history and nothing could
bring those files back. `brain/test/undo-reset.test.ts`.

### publish-chat-undo-wrong-change
The Undo under an answer called `app.undo` (whatever HEAD is). It now calls `app.revert` with the turn's own commit
(`published` in `seed/chat.js`) and says why when refused. check-views and read.

### publish-live-swapped-before-load (partly)
The publish tool said the window "kept the previous version" although `live/` already held the new files. The message
now says so: the next start loads it, fix and publish again. Keeping the previous tree until the window confirms is a
change to `goLive` and the kernel's swap, left out.

### publish-stale-picture (blocked: needs Rust)
GPUI's asset cache keys a picture by its path (`Component::Image` in `vendor/gpui-shell/src/materialize.rs`), and only
the host can drop changed paths at a swap or key them by commit.

### Seen, not mine
Hovering the notch over a space with a conversation brought along by `beside` draws "Render failed TypeError: not a
function" in the sheet's top bar, on the unchanged branch too (2026-11-28, scratch window).
