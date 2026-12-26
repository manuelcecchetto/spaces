---
name: space-design
description: How to build a space that reads well, works with real data on a Mac and a phone, and that the person can reshape by asking. Read it before you build a new space, restyle one, or when the person says a space is hard to read or use.
---

# Building a space

This is not a style. It says nothing about how a space should look: no layout, no palette, no kind of chart is
the right one. Those come from what the space is for and from the person. What it does say is what every space
needs whatever it looks like: that it can be read, that it works with the data people really have, on a Mac and
on a phone, and that the person can change any of it by saying so.

## 1. Decide what it is for, then its shape

Before any code, answer in a line each:

- **What does the person come here for?** The thing they check or do most. It is what they see first, and the
  rest is arranged around it.
- **What do they do, and how often?** What they do daily is one press or one short line, in reach without
  scrolling. What is rare is a step away.
- **So what shape is it?** Derive it from those two answers, not from another space or the example. A reading
  list may be its books, a training log a timeline, a budget a dashboard, a habit one thing to tick, a recipe a
  page to cook from. Many figures that matter equally make a dashboard; one thing that matters makes a page
  about that thing. Do not reach for a strip of figures, two columns or a chart because spaces usually have them.

If the person has said how they like things (their `DESIGN.md`, "In this copy", or the conversation), that
decides over your own taste. If they have not, make your best judgement for this space; do not ask about looks
before building, and do not dress it in a style of your own invention. Leave the look the app's (`theme.js`)
unless the person asks for another.

What holds for any shape:

- Hierarchy is visible: what the person came for is plainly the first thing to read, by place and by size.
- Nothing is there for decoration's sake or to fill room. A card, a chart or a figure that nobody would miss is
  left out; a space with one thing in it is fine.
- Do not repeat the sidebar inside a space as tabs to its siblings; link to another space where it helps
  (`go({ space })`). An overview the person asked for has a card per space whose heading opens it.
- What moves the whole page (the day shown) and the one main action go in the page's `actions`, beside the title.
- Do not put a chat, an "Ask AI" box or a help button in the space: the notch is the way to the agent. Keep the
  top middle free for it.
- No subtitle that describes the space, no sentence that explains the interface, no disclaimer.

## 2. Let the person shape it

The space is theirs. Build it so that "make it warmer", "bigger numbers", "show it as a list", "less boxes" is a
small change, not a rewrite:

- Take every colour, size, font, corner and distance from `theme.js` (`tone(cx)`, `type`, `space`, `radius`,
  `dim`, and `shape` for how the parts draw cards, figures, labels, rows and bars). A colour or a family
  written in the space's view is refused at publish (`checks.json`); a space's own go in its `theme` export. Then a change to the theme, the
  app's or the space's own `theme` export, restyles the space with no change to its code.
- When the person says how they want things to look, change the look where it belongs: the space's `theme`
  export for one space (the spaces within it follow), `theme.js` for the whole app. Name only what differs.
  Write what they said in `DESIGN.md` under "In this copy" so the next space keeps it.
- When they say how they want it arranged, rearrange it: the shape is theirs as much as the colours.
- A number or a choice they may want different (a goal, units, which days) is a setting, not a constant.

## 3. A list that grows is worked in

When a list will grow past a screen, the person works in it, so give it what a good app would. A list that stays short needs none of this.

