# Share relay: the link server for live shares

A space shared from Spaces (its menu › Share…) is a link like `https://share.usespaces.app/s/<room>#<secret>`. This
folder is the server behind it: one small Cloudflare Worker, every link a room inside it. Spaces runs one for
everyone at share.usespaces.app; anyone may run their own instead and point Spaces at it (below).

What it does:

- **Serves the page** a visitor opens: the app's renderer (WebAssembly), its fonts and icons, the visitor's avatars.
- **Keeps each room** (a Durable Object): the space as it was shared and the newest value of each of its data, so a
  visitor sees the space while the owner's Mac sleeps.
- **Passes changes along**, live, between the owner's Mac and everyone on the page, and enforces the mode: Watch takes
  no changes, Collect sends a visitor's answers to the Mac only, Review and Co-edit share them with everyone.

What it cannot do: **read anything in those live rooms**. The key is the part of the link after `#`, which browsers never send to a
server. The Mac seals everything with it before it leaves, and visitors' pages open it in their browser. The relay
holds bytes, room ids and opaque names. The Mac still checks every change a visitor makes against the share's mode
before it keeps it.

Who owns a link: the Mac that made it, by a key of the link's own (made with it, kept in `shares/list`; the relay
keeps only its SHA-256). Nobody else's key can change, overwrite or take back a room, and a room taken back stays
gone. On the open relay anyone may make links, at most 30 an hour from one address, a room holds at most 256 MB,
and a room whose owner has not connected for 60 days is emptied.

## While a link opens

The page starts the full renderer straight away. It opens the encrypted snapshot and connects to the room without
waiting for that download. For script-based spaces, a small interpreter can show a read-only preview while the full
one loads. The same space code runs in a disposable QuickJS WASM worker, **not** as browser JavaScript. It gets
snapshot values, not the key, web storage, network access or a write bridge. Only text and a limited set of box
styles cross back. Errors and unsupported layouts skip the preview. Only the full renderer handles edits. Spaces
with their own web page still run inside the sandboxed frame and no longer wait for the renderer.

