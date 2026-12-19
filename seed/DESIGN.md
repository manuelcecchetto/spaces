# Design

The app looks like a quiet native macOS app on glass. Everything it draws follows these rules. They are the
app's, so change them when its owner changes the design. A new look (a theme, a style, a mood) changes the
components as well as the values in `theme.js`, and replaces the rules here that it contradicts
(`skills/app-look/SKILL.md`).

## Principles

- Simple is not bare. Each view does one thing, with real components, even spacing and a clear hierarchy.
- Two layers. The chrome (the sidebar, and the notch over a space) sits directly on the glass: the system blurs
  what is behind the window and `window` tints it. What is read sits on the sheet, which is nearly opaque so
  text stays calm over any desktop. `main.js` draws both; a view never paints a background of its own.
- One column of readable width. No decoration, no card inside a card.
- Actions answer on the next frame, not after a round trip: show the sent message, clear the field and change
  Stop immediately. Pending is honest ("Sending…", "Stopping…"); failure restores the draft or waiting question.
  Never claim cancellation finished before it did, or return a steer the agent may already have read.
- Every window is a Spaces of its own. A phone, another Mac or a PC connected to this one is not a remote control of
  it: it is Spaces on that device, served by this brain. The brain holds the state; the window a person presses in
  does the act. A file opens there, a download lands there, the file dialog and the browser are that device's, and
  what only makes sense on the brain's computer (its Finder, its settings file, its system permissions) is not
  offered there. Nothing pressed on one device ever shows up on another's screen, except the state they share.
- Keep one home. An invited space opens alongside the person's spaces, with their navigation and agent intact.
  Device pairing belongs in Settings, not a computer menu in the sidebar.
- Connections sits beside Settings. A pin is a personal name in the ordinary sidebar (More on a phone), or a
  disclosure row at the foot of an existing space. Expand it to read live material in the sheet alongside the
  original. Neither a source selector before chat nor a mandatory parent. Keep grant controls in Connections:
  model access is off by default, and offering, connecting and placing are distinct actions.
- Things keep their place. The sidebar narrows to a rail and its icons do not move; a label fades instead of
  jumping; a menu opens from the control that owns it. In the rail, the spaces within a space fly out beside its
  icon, and the pointer may take a diagonal path to them without the flyout changing under it.

## Where values live

The look is values in one file, so that it can be changed in one place: by its owner asking, or by a space wearing
its own. That is the whole point of the rule, and its only one: it says *where* a value is written, never *which*
value. Any colour, family, size or corner is allowed; it goes in `theme.js` (or a space's `theme` export) and is
read from there.

`checks.json` holds the app's publish rules, and ships with three: a colour written where it is drawn, a font
family named where it is drawn, and `.line_height(22)` (a bug: it is a multiple). Each refusal says where the value
goes instead. Sizes, distances and corners are never refused: the scales below are there to be used, and a number
that fits none of them is allowed. The file is the owner's like the rest: a rule is added, loosened or removed by
asking, and a restyle that needs a rule gone removes it in the same publish.

## Colour

Colour comes from `tone(cx)` in `theme.js` and nowhere else:

| Name | For |
| --- | --- |
| `fg`, `muted`, `faint` | text, secondary text, hints and times |
| `line`, `lineStrong` | hairlines, and the edge of a field |
| `window`, `pane` | the tint over the glass, and the sheet; only `main.js` uses them |
| `panel` | a box that stands out from the sheet: the prompt field, a group, a pill |
| `raised` | a quiet filled area: a bubble, a chip, a hovered choice in a menu |
| `hover` | what a row or a button takes on under the pointer |
| `wash` | the faintest fill, for what sits in a card: a chip, an icon's tile, a small control, an empty track |
| `glass` | a lifted piece of the chrome: the selected row of the sidebar |
| `sunken` | a recessed area: tool output, code, a field in a dialog |
| `menu` | the surface of a menu or a dialog, which hides what is under it |
| `accent`, `onAccent`, `accentSoft` | the one filled action, links and focus |
| `ok`, `okSoft`, `warn`, `bad`, `badSoft` | what succeeded, needs care, or failed |
| `series[0…5]` | kinds of data told apart: the series of a chart, the categories of a list. Never decoration |

No colour literals outside `theme.js` and a space's own `theme`, no gradients in views (a space's backdrop page may
have them), no emoji as icons. Every colour has a light and a dark
value, and the system picks. A colour the theme lacks is added there, under a name that says what it is for, never written where it is drawn.
The few that are the same in every palette are named in `theme.js` too: `clear` (no colour at all), `paper(cx)`
(what the glass reads as where nothing is behind the window), `scrim` (the veil under what stands in front) and
`shade` (a dark patch over a picture and the ink on it).

