// Exercise three running scratch installs. Run only with SPACES_DEV_INPUT=1; never on a personal home.
import { connect } from "node:net";
import { join } from "node:path";
import { existsSync } from "node:fs";
import assert from "node:assert/strict";
const root = process.argv[2];
assert.equal(process.env.SPACES_DEV_INPUT, "1");
for (const path of [
  "client/brain/src/brain.ts",
  "client/brain/src/connections/workspace.ts",
  "client/brain/node_modules/@earendil-works",
  "client-home/brain.sqlite",
  "brain/bin/kernel",
])
  assert(!existsSync(join(root, path)), path);
function rpc(role, params, method = "connections") {
  return new Promise((ok, fail) => {
    const socket = connect(join(root, role + "-home", "brain.sock"));
    socket.setEncoding("utf8");
    socket.on("error", fail);
    socket.setTimeout(8000, () => socket.destroy(Error("No answer")));
    let body = "";
    socket.on("data", (chunk) => {
      body += chunk;
      if (!body.includes("\n")) return;
      socket.destroy();
      const answer = JSON.parse(body);
      if (answer.error) fail(Error(answer.error));
      else ok(answer.result);
    });
    socket.write(JSON.stringify({ id: 1, method, params }) + "\n");
  });
}
const delay = () => new Promise((resolve) => setTimeout(resolve, 200));
for (const role of ["brain", "client", "both"]) {
  const socket = join(root, role + "-home", "brain.sock");
  const deadline = Date.now() + 20000;
  while (!existsSync(socket) && Date.now() < deadline) await delay();
  assert.ok(existsSync(socket), `No socket for ${role}`);
}
await assert.rejects(rpc("client", { op: "new", title: "No", name: "No" }), /Join/);
await assert.rejects(rpc("client", {}, "agent.run"), /unknown method/);
const room = await rpc("brain", { op: "new", title: "Intake", name: "Host" });
const host = (op, extra) => rpc("brain", { room, op, ...extra });
await host("listen", { host: "127.0.0.1" });
for (const [role, name] of [
  ["client", "Alex"],
  ["both", "Blair"],
]) {
  const invite = await host("invite", { role: "worker" });
  assert.equal(await rpc(role, { op: "join", invite, name }), room);
}
await rpc("client", { op: "create", room, title: "Review upload failures" });
const result = await rpc("both", { op: "read", room });
assert.equal(result.room.tasks[0].title, "Review upload failures");
assert.equal(result.room.members.length, 3);
console.log("PASS: client and combined install joined the headless host. No authority or provider runtime in client.");
const [owner, client, full] = result.room.members;
const task = result.room.tasks[0].id;
await host("backup", { member: full.id, days: 1 });
await rpc("both", { op: "copy", room });
await rpc("client", { op: "offerJobs", room, member: owner.id, credits: 1 });
await host("claim", { task, version: 0 });
await host("configure", { leaseMs: 300000, contextLimit: 1 });
await host("append", { kind: "entry", input: true, task, version: 1, text: "Approved counts" });
await host("delegate", {
  task,
  version: 1,
  kind: "job",
  member: client.id,
  job: `({evidence})=>String(evidence.length)+' entry'`,
});
const deadline = Date.now() + 12000;
let last;
do {
  await delay();
  last = (await rpc("both", { op: "read", room })).room.tasks[0].events.at(-1);
} while ((last.by !== client.id && Date.now() < deadline) || (last.kind === "progress" && Date.now() < deadline));
assert.equal(last.by, client.id);
assert.equal(last.text, "1 entry");
console.log("PASS: standalone executor picked up one approved job, result returned to the combined home.");
if (process.argv.includes("--bare")) {
  const anchors = {};
  for (const role of ["brain", "both", "client"]) {
    assert(!existsSync(join(root, role, "seed/spaces/shared/workflow.json")));
    const { value } = await rpc(role, { topic: "connections", rev: 0 }, "watch");
    anchors[role] = value.find(w=>w.id===room).anchor;
    assert.equal(value.find((w) => w.id === room).workflow.checks.length, 0);
  }
  const access = (role, action, options = {}) =>
    rpc(role, { room, anchor:anchors[role], op: "collection", collection: "inventory", action, ...options });
  await access("brain", "define");
  await access("brain", "define", { collection: "payroll" });
  for (const m of [full, client]) await access("brain", "permit", { member: m.id, right: "read", credits: 1, days: 2 });
  await access("brain", "permit", { member: client.id, right: "write", credits: 1, days: 2 });
  assert.deepEqual(await access("client", "list"), ["inventory"]);
  await access("client", "put", { key: "paper", value: { packs: 4 }, version: 0 });
  assert.deepEqual((await access("both", "get", { key: "paper" })).value, { packs: 4 });
  await assert.rejects(access("both", "get", { collection: "payroll" }));
  await assert.rejects(access("client", "put", { key: "paper", version: 1, value: "extra" }));
  const rev = (await rpc("both", { topic: "connections", rev: 0 }, "watch")).value.find((w) => w.id === room).replica;
  const copy = await rpc("both", { op: "recover", room, revision: rev, name: "Owner", title: "Recovered" });
  const restored = await rpc("both", { op: "read", room: copy });
  assert.equal(restored.room.members.filter((m) => !m.revoked).length, 1);
  const restoredLink = (await rpc("both", { topic: "connections", rev: 0 }, "watch")).value.find(w=>w.id===copy);
  assert.deepEqual(await access("both", "list", { room: copy, anchor:restoredLink.anchor }), []);
  console.log("PASS: no workflow file in any installation. Collection edit, denial, recovery and fresh authority.");
}

