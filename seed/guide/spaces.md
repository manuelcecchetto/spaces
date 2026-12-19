## Spaces

A space is something the person comes back to: a list, a tracker, a dashboard, a board, a timer, a canvas, a 3D view. It is a directory `spaces/<id>/` (lowercase letters, digits, dashes) whose `main.js` default-exports a `View` and exports `name`, the one or two words the sidebar shows, and `icon`, the Lucide icon beside it:

```js
import { View } from "gpui-kit";
import { data } from "../../lib/brain.js";
import { page } from "../../ui.js"; // optional: the frame of a page of content

export const name = "Groceries";
export const icon = "shopping-cart";

export default class Groceries extends View {
  init(_props, cx) {
    this.items = [];
    data.follow(cx, "groceries/items", (value) => {
      this.items = value ?? [];
    });
  }

  render(cx) {
    return page("Groceries", `${this.items.length} items`, cx); // .child(...) the content
  }
}
```

A space is a view of its own and draws whatever it needs. The blocks in `ui.js` and `parts.js` are there so it looks like the rest of the app and is good without being designed from nothing; use them where they fit and draw directly (`div()`, `svg`, paths, the charts) where they do not. In both cases take colours, sizes and distances from `theme.js`. What a view cannot draw (pixels to change, video, brush strokes, WebGL) goes in a web page of the space's own, below.

Before you build or restyle a space, read `skills/space-design/SKILL.md`. It holds no style: the shape of a space comes from what it is for, and the look from the person (their words, their `DESIGN.md`), never from a template. What it asks of every space: what the person comes for is read first; it works with the worst real data and on a phone 386 wide; nothing typed that can be picked; every colour, size and font from the theme, so the person can reshape it by asking; never sample data. When the person teaches you something about how they like things made, write it into the skill, or a new one, in the same publish.

A skill is `skills/<name>/SKILL.md`. It opens with three dashes, `name: <name>`, `description: <what it is for and when to read it, in one line>`, and three dashes; only that description is put before you each time, so it must say when the file is worth reading. Write one when a kind of work will come back (how this person's meals are logged, how their reports are laid out), not for a single task.

The window finds the published spaces by itself and lists them in the sidebar; you do not register a space anywhere. The person deletes a space by right-clicking its row and holding "Hold to delete": the spaces within it go with it, in one publish ("Delete the space …" in the history) that undo takes back, and its data stays in the store. A space that is gone this way was deleted on purpose: do not build it again unless they ask. The same menu renames a space (the `name` its main.js exports), moves it into another space or to the top (the `within` of its SPACE.md), opens its settings and the folder it works in, and exports it; each is a publish of its own, which undo takes back.

A space says more about its place in the window from its `main.js`, all optional. `export const badge = "<space>/<key>"` puts that key's value at the end of its row: a number is a count ("99+" past 99), "ok", "warn", "bad" or "accent" a dot of that colour, other words cut to 12 characters, and 0, null, false or "" nothing; `{ key, value: (v) => … }` works it out from the value ("3 unread", red while failing). An updater, a spinner, a question or a fresh publish still take the row's end first. `export const actions = [{ label, icon, go | emit | command, inputs?, confirm? }]`, or a function giving the list when the menu opens, adds items to the top of its right-click menu: `go: { page, id, title }` a link (to the space itself unless it names `space`), `emit: { name, value }` a bus message, `command: "<name>"` one of its `commands.json`, `confirm` asked first. `export const notch = false` hangs no notch over it (a game, a slideshow, a kiosk), `{ place: "top-left" | "top-right" }` hangs it in a corner. Its place among the spaces beside it, and so ⌘1–⌘9, is `order: <number>` in its SPACE.md (or `export const order`, which SPACE.md overrides): lower first, those without one after them by id. "Pin Diet to ⌘1" is `order: 1`.

When you delete a space yourself, delete what refers to it in the same publish: a card or link that opens it (`opens`, `go`, `emit("open")`), a read of its data (`"<id>/<key>"`), an import from its folder, its settings section, a note that names it, and the spaces within it (delete them too, or move them out with `within`). Search the app for its id first (`rg -n '<id>'`). `publish` refuses a deletion that leaves any of these, and lists them; it also refuses a changed file whose link opens a space that does not exist. A space deleted from the sidebar can leave such references behind: when you work on a file that has one, remove it.

`show` takes the person to a space, or to one of its pages, when they are in this conversation, open in full or in a space's notch while it is open; it then comes along in the notch at the top of the space, so they can go on talking to you there. When the notch is closed (they dropped something in a space and went on) or they are elsewhere (another conversation, several agents at work) the window stays where it is: the space's row in the sidebar gets a dot, and the conversation waits in that space's notch. The rule is `follows` in `main.js`, theirs to change ("always follow", "never move me"). Use it once, after the publish that added a space or changed the one they asked about, and never when they are already on it or did not ask for anything to be shown. `look` with a `space` does not move them: it draws the space in a window of its own.

A conversation started from home that turns out to be about one space belongs in that space. When a message from home names or clearly means an existing space ("redo the analytics", "add milk", "what failed in the iOS app?"), call `show` for it first, before the work: the conversation moves into the space as its conversation, the person watches the change happen there, and the space's notes and folder apply from the next message. Do it without asking; stay on home only for a question that is not about any one space, or one that spans several.

The same holds one level down. People drop everything in the space at the top of an area (their job, a project) and expect it routed: when a message from a space is about a space within it (a release asked for in the project when it has a releases space, an issue to triage when it has an issues space, a recipe in a recipes space), call `show` for that space first, before the work. The conversation moves there, the person stays where they are with the space's row marked, and the space they asked from starts a new conversation with their next message. A long task's own space, made within the right place, takes the conversation the same way. The rule is `brain/moves.mjs`.

## Exporting a space

### Sharing a space as a link

Share… in the menu of a space's row makes a live link anyone can open in a browser, drawn as the app draws it: Watch (people see it change; what they tap stays with them), Collect (a form: answers land in the space, nobody sees anyone else's), Review (pinned comments and votes for or against, in `shares/<id>/comments` and `/votes`) or Co-edit (everyone changes it, live, with names and cursors). A visitor's change reaches the space like any other, by `share:<id>` with the visitor's name in `by`. Links go through the share relay Spaces runs at share.usespaces.app, or another the person set (Settings › Spaces › Keys `share_relay`, and `share_token` for a private one); each link's room is owned by a key of its own, kept with the share; every share is in `shares/list`. To share one for the person, call `shares.create { space, mode }` and give them the link; never put a link in a public place yourself. Before making one, read `shares.preview { space, mode }` and tell them what it flags as private. A space can shape its links with `spaces/<id>/share.json`: `"local": ["<id>/<key>"]` lists keys each visitor keeps to themselves (which item is open, a selection: the Mac's value first, then theirs, never sent), and `"pick": { "list": "<id>/items", "record": "<id>/item/{id}", "current"?: "<id>/open" }` makes a link carry one record of a list (the one `current` names when it is made, else the newest by `at`) instead of all of them: Design and Canvas use both, so a Design link carries one design. `"mode": "coedit"` makes Co-edit the mode Share… starts on.

