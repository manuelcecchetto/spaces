# Live shares: what a stranger with a link can do (review of 2026-12-11)

The question: does a share link give exactly the one space and the one mode it was made for, and nothing more? Every
path below was tried against the Worker run locally (wrangler's dev engine, a fresh store per run, nothing deployed),
or read off the Mac's side (`seed/brain/shares.mjs`) and the page (`web/client.js`). Ranked by harm × ease.

Tests: `npm test` in this folder (13 tests, `test/relay.test.mjs`) and `node --test brain/test/shares-rules.test.ts`
(4). Each "fixed" row has a test that failed on the code before and passes now.

## Fixed

| # | What a stranger could do | How bad | Fix |
| --- | --- | --- | --- |
| 1 | **Write another space's data.** A link carries every key its space's scripts name, others' too (a recipe that shows the shopping list and logs a meal carries both lists). In Co-edit any of them could be replaced, in Collect added to, from the link. | High: the owner shared one space and lost another's list | The Mac keeps a visitor's change only for a key of the shared space itself (`<space>/…`), and tells the page every other key is read-only (`allowed`, `rulesOf`). |
| 2 | **Stay on a paused link.** Pause refused new visitors only: those already on it kept getting every new value and their changes were queued for the Mac. | High: Pause is what an owner presses when something looks wrong | Pausing closes every visitor socket (4423), and a visitor message on a paused room closes its socket. |
| 3 | **Read Collect answers after a mode change.** Answers sent to a Collect form wait at the relay for the Mac. If the owner turned the link into Review or Co-edit first, every new visitor was handed them (sealed, but the key is in the link). | High: a form's answers are private by promise | Each waiting change remembers the mode it was sent in; a visitor gets only those sent where everyone saw them. The Mac still gets all. |
| 4 | **See old values after a mode change.** Values the relay kept for Co-edit were handed to the first visitors of the same link turned into a Collect form. | Medium | A new mode empties the relay's kept values; the Mac sends the new mode's on its next socket (it reconnects after `shares.update`). |
| 5 | **Fill a room's storage.** 5,000 waiting changes of 256 KB each is 1.25 GB in one room, past the 256 MB a room is meant to hold, while the Mac is asleep. | Medium: cost and a room that cannot be read back | Waiting changes hold at most 16 MB together; past it a change is refused ("Too many changes wait…"). |
| 6 | **See who else answered a form.** In Collect the relay still told every visitor who else was on the link, by name and animal. | Low | In Collect a visitor is told of nobody and nobody of them; the owner still sees who is there. |
| 7 | **Smuggle markup through a name.** The animal and colour a visitor sends were kept in comments and the log as given (a colour cut to 9 characters, drawn into a `style` attribute on the page). | Low | Kept only as a known shape of animal and a `#rrggbb` colour (`whoOf`). |

## Checked and holding

- **Guess or list rooms.** A room id is 18 random bytes (144 bits); a malformed id is refused before any room is
  touched; an unknown room answers only `404 { none }`. The secret never reaches the relay (it is after `#`, and the
  page sends `referrer-policy: no-referrer`).
- **Act as the owner.** Every owner call needs the room's own key (only its SHA-256 is kept) or the relay's token;
  a visitor's `hello` as owner is cut (4401), and its `topic`/`took` messages do nothing.
- **Forge or overwrite a link.** Nobody else's key can change the mode, upload a snapshot or picture, or take a
  room back; a room taken back stays gone and cannot be made again.
- **Keep access after Take back.** Sockets are cut (4410), the snapshot and everything else deleted, the page says so.
- **Write in Watch.** The relay refuses, and the Mac would too.
- **Oversized messages.** Over 1 MB closes the socket (1009); a change over 256 KB is refused.

## Open, not fixed (ranked)

1. **A link carries other spaces' data to read.** The same keys as #1 are still *sent*: a recipe's link shows the
   whole shopping list and meal log. Share… lists every key before the link is made, but a person will not read
   `x/items (read only)` as "your groceries go out too". Proposal: carry only `<space>/…` keys unless the space's
   `share.json` names others (`"also": [...]`). A product decision, so left for the owner.
2. **Votes can be stuffed.** A vote is counted per relay connection id; a reconnect is a new id, so one visitor can
   vote many times. Needs a per-browser id the page keeps (still forgeable, but not by reloading).
3. **Anyone can take any name.** Names are chosen by the visitor and unverified; a visitor may call themselves after
   the owner. The owner's own presence is marked `owner` by the relay; the page could draw it differently.
4. **Replays.** A visitor in Review or Co-edit sees others' sealed changes and can send them again as their own (no
   nonce binds a change to its sender). Harmless today: they could make the same change themselves.
5. **No rate limit on presence and profile messages.** Each is passed to every visitor; one client can make the room
   fan out a lot of small messages. Cloudflare bills per message; a cap per socket per second would do.
6. **A private relay's token goes to every relay.** `share_token` is sent as `x-relay-token` to whichever relay a link
   was made at, so a link made at share.usespaces.app before a private relay was set sends that relay's token there.
7. **An expired link keeps its open sockets** until someone sends a message (then it closes); new visitors are refused.