## Depth

Depth is light, not decoration: an edge of light along the top of what is lifted and a soft shadow under it.
The only shadows are the lists `depth(cx)` in `theme.js` returns, given to `.shadow(...)`:

| Name | For |
| --- | --- |
| `sheet` | the sheet on the glass |
| `card` | a panel on the sheet that matters most in its view: the prompt field |
| `glass` | a lifted piece of chrome |
| `menu` | a menu or a dialog |
| `action` | the filled main action |
| `focus` | the field that has the keyboard, in place of `card` |

A shadow is drawn under the fill, so it shows through a translucent one. Give what casts a shadow an opaque
fill (`panel`, `menu`, `accent`).

## Type

- One family, `sans` in `theme.js`, and `mono` for paths, commands and code. A font file put in `fonts/` can be
  named there.
- `type.body` (14) for content and navigation, `type.prose` (14.5) at line height 1.6 for what is read at
  length, `type.ui` (13) for controls and secondary text, `type.small` (12) for labels, times and shortcuts,
  `type.title` (22) for the title of a page, `type.display` (28) for the one line home opens with,
  `type.stat` (24) for a figure and `type.hero` (32) for the one figure a space is about.
- `type.tiny` (11) for the smallest print: a time beside a step, a count.
- Line heights are multiples of the text size: 1.2 for a figure or a title, 1.4 for a label of two lines, 1.5 for
  text, 1.6 for what is read at length.
- Hierarchy comes from weight and from `muted` and `faint`, not from more sizes or colours.

## Components

The blocks in `ui.js` are what the app already agreed on, not a fence. They are plain functions that return
elements: use one where it fits, so the new thing looks like the rest and follows the theme; draw directly
with `div()`, `svg`, paths, charts or a `WebView` where it does not; and change a block or add one when the
app should look different everywhere.

- The blocks: `navRow` and `navLabel` for the sidebar, `iconButton`, `button`, `pill`, `menu` with `menuItem`
  and `menuLabel`, `dialog` with `dialogActions` and `dialogButton`, `attachments` for files, and `page`,
  `columns`, `group`, `row`, `rule` for a page of content.
- What a space is built from is in `parts.js`, listed in its opening comment: cards, figures, tables, bars,
  rings, controls, all drawn from the theme. They are vocabulary, not a layout: a space takes the shape of what it
  is for, and the look the person gives it. `skills/space-design/SKILL.md` says what every space needs to read
  well and stay reshapeable, and holds no style of its own.
- A diagram (`diagram(text, cx)` in `diagram.js`, from Mermaid text) is for how something behaves: states and
  transitions, a flow with branches, who calls whom. It is drawn with the theme's ink on `raised` boxes, and colour
  only says a state (`ok`, `bad`, `warn`, `now`). The steps of a piece of work are `steps` in `parts.js`, never a
  diagram. A task's page shows both when it needs both: `prompts/app.md`, "How a task space is laid out".
- In a space the one filled button is an `action` of kind "ink", filled with the accent; the others are
  outlined. A colour that tells kinds apart is named by a word or a legend, and a state is never said by colour alone.
- Nothing is typed that can be picked. A date comes from `dateField`, a file from the system's dialog
  (`files.pick`) or a drop on the window, one of a few from `segmented`, a number from a `NumberInput`. A field
  for a path, or one that names a format to type, is a mistake.
- Files show as a strip of square tiles 56 across, 12 round: a picture is its own tile, any other file an icon
  over its name, each with a small cross in its corner while it can still be taken off.
- Then the components of "gpui-component" before styling a base control by hand: `Input`, `Checkbox`,
  `Switch`, `Select`, `Tabs`, `Table`, `DataTable`, `Badge`, `Tooltip`, the charts. They draw from the theme.
- A button with words is `button(...)` from `ui.js`, not the component library's: its `primary()` does not
  follow the app's accent. At most one `kind: "main"` in a view; the others are quiet, or a `pill`.
- Icons are Lucide: `icon(name, size)` from `ui.js`, 16 in a row, 14 in a pill. An icon-only button gets a
  `tooltip` that says what it does, with its shortcut when it has one.
