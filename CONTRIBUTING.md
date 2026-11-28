# Contributing

Spaces is built in the open by one person. Issues and pull requests are welcome; answers can take a while, and a
change that makes the app bigger without making it more the owner's to shape may be declined.

## Before you write code

- Read [README.md](README.md) for how the three parts fit, then the part of [AGENTS.md](AGENTS.md) your change
  touches. It is long because it records every fact that cost time once.
- The rule that decides most questions: the kernel and the brain give capabilities, the app (`seed/`) decides what to
  do with them. Something a person could want different belongs in `seed/`, where their agent can change it.
- For anything larger than a fix, open an issue first and say what you want to change and why.

## Build and check

Rust (stable) and Node 24 or later, on a Mac or on Windows.

```sh
npm --prefix brain install
cargo run                                  # the app, on a home of its own with SPACES_HOME=<dir>
npm --prefix brain run typecheck
node --test brain/test/*.test.ts
cargo test --bin spaces
cargo run -- check-views seed home.js chat.js   # each view loaded and drawn once, as a publish checks it
```

A change to what the window draws is not done until you have seen it drawn: run it with `SPACES_HOME` pointing at an
empty folder, which is what a new person gets.

## Pull requests

- One change per pull request, with the fact behind it in the description: what was wrong, how you saw it, how you
  checked the fix.
- Comments say why, not what. No personal paths, addresses or names in code, tests or docs; fixtures are made up.
- A patch to a library under `vendor/` gets a section in that folder's `PATCH.md`: what, why, and when it can go.
- What you contribute is under the Apache License 2.0, like the rest (section 5 of [LICENSE](LICENSE)). There is no
  separate agreement to sign.

## Security

Not in an issue: see [SECURITY.md](SECURITY.md).