if (process.argv.includes("--placements")) {
  const links = async (role) => (await rpc(role, { topic: "connections", rev: 0 }, "watch")).value;
  const room = (await links("brain"))[0].id;
  const { room: r } = await rpc("brain", {
    room,
    op: "newSpace",
    title: "Schedule",
    program: {
      owner: "orders",
      files: {
        "main.js": `import {View,div} from 'gpui-kit';export default class Orders extends View { render(cx){return div().child('Delivery on Friday');} }`,
      },
    },
    data: { revision: 0, values: {} },
  });
  const space = r.spaces.at(-1).id;
  for (const role of ["client", "both"]) {
    const { anchor } = (await links(role)).find((l) => l.id === room);
    const id = await rpc(role, { op: "place", room, anchor, space, name: role === "client" ? "Deliveries" : "Orders" });
    console.log(role, id);
    if (role === "both") {
      await rpc(role, { space: id, within: "shared" }, "space.move");
      await rpc(role, { space: id, within: null }, "space.move");
      await rpc(role, { space: id, name: "Dispatch" }, "space.rename");
    }
  }
  {
    const room = await rpc("both", { op: "new", title: "Schedule", name: "Bob" });
    const host = (op, extra) => rpc("both", { room, op, ...extra });
    await host("listen", { host: "127.0.0.1" });
    await rpc("client", { op: "join", name: "Terry", invite: await host("invite", { role: "worker" }) });
    const r = await host("newSpace", {
      title: "Schedule",
      program: {
        owner: "orders",
        files: {
          "main.js": `import {View,div} from 'gpui-kit';export default class Orders extends View { render(cx){return div().child('Pickup on Thursday');} }`,
        },
      },
      data: { revision: 0, values: {} },
    });
    const space = r.room.spaces[0].id;
    for (const role of ["both", "client"]) {
      const { anchor } = (await links(role)).find((l) => l.id === room);
      const id = await rpc(role, {
        op: "place",
        room,
        anchor,
        space,
        name: role === "client" ? "Collections" : "Warehouse",
      });
      if (role === "client") await rpc(role, { op: "up", room, anchor, space });
      else {
        assert.match(id, /^linked-/);
        await rpc("both", { space: id }, "space.delete");
        assert.equal((await host("read")).room.spaces[0].id, space);
      }
    }
    const pins = (await links("client")).flatMap((l) => l.pins).sort((a, b) => a.order - b.order);
    assert.deepEqual(
      pins.map((p) => p.name),
      ["Collections", "Deliveries"],
    );
    console.log("PASS: identical source titles, independent homes, local move, rename, rearrange and delete.");
  }
}
