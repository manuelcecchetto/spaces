// This computer's agent working in another computer's shared spaces (`paired.ts`), over the real sealed link
// (`remote.ts`) with that computer's sharing checked there (`shown.ts`). One process plays both: the "other
// computer" serves, and a pairing written as `src/sides.rs` writes it (`<home> Client/pairing.json`) dials it.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = mkdtempSync(join(tmpdir(), "paired-"));
const home = join(root, "Spaces");
process.env.SPACES_HOME = home;
process.env.SPACES_REMOTE_PORT = String(40000 + Math.floor(Math.random() * 20000));
for (const space of ["board", "private"]) {
	mkdirSync(join(home, "live", "spaces", space), { recursive: true });
	writeFileSync(join(home, "live", "spaces", space, "main.js"), `export const name = "${space}";\n`);
}
writeFileSync(join(home, "shown.json"), "{}\n");

const { handle, invoke } = await import("../src/rpc.ts");
const { startRemote } = await import("../src/remote.ts");
const { startShown } = await import("../src/shown.ts");
const { askPaired, closePaired, pairedComputers } = await import("../src/paired.ts");
const store = new Map<string, unknown>([["board/answers", [{ id: "a" }]], ["private/notes", "secret"]]);
handle("data.get", (params) => (store.get(String(params.key)) ?? null) as never);
handle("data.set", (params) => (store.set(String(params.key), params.value), null));
handle("data.keys", () => [...store.keys()].map((key) => ({ key })) as never);
startRemote();
startShown();

const pairing = (await invoke("remote.pair", { name: "Viewer" })) as { port: number; id: string; key: string };
await invoke("spaces.showOn", { space: "board", device: pairing.id });
mkdirSync(join(root, "Spaces Client"), { recursive: true });
writeFileSync(join(root, "Spaces Client", "pairing.json"), JSON.stringify({ port: pairing.port, hosts: ["127.0.0.1"], id: pairing.id, key: pairing.key, name: "HAL" }));
// The listener and the brain's topics hold the process open, as in remote.test.ts.
after(() => (closePaired(), setImmediate(() => process.exit(0))));

test("a pairing kept beside this home is found by its folder and name", () => {
	assert.deepEqual(pairedComputers().map((one) => [one.side, one.name]), [["Spaces Client", "HAL"]]);
});

test("the agent reads and writes a shared space's data on the computer it lives on", async () => {
	assert.deepEqual(await askPaired("Spaces Client", "data.get", { key: "board/answers" }), [{ id: "a" }]);
	await askPaired("Spaces Client", "data.set", { key: "board/answers", value: [{ id: "b" }] });
	assert.deepEqual(store.get("board/answers"), [{ id: "b" }]);
});

test("what is not shared is refused there, and listing keys shows only the shared space's", async () => {
	await assert.rejects(askPaired("Spaces Client", "data.get", { key: "private/notes" }), /not shared/);
	await assert.rejects(askPaired("Spaces Client", "data.set", { key: "private/notes", value: "x" }), /not shared/);
	assert.equal(store.get("private/notes"), "secret");
	assert.deepEqual(await askPaired("Spaces Client", "data.keys", {}), [{ key: "board/answers" }]);
	assert.deepEqual(await askPaired("Spaces Client", "spaces.shown", {}), [{ space: "board", name: "board", icon: null }]);
});

test("a computer this one is not paired to is said plainly", async () => {
	await assert.rejects(askPaired("Nowhere", "data.get", { key: "board/answers" }), /not paired/);
});
