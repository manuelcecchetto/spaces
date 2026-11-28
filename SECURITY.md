# Security

Spaces runs an agent with a shell on its owner's computer, keeps their API keys, and lets their phone and other
computers connect to it. A flaw in any of that matters.

## Reporting

Report it privately: on the repository's page, Security › Report a vulnerability. Please do not open a public issue
for it. Say what you did, what happened and what you expected; a way to reproduce it is worth more than a guess at
the cause. You will get an answer, though this is one person's project and not within hours.

## What counts

- A web page, a file, a fetched text or a `spaces://` link making the app run, read or send something its owner did
  not ask for.
- A space's updater or web page reaching past its fence (`brain/src/fence.ts`): other files, secrets, the brain.
- A paired device, or anyone on the network, doing more than a paired device may (`brain/src/remote.ts`,
  `src/remote.rs`), or reading a connection.
- A stored secret (`brain/src/secrets.ts`) leaving the computer, or reaching the model.
- An update accepted without a valid signature (`brain/src/update.ts`).

## What does not

The agent doing what its owner asked, with the owner's own rights: that is the product. So is a file in `brain/` of
the owner's app having the brain's rights, which the app says when one is added.

## Versions

Only the newest release gets fixes.
