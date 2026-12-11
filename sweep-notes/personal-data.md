# Personal data in the download (2026-12-10)

Checked: the installed public 0.1.36 bundle (`/Applications/Spaces.app`, Developer ID signed: its seed, brain with
packages, Node, git, rg), the `public` branch's tree (what the GitHub release builds), and main's shipped files.
Searched for home folders, the owner's and colleagues' names, CASUS, emails, tokens (sk-, ghp_, github_pat_, xox,
AKIA, Bearer), Tailscale and LAN addresses, `.ts.net`, the owner's data keys, and this Mac's own values (host name,
addresses, the three paired devices' ids and keys and the host id from `remote.json`, secrets of `secrets.json`).

| Finding | Where | Ships in 0.1.36? | Now |
| --- | --- | --- | --- |
| Fake pairing name "Mathias" (a colleague's first name) | `brain/test/remote.test.ts:160,170,176` | yes (brain/test is in the bundle) | "Anna" |
| "spesa", the owner's groceries space, as a fixture | `brain/test/icons.test.ts:47-50` | yes | "groceries" |
| "spesa" | `brain/test/kernel-kept.test.ts:48` | yes | "groceries" |
| "casus" as a space name | `brain/test/agent-config.test.ts:31,55` | no (public scrubs it to "work") | "work" on main |
| "Manuel's Mac" in a comment | `brain/src/remote.ts:110`, `src/remote.rs:32` | no (public: "Anna's Mac") | "Anna's Mac" on main |
| "my CASUS space" in the agent guide | `seed/guide/brain-additions.md:60` | no (public: "work space") | "work space" on main |
| Owner's name and team id as the default iPhone signing identity | `scripts/ipa.sh:14` | no (public: required variable) | read from the signing keychain |
| Owner's name in the Developer ID signature of `Spaces`, `node`, `git`, `rg` | the bundle's code signatures | yes | stays: Apple's signing requires it and it is public in every signed app |
| Team id `SZZ5WBV4PY` in the watch's keychain group | `watch/`, `scripts/ipa.sh:77` | the phone/watch build only | stays: the build needs it, public in the signed app |
| `github.com/manuelcecchetto/spaces` | `scripts/release-manifest.py:16`, README | not in the bundle | stays: the public repository's address |
| `AKIA…` strings | `Resources/node` (Node's binary), `@aws-sdk` type docs | yes | not keys: AWS's own documentation examples and Node's internal data |
| Addresses 192.168.0.10/11, 100.101.102.103, 10.0.0.x… | `src/remote.rs`, `src/sides.rs`, `brain/test/remote.test.ts` | yes (tests) | invented values, not this Mac's; allowed by name in the check |
| This Mac's host name, LAN and Tailscale addresses, paired devices, home folder | — | none found, text or binary | — |

The "spesa" fixtures and "Mathias" shipped in 0.1.36: the public lineage's hand scrub missed them. None is data
(no list, no meal, no address), only a word that points at the owner.

Check: `scripts/check-personal-data.sh` (repository) and `scripts/check-personal-data.sh /Applications/Spaces.app`
(a built bundle). Run on this branch: clean, 412 files. Run on the 0.1.36 bundle: fails on five lines (remote.test.ts 160/170/176,
icons.test.ts 47/48); kernel-kept.test.ts's "spesa" is a word alone, which the data-key pattern does not match.
