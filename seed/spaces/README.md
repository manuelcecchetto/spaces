One directory per space: `spaces/<id>/main.js` default-exports a `View` and may export `name`, the label the
sidebar shows, and `icon`, the Lucide icon beside it. The window lists the directories it finds here.

A space may have `spaces/<id>/SPACE.md`: a frontmatter with `description` (one line), `folder` (where its files
are; work started from the space runs there) and `within` (the space it is part of), then notes on how work is
done there. Work from a space keeps to the notes of the spaces it is within, then its own, then the `AGENTS.md`
files of its folder.

A space can have pages: `spaces/<id>/pages/<page>.js`, each default-exporting a `View` given `{ id }`. A link of
the space opens one (`go({ page, id, title })` from `lib/bus.js`), and the window shows the trail back.

A space that shows something from outside may have `spaces/<id>/update.js` beside it. It exports when it runs
(`every = "15m"` or `at = "08:00"`) and a default `async function update({ data, fetch, secret, model, notify })`
that fetches and writes the space's data. The app runs it by itself; the view only follows its data.
