---
name: app-look
description: How to restyle the whole app when the person asks for a theme, a style, a mood or a look ("a cosy autumn theme", "make it look like a retro terminal", "like my notebook", "make it prettier"): which files draw which place, the order to work in, what to look at. Read it before any such request; a request for one value (the accent, the text size) does not need it.
---

# Restyling the app

A theme is a different app to look at, not the same app in other colours. Colours and a font changed in `theme.js`
alone leave every place built as before: the same boxes, rows, pills and bubbles, recoloured. The person sees that at
once and has to ask again. So a theme changes the values and the drawing, and is checked in every place.

## 1. Name the look before any code

`look()` at home, a conversation and a space first, and keep those pictures: the result is judged against them.
Then write down, in a few lines, what makes the look recognisable, and keep it for `DESIGN.md`:

- **Its devices.** What someone would point at: a retro terminal has a monospaced face, a block cursor, a prompt
  sign before a line, boxes drawn with rules or none, text in one phosphor colour, labels in capitals, nothing
  rounded. A cosy autumn has warm paper, softer and rounder shapes, a serif or a humanist face for titles, wood and
  leaf tones, generous room, quiet hand-made touches (a leaf glyph, a ruled line).
- **Its edges and rules.** Boxes, hairlines, dashed or double rules, no frame at all; corners square or round.
- **Its type.** Which family for what, the weight of headings, capitals or not, how figures are set.
- **Its words.** How it labels and numbers things, if the look has a voice ("> NEW CHAT", "Today's pages").
- **Its density.** Tight like a console or airy like a notebook.

## 2. Values first: `theme.js`

Change `dark` and `light` (both; a look that is only dark, such as a terminal, still gives light a fitting
version), `depth` (shadows: none for a flat look), `type`, `radius`, `space`, `dim`, `sans` and `mono`, and `shape` (how the
parts of a space are drawn: `card` "fill", "outline" or "none", `label` "caps", `numbers` "mono", `row`, `bar`,
`track`). Many devices are a value here; set every one that applies before touching a component.

A colour or a family the look needs and the theme lacks gets a name here (`dark.ruleInk`, a second family beside
`sans`), and the components read it: `checks.json` refuses one written in a component, so that the next change of
look finds it. Add to the theme freely; the rules never say which values a look may have.

## 3. Then the places, in this order

Each place is one file. Change how it is built where the look asks for it: structure, edges, what a row shows, a
prefix or a glyph, capitals, a rule instead of a box. Never a colour or size literal: everything still comes from
`tone(cx)`, `depth(cx)`, `type`, `radius`, `space`, `shape`.

| Place | File | What usually carries the look |
| --- | --- | --- |
| Blocks every view uses | `ui.js` | `navRow`, `pill`, `button`, `iconButton`, `menu`/`menuItem`, `dialog`, `page` (the title), `group`/`row`/`rule` |
| What spaces are built from | `parts.js` | `card`, `heading`, `kpis`/`stat`, `table`, `item`, `action`, `segmented`, `chip`, `bars`/`meter` |
| The sidebar and the sheet | `sidebar.js`, `main.js` | `side` (the sidebar), `spaceRows` (its rows and `guides`) in `sidebar.js`; the sheet's frame in `render` of `main.js`; the phone's in `phone.js`, whose bar of tabs is iOS's own Liquid Glass by default: set `shape.dock = "drawn"` in the look for a bar in its style (`dock` in `phone.js`) |
| Home | `home.js` | the opening line, its mark, the suggestions under the field |
| The prompt field | `composer.js` | the field's box, the send button, the model menu's trigger |
| A conversation | `chat.js`, `answer.js` | `said` (the person's bubble), `work`/`step` (the folded work), `prose` (the answer), code blocks |
| The notch | `notch.js` | its closed label and its open panel |

Start with `ui.js` and `parts.js`: every view and every space built later reads them, so the look carries over by
itself. Then the chrome and the conversation, where the person spends their time. Every place in the table gets at
least one device of the look; a place left as it was shows the old app through the new one.

Keep each change small and in place: change the lines that draw, do not rewrite or reorder whole files. The app
gets updates of its own, merged into these same files; a few changed lines merge, a rewritten file does not.

## 4. Look at every place

`publish` after each file or two (small publishes, each undoable). Then `look()` at home, a conversation with an
answer in it, and a space (`look({ space })` for a real one), and put each beside its picture from before. If the two
differ only in colour and font (the same boxes, pills, bubbles and rows in the same places), it is a recolour, not a
theme. If someone who knows the look would not recognise it with the name covered, it is not done: change more,
publish, look again, three rounds at most. Check that text is still readable in both light and dark, and that nothing is cut off.

## 5. Write it down

`DESIGN.md`: replace "In this copy" (or add it) with the look's name and each device, where it is used, so the
spaces built later follow it. Then tell the person in two sentences what changed, and that Undo takes it back.

## When it is not a theme

"Make the accent pink", "bigger text", "rounder", "use Georgia": one value, in `theme.js` alone (both light and
dark), and `DESIGN.md` if it changes the design. "Make Diet pink" is that space's own `theme`. None of these need
this skill.
