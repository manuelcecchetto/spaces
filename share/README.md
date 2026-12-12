# Web share: a published space as a page anyone can open (2026-12-10)

**Live shares** (the same day, later) build on this: a space shared from its menu (Share…) as a live link that
anyone can open and use, in four modes (Watch, Collect, Review, Co-edit), through the person's own share relay.
That is `relay/` (the Worker and the visitor's page, [relay/README.md](relay/README.md)), `seed/brain/shares.mjs`
(the Mac's side) and `seed/share.js` (the dialog). Notifications for a phone that is away go through the one push
gateway Spaces runs, `push/` at the repository's root ([push/README.md](../push/README.md)).

## First open on Fast 4G

**A new visitor could read the shared grocery list in 1.21 s instead of 8.64 s.** All five first visits showed
both sections and the actual items in under 1.27 s. This is a read-only preview; editing still needs the full
renderer. Its median first frame was 137 ms earlier, but the slowest first frame was 34 ms later. On repeat visits
the median was 27 ms later. Five pairs on a busy machine do not establish a small speedup or a general guarantee.

| Live share, time from tap (ms) | First median | First worst | Repeat median | Repeat worst |
| --- | ---: | ---: | ---: | ---: |
| [Before](bench/results/phone-before.json) · readable and full frame | 8,639 | 8,661 | 708 | 765 |
| [After](bench/results/phone-after.json) · readable | **1,207** | **1,263** | 735 | 771 |
| After · full frame | 8,502 | 8,695 | 735 | 771 |

**How measured (2026-12-11).** [Local relay and benchmark](bench/README.md), HTTP/2 over TLS, Chrome
158.0.8127.108 headless, 390×844 touch viewport at ×1, iPhone user agent, 165 ms latency, 8.1 Mbit/s down,
CPU ×1. Same Groceries example, eight invented items, 11 scripts and 70,296-byte sealed snapshot. Five fresh
profiles per build, each reopened in another browser process with its cache intact, no discarded trials. Final
run order: candidate `78ac081`, then original `30d19ee`, both with the `8276e11` harness. Readable means a visible
preview checked for headings and names after two animation frames or the full frame if earlier. The original
`spacesTimes.drawn` marker still measures the full frame. In a separate check, pressing the first checkbox after
handoff moved Oat milk into the basket locally in Watch mode; a wrong key showed no list or canvas. A single
additional CPU ×4 check showed the preview at 1,254 ms and the full frame at 9,782 ms. These are not measurements
on physical phones, in Safari, or against a production relay or a waking Durable Object.

**What changed.** The page decrypts the snapshot, connects and fetches files while the renderer downloads. A
small QuickJS worker runs the shared view once in isolation. The browser paints its text and boxes, not arbitrary
HTML or a dump of the shared data. The renderer takes over without replaying the entrance animation. A quick
cached start skips the worker. Packing the same three Inter files together (313,447 bytes Brotli) makes room for
the second interpreter (199,016 bytes Brotli) and worker. The full renderer still costs 7,013,111 bytes Brotli;
median total transfer went from 7,525 to 7,513 KiB cold and 73 to 72 KiB warm. Locally the HTML was `no-store`;
the versioned WASM and font responses were Brotli, immutable for a year. No keys or unsealed values went to the
relay.

**Limits.** This preview is one reading of the snapshot plus changes received by then. It can be out of date until
handoff. It approximates layout and omits images, most glyphs and custom drawing. Unsupported views, workers that
fail or time out, and large or complicated shares may still need the full renderer to show meaningful content.
Spaces with a web page of their own go straight to their sandboxed frame. The static export below is unchanged.

## Static export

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
