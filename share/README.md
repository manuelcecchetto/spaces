# Web share: a published space as a page anyone can open (2026-12-10)

**Live shares** (the same day, later) build on this: a space shared from its menu (Share…) as a live link that
anyone can open and use, in four modes (Watch, Collect, Review, Co-edit), through the person's own share relay.
That is `relay/` (the Worker and the visitor's page, [relay/README.md](relay/README.md)), `seed/brain/shares.mjs`
(the Mac's side) and `seed/share.js` (the dialog). Notifications for a phone that is away go through the one push
gateway Spaces runs, `push/` at the repository's root ([push/README.md](../push/README.md)).

What follows is the static export this started as. One command exports a space of the published app as a static,
read-only web page. The page draws the space with
the app's own renderer and script runtime compiled to WebAssembly, so it looks as the app draws it, with the data as
it was when it was exported. It is not part of any build, and nothing is deployed. It grew from the spike of
2026-12-08 (branch `web-share`; see `docs/notes/platforms.md`).

    TOOLCHAIN=<rustup home with wasm32> ./build.sh   # once: web/dist/spaces_web_bg.wasm, the same for every space
    python3 share.py football                           # out/football/: index.html, the renderer, share.json, files/
    node serve.mjs out 8477                         # http://127.0.0.1:8477/football/ (sends the .br files compressed)
    python3 compare.py football football                    # the app's picture beside the browser's, and how far apart

`share.py` reads the published scripts in `<home>/live`, the data from the running brain (read-only `watch`), and
the pictures under `assets/` and `uploads/` the scripts and data name. `share.py <space> --page match --id <id>
--title "…"` opens the link on a page.

## What works

- **Any space with one build.** The renderer no longer holds a space: it fetches `share.json` (the space's scripts
  and everything they import, the icons they name, its data) and its pictures and fonts at run time.
- **Three kinds of space, compared with the app's own `look` at 1000 points wide, ×1.4.** The share of pixels that
  differ (a colour channel more than 24/255 apart) is in the right column. What differs is text anti-aliasing: the
  browser rasterises glyphs a little differently. Layout, numbers, colours, logos, crests, charts and maps are the same.

  | Space | Kind | Pixels that differ |
  | --- | --- | --- |
  | Usage | charts, table, logos | 3.2% |
  | Groceries | list, cut-out pictures, store map | 2.4% |
  | Football | crests, tables, calendar | 4.5% |
  | Football › Away – Home | a sub-page, opened by a click in the browser | 2.1% |

  The side-by-side pictures are written to `shots/<name>-side.png` by `compare.py`. They are not committed because they
  hold the owner's data.
- **Pages.** A click on a link (`go`, `opens`) opens the space's page in the browser, with "‹ Football" above its title.
  Back returns to the space as it was left. A link out of the space does nothing.
- **Looks.** The space's own theme over those of the spaces it is within (Groceries and Football in Home's orange and
  amber), and dark or light as the visitor's browser is.
- **Times in the visitor's time zone.** In a browser QuickJS had no time zone and drew every time in UTC (11:30
  for a 12:30 kick-off). `vendor/quickjs-jit-sys/wasm-shim/shim.c` now asks the page for the offset.
- **Only that space's data.** The export takes the data keys the space's own scripts name. The spaces it is within are
  loaded for their look only, so Groceries' share holds `groceries/*` and not Home's meals or workouts. From the settings it
  keeps only the appearance and model names.

## Size and load time

The renderer is 53.5 MB as built and 26.5 MB after `wasm-opt -Oz` (binaryen 134, in `build.sh`, 30 s more). Sent
brotli-compressed it is 8.0 MB at level 9 (7.0 MB at level 11).

| Share | On disk | Sent (compressed) | Of which data | Of which pictures and fonts |
| --- | --- | --- | --- | --- |
| Usage | 36.6 MB | 9.5 MB | 97 KB (br) | 1.3 MB (fonts) |
| Football | 37.9 MB | 10.5 MB | 115 KB (br) | 2.4 MB |
| Groceries | 47.2 MB | 20.2 MB | 86 KB (br) | 11.8 MB (product cut-outs, uncompressed PNG) |

Time until the space is drawn, from navigation start, headless Chrome 1000×900, cache off. Three runs each, all
within 60 ms of one another. Throttled runs add 40 ms latency (`THROTTLE=<Mbit/s> node shot.mjs`).

| Share | Local server | 50 Mbit/s | 20 Mbit/s |
| --- | --- | --- | --- |
| Usage | 0.41–0.45 s | 2.0 s | 4.4 s |
| Football | 0.56–0.61 s | 2.8 s | 5.2 s |
| Groceries | 0.44–0.47 s | 3.7 s | 8.6 s |

Locally, about 0.2 s is compiling the wasm and 0.25 s is booting the runtime and drawing the first frame.
Elsewhere almost all of it is download: the renderer, plus Groceries' 10 MB of photos.

## What does not work, or was not tried

- **It is a snapshot** (the static export only; a live share is live). The data is what the brain held at export.
- **Read-only, without saying so** (the static export only; a live share keeps what visitors do, by its mode).
- **Pictures from the web** (`image("https://…")`) are not loaded in a browser yet. The three spaces tried use
  pictures their updaters saved to `uploads/`, which do come along.
- **Typing into a field.** Works in a live share (an errand typed in one browser reached the other and the Mac).
- **Other browsers.** Only Chrome with WebGPU was tried: not Safari, Firefox, the WebGL fallback or a phone.
- **Private data goes along.** A share holds everything the space shows. Share… lists what looks private (emails,
  keys, home paths, phone numbers) before a link is made; the static export does not.
- **Size.** 8 MB of renderer for any share is the floor without trimming it: every component, syntect and the
  JIT runtime are in. Groceries' photos would be about 2 MB as WebP.
- **Toolchain.** The build needs rustup's wasm32 std (Homebrew's Rust has none) and `RUSTC_BOOTSTRAP=1`, as the
  spike did.
