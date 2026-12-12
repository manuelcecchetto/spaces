# Push gateway: notifications for a phone that is away

When a paired iPhone is connected, its own app shows the notifications its Mac sends (`notifications/all`). When it
is not (the app closed, the phone on another network), only Apple can wake it, and only a server holding the iPhone
app's APNs key may ask Apple to. So this Worker is **one for everyone, run by Spaces**, unlike the share relay,
which every person deploys for themselves (`share/relay`).

It is built so that it does not matter who runs it:

- **It reads nothing.** The phone makes a 32-byte key and gives it to its Mac over their paired, encrypted link. The
  Mac seals each notification with it (AES-GCM) before it leaves. The gateway holds a handle, the phone's APNs token
  and a hash of the handle's sender key, and passes sealed bytes to Apple. The phone's notification extension
  opens them. Apple's own copy says only "Spaces · Something new".
- **A handle alone sends nothing.** Every send needs the handle's sender key, given once to the phone that
  registered, which passes it to its Mac.
- **At most 120 pushes an hour per phone.** A phone Apple says is gone is forgotten.

```
POST   /v1/register { token, sandbox? }              → { handle, send }   from the phone
POST   /v1/send     { handle, sealed, collapse? }    Bearer <send>        from its Mac
DELETE /v1/register { handle }                       Bearer <send>        forget the phone
GET    /health                                       → { ok, apns }
```

## The Mac's side

`seed/brain/push.mjs` follows the notifications. Those aimed at a phone that is registered and not connected go
through the gateway, sealed. Its keys are `push/phones` (each phone's handle, sender key and sealing key) and
Settings › Spaces › Keys `push_gateway`, to point at another gateway. A paired phone normally registers with
`push.register { token, sandbox, key }`. The Mac only reuses a handle for the same token **and** environment.
It can also take a handle the phone obtained itself (`{ handle, send, key }`).

## Deploy (Spaces only)

```sh
cd push
npm install
npx wrangler deploy
npx wrangler secret put APNS_KEY              # the AuthKey_XXXX.p8 file's text
npx wrangler secret put APNS_KEY_ID
npx wrangler secret put APNS_TEAM_ID
```

`wrangler.jsonc` routes `push.usespaces.app` to it (`GATEWAY` in `seed/brain/push.mjs`). Apple's endpoint needs HTTP/2,
which a deployed Worker reaches through Cloudflare. `wrangler dev` cannot, so try it locally against a stand-in for
Apple (`APNS_URL=http://127.0.0.1:8799` in `.dev.vars`), as on 2026-12-10.

## The phone

- `src/push.rs`: at each start the app asks Apple for its token (the callback is added to gpui-ios's app delegate at
  run time), makes a 32-byte sealing key once and keeps it in the keychain group `SZZ5WBV4PY.app.usespaces.shared`,
  and calls `push.register { token, sandbox, key }` on its paired Mac, which registers the token here.
  A token belongs to the service specified by the app signature, independent of compiler optimization.
- `ios/notify/`: the Notification Service Extension (Swift, built by `ios/notify/build.sh` into
  `PlugIns/SpacesNotify.appex`, bundle `app.usespaces.phone.notify`). It opens `s` with the key and shows the title,
  subtitle and body; a press opens `spaces://space/<id>`, which waits for the window when the press started the app.
- Signing: the app's profile needs Push Notifications (`aps-environment`), the extension a profile of its own, and
  both the shared keychain group. For an iPhone development build use the following two checks, with the **app's**
  entitlements file. Run the first **before** signing the app, the second **after the last signature**:

  ```sh
  ios/push-environment.sh prepare "$APP" "$ENTITLEMENTS" development
  # Sign the extension and the application as usual.
  ios/push-environment.sh verify "$APP"
  ```

  `scripts/ipa.sh` does this for production. The first step stamps `SpacesPushEnvironment` in the signed
  Info.plist. The second rejects a mismatch with the actual signature, including a stale value after re-signing.
  The phone does not need to parse a profile at runtime. Missing or unknown values skip registration rather
  than guessing. Run `ios/test-push-environment.sh` on macOS to check both routes without using Apple services.

Tried 2026-12-11 on an iPhone 17 Pro with the app closed: a sealed push through push.usespaces.app showed its real
words, and a tap opened its space.
