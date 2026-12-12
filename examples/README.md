# Example spaces

Six spaces for the launch, for productivity and daily life, written the way `seed/skills/space-design/SKILL.md`
and `seed/DESIGN.md` ask: every field has a default, every colour and size comes from the theme, they fit a phone
386 points wide, and they start empty, with no sample data.

| Space | What it is for | Keys it owns |
| --- | --- | --- |
| [Groceries](groceries/main.js) | What to buy, ticked off in the shop; "eggs, bread" adds two | `groceries/items` |
| [Habits](habits/main.js) | A few things to do every day: today's ticks, the last seven days, the streak | `habits/list`, `habits/done` |
| [Reading](reading/main.js) | Books being read, to read and read; "Title by Author" is split | `reading/books`, `reading/view` (local) |
| [Meals](meals/main.js) | Meals of a day in a few words, estimated by the agent, against daily goals set in Settings | `meals/log`, `meals/settings` |
| [Week](week/main.js) | Seven days, Monday first, each with its plans; arrows move a week | `week/plans` |
| [Board](board/main.js) | A project's tasks in To do, Doing and Done, moved with one press | `board/tasks` |
| [Minigolf](minigolf/main.js) | Six holes of mini golf, turn by turn, between this Mac, paired devices and anyone with its link: each a ball of their own | `minigolf/game` |

Minigolf is a game shared as a link: its `share.json` starts Share… on Co-edit, so every visitor is a player
(`seed/lib/players.js`). It needs `assets/minigolf/` (its folder's `assets/`, copied to `<home>/app/assets/minigolf/`).

Each `main.js` opens with a comment naming every key it owns and its shape.

## Using one

Nothing ships them yet: the app has no bundled or starter spaces (`seed/spaces/` holds only a README, and a new home
starts empty on purpose). A space here is a folder that goes, as it is, to `<home>/app/spaces/<id>/` and is
published there, the way the app's own agent adds a space. Their imports (`../../lib/brain.js`, `../../parts.js`)
are written for that place, not for this folder.

To try them in a scratch window (never a person's home), with the spaces-dev skill's `scratch.sh`: start and stop a
new home once, copy the folders into its `app/spaces/`, publish them with `publish` from `brain/src/app.ts`
(`SPACES_HOME` and `SPACES_HOST_EXE` set), start the window again and `app.look` with `{"space":"<id>"}`.

## Checked (2026-12-11)

- Published together on a fresh scratch home from `main`: the publish gate rendered each with no props and no data.
- `spaces check-views` on the home: `"error":null` for all seven views (six spaces and Meals' settings).
- Real input on each (click, type, Enter, ticks, moves): the records it wrote were read back with `data.get`.
  Meals' two records were added with `data.add`, since its row hands the words to the agent.
- [screenshots/](screenshots/): each one empty and with entries, at 1000 points, and all six at 386 points.
- The privacy scan (the owner's names and projects, home paths, emails, private and Tailscale addresses, and
  the words token, secret, api key and password) finds nothing in `examples/`; the same scan matches a planted
  email, so an empty answer is real.
