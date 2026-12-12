# Seamless switch: one window, every Spaces it knows

**Historical design, superseded 2026-12-12.** A personal desktop no longer changes homes. Open an invited
space by its local reference. Device pairing remains separate; clients without a personal home can select a host.
See [current architecture](architecture-status.md). The following describes the November 28 implementation.

## What the person gets

- A window shows this computer's own Spaces or any computer it was paired with, and swaps between them in place:
  the window stays open, the other side loads behind it and takes its place once it has drawn, as a publish does.
  No second app, no "Switching to…" screen, no quit.
- A device holds several pairings: a Mac, a PC, a Linux machine and an iPhone alike. A new link or code adds a
  computer; one from a computer already known replaces its pairing.
- Each side remembers where the person was (its open space, page and conversation), so coming back lands there.
- This computer's own Spaces keeps running while the window shows another: updaters, agents, its phone.
- Every paired computer stays connected in the background and keeps its copy of that app up to date, so a switch
  does not wait for the network.

## Before

Which Spaces a window shows was decided once, at start: `kernel::home()` picked the home, `crate::remote()` was a
`OnceLock`, and the brain, the bus, the host modules, `localStorage` and the picture cache were one per process. A
switch (`switch_to`) asked the own brain to stay (`brain.stay`), started a second app on the other home and quit.
Coming back took the staying brain up over its socket, which only Unix has, so Windows could not come back. A
desktop kept one pairing (`<own> Client/pairing.json`), a phone one (`<home>/pairing.json`).

## The model: sides

A **side** is one Spaces the window can show (`src/sides.rs`):

| Field | Own side ("here", desktop only) | A paired computer |
| --- | --- | --- |
| `id` | `here` | the folder's name, e.g. `Spaces Client`, `Spaces Client 2` |
| `home` | `own_home()` | desktop: `<own> Client`, then `<own> Client 2`, …; phone: `<home>`, then `<home> 2`, … |
| brain | a Node child (`Brain::own`), started at launch when this home was used or is shown, else when first shown | the sealed link (`Brain::paired`), started at launch |
| live | `ready.live` (or `SPACES_DEV_APP`) | `<home>/live`, mirrored |

The first paired folder is where a pairing has always been, so nothing is migrated and the Windows installer's
`pairing.link` still lands where it is read. A never-paired phone has its one side waiting for a pairing, as before.

Everything a copy of the app reaches is the side's own, through the **policy** its views are made with
(`gpui_shell::policy::Policy`, one per side, set as the default only while that side is loaded or mounted):

- the `brain` module (that side's `Brain`), the `host` module (that side's `away()`, `connection()`), the `bus`
  module (that side's bus), `native`;
- `localStorage` (`<side home>/data/store.json`) and `sessionStorage` (in memory, for as long as the app runs:
  `main.js` restores the open space, page and conversation from it, which is how a side comes back where it was);
- its files: an asset path is prefixed with `@<side id>/` by the runtime (`Policy::with_asset_prefix`, gpui-shell
  PATCH.md), `Assets` in `kernel.rs` strips it and reads that side's `live/` and `uploads/`. The prefix also keeps
  GPUI's picture cache apart, which is keyed by path.

So a copy of one computer's app can never read or write another's data, even while both are loaded.

## The swap

`Kernel::show_side(i)`:

1. The side has a copy of its app (`live/main.js`): it is loaded hidden behind what is shown (`mount`, as after a
   publish) and takes the window when it says `host.ready("window")`, or after ten seconds. `take_over` then makes it
   the side shown.
2. It has none yet (first connection, or unreachable): the window shows that side's wait at once, with a way back to
   the side before on a desktop.

What belongs to the window and not to a copy follows the side shown, at the swap (`Kernel::shown_changed`): the
theme's palettes and the backdrop (a hidden side's `host.theme`/backdrop calls are kept, not applied), the light or
dark choice, where script errors are reported, `host.active` (a side not shown is told the person is not looking),
the menus, `crate::remote()`, and the file `<own home>/side` naming the side to open with next time.

A publish on a side that is not shown mounts nothing; the next switch loads what is there then.

## Pairings

- `connect(pairing)`: a pairing of a computer already known (same name, else an address in common) replaces that
  side's; any other gets the next free folder. Its link starts at once and the window swaps to it. No restart.
- `forget(side)`: its pairing files go (a numbered folder goes whole), its link ends, and the window shows another
  side if that one was shown.
- A phone scans a code from its welcome or from Settings › Devices (`host.scanPairing()`).

## What scripts see (`host`)

```ts
spaces(): { showing: string; list: { id: string; name: string; kind: "here" | "there"; connected: boolean; paired: boolean }[] }
show(id: string): void        // swap to that side
forget(id: string): void      // drop that pairing
scanPairing(): void           // a phone: scan a new computer's code
```

Kept for copies of the app from an older Spaces (a paired computer not updated yet runs its own `main.js` here):
`sides()`, `switchTo("here" | "there")` ("there" is the first paired side, or the one shown), `connection()`,
`disconnect()` (the side shown), `connect(link)`, `connectFromClipboard()`. A newer `main.js` in an older window
asks `typeof host.spaces === "function"` and falls back to `sides()`.

## Not in this change

- A notification of a side not shown opens that side first (`post_to`), but notifications on Windows and Linux
  stay the own side's.
- The agent's `look()` of the whole window pictures whatever side is shown; a stage (`look({ space })`) is the own
  side's copy, drawn with the native tokens of the side shown.
- A publish while the own side is not shown reports no window load (the publish waits its five seconds).
- Zoom is a side's own `local` value and is set by the incoming copy before the swap.
