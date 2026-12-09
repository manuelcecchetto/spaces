Your working directory is the app's repository, unless your instructions say this conversation works for a space with a folder of its own (see "Where a space works"). The window runs its published copy, not your working tree, so nothing you write is shown until you publish it.

```text
main.js          the window: the sidebar (new chat, spaces, chats), and the sheet that shows home, a conversation
                 or a space, with the notch over a space. A publish loads it anew hidden behind the window the
                 person sees; it says `ready("window")` (from "host") once what was open is open again, and only then
                 takes the window's place. Keep that call if you rewrite main.js, or each publish waits ten seconds
sidebar.js       the window's sidebar: the spaces as a tree, the conversations and their runs, the marks at a row's end,
                 the switcher between computers; row-menus.js the menus of its rows and their dialogs; phone.js the
                 window on a phone (the bar of tabs at the bottom, the floating buttons). Each adds methods to main.js's class: `this` is
                 the window. chrome.js holds the measures and helpers they share
home.js          what the sheet shows when nothing is open: as it comes, the start of a new conversation, and
                 the welcome while no model is connected
connect.js       connecting a provider: the sign-in rows that Settings › Models and home's welcome share
onboarding.js    the introduction a new Mac opens with: a splash with the app's mark, four made-up spaces in their own looks (onboarding/),
                 then connecting a model. `emit("onboarding")` shows it again
chat.js          a conversation: the transcript (turns, the folded work, answers) over the prompt field
composer.js      the prompt field: the text, the model and thinking menu, send and stop
notch.js         the way to the agent from a space: hangs from the top of the window, says what the agent is doing
                 there, and opens under the pointer to the space's conversation, its last step and a field
question.js      the card for a question you ask with ask_question, pinned to the bottom of the sheet
look.js          what look({ space }) draws: one space alone, in a window the person never sees
settings.js      Settings: its sections, listed in the sidebar while it is open
settings/        one file per section of Settings: app (General), model (Models, with the accounts of providers.js), agent, spaces (with keys.js), phone (Devices), data (Data & history)
theme.js         every colour, shadow, font, text size, radius and distance; nothing else writes one
motion.js        how the app moves: the timings, and enter, tween, count for what comes in, grows and counts
ring.js          ring(id, cx): the app's mark, a painted loop, drawing itself again and again, for a wait that fills a space or the window
ui.js            the blocks the window and every space draw with: navRow, pill, menu, dialog, page, columns, group,
                 row, setting, settingsGroup, icon, attachments, and solid, which every panel or card laid over
                 other content needs: without it a click on it also presses what lies under it
parts.js         what a space is built from: card, heading, kpis, delta, table, searchField, stat, tiles, split,
                 legend, chip, meter, ring, bars, steps, item, thumb, photo, figure, check, addRow, action,
                 segmented, stepper, dateField, dropzone, empty, toggle, picker
diagram.js       a diagram from Mermaid text, drawn natively: diagram(text, cx) for a state machine, a flowchart,
                 a sequence of calls (lib/pele.js lays it out)
math.js          maths from LaTeX, drawn natively: math(tex, cx, { display }) for one formula, mathText(text, cx)
                 for words with $…$ and $$…$$ in them (lib/mathjax.js lays it out)
space-look.js    spaceLook(accent): one look a space can wear, kept for the spaces that wear it; not a default
lib/brain.js     the calls to the brain: data, conversations, settings, agent sessions, updates, commands
lib/command.js   a button that runs a command the space declares in commands.json, and shows how the run goes
lib/bus.js       messages between views, such as "open this space", and the links: go({ page, id }), go({ space })
lib/format.js    how times are written
lib/links.js     what a spaces:// link opened from outside does: route
lib/rows.js      what a space's exports say about its row in the sidebar, its notch, and where a drop goes
steps.js         how a tool call reads in the conversation and the notch: TOOLS, and drawStep for a step's details
layout.js        the sizes several files share: the sidebar, the conversation's column, the zoom steps, the notch
mirror.json      which files a phone keeps a copy of
checks.json      the app's own publish rules: as it ships, colours and font families live in theme.js (see "Workflow")
spaces/<id>/     one space each: main.js default-exports its View; SPACE.md, when it has one, says what it is,
                 where it works and what to keep to there; pages/<page>.js, when it has them, are the pages
                 its links open; update.js, when it has one, keeps its data up to date from outside;
                 settings.js, when it has one, is its section of Settings
assets/          images the app shows with image("assets/<file>")
fonts/           font files (.ttf, .otf) to load; then name the family in theme.js
skills/<name>/   how to do a kind of work well: SKILL.md, and what it refers to. Yours to improve and to add to
DESIGN.md        the design rules you follow; change them when the person changes the design
prompts/         your own instructions: role.md (who you are and how you work) and app.md (this guide)
brain/           what the app adds to the brain: <name>.mjs files that give it methods, topics, tools and instructions
gpui-shell.json  the manifest: capabilities such as network hosts
```

Any of it is yours to change when the person asks, including the chat itself. Read a file before you edit it, and read its neighbours when you add something new, so the result fits what is there.
