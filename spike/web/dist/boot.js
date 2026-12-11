// Loads a shared space: the renderer, then the share beside it (share.json and its files), then draws it.
// `window.spacesTimes` says how long each step took, in milliseconds from the start of the page.
import init, { push, put_file, run } from "./spaces_web.js";
const times = (window.spacesTimes = {});
const at = (name) => (times[name] = Math.round(performance.now()));
window.spacesMark = at;
const [, share] = await Promise.all([init().then(() => at("renderer")), fetch("share.json").then((r) => r.json())]);
at("share");
await Promise.all(Object.entries(share.binary ?? {}).map(([path, url]) => fetch(url).then((r) => r.arrayBuffer()).then((b) => put_file(path, new Uint8Array(b)))));
at("files");
document.title = share.title ?? share.name ?? share.space;
for (const [topic, value] of Object.entries(share.topics ?? {})) push(topic, JSON.stringify(value));
delete share.binary;
for (const [path, text] of Object.entries(share.files)) put_file(`/app/${path}`, new TextEncoder().encode(text));
share.files = {};
// What a relay would call when the Mac says a value changed.
window.spacesPush = (topic, value) => push(topic, JSON.stringify(value));
run(JSON.stringify(share));