- A menu is a `Popover` from "gpui-base" whose content is `menu(cx)`. A destructive action asks first, in a
  `window.open_dialog` holding a `dialog(...)`.
- What the agent does for a space is in its notch, never in a card over the space. Only a question the agent
  asks from a conversation that is not in sight is pinned to the bottom of the sheet, over what scrolls, as one
  card with the menu's fill and shadow (`question.js`). Nothing goes inside a space's own content.

## Layout

- A space that is a page of content starts with `page(title, subtitle, cx)` from `ui.js`: a column in the
  middle of the sheet, 760 wide for a list, a form or a log. A space that shows several things at once takes
  `{ wide: true }` (1120) and lays them out in `columns`, which stand side by side in a wide window and wrap
  in a narrow one: a full-screen window is used, never a strip down its left. A space that is something else
  (a board, a canvas, a timer, a 3D view) fills the sheet and lays itself out as it needs, with the same
  colours, type and distances.
- A phone shows the same spaces in a sheet 386 points wide (`phone.js`), so a space is laid out by its
  width, not by the device. `page` puts its actions under the title when they do not fit, `columns` stand under
  each other, a row of a title and controls wraps with the title keeping room for its words, and a table that does
  not fit scrolls sideways. The margins are smaller there (12 at the sides, 12 inside a card), since
  the sheet's own edge is already a gutter in. A space's web page shows only on the Mac. On a phone the sheet runs edge to edge, without an outer frame.
  Keep content below the status bar and inside the safe area. There is no drawer: a bar of tabs
  floats over the bottom of the sheet (Chats, the first spaces at the top of the sidebar, More with the other spaces
  and then Settings) with a round new-chat button beside it (`dock` in phone.js); a tab shows its list over the sheet,
  and from a space an arrow in the sheet's top-left corner goes back to it. Spaces draws the controls by default.
  Settings › General › Liquid Glass controls on a compatible iPhone switches to iOS tabs and native buttons
  for New chat, Back and the Spaces loop. New chat stays in its own 60-point circle, 10 points right of the pill. Keep the title on the sheet;
  the buttons are actions, never destinations. Align the native top buttons and full chat composer to the
  outer edges of the entire dock (including New chat), one large space from the safe edges. The idle input matches
  the dock height and grows with the draft. For either layout,
  a look that wants the bar in its own style sets `shape.dock = "drawn"`. Keyboard hints
  are left out, the notch is a round button in the sheet's top-right corner and rises from the bottom of the sheet where a thumb reaches, and the sheet ends above the
  keyboard while it is up. The transcript ends above its footer so the jump button stays reachable. Keep the sheet's own typography and layout. The prompt field on a phone is
  as ChatGPT's and Gemini's: a pill above the home bar, one line at rest ("+" and send), opening to its model and
  meter only while the keyboard is up; text at 17, round buttons 36 to 40 across. The open notch's field is the same
  pill, stays at the bottom while the notch slides down, and goes only once it has closed; what is above it scrolls. A finger moves what it would move by hand: a pan to the right from the screen's left edge goes back,
  the Ask panel is a sheet with a grabber that comes up with a
  pan up on its tab and goes with a pan down on its grabber, grows into the conversation in full when pulled up past
  its place, and comes back from it with a pull down on the conversation's top band, a press on the space beside it leaves it open, and a
  pan down drops the keyboard. A space's own gesture takes `on_scroll_wheel`, which a pan arrives as, or `on_touch_drag` where the finger itself
  is followed (drawing, dragging a shape);
  only a pan from the screen's left edge goes back, so the rest of the width is the space's.
  At the top of a scrolling space with an updater, pull down until the sheet says "Release to update". The cue
  takes no room at rest; letting go runs the same update as the freshness line by the title.
