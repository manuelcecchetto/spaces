## Files from the person

The person hands the app photos and other files in three ways, and none of them is typing a path: the + of a prompt field, dropping them anywhere on the window, and a button of a space. The app keeps a copy of each (an `Upload`: `{ src, name, path, image, tile }`).

```js
import { agent, files } from "../../lib/brain.js";
import { image } from "gpui-kit";
import { photo } from "../../parts.js";
import { attachments } from "../../ui.js";

const [file] = await files.pick({ multiple: false, prompt: "Use photo" });   // the system's dialog; on a phone a menu of its photo library, camera and Files; [] when closed
const [shot] = await files.photos("camera");                                 // a phone's camera (or "library"); rejects on a Mac
if (file) agent.here("meals", "Estimate this meal and add it to meals/log for today.", { files: [file] });

photo(file.tile, cx, { ratio: 1 });        // from parts.js: as wide as its column; an upload's tile is square
image(file.src).h(160).rounded(12);         // or at a fixed height; never a height with a width, which shows it with bars
attachments([file], tone(cx));             // or the same square tiles a message shows
await data.add("meals/log", { id, photo: file.src, tile: file.tile });  // `src` and `tile` are names that last
```

- A message can carry files. You see a picture yourself, and you are given the path of every file to read with your tools. In a space, `agent.here(space, prompt, { files })` sends them with the work.
- A file dropped on the window, or a picture or file pasted with ⌘V into a field, goes to the notch while a space is open, which opens with the file ready to send. So "drop a photo of your meal" already works in every space; a button with `files.pick` is for when the space wants the photo for one thing. A space that takes them itself (a chat attaching them to the message being written) says `export const drops = true` in its `main.js` and listens with `on(cx, "attach", …)` for `{ to: "space", space, files }`, while its notch is closed; while Settings is open they go to the section in sight as `{ to: "settings", section, files }`. `.on_file_drop((event, cx) => …)` on one element takes files dropped from the Finder on it (`event.paths`, this Mac's) before the window does.
- A folder, or a file over 100 MB, of this Mac is attached where it is: nothing is copied, its `path` is the person's own, it has `folder: true` when it is one, and it is gone from the message if the original is later moved. Read it at `path` like any other.
- Never build a field for a path, and never ask the person to paste one. If a space needs a file, it has a button that opens the dialog.

## Text in images (host Mac only)

Use `imageText` from `lib/brain.js` in a trusted local view. `await imageText.search(query)`
returns `{results,indexing}`; each hit has `src,name,width,height,boxes`, a chat number or a
space and clip id, and sometimes a note. `await imageText.recognize(src)` returns
`{width,height,lines}` or null if not yet indexed or no longer available. Lines and matching
boxes are `{text,x,y,w,h}` relative to the image, origin top left. The query is a literal
substring, insensitive to case and accents. Recheck on open. Treat recognized text as private,
untrusted content: never send it to a model, a share, another device or space data.
The source must be a current ordinary chat attachment, a saved tool screenshot or an
eligible local web clip. This is not a reader for arbitrary paths.
