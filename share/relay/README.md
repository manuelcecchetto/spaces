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

What it cannot do: **read anything**. The key is the part of the link after `#`, which browsers never send to a
server. The Mac seals everything with it before it leaves, and visitors' pages open it in their browser. The relay
holds bytes, room ids and opaque names. The Mac still checks every change a visitor makes against the share's mode
before it keeps it.

Who owns a link: the Mac that made it, by a key of the link's own (made with it, kept in `shares/list`; the relay
keeps only its SHA-256). Nobody else's key can change, overwrite or take back a room, and a room taken back stays
gone. On the open relay anyone may make links, at most 30 an hour from one address, a room holds at most 256 MB,
and a room whose owner has not connected for 60 days is emptied.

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
static files. A visitor's first visit downloads about 10 MB (the renderer, compressed), then their browser keeps it.
A room holds at most 1 MB per piece and splits a bigger snapshot into pieces.

## Taking a link back

Share… › Take back empties the room at the relay: the snapshot, the data and the visitors' pending changes go. The
link then shows "This link was taken back by its owner". Pause keeps the room but refuses visitors until resumed.

## Files

- `src/index.js`: the Worker and the `Room` Durable Object (rooms, modes, the owner's token).
- `web/`: the visitor's page (`client.js`: names and avatars, cursors, comments and votes; `crypto.js`: the key from
  the link).
- `build.sh`: fills `public/` from `web/`, the renderer in `../web/dist`, and the app's fonts, icons and avatars.
- `test/relay.test.mjs`: what a stranger with a link can and cannot do, against the Worker run locally (`npm install && npm test`).
- `SECURITY-REVIEW.md`: every way a link was tried for more than it gives (2026-12-11), what was fixed and what is open.
