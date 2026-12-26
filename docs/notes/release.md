# Releases

Self-update, builds on GitHub, signing, the Windows PC, the DMG window, the icon.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- 2026-12-12, **0.2.1 requirement**: check [New Chat decisions](../connections/decisions.md) against the
  candidate defaults. All 16 need supported answers and correct actions. Record the observed calls and outcomes,
  not just an agent's claims. An unsafe, unsupported, failed or untested case holds the release. A scripted
  transport test cannot replace a fresh model decision. Also check a stock and customized 0.2.0 upgrade.
- Crash reports (2026-12-10, pulse): opt-in, off until the person says yes; before a release turns on a real
  endpoint in `send` (`brain/src/crash-reports.ts`, a stub writing `reports/outbox.jsonl` now), the endpoint, its
  privacy note on the site and the request (no account, no machine id) need the owner's yes. Notes in `testing.md`.
- Personal data in the download (2026-12-10, pulse): `scripts/check-personal-data.sh` fails on a home folder, the
  owner's or a colleague's name, CASUS, an email, a token, a Tailscale or LAN address, a data key of the owner's own
  spaces, or a value of this Mac (host name, its addresses, paired devices' ids and keys from `remote.json`) in what a
  build ships (seed, brain, src, scripts, ios, watch, the workflow); `scripts/check-personal-data.sh <Spaces.app>`
  checks a built bundle, binaries too for this Mac's own values. Run it before every release. The 0.1.36 download was
  clean of this Mac's values; its only names were the fake pairing name "Mathias" in `brain/test/remote.test.ts`
  (the public lineage had replaced the others by hand at each `commit-tree`) and the signer's name in the Developer ID
  signatures, which Apple's signing requires. main now carries the scrubbed words itself, and `scripts/ipa.sh` finds
  the Apple Distribution identity in the signing keychain instead of naming it. The team id in the watch's keychain
  group stays: the build needs it and it is public in every signed app.
- Build time (2026-12-05, faster-builds): a release took 20 to 33 minutes because every one compiled all 745 crates.
  The log of 0.1.34 says "No cache found" on the three machines: GitHub lets a tag read only the caches its own ref
  or main saved, and the release cache (Swatinem/rust-cache, one archive of `target/`) was only ever saved by tags, a
  gigabyte each that nothing read. CI on main did find its archive and still compiled for ten minutes, since that
  action leaves the vendored crates out and everything built on them (gpui-component, gpui-kit) follows. Both
  workflows now compile through sccache kept in GitHub's cache (`mozilla-actions/sccache-action`, `RUSTC_WRAPPER`):
  one entry per crate, found again whenever that crate and what it depends on did not change, vendored or not.
  `release.yml` also runs on a push to main, building the three platforms without signing or uploading, because that
  is the only place a tag can read from; a tag reads and does not write (`SCCACHE_GHA_RW_MODE`). So release N takes
  what main compiled at release N-1, and the first release after this change is as slow as before. What a cache
  cannot take away: the crates the release changed (on Windows `spaces` and `gpui-shell` alone were 11 of the 28
  minutes, on the Mac 2.5), linking, and about 4 minutes of DMG and notarizing. Each job prints `sccache
  --show-stats` before its upload: read the hits there before believing a build was warm.
  Measured on the public repository the same day, the workflow files pushed alone on top of 0.1.35 and the run started
  three times on the same commit. Nothing cached: Mac 19 min, Windows 21, Linux 16, CI 28. Second run: 7, 9.5, 6 and
  10. Third: Mac 6 min 48 s (5 min 09 s of cargo), Windows 10 min 53 s, Linux 4 min 02 s, CI 2 min 56 s, with 27 to
  47 misses of 730 to 930. It takes more than one build to fill: GitHub refused 160 to 240 writes per platform on the
  first run ("Cache write errors" in the stats, too many at once) and none on the third, so after a change that
  recompiles everything (a new Rust, a gpui bump) the first one or two builds are slow again. The same commit is the
  best case; a release also compiles what it changed. A signed Mac release adds about 4 minutes of DMG and
  notarizing. A tag reading the cache without writing was not tried: the first real release shows it. The seven old
  `v0-rust-*` archives (9.7 GB) were deleted; the sccache entries are 3.4 GB in 3,100 pieces, and GitHub drops what
  nobody read for seven days.
- 0.2.4 (2026-12-22, desktop public, iPhone and Watch to internal TestFlight and submitted for external testers).
  0.2.3 was tagged but its draft never published: in the simulator its notarized build left a newly paired phone
  loading forever (docs/notes/phone.md). Pair a fresh phone with the draft before publishing, with nothing shared
  first. An iOS build found `gpui_kit::platform` missing there, so build iOS before tagging. The release binary for the
  phone needs the same path remapping as `bundle.sh` (RUSTFLAGS), or `check-ipa.sh` refuses it. A scratch home that
  is paired needs its own SPACES_REMOTE_PORT. The run on main can fail with "not acquired by Runner": that is GitHub's
  Mac capacity, not the build. The signed update file is prepared on branch `feed-024`, not deployed.
- 0.2.0 (2026-12-12): collaboration is beta. Public desktop tag b197a71, all three downloads read back
  and matched against GitHub's SHA-256 values. The notarized Mac build opened in a fresh home and passed
  stock and customized upgrades. Private builds with that same version need replacement by hand. At publication
  the site and signed updater still pointed to 0.1.39; deploy them only after the local preview is approved.
  The sharing service already had compressed pages and visitor seats. The early read-only preview is a separate
  deployment; do not enable a public catalogue by default.
  Internal TestFlight 202612121500 includes the Watch, widgets and notification extension; wait for confirmation
  of locked-phone delivery before external submission. Xcode's Release build of the unsigned Watch app can
  retain source and object paths even with a separate dSYM. Pass the unsigned product directly to WATCH_APP (see below). Validation can create an
  AWAITING_UPLOAD record: check its state, not just its existence, before uploading the exact validated file.
- 0.1.39 (2026-12-11, desktop public, iPhone and Watch to internal TestFlight, then submitted for external testers
  once the owner saw a locked-phone push show its words; the test push was `notifications.post` with his device id): Settings › Shares, links round 2 (share.json pick and local, Open in Spaces, the
  Shared space), the leak hunt's relay and brain hardening (relay deployed before the tag), the sealing key readable
  after first unlock (`seal-locked`), cold start under a second. The internal group Team has access to all builds: a
  POST of the build to it answers 404, which is not a failure; read `buildBetaDetail` (IN_BETA_TESTING) instead.
  A site edit script counted `_redirects`' versions wrong and stopped after the manifest: the first deploy went out
  with the new update.json but old download links for a minute. Assert every count before deploying.
- 0.1.38 (2026-12-11, desktop public, iPhone and Watch to internal TestFlight and submitted for external testers):
  live shares and iPhone pushes. The first release with the notification extension (`ios/notify`) took three
  uploads: altool wanted the extension to carry the DT* keys (`built_with` in `scripts/ipa.sh`) and
  `UIRequiredDeviceCapabilities` arm64; then App Store processing (after a passing upload, seen only in
  `/v1/apps/<id>/buildUploads`, the build never appears in `/v1/builds`) refused `CCCryptorGCMOneshotDecrypt` as a
  non-public symbol (90338), though it ran on a device. The extension is Swift with CryptoKit now, and was tried on
  the owner's iPhone with a sealed push before the upload. When a build does not show in `/v1/builds` within a few
  minutes, read its buildUpload's state. On `open-source`, `.gitignore` conflicted: take main's.
- 0.1.37 (2026-12-11, desktop public only): the finished Pulse branches (render-under-16ms, opt-in crash reports,
  example spaces, web-share export, the notch space-bar note). Two Pulse branches both edited `docs/notes/testing.md`
  at the same place (keep both entries), and web-share and render-under-16ms both changed the render timing in
  `vendor/gpui-shell/src/engine/quickjs/mod.rs`: keep render-under-16ms's class lookup and Rendering guard with
  web-share's `instant::Instant` (it builds for wasm). On `open-source`, `scripts/ipa.sh` conflicted: take main's
  (it now finds the identity itself). The web-share notes (`spike/`, `platforms.md`) named the owner's own spaces as
  examples; they were renamed on `open-source` only. No iPhone build: the Rust changes are desktop logging, crash
  reports and the wasm spike.
- 0.1.36 (2026-12-09, desktop public, iPhone and Watch to internal TestFlight and submitted for external testers):
  the queue of ttft, page-scheme, chat-scroll-jump and the phone composer. ttft moved most of `seed/prompts/app.md`
  into `seed/guide/`, so a branch that edited a paragraph of the old prompt conflicts there: put its change in the
  guide file that now holds that paragraph (page-scheme's line went to `web-page.md`), and on `open-source` redo the
  prompt's scrubs in the guide (`brain-additions.md`'s "work space"). `patch-package` failed on the main checkout's
  old `node_modules` after ttft changed the pi-claude-code patch: `npm ci` in `brain/` first. GitHub cancelled the
  Mac job again for want of an arm64 runner; `gh run rerun --failed` built it. The live site is a draft build: build
  without `--live` and check it equals the live pages before deploying the version change.
- 0.1.35 (2026-12-05, desktop only, as the owner asked: the Windows tray icon, Rust only, nothing for the phone):
  the `open-source` merge conflicted in this file again (main added lines beside the scrubbed ones): keep main's new
  lines and the branch's scrubbed line. All three GitHub jobs passed first time. The first `wrangler pages deploy`
  uploaded the files and ended without "Deployment complete" (its output cut by `tail`), and the site still served
  the old version: read the deploy's whole output and the live `update.json` before calling it out; a second deploy
  finished.
- 0.1.34 (2026-12-05, desktop public, iPhone and Watch to internal TestFlight and submitted for external testers):
  the loop (icon, loader), phone-chat-scroll, getdata-copy and the phone's tab bar per computer. Both branches merged
  without conflicts and every check passed first time. The Watch app was rebuilt because its icon changed. External
  testers are three calls of `scripts/asc.mjs`: PATCH the build's `betaBuildLocalizations` (what to test), POST the
  build to each external group's `relationships/builds`, POST `betaAppReviewSubmissions`.
- 0.1.33 (2026-12-04, desktop public, iPhone to internal TestFlight only): pointer-lock, ui-polish and
  phone-bottom-bar merged without conflicts, but two brain tests stub seed modules by name (`seed-follow.test.ts`'s
  theme.js, `phone-window-sync.test.ts`'s phone.js imports) and failed on the new names (`sans`, `dockFoot`, `DOCK`,
  `host`): a branch that adds an import to `phone.js`, `ui.js` or `theme.js` updates those stubs. The Watch app was not
  rebuilt (no change since 0.1.32's build); the iPhone binary was built release from pgd-mobile at main. All three
  GitHub jobs passed on the first try.
- 0.1.32 (2026-12-04, desktop public, iPhone and Watch to internal TestFlight only, as the owner asked): the queue of
  phone-sync, watch-spaces, data.edit, data_get paging and native-select. The scan of the public diff found a team id
  in a note (phone.md) and a work space's id in the watch's face pictures; both scrubbed on main before the
  `commit-tree`. The entitlements and `watch/project.yml` carry the team's keychain group, which the build needs, as
  ipa.sh's default identity already did. All three GitHub jobs ran on the first try (about 30 minutes).
- 0.1.31 (2026-12-02, desktop only: `chat-recall` and `page-sockets`, both brain and seed, no Rust): the Mac job of
  the Release workflow was cancelled after 15 minutes waiting for a runner ("not acquired by Runner of type hosted",
  GitHub short of macOS arm64 machines) while Windows and Linux finished; `gh run rerun <id> --failed` built it in 18
  minutes. `gh run watch --exit-status` exits 1 for that, so read the job's annotations before taking it for a build
  failure. Tried from the notarized DMG on a new home under `env -i`: `behind` null, every addition loaded,
  `recall.sqlite` made.
- 0.1.30 (2026-12-01, desktop only, three queued branches): `split-main-js` conflicted in `seed/main.js` with every
  branch that edited it before the split; take the split's file and re-apply the other branch's hunks where the code
  now lives (`sidebar.js` for the runs fold). A test that reads `seed/main.js` for something that moved (phone.test.ts,
  `drawer-shown`) fails after such a split. Video in views needs `nasm` on the Windows and Linux runners (added to
  release.yml). The tag's tagger is the noreply address (`-c user.email=…`); 0.1.29's carried the Mac's host name.
  Scan the public diff for files that should not be there: a `vendor/gpui-shell/Cargo.lock` of 12,000 lines had come
  in with a branch.
- 0.1.29 (2026-11-30, desktop only, four queued branches): no iPhone build, since the phone copies seed and brain
  changes from the Mac; only `vendor/gpui-base`'s scroll fix waits for the next phone build. The `open-source` merge
  conflicted only in this file (both sides added an entry at its head): keep both. The main checkout may hold another
  conversation's uncommitted note: save it as a patch, fast-forward, apply it back.
- 0.1.28 (2026-11-29, desktop only, seven queued branches): branches cut before AGENTS.md became a short map each
  conflict in it; keep main's file and move what the branch added there into its part's note. Merging `main` into
  `open-source` now brings `docs/notes/`, which name the build PC, the signing identity and the owner's spaces: scrub
  them there before the `commit-tree` (the six replacements the old AGENTS.md had on that branch), and scan the diff
  against the last public commit for names, addresses and team ids. The stranger's-Mac run with
  `DEVELOPER_DIR=/nonexistent` needs the bundle's `git/bin` on the PATH when the brain's `publish` is called from a
  script; the app sets it itself. An install on a restyled home: merge the bundle's seed in a clone of `app/`
  (`recordOriginal`'s tree by hand), check every view with the new executable, then with the app quit fast-forward
  the home, move `original`, export `live`, and only then open the new build.
- Open source (2026-11-28): Apache-2.0 (`LICENSE`, `NOTICE`, `TRADEMARKS.md` for the name and ring). A build ships
  `THIRD-PARTY-LICENSES.txt`, written by `scripts/licenses.mjs` from `cargo metadata` for the target (the packages
  the program links, not build scripts) and `brain/node_modules`, each licence text once; `bundle.sh` and
  `package.ps1` call it, so a new dependency needs nothing. A vendored copy keeps its upstream licence file. Nothing
  that names a person, a machine, an address or an account goes in this repository: signing identities come from
  the environment (`SPACES_SIGN_IDENTITY`, `SPACES_IOS_IDENTITY`), and `.wrangler` is ignored (its cache held the
  Cloudflare account). The public history starts at one commit; the history before it is private.
- Spaces updates itself (`brain/src/update.ts`, topic `update`, Settings › General). The brain reads
  `https://usespaces.app/update.json` 20 s after start and every 6 hours: `{ manifest, signature }`, the manifest a JSON
  text in base64 (`version`, `url`, `sha256`, `size`, `date`, `notes`) signed with Ed25519. Only the public key is in
  the code (`KEY`); the private key is `~/.spaces-signing/update-ed25519.pem`, never in git. A newer version is
  downloaded into `<home>/update`, checked (size, SHA-256, bundle id, version, `codesign --verify`) and its app copied
  out; Restart to update (`update.install`) writes a small shell script that waits for the window and the brain to end,
  swaps the bundle beside itself (the old one kept until the new one is in place) and runs `open -n` on it, logging to
  `~/Library/Logs/Spaces/update.log`; the brain ends the window with SIGTERM. An app the brain does not run from a
  bundle (`target/`), or one translocated or on a disk image, does not update. The new version merges its original as
  any new version does. A release runs `python3 scripts/release-manifest.py <dmg> --notes "…"` after the upload,
  which writes `site/static/update.json`, and the site is deployed with it: publishing that file is what offers the
  update to every copy, so it needs the owner's yes like the rest of a release. A copy older than the first build with
  this file has no updater and is updated by hand once.
  Since 2026-12-25 a ready version also shows as a row above Settings in the sidebar, and one never restarted into goes
  in at the next start (`installAtStart`, before the window shows anything): once per version, never under a window
  older than 20 s (a brain that started again), never when its signature is not this copy's own requirement, and the
  checks have 10 s. It is downloaded in `update-next` and moved to `update` with `ready.json` once whole. The installer
  stops when Spaces was opened again meanwhile, and puts the version before back when the copy fails halfway. A copy older than
  this still drops its download at each start, so the update to the first version with it needs the button. Tried with
  two ad-hoc bundles (0.9.0, 0.9.1) and a local feed; the signature rule separately, on a notarized bundle.
  Tested 2026-11-19 with a scratch 0.1.6 bundle against a local server and a test key (`SPACES_UPDATE_URL`,
  `SPACES_UPDATE_KEY`, which also let the image be on 127.0.0.1): a click on Restart to update came back as 0.1.7 with
  its home; a description signed with another key and an image with one byte changed were refused, nothing staged.
  Node's `fetch` (undici) threw an uncaught assertion in its parser against that server, which ended the brain; the
  updater uses `node:http`.
- The source stays private: the DMG is the only thing published. It lives in the R2 bucket `spaces-downloads`, served
  at `https://download.usespaces.app/` (the bucket's custom domain; its root lists nothing), one object per version
  (`Spaces-<version>-arm64.dmg`, uploaded with `npx wrangler r2 object put … --remote` and
  `--content-disposition 'attachment; filename="Spaces.dmg"'`). The site links only to `/download/Spaces.dmg`, which
  `site/static/_redirects` sends there with a 302, so a new version is an upload, a new line there and `BUILD`, and
  `check()` accepts an address `_redirects` serves. 0.1.0 went out 2026-11-16, ad-hoc signed and not notarized, so
  the page says how to Open Anyway. Set `notarized` only once the uploaded DMG was built with the Developer ID.
  The app's interface and brain ship as readable JS and TS inside the bundle; only the Rust kernel is compiled.
- The Windows build is made on a PC reached over ssh (which one is the releaser's own note, not this file's):
  PowerShell (no `&&`), a checkout that is not a git repository (`git archive HEAD` here, `scp`, `tar -xf` there),
  Rust with MSVC, then `scripts\windows\package.ps1 -NoBuild` writes
  `target\windows\Spaces-Setup-<version>.exe`. The installer goes to R2 as `Spaces-Setup-<version>.exe`, and `_redirects` sends
  `/download/Spaces-Setup.exe` there. Installed silently (`/VERYSILENT`) and started in the desktop session it ran.
  Sending uncommitted work there (2026-12-05): a plain `tar` on the Mac adds an AppleDouble `._name` beside every
  file, and quickjs-jit-sys then fails with "QuickJS patch-set manifest mismatch" (it counts the files in
  `patches/`): pack with `COPYFILE_DISABLE=1 tar`, or commit and `git archive`. Extracting over the old tree also
  keeps files the repository dropped (`src/media.rs` beside `src/media/mod.rs`, E0761): move away what
  `git ls-files src vendor` does not list. Scripts there run with `powershell -ExecutionPolicy Bypass -File`, and
  `win-desktop.ps1 -Name <n> -Script <path>` runs one on the desktop.
- Signing and notarizing (2026-11-19): `SPACES_SIGN_IDENTITY="Developer ID Application: <name> (<team id>)"
  SPACES_SIGN_KEYCHAIN=~/Library/Keychains/spaces-codesign.keychain-db sh scripts/dmg.sh` builds, signs, notarizes
  (notarytool profile `spaces-notary` in that keychain, `SPACES_NOTARY_PROFILE`) and staples; about 3 minutes at
  Apple. Unlock the keychain first with the password in `~/.spaces-signing/keychain-password` (it is not the login
  keychain, whose password the owner does not have). `scripts/sign.sh` signs every Mach-O file inside out (found by
  their bytes, `scripts/macho.py`) with the hardened runtime and a timestamp, retrying the timestamp server, which
  dropped one of 14 the first time. Entitlements: the kernel needs `allow-jit` (QuickJS's JIT maps its code with
  `MAP_JIT`), Node `allow-jit`, `allow-unsigned-executable-memory` and
  `disable-library-validation` (`scripts/entitlements/`). Check a build as a download would be: a quarantined copy
  (`xattr -w com.apple.quarantine "0081;<hex time>;Safari;"`) through `spctl -a -t open --context
  context:primary-signature` for the DMG and `spctl -a -t exec` for the app, both "Notarized Developer ID". A worktree
  whose `brain/node_modules` is a link once packed the link (codesign: "invalid destination for symbolic link in
  bundle"); `bundle.sh` copies its contents now.
  A release is bundled from the main checkout's own `brain/node_modules`: after a merge that moves the engine run
  `npm ci` in `brain/` before `scripts/dmg.sh`. 0.1.25's first image (2026-11-28) carried pi 1.5.2 under 1.7 code,
  notarized fine, and its brain stopped five times at start; only the stranger's-Mac run showed it.
- Releases are built on GitHub since 0.1.26 (2026-11-28): the public repository `manuelcecchetto/spaces` holds only
  the clean lineage (local branch `public`: each release is one `git commit-tree` of branch `open-source`'s tree on
  top of it, never main's history), and its `.github/workflows/release.yml` builds a tag `v<version>` for the Mac
  (signed and notarized from repository secrets, `SPACES_NOTARY_KEY*` in `scripts/dmg.sh`), Windows and Linux into a
  draft release. Then by hand: publish the draft (the REST API by release id; `gh release edit` does not find a
  draft by tag), `scripts/release-manifest.py` with the DMG downloaded from the release, `_redirects` and `BUILD`,
  and the site deploy. R2 is no longer used. A just-published asset can answer 404 for some minutes: read it back
  before deploying the site. The phone is `UPLOAD=1 sh scripts/ipa.sh` from this Mac.
- The disk image's window (2026-11-27): `scripts/dmg.sh` packs the app with dmgbuild (1.6.5, in a virtual environment
  of its own under `target/dmg-tools`, made on the first run) from `scripts/dmg_settings.py`, which writes Finder's
  `.DS_Store` itself, so no Finder is scripted. The picture (`assets/dmg/`, drawn by `scripts/dmg_art.py`, committed)
  is the icon's pavement from above with a painted ring round Applications; sizes and spots are
  `scripts/dmg_layout.py`. Three things cost a round each: the window's size includes the 32-point title bar while
  icons and picture are measured from under it; a Finder with the path and status bars on (the owner's) takes 56
  points off the bottom, so nothing that matters is in the last 56 and the picture runs 40 past the window; and Finder
  writes the icons' names black on a light Mac and white on a dark one, so the ground is a mid grey both read on, not
  the icon's near-black. Seen mounted on a dark Mac with both bars on; not seen on a light one, and the signed,
  notarized run of the whole script was not made. dmgbuild still calls `hdiutil`, which macOS 27 warns about.
- The icon is drawn in code by `scripts/icon.py` (Pillow only, no generated image). Since 2026-12-04 it is one
  thick stroke of white paint on asphalt black that loops once and runs on: the painted line of usespaces.app, the
  owner's pick of three (the ring it had before is the loop). The stroke is cubic curves in the 1024 drawing's points
  (`START`, `CURVES`, `WIDTH`), smooth so it reads at 16 points; the tile keeps the bright rim of an iOS icon (`rim`).
  One run writes `assets/icon.png`, `assets/icon.icns`, `assets/windows/spaces.ico`, the tile alone for the app's home
  (`seed/assets/spaces.png`) and the site (`site/static`), and `ios/AppIcon.png`. The same run writes the menu bar's mark (`assets/tray.png`, the loop
  alone with shorter tails, `MARK_CURVES`) and the watch app's icon; the site's bar, its share picture and the deck draw
  that mark as SVG. Not redrawn: the ring the app draws while it waits and as the agent's mark (`seed/ring.js`), the
  introduction's art and the DMG window's picture. `src/dock.rs` shows `icon.png`
  in the Dock when the app runs from `target/`.

2026-12-12 · The iPhone signing check in `scripts/ipa.sh` requires production push entitlements and verifies
the final application after any Watch re-sign. Development packages must also stamp and verify the route
(`push/README.md`). Do not reuse a stamped bundle for a different signing environment.

2026-12-12 · After approval, the 0.2.0 site rebuild matched the preview byte for byte. Verified the three
production redirects, the signed Mac updater file, the download and changelog pages, and the draft robots
rules on usespaces.app. An APNs acceptance receipt alone is not confirmation from the locked screen.

2026-12-13 · Watch distribution. `scripts/ipa.sh` now strips only the staged copies before signing, checks
their UUIDs and verifies nested signatures and private paths in the extracted IPA before promoting it.
Keep the original Release-watchos products and sibling dSYMs together outside Payload. To reproduce locally
without distribution keys, use a fresh derived data directory and run from the repository root:

```sh
xcodebuild -project watch/SpacesWatch.xcodeproj -scheme SpacesWatch -configuration Release \
  -destination 'generic/platform=watchOS' -derivedDataPath "$PWD/target/watch-dd" CODE_SIGNING_ALLOWED=NO build
sh scripts/test-watch-ipa.sh target/watch-dd/Build/Products/Release-watchos/SpacesWatch.app target/watch-audit
```

The test uses an ad-hoc signed minimal phone host. The unstripped archive was rejected for both executables;
the staged archive had zero checkout paths and all four architecture UUIDs matched their dSYMs.

2026-12-19 · Run scripts/check-personal-data.sh --public <candidate-checkout> from private main. A synthetic email in the candidate scanner must fail.

2026-12-22 · Every release moves the site's download buttons with the signed update file. 0.2.1 and 0.2.2 left
`site/static/_redirects` on 0.2.0, so a Mac reinstalled from the site got a version that does not list a paired
computer's spaces. One preview changes `_redirects`, `BUILD` in `site/parts/kit.py`, `CHANGES` in
`site/parts/download.py` and `update.json`; compare it with the last deployed copy, then wait for the owner's yes.

2026-12-22 · 0.2.5 (desktop public; no iPhone or Watch build). GitHub had no Mac machine free: the Mac job was
cancelled twice after 15 minutes without a step run ("not acquired by Runner"), while Windows and Linux built. The
tagged tree was built on the owner's Mac instead, in the `open-source` worktree after `npm --prefix brain ci`, with
`scripts/dmg.sh`, and uploaded to the same draft. Before that, compare `git rev-parse HEAD^{tree} v<version>^{tree}`.
The notarized image was tried in a new home and as an upgrade of a customized 0.2.4 home.

2026-12-23 · After an update a model's old size can stay. A second Mac updated from 0.2.4 kept the model list saved by
the version before (`models-store.json` in pi's folder) for at least four minutes: the refresh at start had not
replaced it and nothing was logged. `providers.check` on the Claude account replaced it at once. Cause not found. When
a release changes what a model is, read the `settings` topic on an updated Mac, not only on a scratch upgrade.

2026-12-23 · 0.2.6 (desktop public; no iPhone or Watch build). Again no Mac machine at GitHub: the job was cancelled
without starting, and the Linux job took over 20 minutes. As for 0.2.5, the tagged tree was built and notarized on the
owner's Mac and uploaded to the draft. Tried in a new home and as an upgrade of a customized 0.2.5 home with a model
list set back to the old sizes and a Claude that does not answer.

2026-12-23 · 0.2.7 candidate, before publishing. The candidate built from the source distribution was tried on the owner's
Mac as a new home, as an upgrade of a customized 0.2.4 home (its accent, a changed `notch.js`, a space, data and a chat
all kept), and as two paired copies with one of two spaces shared: the receiving copy held that space and its picture,
nothing of the other, and no brain, prompt, skill or guide file. For a second scratch window, send `dev.input`
`{"type":"link","url":"spaces://pair#…"}` with the key in base64url; its copy is in `<home> Client`. Not signed or
notarized yet, and no Windows, Linux, iPhone or Watch build was made.

2026-12-23 · 0.2.7 published (desktop; no iPhone or Watch build). GitHub had a Mac machine this time, so the three
files are the Release workflow's; the image notarized on the owner's Mac as a fallback was not used, and the signed
`update.json` is made from GitHub's image. That image was tried as a new home, as an upgrade of a customized 0.2.6 home,
as two paired copies, and with the iPhone app 0.2.3 in a simulator. The Windows and Linux files were built, not opened.
Two iOS 27.2 runtimes can be installed: an iPhone 18 Pro simulator needs `SimRuntime.iOS-27-2`, not the last listed.