- **Narrow it.** In one row at the top of the list's card: a `segmented` for two to five views that are all worth seeing (7 days · 30 days · All; Open · Done; Mine · Everyone's), a `picker` (a dropdown) for one of many (a category, a person, a project, an account, a tag, with "All …" first), and a `searchField` when the things have names or notes. Add a `dateField` or a period when time matters. Every control is picked, never typed, except the search.
- **Sort it.** A list of things with figures is a `table(cols, rows, cx, { sort, onSort })`: a press on a column's label sorts by it and a second turns the order. Start in the order the person looks first (newest, largest, due soonest). The space sorts the rows; the table draws the arrow.
- **Say how much is shown.** "42 of 310" at the right of the list's heading, and when the filters leave nothing, `empty` with "Nothing matches" and one action that clears them. Never a blank card.
- **Let the figures follow.** Figures about the list count what the filters leave, so what the person narrowed to is what they read. Compare against the same filter in the period before.
- **Keep the choice, in this window.** What the person filtered, sorted and picked (a period, a tab) is kept under `<space>/view` with `local.set` on every change and `local.follow` in `init`, from `lib/brain.js`, so the space opens as they left it and another window on the same brain (their phone, a teammate) choosing differently does not move it. What everyone should see the same stays in `data`. A publish rebuilds every field a view holds (`this.*`), and the agent usually publishes the very space the person is filtering: a choice not kept this way snaps back while they look. What should outlive a publish but not the next launch (a selection, an unfolded row, an undo list) is `kept(key, defaults)` and `kept.save` from `lib/brain.js` (`prompts/app.md`, "What a publish keeps").
- **Group and count.** When a list has a natural grouping (by day, by status, by project), a quiet label row in the table between the groups, with the group's count or sum at its right.
- **Act on several.** When the person will act on many rows at once (mark paid, archive, move), a `check` as the first column and, while some are ticked, a row of actions over the table with how many are chosen. What acts on one row shows under the pointer at its end.
- **Open it.** Every row that has more to it opens its page (`opens`). A page is where its history, notes and related rows are.
- **Count once, not at every render.** A space over hundreds of records (runs, pull requests, probes, finished tasks) works out what it shows (the filtered and sorted list, its counts, a bucket per day or month) in a `derive()` that keeps its result until the list itself (`===`) or a filter changes, and counts buckets in one pass over the records, not one `filter` per bucket. A render that filters thousands of records a few dozen times takes over 100 ms and the window logs it by name ("a script render of <Class> took N ms" in `app_errors`); keep each render under 16 ms.
- **Reach for more when the parts stop.** "gpui-component" has a searchable `Select`, `Tabs` for a few views of the same thing, `DataTable` for many columns or thousands of rows (resizable, virtual), and charts (line, area, pie) for trends with many points. Use them through the theme's colours.

Do not build controls that do nothing: every filter narrows, every sort sorts, every row opens what it says. Two or three controls that work beat six that half work.

## 4. Give depth a page

A space is the overview. What has more to it than one row can say (a payment, a day of a trip, a recipe, a project, a person) has a page of its own, `spaces/<id>/pages/<page>.js`, and its row opens it: `opens: { page, id, title }`. The page is where what is kept out of rows goes: the notes, the photos, how an estimate was made, the history of that one thing. `example-page.js` is the page a payment of the example opens.

- A page is laid out for its one thing, like a space, with the record's own name as its title. It is not a dialog of fields.
- The act on that thing is on its page in one press.
- One or two steps deep. A page links on only to what is a thing of its own, never to a page that merely shows more of the same.
- The window draws the trail and the way back at the top. No back button, no breadcrumb, no "Close" on the page.
- Rows that open a page end with a chevron (`item` with `opens` does it) or are a `table` row with `opens`; rows pressed to do something else take `onClick`.

## 5. Make the daily act effortless

The person should never type what can be picked, and never be asked for what you can work out.

| They need to give | Use | Never |
| --- | --- | --- |
| A date | `dateField(id, state, cx)` (make the state with `dateState()` in `init`); `‹ ›` buttons beside it to step a day | A text field with "YYYY-MM-DD" |
| A photo or a file | An `action` or a `dropzone` that calls `files.pick()`, and the drop on the window that already works | A field for a path |
| One of a few | `segmented(...)` | Typing the choice |
| One of many | `picker(...)`, a dropdown; a `Select` from "gpui-component" when it needs a search | A long row of buttons |
| A number | `stepper(...)`, started at the last value | An empty text field |
| Yes or no | `check(...)`, or `toggle(...)` | "Type yes" |
| The next thing in a list | `addRow(state, cx)` as the list's last row, sent with Enter or its button | A form above the list with a field and an Add button |

