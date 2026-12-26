# Conversations

Chats as the window draws them: turns, steps, steers, patches, links, pictures, answer blocks, diagrams, maths, model choice per chat, long-chat speed.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- The context meter after a compaction (2026-11-28, context-meter): the view's `context` and `afterTool`'s are read
  from the newest assistant entry with usage, which after a compaction is of the context before it, so the meter stayed
  full until the next reply. After a compaction newer than that reply both estimate the summary and the kept entries
  (`compactedSize` in `chat.ts`). `brain/test/live-view.test.ts`, `after-tool.test.ts`.
- What the agent says is named by turn and place (`naming` in `chat.ts`), the same while it is written and once
  it has an entry: a name that changed at the end made the window draw the answer anew, which showed as a blink.
- The newest turn of a conversation is as tall as the transcript (`landed`, `fill` in `chat.js`), so the
  message just sent lands at the top and the list is at its end at once, which is what lets it follow the
  answer. The `MessageScroller` adds 8 under its last row: a fill taller than the transcript by even a point
  leaves the list "scrolled up", with the jump button showing and no following.
  `seed/skills/<name>/SKILL.md` are the app's skills: `agent.ts` puts each one's `description` in the prompt,
  and the agent reads the file. `skills/space-design/example.js` is a View, so the publish gate keeps it valid.