Run `npm ci` in this directory before building. `build.sh` bundles the worker with esbuild, copies the interpreter
license and compresses both WASM files and the three Inter faces. The font pack stores each unchanged TTF preceded
by its little-endian 32-bit byte count, in Regular, Medium, SemiBold order. `FONTS` and `ICONS` can point at those
TTFs and the SVGs from `gpui-kit-assets`. See [first-open results](../README.md#first-open-on-fast-4g).

## The one Spaces runs

```sh
./build.sh && npx wrangler deploy --env usespaces   # open (OPEN=1), on share.usespaces.app
```

## Your own (about five minutes)

A private relay makes links only for who has its owner token.

You need Node 20 or newer and a Cloudflare account.

```sh
cd share/relay
npm install
TOOLCHAIN=<rustup home with wasm32> ../build.sh   # the renderer, once (about a minute); see ../README.md
./build.sh                                         # public/: the page, renderer, fonts, icons, avatars
npx wrangler login
npx wrangler deploy                                # prints https://spaces-share.<you>.workers.dev
openssl rand -base64 32 | npx wrangler secret put OWNER_TOKEN
```

Then in Spaces, Settings › Spaces › Keys:

| Key | Value |
| --- | --- |
| `share_relay` | the address `wrangler deploy` printed |
| `share_token` | the same token you gave `OWNER_TOKEN` |

Share… in a space's menu now makes links there. Without `share_relay` links go through share.usespaces.app. Links
made before keep their own relay.

To try it on your own computer first: put `OWNER_TOKEN=<anything>` in `.dev.vars`, run `npx wrangler dev`, and set
`share_relay` to `http://127.0.0.1:8787`.

## Costs and limits

Cloudflare's free plan covers a person's shares: 100,000 requests a day, Durable Objects with SQLite storage, and
static files. A visitor's first visit downloads about 7.5 MB (the renderer, brotli-compressed), then their browser
keeps it and the compiled renderer for a year: a second link on Fast 4G opens in about 0.6 s ([../bench/](../bench/README.md)).
A room holds at most 1 MB per piece and splits a bigger snapshot into pieces.

## Taking a link back

Share… › Take back empties the room at the relay: the snapshot, the data and the visitors' pending changes go. The
link then shows "This link was taken back by its owner". Pause keeps the room but refuses visitors until resumed, including holding queued answers for the owner.
Expiry stops new visitors and writes. The owner can still authenticate on a `?drain=1` socket to take earlier
writes. Revocation deletes them. A mode change discards the old snapshot, files and topics before uploading the
replacement. If that upload fails, refresh the link before using it. Collect never accepts an owner topic.

## Files

- `src/index.js`: the Worker and the `Room` Durable Object (rooms, modes, the owner's token).
- `web/`: the visitor's page (`client.js`: names and avatars, cursors, comments and votes; `crypto.js`: the key from
  the link; `preview-worker.js`: the one-off read of the space; `preview.js`: the temporary sheet).
- `build.sh`: fills `public/` from `web/`, the renderer in `../web/dist`, and the app's fonts, icons and avatars.
- `test/relay.test.mjs`: what a stranger with a link can and cannot do, against the Worker run locally (`npm install && npm test`).
- `SECURITY-REVIEW.md`: every way a link was tried for more than it gives (2026-12-11), what was fixed and what is open.


## Optional: Explore v1, a public catalogue of source releases

**Off by default. Not a room.** Enabling it with `EXPLORE=1` means everyone can read and mirror every
publication, including older versions. No keys in links, encryption, delete, expiry or revocation. Live rooms are
not indexed. Run `npx wrangler dev --var EXPLORE:1` with an `OWNER_TOKEN` in `.dev.vars` for a local trial,
set `explore_relay` to the origin and `explore_token` to that owner token (independent of guest links), and open Explore in Spaces. As for creating rooms, POST needs the bearer `OWNER_TOKEN`
unless `OPEN=1` (30 anonymous posts/hour/address). Use a separate relay for tests. An open public service
would need moderation, takedown policy, storage budgets and abuse controls first.

This is an HTTP protocol; there is no required server or account provider. The reference checks shared by
Node and Workers are in `../../seed/brain/explore/wire.mjs`.

- `GET /explore/v1` → `{cards, before}` in newest-first **relay receipt order**, most recent per `(author, space)`,
  12 at a time. Append `?before=<cursor>` while non-null. `?versions=all` (then `&before=…`) includes old releases.
- `GET /explore/v1/<version>` → the exact UTF-8 bytes of `source`, immutable. `source` is compact JS `JSON.stringify`
  of `[[path, text], …]`, unique ascending ASCII paths, 1–32 scripts including `main.js`, at most 256 KiB. Only
  `<slug>.js` and `pages/<slug>.js`, not `update.js`. A slug is `[a-z0-9][a-z0-9-]{0,62}`.
- `POST /explore/v1` with JSON `{card, source}` (source **string**, 512 KiB packet limit) → `{version}`. A card is
  `{author, space, name, version, picture, signature}`. `author` = standard base64 of a raw 32-byte Ed25519 public key,
  `space` = slug, `name` = public label (100 UTF-8 bytes max), `version` = lowercase hex SHA-256 of `source`,
  `picture` = standard base64 of a 560×280 RGBA PNG (128 KiB encoded max, no ancillary chunks). `signature` =
  standard base64 Ed25519 signature of UTF-8 `JSON.stringify(["/explore/v1", author, space, name, version, picture])`.
  First valid card for a given `(author, space, version)` wins. Replaying a post does not bump the listing.

To mirror: enumerate all versions, fetch each referenced hash, verify both signature and bytes, and replay
unchanged packets oldest first. No private key needed. The relay can omit or reorder releases, and a picture is
only its author's assertion. Neither a hash nor a signature means the code is safe. Treat it as source to read,
not code to execute when listing. A client must get informed trust before running it, including for checks.
