# Launch sweep, chat workstream

Fourteen findings on the conversation: thirteen fixed, one partly fixed. Each was read in the code first, then tried
in a scratch window with the synthetic model (`SPACES_DEV_MODEL=1`) or in a brain test.

### chat-undo-hidden-failed-publish
`undoable` in `seed/chat.js` looked only for a publish step with status "done". A publish that went live and then got
window errors, or whose new updater failed on its first run, is a failed step. Now any publish step whose output says
"Published <the commit the window runs>" counts. Tried with a space whose first updater run throws: Undo shows, and
pressing it reverts the change.

### chat-undo-silent-failure
The Undo under an answer swallowed the brain's refusal. Now it shows a toast (`action-error`) that starts with
"Nothing was undone:" and gives the brain's own sentence. Tried in a scratch window with an unpublished edit left in
the app.

### chat-opened-step-frozen
`fetchWhole` fetched all of a call's output once, even while the call was still running, and kept it. Now it fetches
only after the call has stopped running. The answer is stored with the status it was fetched at, and `refetch` (called
on each view) fetches again for an opened step whose status has changed. While the call runs, the footer says "The
first N of M characters so far". Tried by opening a 30-second command while it ran: the step showed the part so far,
then all 2,004 lines once it ended.

### chat-output-loading-forever
When `chat.output` failed or returned null, the entry was dropped and the footer said "Loading…" forever. It now
stays as "failed". The footer says "Only the first N of M characters could be loaded." and shows a "Try again" button.
Checked by reading the code only (making `chat.output` fail on purpose is not cheap).

### chat-file-link-silent
`openFile` in `seed/lib/bus.js` only logged a failure, and a press on a picture (`seed/lib/pictures.js`) had no catch.
Both now show a toast: "Could not open <name>: <the brain's sentence>". The new `saying()` in bus.js drops the
"`brain.call`: " prefix from the message. Tried with a file link and a picture whose files had been removed.

### chat-space-link-dead
`go` in `seed/main.js` returned without a word for a space that does not exist. It now shows a toast: "There is no
space "<id>" any more. It may have been renamed or deleted." This also covers links from answer rows and from spaces.
Tried with "synthetic links diets".

### chat-phantom-new-chat
`ChatActions.topic` listed every locally created chat, including one whose first send had failed. Now a created chat
is listed (in `chats` and `assistants`) only while a send for it is under way. It stays kept for a retry, and a retry
brings the row back. Extended the test "send failure restores…" in `brain/test/chat-actions.test.ts`.

### chat-picture-in-code-block
`withPictures` in `brain/src/chat.ts` collected picture references inside fenced code blocks, so those pictures were
drawn after the answer. It now skips fenced code, the same way `prose` in pictures.js does.
Test: `brain/test/answer-shapes.test.ts`.

### chat-follow-dies
In `chats.follow` (`seed/lib/brain.js`), a patch that did not fit fetched the whole conversation again outside the
try/catch, and a second misfit threw, so the follow ended for good. A patch that does not fit now resets the follow
to revision 0 and goes back through the loop, which has its own retries. A whole view that still does not fit waits
`RETRY` before asking again. Checked by reading the code only: a misfit is rare and not cheap to cause.

### brain-resumed-run-invisible
Only a conversation that was being followed showed as busy and reported the end of its run. `ChatStore.followLive()`
(`brain/src/chats.ts`) now opens every listed conversation that has a live non-background task in the task graph. The
brain calls it right after `harness.resume()` (`brain/src/brain.ts`), so the sidebar shows the conversation as working
and its end is reported (unread dot, `afterRun`/alerts). Test: `chat-store-edges.test.ts`, which uses a second
ChatStore on the same storage.

### brain-double-here-two-chats
`ChatStore.send` for a space with no conversation named now waits its turn per space (`choosing` and `turnOf`) until
the conversation is chosen or made and listed. A second quick message therefore goes to the same new conversation.
Test: `chat-store-edges.test.ts`.

### brain-picture-send-orphan-chat
A picture that `forModel` cannot convert no longer fails the send. It is left out of what the model sees, and the
model is told in one line that it could not be converted, with the file's path. Test: `chat-store-edges.test.ts`,
with a broken .png.

### brain-no-model-says-pi
`FAILURES` in `brain/src/chat.ts` now sends the person to Settings › Models instead of mentioning pi or config.json.
It also gives plain sentences for `faulted`, `orphaned` and `nothing_to_answer`, which used to show as "The run ended:
<reason>". Test: `answer-shapes.test.ts`.

### brain-watch-listener-freeze (partly)
The watch listener in `ChatStore.follow` now catches its own error and tries the newest value again a second later.
A watch that still ends with `listener_error` or `failed` drops the follow and opens it again, so the conversation is
followed anew. Test: `chat-store-edges.test.ts` (reduce throws once). Not covered: a window that is already waiting
in `chat.watch` on the old ledger gets `full` from the new ledger only after its next change.
