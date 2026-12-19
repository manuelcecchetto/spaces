import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, hit, resolve, sites, tree } from "../seed/lib/targets.js";

const box = (parent, kind, y, key = null, fingerprint = null) => ({
  parent, kind, key, fingerprint, x: 0, y, w: 60, h: 20,
  origin: "    at render (/private/home/live/spaces/counts/main.js?v=3:15:4)\n",
});
function sample(keys = ["first", "second"]) {
  const rows = keys.flatMap((id, i) => [
    box(null, "div", i * 20, id), box(2 * i, "text", i * 20, null, "local-only"),
  ]);
  return tree([...rows, box(null, "Scrollbar", 20), box(null, "div", 20, "target-shield"),
    box(rows.length + 1, "text", 20)]);
}

test("relative builder and callers only, including a freshly swapped module", () => {
  assert.deepEqual(sites("at element (eval_script:20:2)\n at run (C:\\fake\\live\\ui.js?v=2:82:3)\n at make (/fake/live/spaces/a/main.js?v=3&fresh=1&scope=/fake/live/spaces/a:94:26)"),
    ["ui.js:82:3", "spaces/a/main.js:94:26"]);
  assert.deepEqual(sites("at x (/private/home/live/../bad.js:2:1)"), []);
});

test("topmost painted label, not its parent, scrollbar, or picker. No unrelated data in the request", () => {
  const nodes = sample();
  const second = hit(nodes, { x: 1, y: 20 });
  assert.equal(second.up.key, "second");
  assert.deepEqual(describe(second), {
    key: "second", kind: "text", instance: 2, total: 2, sites: ["spaces/counts/main.js:15:4"],
  });
  assert.equal(hit(nodes, { x: 1, y: 40 }), undefined);
});

test("stale repeated rows are never rebound by index", () => {
  const selected = sample()[3];
  assert.ok(resolve(sample(), selected));
  assert.equal(resolve(sample(["first"]), selected), undefined);
  assert.equal(resolve(sample(["first", "third"]), selected), undefined);
  assert.equal(resolve(sample(["second", "first"]), selected), undefined);
});

test("a replacement inside an unkeyed row also invalidates the pick", () => {
  const list = (name) => tree([
    box(null, "div", 0), box(0, "text", 0, null, "north"), box(0, "Button", 0),
    box(null, "div", 20), box(3, "text", 20, null, name), box(3, "Button", 20),
  ]);
  const selected = list("south").at(-1);
  assert.ok(resolve(list("south"), selected));
  assert.equal(resolve(list("east"), selected), undefined);
});