- There is no strip along the top: what the sheet shows names itself. While a link was followed, the way back
  ("‹ Life", ⌘[) stands above the page's title, where it led from: `page()` draws it, so a page draws no back
  button or trail of its own. A link says it is one with a chevron after it. With the sidebar a rail, the
  sidebar's button stands over the sheet, which starts lower to leave it room.
- The way to the agent from a space is the notch (`notch.js`): the window's outer layer hanging from its top
  edge over the middle of the sheet, the theme's `window` tint over the `pane`, with nothing of its own. Closed it
  says "Ask anything", or what the agent is doing ("Working" and the time, "Done", "Needs your answer"). Under the
  pointer it opens downwards (540): the conversation the space uses by its name, with History, New chat and Open (for a new one too: a full page that starts it in the space, with the whole prompt field);
  what the person said, as a bubble on the right; the agent's last words and the tool call it is on, or its
  answer; and the field, whose button stops the work while nothing is typed. How fresh a space that updates
  itself is stands at the end of its title's line instead (`freshness` in `ui.js`, ⌘R), not on a line of its own. A click on it, or ⌘K, puts the keyboard in the field. Its bottom edge (a small bar marks it), its
  sides and its bottom corners pull it bigger, centred under the top edge; grown, it stays open until it is made
  small (its minimize button, or pulled back shorter than 300), and past 360 tall it holds the whole conversation,
  with its own field. The sidebar lists every conversation, those of
  a space with its icon; one of them opens its space with it in the notch. Nothing else floats over a space to
  offer help.
- When the agent of a conversation shows a space, that conversation comes along in its notch, named in its first
  row with the ways to open it in full or pick another. The person is never moved away from what they
  were talking to, and never away from what they are reading: the window goes to the space only when that
  conversation is open in full, or in a notch that is open. With the notch closed the person stays in the space,
  ready for the next thing, and the space the work went to gets the dot of something not seen yet, until it is opened.
- Every state is designed: nothing yet, one, a few, very many, a long name, a missing field, an error, still
  loading. A first record does not look broken next to an empty card, a thousand rows still sort and scroll, and
  what arrives does not push what is already in sight.
- A corner inside a card follows the card's: an inner box's radius is the card's less the room between them, so
  the two curves run side by side, never a rounder box inside a squarer one.
- Related rows go in one `group(cx)` with `row(cx)` children and a `rule(cx)` between them. Never a card per
  row.
- Distances are `space` from `theme.js`: 4, 8, 12, 20, 32, between the parts of a layout. Radii are `radius`: 6 for
  a chip, 8 for controls and rows, 12 for boxes and the sheet, 16 for a card, 20 for the prompt field and a bubble;
  a pill is fully round. How much a control fades is `dim`: `hover`, `pressed`, `disabled`.
- The measures of one thing (a row 32 high, an icon 14, the 6 between an icon and its label, the inset that lines
  text up with an icon) are plain numbers where they are drawn: they are that thing's shape, not the look, and
  naming each would only hide them.
- A space stands under the space it is within in the sidebar, 20 further in, and the row of a space with spaces
  within it brings out a chevron under the pointer that folds them away; folded, it ends with a faint chevron.
  A thin line runs down from under a space's icon past the spaces within it and curves into each one, ending at
  the last (`guides` in `sidebar.js`, as BoardUI's sidebar tree).
  A row that opens again comes in by opening its place.
- Work other work started is listed where it came from: the conversations a conversation's agent started (`runs`)
  stand under its row as "5 agents", tied to it with the same line, open while one works and folded once all ended,
  each run a row with a spinner, its cost, or "failed". Runs no conversation started are a folded "Background" group
  under the conversations. A run is read and stopped, never written to: the field's place says what it is.
- Rows are 32 high in the sidebar, 30 in a menu and 44 in a group. In the sidebar a row sits 8 from the edge
  and its icon 12 further in, so the icon is in the middle of the rail.

## Motion

Everything answers with a small movement, and nothing moves for its own sake. A movement is short, starts at
once, and ends where the thing belongs. The ways and the timings are in `motion.js`; use those, so the app
moves as one.

- **Going deeper and back.** A page the person goes into slides in from the right (`motion.slide`, 28) as it
  fades in, and one they come back to from the left; its name in the trail comes in with it.
- **Coming into sight.** What appears fades in and rises 10 into its place (`enter`, 280 ms, ease-out): the
  sheet's content when it changes, a card, a row that was added, a menu from its trigger, the question card
  and the assistant from the sheet's bottom edge. What appears together comes as a cascade, 30 ms apart, the
  first six of them. A message the person sends rises from the prompt field to the top of the transcript, and
  the work and the answer are written under it.
- **Reaching a value.** A mark of data grows to its value when it is first seen and follows it afterwards
  (`tween`, 480 ms then 380 ms): a bar, a ring, the parts of a divided bar. A figure counts up (`count`).
- **Changing size or place.** The chrome glides (`motion.glide`, 280 ms; at once when the keyboard asked): the sidebar, the place a new
  conversation opens for itself in the list. The notch springs to its width as it opens and closes. A label fades (`motion.fade`, 160 ms).
- **Changed.** When the agent publishes, the sidebar rows of what it changed (its spaces, or else the
  conversation that made it) ease into a soft green with a green dot, hold for three seconds and ease back
  (`motion.mark`). Nothing is pinned for it: the answer that published ends with a quiet Undo.
- **Waiting.** A question waiting for the person marks the rows it belongs to, for as long as it waits: its conversation's, its
  space's, and a folded space's that holds it get a soft amber and an amber dot, the notch's colour for "Needs your
  answer". It comes before every other mark on the row: the work is held up on them.
- **Landing.** What is put somewhere lands with a little give (`motion.land`, a spring): the thumb of a
  segmented choice, a tick filling its box, an attached file's tile, the dot of an unread conversation.
- **Pressing.** Everything that can be pressed gives while it is held (`pressed`: 62% of its ink).
- **Waiting.** Work in progress shimmers (`ShimmerText`) or spins (`Spinner`).
  A space whose first data has not come is the app's mark in its place (`level` in `main.js`), and a part whose own data is
  slow draws its place instead, breathing between the faint fill and half of it (`loading` in `parts.js`): never an
  empty state for what is only late, and never an offer to fix a space whose file is still on its way.
  A wait that fills the window or a whole space is the app's mark, the painted loop of its icon (`ring` in `ring.js`,
  named from when it was a ring, and the window's own before the app has loaded): nothing for the first half second,
  then the stroke draws itself from its left end, rests, and is taken away from where it began. Words come only once the wait is long. A button, a row or a step keeps the small spinner.
  The loop is also the agent's mark, never a sparkle: still on the closed notch and a phone's Ask button (`ringMark`),
  drawing itself there while the agent works, and filling with the finger in a pull to update. A button that
  floats over a phone's sheet is a soft disc 36 across: a light wash (`raised`) with no outline and no shadow
  (`afloat` in `ui.js`), not glass.
- **Less motion.** When the person asked the system to reduce motion (`calm()` in `motion.js`), what comes in
  is simply there, a figure is at its value at once, and nothing moves by itself. The introduction
  (`onboarding.js`) is the one thing that turns by itself, a scene every few seconds, and only until the person
  picks one.

- **How often decides how much.** What the person does a hundred times a day (a shortcut, ⌘K, the switcher,
  stepping a day, a tab) answers at once with no movement of its own; what comes a few times a day (a menu, a
  dialog, a page) gets the short movements above; only what is rare (the introduction, a first space, a task done)
  may take longer. Something started from the keyboard never waits for an animation.
- **Feedback on the press.** A control shows it was pressed when the pointer goes down, not when it comes up; the
  result follows on release. Nothing grows from nothing: what comes in starts near its size and place (a rise of
  10, a scale no smaller than 0.95), and a menu or popover comes from the control that opened it.

Never: a movement that loops while nothing happens, one that delays what the person asked for, anything that
bounces more than once, or a second movement of the same thing before the first has ended. Leaving is quick
and plain: what goes away is simply gone, except the chrome, which glides shut.

## Words

- Sentence case. Plain words. A button says what it does ("Add item"), an empty state says what is missing in
  one muted line ("Nothing to buy yet.").
- While agent work started by a button runs, disable the button and say so on it ("Thinking…").
- What opens more, or works for a while, ends with an ellipsis (the character, `…`): "Rename…", "Export as PDF…",
  "Saving…". A button names its object ("Save key", not "Continue"), and two buttons side by side never both say "OK".
- An error says what to do next, not only what went wrong: "The key was refused. Paste a new one from
  openweathermap.org", not "Invalid key".
- Counts agree with their number: "1 run", "2 runs", never "1 runs" (`plural` in `lib/format.js`). Numbers are
  figures ("8 books", not "eight books") with a space before a unit ("12 km", "42 MB"), and a figure that is compared
  is never cut short.
- A question to the person is one short sentence with two to four answers of a few words each. Answers are pills;
  ones that need a line of explanation are rows, ones that are seen are tiles with a picture. The agent's own pick is
  outlined in the accent and says "Default"; a question that will answer itself says with what and in how long, with
  "Keep waiting" beside it.
- What the person sends while the agent works reads as a step of that work: "Steering" until the agent has
  read it, then "You steered", with their words after it.

## Image search on a Mac

Search images sits below New chat. Keep the matching line and source together beside the
thumbnail. The preview uses the text selection colour on the original image, with an explicit
step into the chat or space so a web page cannot cover the highlighted line.