- Start every field at the likely answer: today, the last value used, the usual amount.
- Prefer one line the agent turns into a record ("lunch at Pho 88, 31 euros" → a payment) over a form the person fills in. That is `agent.here(space, prompt, { shown: words })` on Enter: `prompt` holds your instructions, `shown` only what they typed, and the result arrives through `data.follow`.
- A placeholder is an example in the person's own words ("Add a payment: lunch, 12 euros"). It never says how to use the field ("press Enter", "e.g.", "optional").
- An `action` that needs the agent says what it does ("From a receipt"), not that it is AI.
- Deleting does not ask; it can be undone, or asks in a `dialog` only when it cannot.
- An action answers at once: the row appears, the field empties, the number moves.

## 6. Let it move

A space that moves reads as alive and is easier to follow: the eye is taken to what changed. The parts do it when you name them, so name them.

- Give every card or block its name: `card(cx, "payments")`, `enter("id", cx)` on your own. They come in one after the other when the space opens.
- Give every mark of data an `id`: `kpis(cells, cx, { id })` and `stat({ id, value })` count up (pass the number, not `number(...)`: it groups the digits itself), `split`, `meter`, `ring` and `bars` with an `id` grow to their values and follow them when the data changes. Without an `id` they are drawn still.
- Rows (`item`, `table`) come in by themselves, also the one just added. `check` lands, `segmented` slides its thumb, everything pressed gives. Nothing to do.
- For what you draw yourself, use `motion.js`: `.map(enter("id", cx))` on a plain box for what comes into sight, `tween("id", value, cx)` for a number that should travel, `.transition(...)` / `.spring(...)` with the timings of `motion` for a size or a place in points. A control goes in a `div()` that enters.
- One movement per thing, short, and only when something happened. Nothing loops, pulses or drifts while the person is just looking, and nothing makes them wait: the content is usable while it comes in.

## 7. Make it readable

These hold in any look, including one the person chose:

- **Contrast.** Text stays readable on what is under it, in dark and in light: body text near `fg`, secondary
  text `muted`, only hints `faint`. Never text on a strong colour without checking it reads.
- **Size.** Body text at `type.body` or larger; nothing a person must read below `type.small`. A figure that
  matters is large enough to read from a step back.
- **Width.** Prose in a column of readable width, not the whole window. Tables can be wide.
- **Figures.** Group digits with `number()`, days with `dayName()` (`lib/format.js`); figures right-aligned in
  columns so they compare; a unit with a space before it ("12 km"). Never truncate a number someone compares.
- **Rows.** A row is a title and at most one short line; what is longer goes on the thing's page. The secondary
  line is cut short, never wrapped into a paragraph.
- **Colour that means something says what.** A colour that tells kinds apart is named by a `legend` or a word
  beside it; a state (good, bad, waiting) is not said by colour alone, for the colour-blind.
- **Words.** Headings of a word or two. A count agrees with its number (`plural(n, "book")`); what opens more or
  is under way ends with `…`. A placeholder is an example in the person's words, never instructions.
- **Empty.** While something holds nothing it shows `empty({ glyph, title, words, action })` in its place: what
  belongs there and the one thing to do. Never zeros, a chart of nothing, or a promise of what will appear. A
  trend needs at least three points.
- **Pictures.** `photo(src, cx, { ratio })`, which fills its shape and crops what is beyond it, so an upload needs
  no cropping; never a bare `image` with both a width and a height, which shows it whole with bars.
- **Phone.** The same space opens in a sheet 386 points wide. `page` and `columns` fold; words beside an icon take
  `flex_1().min_w_0()`; a row of your own wraps (`flex_wrap()`, the title `flex_1().min_w(160)`); nothing is
  wider than 340 points; a wide `table` scrolls sideways. Never a title beside fixed-width controls with
  `min_w_0()`: on a phone it shrinks to a letter a line.
- **Options.** What is set once (units, a budget) is the space's section of Settings (`settings.js`), not
  controls on the page.

