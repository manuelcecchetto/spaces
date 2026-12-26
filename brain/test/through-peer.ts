// A separate brain per worker. Only local test controls travel on the parent
// port. Both device hops go over remote.ts, including all watches and writes.
import { mock } from "node:test";
import { parentPort } from "node:worker_threads";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { commitData, describeKeys, getData, loadData, setData } from "../src/data.ts";
import { STORAGE } from "../src/home.ts";
import { pagesRoot, forward } from "../src/pages.ts";
import { Frames, startRemote } from "../src/remote.ts";
import { handle, invoke, settled, unhandle, type Json } from "../src/rpc.ts";
import { startMultiplayer } from "../src/multiplayer.ts";
import { startShown } from "../src/shown.ts";
import { startThrough } from "../src/through.ts";
import { follow, followers, provideStore } from "../src/topics.ts";

const harness = await Harness.open(await openNodeSqliteStorage(STORAGE), { registry: createRegistry(), models: { getAuth: async () => undefined }, env: () => undefined } as never, context);
provideStore(topic => loadData(harness, topic.slice(5), context));
handle("watch", p => follow(String(p.topic), Number(p.rev ?? 0), p.epoch as string | undefined));
handle("data.get", p => getData(harness, String(p.key), context));
let held: ReturnType<typeof Promise.withResolvers<void>> | undefined;
let writes = 0;
handle("data.set", async p => {
	await setData(harness, String(p.key), p.value, context);
	writes++;
	await held?.promise;
	return null;
});
handle("data.keys", () => describeKeys(harness, context) as Promise<Json>);
handle("data.commit", p => commitData(harness, p, context) as Promise<Json>);
handle("pages.root", pagesRoot);
handle("pages.request", forward);
// Count even requests the source would reject before dispatching to a handler.
let frames = 0;
const read = Frames.prototype.read;
Frames.prototype.read = function* (chunk) {
	for (const frame of read.call(this, chunk)) { frames++; yield frame; }
};
startRemote();
startShown();
startMultiplayer(harness, context, async () => { throw Error("No model"); });
startThrough();
settled();
parentPort!.on("message", async ({ method, params }) => {
	try {
		let result;
		if (method === "older") { unhandle("data.commit"); unhandle("remote.me"); }
		else if (method === "frames") result = frames;
		else if (method === "hold") { held = Promise.withResolvers<void>(); writes = 0; }
		else if (method === "writes") result = writes;
		else if (method === "release") { held?.resolve(); held = undefined; }
		else if (method === "clock") {
			mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.now() });
			mock.method(performance, "now", () => Date.now());
		}
		else if (method === "tick") mock.timers.tick(params.ms);
		else if (method === "advance") { mock.timers.tick(21_000); mock.timers.reset(); mock.restoreAll(); }
		else if (method === "followers") result = followers();
		else result = await invoke(method, params);
		parentPort!.postMessage({ result });
	} catch (error) { parentPort!.postMessage({ error: String(error) }); }
});
