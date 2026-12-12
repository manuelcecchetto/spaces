// No external service. The real exchange, with a stub for the disconnected renderer and a relay in memory.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import explore, { collect } from "../../seed/brain/explore.mjs";
import { digest, route, verifyCard, verifySource } from "../../seed/brain/explore/wire.mjs";

const home = mkdtempSync(join(tmpdir(), "explore-"));
const app = join(home, "live");
const root = join(app, "spaces", "garden");
mkdirSync(join(root, "pages"), { recursive: true });
mkdirSync(join(app, "lib"));
after(() => rmSync(home, { recursive: true, force: true }));
const main = `import { View } from "gpui-kit";
import { data } from "../../lib/brain.js";
import { seed } from "./garden-tools.js";
export const name = "Garden";
export const icon = "leaf";
const SPACE = "garden";
export default class Garden extends View {
  init(_, cx) { data.follow(cx, "garden/plants", () => {}); }
}
`;
const put = (name: string, value: string) => writeFileSync(join(root, name), value);

test("the release is just the view, pages and imports; discard private paths and unrelated files", async () => {
	put("main.js", main + '// /home/runner/Private garden\n// ~/private\n// C:\\Users\\tester\\private\n');
	put("pages/day.js", 'import { seed } from "../garden-tools.js";');
	put("garden-tools.js", "export const seed = 1;");
	for (const name of ["records.json", "SPACE.md", "commands.json", "update.js", ".env", "draft.js"]) put(name, "private");
	const bundle = await collect(app, "garden");
	assert.equal(bundle.removed, 3);
	assert.doesNotMatch(bundle.source, /private|tester/i);
	assert.deepEqual(bundle.files.map(([file]) => file), ["garden-tools.js", "main.js", "pages/day.js"]);
	assert.equal((await collect(app, "garden")).version, bundle.version);
	await assert.rejects(collect(app, "../garden"));
	for (const extra of ['const apiKey = "private";', '// agent@spaces.local', 'import "../other/main.js";', 'import "./update.js";', 'const src = "uploads/photo.png";', 'data.follow(cx, "neighbour/items", callback);']) {
		put("main.js", main + extra);
		await assert.rejects(collect(app, "garden"));
	}
	put("main.js", main + 'import "./linked.js";');
	symlinkSync(join(root, "records.json"), join(root, "linked.js"));
	await assert.rejects(collect(app, "garden"), /regular script/);
	put("main.js", main);
});

test("even correctly hashed sources must have safe, sorted, unique names", async () => {
	for (const file of ["../escape.js", "main.js", "update.js", "pages/../../main.js", "commands.json", "SPACE.md", "pages\\a.js"]) {
		const source = JSON.stringify([["main.js", main], [file, ""]]);
		await assert.rejects(verifySource(await digest(source), source));
	}
});

test("preview never sends; confirmation pins the relay and files; verified copies rekey data, require trust and install once", async () => {
	const host = join(home, "host.sh");
	// The fake check writes just the PNG framing the app accepts; the real renderer is tried on a scratch home.
	const header = "89504e470d0a1a0a0000000d494844520000023000000118080600000000000000";
	const chunks = "0000000049444154000000000000000049454e4400000000";
	const png = Buffer.from(header + chunks, "hex").toString("base64");
	writeFileSync(host, `#!/bin/sh\n[ "$1" = check-views ] && [ "$3" = --picture ] && [ ! -e "$2/spaces/garden/records.json" ] || exit 1\nnode -e 'require("fs").writeFileSync(".check.png",Buffer.from("${png}","base64"))'\n`);
	chmodSync(host, 0o755);
	process.env.SPACES_HOST_EXE = host;
	const handlers: Record<string, (params: any) => Promise<any>> = {};
	let origin = "https://relay.example.invalid";
	const installed: any[] = [];
	explore({ home, app, secret: (key: string) => key === "explore_relay" ? origin : key.startsWith("share_") ? "guest-only" : null,
		method: (name: string, fn: any, _: string, options: { hostOnly: boolean }) => { assert.ok(options.hostOnly); handlers[name] = fn; },
		call: (name: string, params: any) => { assert.equal(name, "space.install"); installed.push(params); },
	});
	let calls = 0;
	let packet: any;
	const saved = globalThis.fetch;
	globalThis.fetch = async (url, init) => {
		calls++;
		assert.equal(new Headers(init?.headers).has("authorization"), false);
		assert.equal(init?.redirect, "error");
		if (init?.body) {
			assert.equal(url, origin + route);
			packet = JSON.parse(String(init.body));
			return Response.json({ version: packet.card.version });
		}
		if (url === origin + route) return Response.json({ cards: [packet.card, { ...packet.card, name: "changed" }] });
		assert.equal(url, `${origin}${route}/${packet.card.version}`);
		return new Response(packet.source);
	};
	try {
		const draft = await handlers.preview!({ space: "garden" });
		const ticket = draft.ticket;
		await assert.rejects(handlers.publish!({ ticket }));
		origin = "https://other.example.invalid";
		await assert.rejects(handlers.publish!({ ticket, confirmed: true }));
		origin = draft.origin;
		assert.equal(calls, 0);
		put("main.js", main + "// not reviewed");
		await handlers.publish!({ ticket, confirmed: true });
		assert.equal(calls, 1);
		assert.doesNotMatch(JSON.stringify(packet), /private|not reviewed|PRIVATE KEY/);
		await assert.rejects(handlers.publish!({ ticket, confirmed: true }));
		const { cards, skipped } = await handlers.list!({});
		assert.equal(cards.length, 1);
		assert.equal(skipped, 1);
		const listing = cards[0];
		await assert.rejects(verifyCard({ ...listing, space: "different" }));
		const source = packet.source;
		packet.source = "[]";
		await assert.rejects(handlers.inspect!({ listing, origin }), /don’t match/);
		packet.source = source;
		const incoming = await handlers.inspect!({ listing, origin });
		await assert.rejects(handlers.install!({ ticket: incoming.ticket }));
		assert.equal(installed.length, 0);
		await handlers.install!({ ticket: incoming.ticket, trusted: true });
		const { space, files } = installed[0];
		assert.notEqual(space, "garden");
		assert.ok(files["main.js"].includes(`"${space}/plants"`));
		assert.ok(files["main.js"].includes(`const SPACE = "${space}";`));
		assert.equal(JSON.parse(files["origin.json"]).version, draft.version);
		await assert.rejects(handlers.install!({ ticket: incoming.ticket, trusted: true }));
	} finally { globalThis.fetch = saved; }
});