The parts in `parts.js` (its opening comment lists them) and `ui.js` already do most of this; use them where they
fit and draw directly where they do not. `skills/space-design/example.js` shows how the parts are called (a
spending space, which is a dashboard because spending is one); copy calls from it, not its shape.

## 8. Try the worst real data

A space looks right with the first three records the agent imagined; it ships with what people really type. Before you call it done, think through each value it draws and give it the worst a real person would produce. Never nonsense ("aaaa…"); the longest real thing.

| Try | It breaks as |
| --- | --- |
| A long real name: "The Brief Wondrous Life of Oscar Wao", "Aleksandra Wiśniewska-Kowalczyk" | a row pushing its figure or its actions off the card, a title in a strip of letters on the phone |
| Exactly one record, and a count of 1 | "1 books", a chart of one bar, a trend from one point, a card mostly empty |
| None, and a filter that leaves none | a blank card, zeros, a chart of nothing |
| A field left out (no author, no photo, no time) | an orphan "·", "undefined", an empty line kept where it was |
| Very many (500 books, a year of runs) | a list that is all of them with no way to narrow it, figures that overflow their place |
| Large and odd figures: 12,400, 0.5, a pace of 4:59 | ungrouped digits, `NaN`, 13 decimals, figures that jump in width |
| The middle of a period: a Thursday with no runs yet this week, the 3rd of the month | "0 km −100%" against a whole week before; compare with the same days of the period before ("Mon–Thu last week"), or leave the badge out until the period has data |
| A value that cannot be worked out yet (a pace with no runs, an average of nothing) | a stray "–" or "·" as a figure; leave the tile out, or say what is missing in its small line |
| The phone, 386 wide | a heading row of controls that does not wrap |

Fix what breaks in the space itself: `truncate()` a secondary line and give the title `flex_1().min_w_0()`, leave a missing part out instead of drawing its separator, `number()` and `plural()` every figure, keep a figure whole (never truncate a number someone compares). With the person's data, `look` once more.

### Slow data loads by itself

Data that takes long (an updater's first run, a query, something the agent fills in) starts as `null` in `init`, and
the parts draw their own place for it: `table(cols, null, cx)`, `bars(null, cx)`, a `kpis` cell or `stat` with
`value: null`, `loading(cx, { height })` for a chart drawn directly. One key per thing that arrives on its own, so
each card fills in when its value does and the others are already usable. Empty (`[]`, 0) is an answer and gets the
empty state; late is not empty. The window already shows the ring while a space's first values come over a slow
connection, so a space never draws a spinner of its own.

## 9. Check it

After `publish`, `look`, and `look({ space, width: 386 })`. Fix and look again, three rounds at most, until:

1. What the person comes for is the first thing read, and the shape follows from what the space is for.
2. What they do daily is in sight and takes one press or one line.
3. Nothing is typed that could be picked; no path, no date format, no "optional" or "e.g.".
4. Every text reads: contrast, size, nothing cut off or overlapping, no paragraph in a row.
5. A list that grows can be narrowed and sorted and says how much is shown; a short one does not pretend to.
6. Empty, one record, a missing field and many records all hold (§8).
7. On the phone nothing runs off the right, no title breaks into letters, every control is in reach.
8. Colours, sizes and fonts come from the theme, so the person's "make it …" changes them.
9. Every card and mark of data has its `id`, so it comes in and its figures move.
10. A page passes these too: `look({ space, page, id })` once with a real record.

## Real data only

Never fill a space with example or sample data. The person uses it for real from the first day: it starts empty, with its empty state, and only what they enter, or what its updater fetches from their real sources, goes in. To see how a space looks with data, `look` at it after the person has added some, or draw the empty state well.

## The title

A space's title is drawn by the app, never by the space: `page(title, subtitle, cx)`, or `fillTitle(title, subtitle, cx)` for a space that fills the sheet. On a phone the title is one line centred between the menu button and Ask, cut with an ellipsis when it does not fit, so keep it to a few words: the space's or the record's name ("Release 2026-11-24", "API domain"), never a sentence, a status, a date range with notes, or a title row with controls of its own. What would make it longer goes in the first card.