- A conversation of a space is an ordinary conversation with `space` in its metadata (`chats.ts`), on the `chats`
  topic with the others. A space has any number of them and uses one at a time: the one the person last started
  or picked (`chat.use {space, chat}`, kept as `inUse` in the `app.chats` document; no `chat` means a new one,
  made by the space's next message), else its latest. `assistants` (`{space: chatId}`) lists the one each space
  uses, and `chat.send {space}` without a `chat` writes to it. The notch has New chat and History; a row of the
  sidebar that belongs to a space carries its icon and opens the space with that conversation in the notch, open
  (`visit` in `main.js`, bus message `notch`). Conversations made before this were named after their
  space; `retitle` names them for their first message at the brain's start. A conversation started from home
  moves into any space it `show`s, and one of a space into a space within its own (`inside`, from `space-hints`;
  2026-11-27: a release asked for in the project's space goes to its releases space) or one with no conversations
  yet, such as one it made for its task; `chat.place` leaves the space it came from using no conversation, so the next
  message there starts a new one instead of landing in its latest older one (`seed/brain/moves.mjs` on `brain.afterTool` of `show`, through `chat.place`; until 2026-11-26 `moveTo` in
  the brain): the guide gives every long task a space,
  and since 2026-11-20 tells a home conversation about one existing space ("redo the analytics") to `show` it first.
  Before, only a space with no conversations took one, so such a home chat stayed in the sidebar beside the space: the move is kept in the brain, while a conversation brought along by `show` (`attached` in
  `main.js`) lives only in the window and is gone after the next publish reloads it. What the agent asks
  with `ask_question` is listed in `questions`; `chat.answer` resolves it and `chat.stop` cancels it. Since
  2026-11-28 (bt-hooks) one without a secret parks its call and survives a restart; one for a secret still waits in
  memory (`chats.ask`), and a restart loses it.
- A question's shape is the app's (2026-11-29, rich-questions). Until then `ask_question` took a question and a list
  of words, so a default, a time limit, pictures or several answers could not be had by asking: an addition can change
  a tool's description (`wrapTool`) but not its parameters. Now an option is words or an open record with a `label`,
  and `extra` an open object; `answers` in `agent.ts` keeps every field, the parked call's checkpoint holds `choices`,
  `extra` and `at` (a checkpoint from before holds `options`, read by `choicesOf` in `calls.ts`), and `shown` in
  `chats.ts` gives them on `questions` and the chat's view beside the old `options` (the labels), so a card a home
  restyled still works. The brain reads only `label` and `image`: `chats.park` copies a picture with `pictureAt`, at
  park time and again after a restart, since the checkpoint keeps the path and not the copy. Everything else is
  `seed/question.js` (pills, rows when an option has `words`, tiles when one has a picture, ticks for
  `extra.multiple`, the countdown) and `seed/brain/questions.mjs` (the time limit on `questions/timers`,
  `questions.hold`, and the sentence added to the tool's description). A secret question carries none of it.
  Tried with the synthetic model in a scratch window: tiles with a default and a 90 s limit, "Keep waiting", a press on
  a tile, a 6 s limit answering with the default's `value`, and two rows ticked and sent together.
- A message from the person is placed as an entry of the app's own kind (`app.said` in `chat.ts`) whose data holds
  what they wrote and attached; the model's text around it (where it was sent from, where the files are) is not
  shown. A message sent while the agent works carries `steer` and becomes a step of the turn it steered, so the
  turn and its clock go on; until its entry exists it waits in `ChatStore.steering` and shows as queued.
  Stop aborts what still waits there and gives it back (`chat.stop` answers `{ text, files }` of the submissions
  that were really aborted, not those already placed); `chats.stop` in `seed/lib/brain.js` emits `unsent`, and the
  composer or notch showing that conversation puts the words before what is typed and the files back (2026-11-24:
  a steer stopped before the agent read it was lost). The synthetic model reads a steer at once, so a click cannot
  beat it: try it with `chat.send` then `chat.stop` at once through `scratch.sh call`.
  An open work fold shows all its steps. A turn whose open work has more than `SPLIT` (24) steps is rows of the
  virtual transcript of its own, one per step (`rowsOf`, `sync` in `seed/chat.js`), so only the steps on screen
  are built; a shorter turn is one row, which keeps the newest turn as tall as the transcript. Until 2026-11-19 a
  turn was always one row and the fold drew only its latest 24 steps behind an "N earlier steps" line.
  The fold is open while `turn.live` (the run goes on). It was open "until there is an answer", and a reply's words
  are its answer until a tool call follows them, so it closed and opened at every narrated step and the view jumped.
- A conversation's view (`follow` in `brain/src/chats.ts`) is reduced from a `ConversationTranscript` of
  pi-durable, merged with every value of the conversation's watch and loaded back to the newest reset when the chat
  is first followed. The watch's entries are a window that drops its oldest at 400 (to 200): reduced from the window,
  a long run pushed the turns before it, and its own first steps and the person's message, out of the transcript,
  and the window, its turns fewer, started its list again at the bottom. A gap (entries a stalled watch skipped) is
  loaded at once.
- A tool call's step (`reduce` in `brain/src/chat.ts`) carries the start of its input and output (`INPUT_LIMIT`,
  `OUTPUT_LIMIT`, 4,000 characters), `size` (all the output's characters), `startedAt`/`endedAt` (from the result's
  `durationMs`) and the `timeout` the call asked for (`timeoutOf`, as pi-gna's `toolTimeoutMs`). Opening the step asks
  `chat.output {chat, call}` for both whole; `opened` in `seed/chat.js` shows the input, the output (400 lines, then
  "Show all", as pi-gna's `Clipped`), the line count and Copy input/output, and the row ends with "4.2s / 30m".
  Every cut goes through `cut()`, which never ends inside a surrogate pair: `slice(0, 4000)` split a flag emoji
  (2026-11-21, a fetched page), the brain wrote a lone `\ud83c`, the window's reader dropped the whole `chat.watch`
  answer without an error, and the conversation showed blank while it ran. A scrolling `div` inside the transcript
  (`MessageScroller`) does not take the wheel; a `TextView` with `.scrollable(true)` does, so the boxes are that
  (`scrolling`, the text in a fence, `verbatim`). `brain/test/tool-output.test.ts`; tried in a scratch window with
  "synthetic read <file>" (599 lines, a flag at character 4,000) and "synthetic 2 9000".
- An opened tool call's boxes are drawn as pi-gna draws them (2026-11-29, tool-scroll): text shorter than its cap
  (200 for the command, 384 for the output) is the page's, as tall as it wraps and with no scroll of its own; only
  longer text is a box that scrolls. They were sized by their line breaks, so a one-line command that wrapped to three
  had a box one line tall (48) that scrolled inside itself. Rows are guessed at `WRAP_AT` (100) characters a line.
  The wheel over them is chosen once per gesture (`vendor/gpui-base/PATCH.md`, the scroll area at its end): before,
  scrolling the conversation past an opened output handed the wheel to the box as it slid under the pointer, so the
  conversation seemed stuck. Tried in a scratch window with `synthetic tool bash` (83 lines of output, a command that
  wraps three times), scrolling across the box both ways.
- Sends, stops and question answers respond locally before RPC (2026-11-26, `seed/lib/chat-actions.js`). The brain
  only echoes the optional `chat.send.reference` in `said:<ref>` turn ids (steers already use `note:<ref>`); never
  reconcile by text, since identical consecutive sends are valid. The overlay is separate from each follower's
  patch ledger, and ignores older revisions from another follower. A local negative chat id resolves in place;
  do not clear attachments or reset the scroller on that acknowledgement. Stop says Stopping, masks stale busy
  patches until idle, and gates a later send behind cancellation, so the later send is not aborted. Only the
  brain's confirmed unread-steer return restores those steers (`unsent:<chat>:<place>` in sessionStorage until its field takes
  them). Answers keep typed text in memory until confirmation, including secrets. Tests: `chat-actions.test.ts`;
  scratch QA injected ten-second delays and rejections without changing the shipped RPC behavior.
- The window follows a conversation with `chats.follow` (`seed/lib/brain.js`), which calls `chat.watch {chat, rev,
  epoch}` and is sent what changed since `rev` (`Ledger` in `brain/src/patches.ts`): for each turn that changed, its
  fields when they changed, its number of steps and the steps that changed. `applyPatch` (`seed/lib/turns.js`) puts
  them in place and keeps the objects of turns that did not change; `chat.js` remeasures only the rows that changed.
  A revision of another run of the brain (`EPOCH`) gets everything, and a patch that does not fit is asked for again
  whole. The topic `chat/<id>` stays whole for anything else. `node --test brain/test/patches.test.ts` runs the
  ledger and `applyPatch` together over thousands of random revisions (`node --test brain/test/*.test.ts` runs every brain test; `node --test brain/test/` does not find them); `SPACES_HOME=<home> node
  brain/bin/patch-check.ts <chat>` follows a running brain's chat both ways and compares them at every revision.
  Measured 2026-11-17 on a 400-step synthetic turn after five long turns: 1202 revisions equal, 1.35 MB of patches
  against 777 MB whole.
- Links to spaces in a chat: the agent writes `[Name](space:<id>)` or `space:<id>/<page>/<record id>` in markdown
  (`seed/prompts/app.md`), and the answer's `TextView.markdown` in `chat.js` and `notch.js` takes
  `.on_link_click(followLink)` (`seed/lib/bus.js`), which turns them into `go(...)` and hands `http(s)` to the browser.
  "synthetic links <space>" to `spaces-dev/synthetic` answers with one; tested 2026-11-19 in a scratch window: a click
  opened the space.
  The publish check's dangling-link rule (`referenceProblems` in `brain/src/references.ts`) skips `.md` files: the
  guide's examples (`space: "weather"`) refused a publish of `prompts/app.md` on 2026-11-19 and left the person's
  copy behind the original. A deleted space named in a Markdown note is still reported.
- Pictures in a chat: the markdown view draws only pictures it may fetch (the web, which a view's policy does not
  grant), so `reduce` (`withPictures` in `brain/src/chat.ts`) finds the local pictures a text or answer references
  (`![alt](path)`, absolute, `~/` or `file://`) and `pictureAt` (`brain/src/files.ts`) copies each into the uploads
  once (`shown-<hash>.<ext>`, cached by path, time and size) with its size read from its first bytes (`sizeOf`); a
  tool's image results become `images` on its step (`pictureOf`). `prose` in `seed/chat.js` splits the markdown at
  lines of nothing but pictures and draws them there at their shape (720 by 520 at most alone, 352 by 260 beside
  another), outside fenced code; a picture inside a line leaves its alt text and is drawn after the text; a web
  picture becomes a link. A click opens it in Preview (`files.show`, only the uploads). "synthetic pictures" to
  `spaces-dev/synthetic` tests all of it.
- A link to a file in an answer (`/path`, `~/path`, `file://`; `fileOf` in `seed/lib/bus.js`) opens it in the Mac's
  app for it through `files.open` (`brain/src/open.ts`); something that would run (an app, a script, an executable
  with no known kind) is only shown in Finder, since a link can come from anywhere. A preview column beside the sheet
  was built and tried on 2026-11-20 and kept out of the product at the owner's choice; it lives in their own copy.
- The markdown view of an answer draws no picture at all (no asset access for a TextView: an icon, an SVG of our own,
  a data URL and the brain's 127.0.0.1 all came out blank, 2026-11-20). So `seed/answer.js` (`richText`) cuts an
  answer into parts: a line of links to files or spaces (`- [a.md](/x/a.md): what it is`) is a row drawn by the
  app with each one's Lucide icon (a space's own, from `knowSpaces`, called by `main.js` as spaces load; a file
  opens in its app); a fenced
  block whose language is a key of `BLOCKS` (`chart`, `stats`) is drawn by that function from its JSON; the rest
  stays markdown. A new kind is one entry of `BLOCKS` and a line in `seed/prompts/app.md`. "synthetic blocks" to
  `spaces-dev/synthetic` answers with every kind; tested 2026-11-20 in a scratch window: rows, figures and both
  charts drawn, a space row opened the space.
- `SPACES_DEV_MODEL=1` gives the brain the model `spaces-dev/synthetic` (`brain/src/dev-model.ts`, pi-ai's faux
  provider): a message "synthetic 200 3000" makes it work for 200 steps (thinking, a sentence, a `seq` command of
  about 3000 characters of output) and then answer, at `SPACES_DEV_MODEL_SPEED` tokens a second (400). With
  `"model": "spaces-dev/synthetic"` in a scratch home's config.json it tests long turns, scrolling while they run,
  and the transcript, with no account.
- Diagrams (`seed/diagram.js`): `diagram(text, cx)` in a space and a fenced `mermaid` block in an answer (`BLOCKS`
  in `answer.js`) draw Mermaid text natively. Pele (`seed/lib/pele.js`, MIT, the npm package's `dist/pele.js` with a
  comment on top; update it by copying the new file) lays the text out and returns SVG; `layout` reads that SVG into
  rects, circles, paths and words with their places and `drawDiagram` draws them as elements and `window.paint_path`
  lines, in the theme's colours, kept by text and width. Not `image()` of the SVG: resvg does not know the app's
  `fonts/`, so labels fell back to a serif face, and a picture file under `assets/` never reached a Windows client
  window (2026-11-22). Pele loads in the script runtime in about 50 ms and lays a diagram out in 1 ms. Classes `ok`,
  `bad`, `warn`, `now` on a node colour it with no `classDef`. `steps` in `parts.js` is the numbered steps of a task.
  How a task's page is laid out (steps always, a diagram only for behaviour, columns by kind of work, never files
  and line counts) is `seed/prompts/app.md`, "How a task space is laid out", agreed with the owner on mocks that day.
- Maths (`seed/math.js`, 2026-11-26): LaTeX drawn natively, as the diagrams are. MathJax 3 (`seed/lib/mathjax.js`,
  Apache-2.0, 1.5 MB, built by `scripts/mathjax/build.sh`) runs in the window's own runtime, about 3 ms a formula, and
  gives SVG whose glyphs are paths (`fontCache: "none"`); `shapesOf` reads it into fills and strokes in ems and `paint`
  draws them with `window.paint_path` in the text's colour, baseline on the words'. No brain, no picture file, no font:
  it shows the same on a phone. An answer's paragraph with `$…$`, `$$…$$`, `\(…\)`, `\[…\]` or an `align`-like
  environment is drawn by `drawMathText` (words, bold, italic, code, links, bullets, headings; `prose` in `answer.js`),
  every other paragraph stays markdown; a fenced `latex` block is one formula. `$5 or $10` and backticks stay words.
  Spaces get `math(tex, cx)` and `mathText(text, cx)`. Built from MathJax's TypeScript source with
  `useDefineForClassFields: false`: its ES5 files assign `prototype.toString`, which the runtime refuses ("'toString'
  is read-only"), and with define-semantics class fields the TeX handler is undefined at start. MathJax 4 was 113 MB
  with fonts loaded asynchronously. `look.js` loads Pele and MathJax before a stage is pictured, or a `look` caught
  formulas and diagrams as their source. "synthetic math" to `spaces-dev/synthetic` answers with every case.
  Tried in a scratch window: a task space with a state diagram and a sequence diagram, and "synthetic blocks".
- Conversations (bt-chats): `chat.send` takes `whenBusy` ("steer", "followUp", "reject"), `whenIdle` and `onAbort:
  "keep"` (`sendMode` in brain.ts, the engine's `InputSubmissionDraft`; a follow-up is `Said.followUp`, shown as a
  `queued` turn until placed; `ChatStore.stop` keeps a kept one in `steering`). `reduce` reads `pi.live.compactions`,
  `compactionFailure`, `nestedTools`, `generation.retry.at`, `deferred.pollAt` and `pi.compaction` entries
  (`turn.compacted`, not steps, so a restyled `chat.js` meets no new step kind). `chat.usage` reads `UsageDoc`;
  `chat.search` (now the recall index, below); `chat.archive`/`archived`/
  `restore` (`Meta.archived`). `chat.note` takes `edits` (omit/replace, checked to be the chat's entries). Decisions moved
  to app files: the message frame (`seed/brain/frame.mjs` on `brain.beforeSend`, word for word what `ChatStore.send`
  wrote), titles (`titles.mjs` on `brain.title`), `compact_context` guidance and the "-sol" refusal (`context-gc.mjs`,
  a `beforeTool` now told `model`), and `brain.conversation` (no default file). Tests: `send-mode`, `live-view`,
  `chat-history`, `notes`, `send-hooks`, `defaults`; tried in a scratch window on the synthetic model. A home that
  deletes `frame.mjs` also loses the line telling the agent not to `show` the space it was asked from.
- A long conversation lagged with its work open: past 4,096 live paragraphs gpui-base walked its whole table of
  retained text layouts at every paragraph drawn (`vendor/gpui-base/PATCH.md`), 3 to 5 s a frame. Reproduce a long
  chat with the synthetic model: `SPACES_DEV_MODEL=1 SPACES_DEV_THINK=7 SPACES_DEV_MODEL_SPEED=40000`, "synthetic 190
  3000" (570 steps, 690,000 characters of thinking), then open its work before scrolling: a folded turn never
  shows it. What was left after the native fixes was the list itself: it builds each
  visible row anew every frame, and a turn was one row. A turn whose open work has more than 24 steps (`SPLIT` in
  `seed/chat.js`) is now rows of its own (head, each step, tail), spliced as they change, with `row_gap(0)` on the
  `MessageScroller` (`vendor/gpui-shell/PATCH.md`): 2.9 ms a frame, all steps shown, no "earlier steps" line. Profile a release built with `CARGO_PROFILE_RELEASE_STRIP=false
  CARGO_PROFILE_RELEASE_DEBUG=line-tables-only`, and read `SPACES_RENDER_LOG` for the time per frame.
- A conversation runs on the model it was last configured with, and Durable configures it only when told. The
  model menu in a chat therefore calls `chat.configure` (`ChatStore.choose`): the chat keeps the pick (`chosen` in
  its `app.chats` entry, which beats a space's `model:` and the `brain.model` hook), is configured at once, and runs
  on it from its next step, also mid-run. The pick is that chat's only (2026-11-24, the owner: a model picked in a new
  chat stayed the model of every chat after it): the default is Settings › Models (`settings.set`), the level of
  thinking is kept per chat too (`thinking`), and what is picked in the field before the first message is held by the
  composer (`pending`) and sent with it (`chat.send {model, thinkingLevel}`), so the chat starts on it. Tried in a scratch window with the dev models: Synthetic 2 and High picked
  before the first message, its reply came from synthetic-2 at high, config.json kept synthetic/medium, ⌘N showed
  the default again, and a later Settings default reached only new chats. Each entry also keeps `model`,
  the model in force, which the prompt field shows (filled from the conversation's own config for older chats when
  they open). Before, the menu only wrote config.json and the field showed that default, so a chat started on
  `claude-code/default` and switched to GPT-6.2 Sol mid-run showed Sol while 60 replies came from Opus (2026-11-17).
  Checked with the dev provider's two models: a click on "Synthetic 2" during "synthetic 40 300" moved the very next
  reply to `synthetic-2`.
- Recall (2026-12-02): `chat.search` paged each conversation through the engine (2,000 entries a chat, linear) and
  skipped tool output, and the agent had no tool for it, so a thread could not find what another had done. It now reads
  `recall.sqlite` beside the store (`brain/src/recall.ts`, `recall-worker.ts`): an FTS5 table of every entry's words
  by kind (said, text, thinking, tool call with arguments, tool output, compaction summary; system prompts left out; a
  piece over 64,000 characters keeps head and tail), built on a worker thread that reads `entries` read-only past a
  mark. The engine commits an entry only when whole, so it never sees half a reply. It catches up at start, when a
  chat's run ends (`ChatStore.follow`) or an `agent.run` ends (`RunStore.onEnd`), every 10 minutes, and before a
  search (4 batches at most, else `partial`). Filters run after the MATCH: FTS5 refuses `bm25()` with them in the same
  query ("unable to use function bm25 in the requested context"). `chat.entries` takes `around`. The opinions are
  `seed/brain/recall.mjs` (`recall_search`, `recall_open`, the instruction). Measured on a real 2.2 GB home (110,800
  entries): built in 13 s, 368 MB, worst batch 198 ms; searches 35–110 ms, a word in every chat ("the") 1.7 s.
  Deleting `recall.sqlite` rebuilds it at the next start. Tests: `recall`, `chat-history`, `defaults`.
- Scrolling up a long transcript jumped (2026-12-04, phone-chat-scroll; a screen recording on the iPhone): the view
  leapt back and forth by thousands of points each time a short row came in from above. Text read off each frame of the
  recording and matched to the conversation showed every jump at one tool step with a picture between long thinking
  rows. The list placed a row it had not measured from the top of its estimate (the average height, about 2,000 points
  there); measured at 300, the place ran past it into the next row. Fixed in the list (`vendor/gpui-fast/PATCH.md`),
  held by `src/list_scroll_test.rs` (a short row among tall ones, and a whole transcript scrolled up and down by steps
  and flings while re-measured, each frame moving by the finger). The synthetic model's rows are too even to show it in
  a scratch window: test scrolling with rows of very different heights.
- Scrolling jumped at the edge of a turn of long thinking (2026-12-05, chat-scroll-jump; a screen recording on
  Windows, a local model thinking in blocks of 10 to 20 KB): scrolling up out of the working turn landed deep in the
  turn before, and scrolling down into it snapped to its end and followed it. Not Windows: any text over 4 KB was
  parsed in the background the first time its view was made, so a row coming back into sight was measured without it
  and grew a frame later. Fixed in the text view (`vendor/gpui-base/PATCH.md`, the first text is parsed at once).
  Reproduced in a scratch window with `SPACES_DEV_THINK=100 SPACES_DEV_MODEL_SPEED=60`: a finished "synthetic 3 500"
  with its work open, then "synthetic 2 500" running; `dev.input` scrolls of 2,500 points down through the finished
  turn jumped from its paragraph 90 to the live turn's 44 (the tail) before, and pass its end, the next message and
  paragraph 0 after; with the fix reversed (main's build) it jumps again. The list itself still follows the tail when
  a row at its end is measured too short for a frame: anything else that gets its height late (a picture, MathJax)
  can still do it.


- 2026-12-05, a press on the phone's prompt field also pressed what was behind it. On a phone the field floats over
  the transcript (`floating` in `seed/chat.js`), and its holder was not `solid`, so GPUI handed a tap on the field to
  the transcript too: a photo scrolled under it opened. The holder of the field (composer, question or run bar) is
  now `solid` while floating. Checked with check-views only: a Mac scratch window never floats the field, so the
  proof is a phone.

2026-12-12 · Keep a borrowed run out of ordinary chat mutations. A background run has a conversation ID too. Configuring it on a later send could carry private tool observations to a default provider. Its durable agent reference is the fence even after restart and recent-run eviction. `--borrow` exercises sends before and after completion and restart.

2026-12-12 · A borrowed conversation is a private execution session, not a listed run or provider setting. `chat.borrow` may append `app.borrowed` to an active personal chat only on success. Display the initial question and final text without feeding the projection into model context. Keep choice restrictions live and abort the submission at deadline. Check `borrow-chat.test.ts` and [the two-home trial](../borrow-chat.md).

2026-12-12 · Continuing another home’s chat is a new message in the original conversation, never a
fork, steer or machine-wide agent grant. Refuse a stale, busy or archived chat or a different provider.
Hold its tool filter through settlement: a concurrent local send or model choice must not restore tools
inside that turn. The next local send configures its own tools. `brain/test/source-turn.test.ts` checks the
three turns against the durable engine with a synthetic provider, including a simultaneous model choice.

2026-12-13 · Side chats. A fork inherits entries, including tool observations, so it is the wrong
primitive for a question about a passage. Validate the answer against the current reduced turn, not
the latest entry (the original may already be doing other work). Start an empty conversation with no
tools and quote the selection in the first user message. Keep the link separate from space placement,
exclude it from recall and the source catalogue, and keep drafts by chat, not just by field. Return
only the chosen text, locally, without calling send. Check side-chat.test.ts and try dragging a passage
from a completed turn during a long synthetic command. Compare the original chat topic before and
after returning; even its revision should stay put if the command has not yet finished.

2026-12-19 · answer-shapes.test.ts checks local filenames with spaces and optional titles outside fences. Match the same key in lib/pictures.js.

2026-12-19 · At 386 points inspect a 31-day chart. Above ten columns the plot uses three category labels and a shared scale instead of one text box per bar.

2026-12-21 · Both shapes of chat.entries expose only a boolean for native compaction, not the provider state.
The recall index already uses only the model text of a compaction. Test: brain/test/codex-compaction.test.ts.

2026-12-23 · A reply that loses the network waits for it (`brain/src/connection-loss.ts`, `retry.wait` in our pi-durable patch). Three tries in 14 seconds ended every reply on a train. ENOTFOUND, EAI_AGAIN, ENETUNREACH, ENETDOWN and EHOSTUNREACH wait without limit, every 10 seconds, use up no attempt and append no failed entry; a dropped connection (EPIPE, ECONNRESET, ETIMEDOUT, socket hang up) gets seven tries over about two minutes, since a request the provider will never take ends the same way; ECONNREFUSED is a local model that is not running and keeps the ordinary limit. A mistyped provider address waits too, which is why the words name the address. Finished tools are earlier entries and never rerun. `turn.waiting` carries the words, `turn.error` stays for errors. Proven in `connection-loss.test.ts` and seen in a scratch window with `synthetic fail fetch failed: getaddrinfo ENOTFOUND chatgpt.com`; the network itself was not cut.

2026-12-23 · `ask_question` is `executionMode: "parallel"`: in a sequential round it starts at once, beside a command under way, and what follows it in the reply still waits for its answer (`startToolRound`, `beforeNext`). Queued behind a half-hour wait, a question was never seen.

2026-12-25 · A silent Claude. "Claude Code stream timed out" (180 s without a word) names no network failure, so it kept
the ordinary three tries and the reply ended. `waitOrProbe` (`connection-loss.ts`) now tries api.anthropic.com: not
reached, it waits as for being offline; reached (a refusal or a reset counts), the ordinary tries go on and the end says
the request was not finished. Only for Claude, whose relay goes straight to that address; a dropped connection of Claude's
is checked the same way. `retry.wait` of our pi-durable patch may answer later and give the words to show. The relay had
no limit for opening a connection, so a network that drops packets took the 180 s each time: `failSlowConnect` (our
pi-claude-code patch) ends it after 20 s, counted to the end of the TLS handshake. Tested with made-up failures and
addresses that do not answer (`connection-loss.test.ts`, `claude-connect.test.ts`); no real network was cut.

2026-12-25 · `chat.send` takes `fresh: true`, a new conversation of the space chosen inside the send. Its three callers cleared the space's conversation in a call of its own first, so two at once landed in one. Titles are cut with `cut()`, and `line()` in `rpc.ts` replaces half of a split emoji wherever it comes from: the kernel dropped the whole answer, and whoever waited for it waited for good.

2026-12-25 · The tall notch keeps a draft per conversation (`notch-chat:<id>`), as the full chat does. A message is not sent while its files are still being kept. A starter prompt goes after what is already written, not in its place.

2026-12-26 · `app.said` and the run record keep `via` beside `by`: null for this computer, absent on old records. Use the last placed input of `LiveDoc.run`, not a queued steer or a parent’s later sender. Child runs take their own copy. A continuation without a message looks back once per submission, past page boundaries. An unstamped addition or child cannot prove its device. `parked-calls.test.ts` reopens SQLite mid-turn; `multiplayer.test.ts` checks old records and revoked access.

2026-12-26 · Use `home`, `space:<id>` before a space chat exists, and `chat:<id>` for all three conversation fields. `seed/lib/drafts.js` keeps the local outbox and old inputs through upgrade. Do not send a negative id to the brain: move follow-ups to the confirmed conversation, or recover them at their origin. Flush after a 350 ms pause, on blur, navigation or background. An alternative is a separate copy, never text spliced into a new edit. The explicit side-answer action still appends. See `seed-drafts.test.ts` for delayed acknowledgements, returns, focus and migration.

2026-12-26 · A local bubble is not acceptance. `DraftBook.hold` keeps the exact version, words, destination and files until `chat.send` resolves. On refusal or restart restore the draft, never the request. A lost answer may mean the message already arrived. An accepted send consumes only its own chain: a choice follows `take`, not the displaced `base`. Never deduplicate independent ids by text. `ChatStore.remove` forgets the draft after saving the deletion. Check membership including archives on startup and late saves (`null` for a removed chat); a sidebar omission alone is not deletion. Tested with a real scratch chat store and controlled window receipts.

2026-12-26 · A send while disconnected leaves the text and files in the field. The separate one-drafts
change keeps drafts and interrupted sends; do not mirror the fields into a second phone-only store.

2026-12-26 · After a phone switch, the old transport can still deliver a Send. Keep its operation with the held draft and reuse it only for an unchanged explicit Send, never by matching text across versions. `ChatOperations` already shares in-flight and recent results per caller and chat, not across brain restarts. `seed-drafts.test.ts` exercises the notch, changed words and changed files against that cache.