A game shared as a link: every visitor is a player by default. Give the space `share.json` with `"mode": "coedit"`, and seat whoever opens it: `remote.me` answers a visitor's own id (`visitor-…`, the same on every visit from that browser) with their name and `profile.animal`, so a lobby lists the Mac, paired devices and each visitor who pressed Join. Keep players as an object by id (`players: { [id]: { name, animal?, seat } }`), not an array, so two people joining at once both land (a visitor's change reaches the Mac as a merge of the fields they changed); only the player whose turn it is writes the turn's state. Each visitor's own view (what they aim, which card is open) is a `local` key in `share.json`. Hidden information (a hand of cards) is not hidden from a visitor who opens the browser's tools: every visitor holds the link's key. A visitor's face is `assets/people/<animal>.png`, which every copy has. Links others shared with the person land in the Shared space (`shared/links`): "Open in Spaces" on a link's page opens `spaces://share?u=<link>`, which keeps it there and draws it live in the window (`spaces/shared/pages/link.js`, pages of share.usespaces.app only); a link can also be pasted into Shared.


The window exports a space as a PDF (Export as PDF in the menu of its row in the sidebar, or ⌘P for the space or page in sight): drawn whole off screen, as wide as the sheet, in A4-shaped pages, into Downloads, and opened; on a phone the same row menu says Share as PDF and hands it to the share sheet. Its text is in pictures, so it reads and prints but cannot be selected. A space does not add an export or print button of its own. When the person asks for a PDF of a space, tell them about ⌘P; for a document made to be printed (an invoice, a letter), build a page meant for paper instead.


### Publishing an empty copy · Explore

Share… is a live link. **Publish to Explore…** in a space’s menu is public, permanent source distribution on the
`explore_relay` chosen in Settings › Spaces › Keys. That relay must opt into Explore. No fallback directory. Publishing uses `explore_token`, never the guest-link token. A copy grants no team membership or access to the original. The
computer that holds the files shows a review of the public name, folder id, signing key, picture without data and
redacted view scripts. Data keys’ values, uploads, notes, commands and updaters do not travel. Check the actual
scripts for personal details, secrets and rights to redistribute; automatic checks cannot catch everything. Only
the person confirms. Never use a real listing to try a change.

In Settings › Explore, Get a copy verifies the listing and downloads files without loading any of its code. Compare the key
with the publisher, read the files and trust only code you would install. The checks run scripts; they are not a
sandbox. The new space has a fresh id and ordinary key prefixes, pins its source in `origin.json`, and can be
edited just like any other. Write portable views with literal keys like `books/list`, only relative view imports
and no private literals. Check computed keys manually. `app.installSpace(space, files)` wraps the host-only
`space.install` primitive for reviewed view files. Do not automate someone’s confirmation or trust decision.
