# How fast a share link opens on a phone

A benchmark of a live share link (`../relay/`) opened on a phone: the relay run locally with wrangler's dev engine
behind an HTTP/2 proxy (share.usespaces.app speaks HTTP/2), one room holding the open-source Groceries example
(`examples/groceries`) with eight invented items, sealed as Spaces seals a share. Headless Chrome, a 390×844 phone
viewport with touch and an iPhone's user agent, DevTools' **Fast 4G** (9 Mbit/s × 0.9 down, 165 ms per request). Time
is from navigation (the tap). The original metric, `spacesTimes.drawn`, is still the first full frame. `visible`
is the first frame with the list: the earlier read-only preview when present, otherwise the full frame. The page
marks the preview after two animation frames. Chrome checks the sheet is visible and contains both section headings
and several names; a loader or a title does not count. A missing full frame, a lingering preview, an early preview
without those contents or a script error fails the run. The two visits of each pair start separate Chrome processes,
first in a fresh profile and then with that same profile and link. See [the new measurements](../README.md#first-open-on-fast-4g).

From `share/`, with `build.sh` already run, the three static Inter TTFs in `$FONTS`, gpui-kit Lucide SVGs in
`$ICONS`, and Brotli on PATH:

    npm --prefix relay ci && ./relay/build.sh
    node bench/serve.mjs 8790                       # prints { link, spki, … }; stop this server after the runs
    # In a second terminal, still in share/. Quote the full local link including its #fragment.
    SPKI='<spki>' PORT=9490 node bench/bench.mjs '<link>' 5 bench/results/phone.json

`CPU=4` also slows the CPU four times. `WATERFALL=1` logs each request and `SHOT=<prefix>` saves the preview (if
present) and full frame; use a separate pilot for these. `ms` reports median and maximum by visit and milestone
in milliseconds. The older `median` object still means full frame; the byte counts include the rest of the visit
until 1.5 s later. Use the same harness on both versions. Never put a real share or its key into the results.

## Before and after (2026-12-11, 5 runs each, medians)

| | First visit | Sent | Second visit | Sent |
| --- | --- | --- | --- | --- |
| Before | 12.12 s | 10.8 MB | 1.59 s | 234 KB |
| After | **8.45 s** | 7.5 MB | **0.61 s** | 72 KB |
| Before, CPU ×4 | 12.67 s | 10.8 MB | 2.13 s | 235 KB |
| After, CPU ×4 | **9.01 s** | 7.5 MB | **1.25 s** | 72 KB |

Runs were within 60 ms of each other ([results/](results/)). What changed, by what it cost before:

1. **The renderer was asked for again on every link** (`/*.js` no-cache, fonts and icons revalidated, the wasm a day,
   then unpacked by a script and compiled from scratch). Now everything but the page sits under `/v/<build>/` and
   `/w/<build>.wasm`, kept a year (`immutable`), and the renderer comes as `application/wasm`, so Chrome compiles it
   while it downloads and keeps the compiled code. Second visit: 25 requests that each waited 165 ms are gone.
2. **The renderer was gzip (9.9 MB)**: now brotli 11 (6.9 MB) for a browser that takes it, gzip otherwise, made once
   by `build.sh`. First visit −3.5 s.
3. **The snapshot was sealed JSON (229 KB), fetched after the page's scripts**: sealed bytes do not compress on the
   way. The Mac now gzips it before sealing (70 KB) when the relay says it can open that (`/health` `packed`), and
   the relay writes it into the link's page with the room's state, so it costs no request; the renderer, fonts and
   icon list are started by the page before its scripts arrive.

## Why a first visit is not under a second

A first visit downloads the renderer: 6.9 MB at Fast 4G's 1 MB/s is 6.8 s before anything else. Under a second on
4G means a renderer under about 0.6 MB, a tenth of now (every component, syntect and the JIT runtime are in it).
That is a change to the renderer's build, not to the relay; see the share's README (`../README.md`, Size).

What the local relay leaves out: the real round trip to Cloudflare and a Durable Object waking (the page now waits
for the room before its first byte, in place of a request of its own after it).
