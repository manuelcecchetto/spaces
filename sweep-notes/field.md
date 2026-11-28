# Launch sweep: the prompt field, the notch and attaching (stream "field")

Tried in a scratch window (`SPACES_DEV_MODEL=1`, the synthetic model, `host.dropped` for drops) unless said otherwise.

### attach-files-lost-on-switch-or-publish
The words of a field were kept per place in sessionStorage and the files only in the view, which emptied them on a
change of conversation (and the notch on a change of space). `Composer` keeps its files as `files:<place>` beside
`draft:<place>` and no longer clears them on a switch; the notch keeps words and files per space
(`draft:notch:<space>`, `files:notch:<space>`). Tried: a PDF dropped in one conversation stayed in the field after
switching to another and back.

### attach-drop-silently-ignored
`dropTo` (seed/lib/rows.js) now answers `nowhere` for a section of Settings that is not a space's own and for a space
with no notch that does not say `drops`; main.js says why in a toast instead of handing the files to nobody (or to a
notch that is not drawn). `brain/test/rows.test.ts`; tried: a drop on Settings › General says "Settings does not take
files…".

### attach-hidden-under-question
A file dropped while the question card stands in the field's place is still kept for the next message, and now a toast
says so ("Kept for your next message: answer the question first…"), in a conversation (`Composer` is told `asking`
by chat.js) and in the notch. Tried in the notch with a waiting question.

### attach-failed-picture-orphan-chat
`ChatStore.send` (brain/src/chats.ts) prepares the pictures before it makes a conversation, and a picture that cannot
be made smaller goes as a plain file (its path is in the message) instead of failing the send. `attach-send.test.ts`
sends a broken PNG: one conversation, answered; fails with the fix reversed.

### attach-names-mangled
`keep` (brain/src/files.ts) replaced everything but letters, digits and `._ -`; it now replaces only what a file name
or an address cannot hold (control characters, `/\:*?"<>|#%$` and the backtick), so "Q3 report, v2 (final).pdf" keeps
its name. `attach-send.test.ts`, which fails with the old line.

### notch-first-done-never
`attach` in notch.js noted the id of the last turn as already seen the first time it followed a conversation, also
when that turn was still under way (its id is the one it keeps when it ends). It notes only an ended turn. Tried: a
first message in a space with the notch closed read "Done" when answered.

### notch-draft-follows-space
One `draft:notch` for every space: the words are now the space's (see the first finding). Tried: words typed over
Garden were not in Groceries' notch, which stayed closed, and were back over Garden.

### notch-visit-closes
Real: `visit` emitted `notch "open"` before the space was handed to the notch, whose new space closed it. `visit` now
remembers the space (`revealing`) and `hand()` opens the notch once that space is handed over. Tried: a space's
conversation picked in the sidebar from home opened the space with its notch open on it.

### notch-cmdk-asking-wrong-field
While a question waits the notch has no field of its own; `type` now sends `type` to its question card (`place`
"notch-question"), which puts the keyboard in the answer's field through a lead of its own (question.js). Tried: ⌘K
then typing filled the answer field.

### notch-pick-lags-silent
`pick` shows the picked (or new) conversation at once (`picked`, until the window hands the same one back) and, when
`chat.use` fails, puts the one before back and says so in a toast. Tried: New chat showed "New chat in Groceries" at
once. The failure path was read only.

### composer-skip-intro-stuck-signin
`Connect` now shows a sign-in under way that it did not start (`underWay` in connect.js): the provider is chosen, so
its row with the steps and Cancel is drawn. Tried: a Gemini key sign-in started, then Settings › Models showed
"Enter Gemini API key" with Cancel.

### composer-ideas-ignore-picked-model
What the menu picked before a conversation exists is kept by place in composer.js (`picks`); home's ideas start their
conversation with `takePicked("home")`. Read only (the idea pills and the menu share the same value now).

### composer-vanished-model-lies
The pill marks a model that cannot be used now with a warning mark and a tooltip, and the menu says so above the
models that can be picked. The brain still answers on the default until one is picked. Read only for the sign-out
case (the scratch home has no second provider to sign out); `checked views`.

### composer-thinking-ignores-space
The chats list now carries `thinks`, the level a conversation runs at as last configured (the space's `thinking:`, an
addition's, the pick, the default), and the composer shows it when nothing was picked. `attach-send.test.ts` checks
the list; tried: `chats` listed `thinks`.

### Also fixed
The notch's `waiting()` (files still being kept) was shadowed by its `waiting` field (the questions), so the open
notch threw "not a function" as soon as anything was typed or attached in it (from 964965a). Renamed `coming_()`.
