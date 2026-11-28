# Launch sweep: kernel workstream

### phone-stale-connected
The Mac never probed a phone's connection, so one that vanished without a FIN stayed in `connections` and Devices said
"Connected now" for good. `serveConnection` in brain/src/remote.ts now sets TCP keepalive like the phone's (20 s idle,
10 s apart, 4 probes: `watchful`). Test in brain/test/remote.test.ts; it fails with the call removed.

### phone-short-sleep-hang
A phone back from under 20 s away kept a socket whose network path could be gone, and stood still until keepalive gave up.
Now, on such a return, each paired brain is asked `remote.me`; with no answer within 4 s (`PROBE`) the link is made anew
(`Kernel::probe`, src/kernel.rs). Read and built only: no phone was at hand.

### attach-one-bad-file-loses-batch
`keep` in brain/src/files.ts awaited the HEIC/AVIF conversion with no catch, so one unreadable picture rejected the whole
drop. Conversion failing now keeps the original as a plain file (`converted`), and any file that cannot be kept is left out
alone. Test in brain/test/keep.test.ts (a fake .HEIC beside a text file); seen in a scratch window, both tiles show.

### kernel-drop-failure-silent
`files::hand_over` only logged when the brain kept fewer files than dropped. It now says how many could not be attached
(`left_out`, src/files.rs, a toast through `action-error`). Seen in a scratch window with a dropped path that does not exist.

### attach-tray-paste-dead
The menu bar panel had no paste or drop handler, and its notch ignored every `attach`. `tray::Panel` now captures Paste and
drops and hands them to `files::hand_to`, which posts `attaching`/`attach` with `to: "tray"` on this computer's bus; the
panel's notch takes only those (seed/notch.js). In a scratch window a drop on the panel was kept in uploads; the panel's
tile was not seen because the panel fails to draw ("TypeError: not a function"), as it does on click-through without
these changes: a separate bug, left open.

### kernel-red-button-no-reopen
The red button closed the only window while the app, brain and menu bar icon ran on, and nothing brought it back. The main
window's should-close now puts it off screen (`native::put_away`; in full screen the app is hidden instead), and
`on_reopen` (the Dock, a second open) brings it forward. Tried in a scratch window: AXPress on the close button took it
off screen, a reopen Apple event (kAEReopenApplication to its pid) brought it back.

### kernel-start-failure-stuck
`start_side` gave up when the first `ready` failed, so a brain that died once at start and was restarted was never
followed. It now asks again each second while the brain is being restarted, showing the problem meanwhile, and stops only
when the brain is gone for good. Tried with a node wrapper that exits 1 on the first start: the window came up on home.

### kernel-link-cold-start-dropped
The 10 s fallback that releases waiting links counted from the window's opening, before `main.js` listened. It now counts
from the first copy's mount. Tried with a node wrapper that sleeps 12 s and `spaces://space/garden`: the app opened Garden.

### kernel-crash-reopen-lock / kernel-start-again-open
Both opened a new instance on a timer (none after a crash, a second's sleep for Start again, `open` without `-n`), while
the old one could still hold spaces.lock. One helper, `crash::again`, starts a small process that waits for this pid to end
(at most 30 s) and then runs `open -n` on the bundle, or the program itself. Read and built; the crash timing was not
reproduced.

### kernel-tray-icon-reopens
A click on the icon took the keyboard from the panel first (Close), then toggled it open again. `toggle_tray` now ignores
a toggle within 400 ms of a close. Tried with dev input: Esc and a toggle together left it shut; a later toggle opened it.
