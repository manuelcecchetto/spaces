// Run after cargo build: node --test scripts/test-phone-preview.mjs
// No live home or brain. This is the real window, not a mock of the renderer.
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import phone from "../seed/brain/phone.mjs";

const main = `import { View } from "gpui-kit";
import { data } from "../../lib/brain.js";
import * as native from "native"; // the Mac's own surfaces: there, and doing nothing
import { page } from "../../ui.js";
import { item, card, heading } from "../../parts.js";
import { spaceLook } from "../../space-look.js";
export const name = "Walks";
export const icon = "mountain";
export const theme = spaceLook("green");
export default class Walks extends View {
  init(_, cx) {
    this.routes = [];
    native.dockBadge("1"); native.closeWindow("none");
    data.follow(cx, "walks/routes", rows => { this.routes = rows ?? []; });
  }
  render(cx) {
    return page(name, null, cx).child(card(cx, "walks")
      .child(heading("Weekend routes", cx))
      .children(this.routes.map(({id,title,distance}) => item({
        id, title, meta: distance, opens: { page:"walk", id, title }
      },cx))));
  }
}`;
const page = `import { View } from "gpui-kit";
import { data } from "../../../lib/brain.js";
import { page } from "../../../ui.js";
import { item, card } from "../../../parts.js";
export default class Walk extends View {
  init(props, cx) {
    this.id = props?.id;
    this.routes = [];
    data.follow(cx, "walks/routes", rows => { this.routes = rows ?? []; });
  }
  render(cx) {
    const walk = this.routes.find(row=>row.id === this.id);
    return page(walk?.title ?? "Walk", null, cx).child(card(cx, "walk").child(item({
      id:"complete", title:walk?.done ? "Walk completed" : "Mark as walked", meta: walk?.distance,
      onClick: () => data.edit("walks/routes", {id:this.id, set:{done:!walk.done}})
    }, cx)));
  }
}`;

test("two chats navigate the same draft independently and discard their changes", { timeout: 45_000 }, async t => {
  const root = resolve(import.meta.dirname, "..");
  const home = await mkdtemp(join(tmpdir(), "check-phone-"));
  const app = join(home, "app");
  process.env.SPACES_HOST_EXE = join(root, "target", "debug", process.platform === "win32" ? "spaces.exe" : "spaces");
  let tool, stop;
  phone({
    home,
    schema: { obj: Object, str: String, opt: Object, arr: Array, unknown: Object },
    tool(spec) { tool = spec; },
    method(name, fn, about, options) { assert.equal(options.hostOnly, true); },
    onStop(fn) { stop = fn; },
    call() { assert.fail("a real brain call"); },
  });
  t.after(async () => { await stop(); await rm(home, { recursive: true, force: true }); });
  const dir = join(app, "spaces", "walks");
  await cp(join(root, "seed"), app, { recursive: true });
  await mkdir(join(dir, "pages"), { recursive: true });
  await writeFile(join(dir, "main.js"), main);
  await writeFile(join(dir, "pages", "walk.js"), page);
  await writeFile(join(dir, "update.js"), 'throw new Error("never run this")');
  const data = { "walks/routes": Array.from({ length: 28 }, (_, i) => ({ id: String(i), title: "Walk " + i, distance: "3 km" })) };
  const pending = chat => ({ chat, signal: new AbortController().signal, result: x => x });
  const call = (chat, args) => tool.execute(args, pending(chat));
  async function frame(chat, args) {
    const { images, text } = await call(chat, args);
    const png = Buffer.from(images[0].data, "base64");
    assert.equal(png.toString("ascii", 1, 4), "PNG");
    assert.equal(png.readUInt32BE(16) * 874, png.readUInt32BE(20) * 402);
    return JSON.parse(text);
  }
  const open = chat => frame(chat, { op: "open", space: "walks", data });
  const step = (chat, ...steps) => frame(chat, { op: "step", steps });
  const click = (x, y) => ({ type: "click", x, y });
  await assert.rejects(call(1, { op: "open", space: "../walks" }), /local space/);
  if (process.platform !== "win32") {
    await symlink(dir, join(app, "spaces", "other"));
    await assert.rejects(call(1, { op: "open", space: "other" }), /linked folder/);
  }
  const [a, b] = await Promise.all([open(1), open(2)]);
  assert.equal(a.here.space, "walks");
  assert.deepEqual(a, b);
  assert.equal((await readdir(home)).filter(s => s.startsWith("phone-")).length, 2);
  await assert.rejects(step(3), /Open a preview/);
  await assert.rejects(step(1, click(110, 190), { type: "drop" }), /unsupported/);
  assert.deepEqual(await step(1), a, "reject the entire batch before click");
  const [pageA, listB] = await Promise.all([step(1, click(110, 190)), step(2, { type: "scroll", x: 165, y: 450, dy: 400 })]);
  assert.equal(pageA.here.trail.at(-1).id, "0");
  assert.deepEqual(listB, b);
  const updated = await step(1, click(110, 185));
  assert.deepEqual(updated.changed, ["walks/routes"]);
  const pageB = await step(2, click(110, 225));
  assert.equal(pageB.here.trail.at(-1).page, "walk");
  assert.notEqual(pageB.here.trail.at(-1).id, "0");
  assert.deepEqual(pageB.changed, []);
  assert.deepEqual(await step(1), updated);
  assert.deepEqual((await step(1, { type: "back" })).here, a.here);
  await call(1, { op: "close" });
  await assert.rejects(step(1), /Open a preview/);
  assert.deepEqual(await step(2), pageB);
  assert.deepEqual(await open(1), a, "no edits on reopening");
  await stop();
  assert.deepEqual(await readdir(home), ["app"]);
});
