// A phone's sealed connection (`remote.ts`): pairing, a session, and what is refused.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "remote-"));
process.env.SPACES_HOME = home;
process.env.SPACES_REMOTE_PORT = String(40000 + Math.floor(Math.random() * 20000));
mkdirSync(join(home, "live", "spaces", "a"), { recursive: true });
writeFileSync(join(home, "live", "main.js"), "export default 1;\n");
writeFileSync(join(home, "live", "spaces", "a", "main.js"), "// a\n");
writeFileSync(join(home, "secret.txt"), "not for phones");

const { caller, handle, invoke } = await import("../src/rpc.ts");
const { listFiles, open, pairLink, reachable, readWithin, seal, sessionKeys, startRemote } = await import("../src/remote.ts");
const { current, follow, followers, publish, seed, wait } = await import("../src/topics.ts");
const awaitedMirror = await import("../src/remote.ts");
handle("test.echo", (params) => params.text ?? null);
startRemote();

type Pairing = { port: number; hosts: string[]; id: string; key: string; name?: string; host: string };

/** A phone: the hello, the Mac's nonce, then sealed requests. */
async function session(
	pairing: Pairing,
	tamper = false,
): Promise<{ ask: (method: string, params?: object) => Promise<unknown>; socket: Socket; closed: Promise<void>; notices: Record<string, unknown>[]; refusal?: Record<string, unknown>; unasked: Promise<Record<string, unknown>> }> {
	const socket = connect(pairing.port, "127.0.0.1");
	await new Promise<void>((resolve, reject) => (socket.once("connect", resolve), socket.once("error", reject)));
	const mine = randomBytes(16);
	socket.write(`${JSON.stringify({ v: 1, id: pairing.id, nonce: mine.toString("base64") })}\n`);
	let buffered = Buffer.alloc(0);
	let keys: { up: Buffer; down: Buffer } | undefined;
	let sent = 0n;
	let received = 0n;
	const waiting = new Map<number, (value: unknown) => void>();
	let told: (message: Record<string, unknown>) => void = () => {};
	const unasked = new Promise<Record<string, unknown>>((resolve) => (told = resolve));
	const notices: Record<string, unknown>[] = [];
	let refusal: Record<string, unknown> | undefined;
	const ready = new Promise<void>((resolve) => {
		socket.on("data", (chunk: Buffer) => {
			buffered = Buffer.concat([buffered, chunk]);
			if (keys === undefined) {
				const end = buffered.indexOf(0x0a);
				if (end < 0) return;
				const hello = JSON.parse(buffered.subarray(0, end).toString());
				if (hello.refused) { refusal = hello; return; }
				const theirs = Buffer.from(hello.nonce, "base64");
				buffered = buffered.subarray(end + 1);
				keys = sessionKeys(Buffer.from(pairing.key, "base64"), mine, theirs);
				resolve();
			}
			while (buffered.length >= 4 && buffered.length >= 4 + buffered.readUInt32BE(0)) {
				const length = buffered.readUInt32BE(0);
				let message: { id?: number; error?: unknown; result?: unknown };
				try {
					message = JSON.parse(open(keys.down, received++, buffered.subarray(4, 4 + length)).toString());
				} catch {
					// Not sealed with this phone's key: the phone (`Opened` in `src/remote.rs`) ends the connection.
					socket.destroy();
					return;
				}
				buffered = buffered.subarray(4 + length);
				if (message.id === undefined) { notices.push(message); told(message); }
				else waiting.get(message.id)?.(message.error ?? message.result);
			}
		});
	});
	const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
	await Promise.race([ready, closed]);
	let n = 0;
	const ask = (method: string, params: object = {}) =>
		new Promise<unknown>((resolve) => {
			const id = ++n;
			waiting.set(id, resolve);
			const frame = seal(keys!.up, sent++, Buffer.from(JSON.stringify({ id, method, params })));
			if (tamper) frame[frame.length - 1] ^= 1;
			socket.write(frame);
		});
	return { ask, socket, closed, unasked, notices, refusal };
}

test("forgetting the only connected phone sends its sealed notice before the listener stops", async () => {
	const pairing = (await invoke("remote.pair", { name: "Live" })) as Pairing;
	const { ask, closed, notices } = await session(pairing);
	assert.equal(await ask("test.echo", { text: "up" }), "up");
	const listed = () => (current("remote/devices").value as { id: string; connected: boolean }[]).find((one) => one.id === pairing.id);
	assert.equal(listed()?.connected, true);
	assert.equal((await invoke("remote.devices", {}) as unknown[]).length, 1);
	await invoke("remote.unpair", { id: pairing.id });
	await Promise.race([closed, new Promise((_, reject) => setTimeout(() => reject(new Error("still connected after it was forgotten")), 2000))]);
	assert.equal(listed(), undefined);
	assert.deepEqual(notices.at(-1), { forgotten: true }, "last sealed frame precedes EOF");
});

test("a paired phone opens a session and is answered, sealed", async () => {
	const pairing = (await invoke("remote.pair", { name: "Test phone" })) as Pairing;
	assert.equal(Buffer.from(pairing.key, "base64").length, 32);
	const { ask, socket } = await session(pairing);
	assert.equal(await ask("test.echo", { text: "hello\u2028there" }), "hello\u2028there");
	assert.equal(await ask("test.echo", { text: "twice" }), "twice");
	socket.destroy();
	const devices = (await invoke("remote.devices", {})) as { name: string; seen: number | null }[];
	assert.ok(devices.some((one) => one.name === "Test phone" && one.seen !== null));
	assert.ok(!JSON.stringify(devices).includes(pairing.key), "the list never carries a key");
});

test("a phone is told where the Mac is now at every connection, sealed, so it follows a new address", async () => {
	const pairing = (await invoke("remote.pair", { name: "Moving" })) as Pairing;
	// The phone was paired when the Mac had other addresses: it still reaches it, and learns the new ones.
	const { unasked, socket } = await session({ ...pairing, hosts: ["Old.local", "100.64.0.9"] });
	const where = (await Promise.race([unasked, new Promise((_, reject) => setTimeout(() => reject(new Error("not told")), 2000))])) as { hosts: string[]; port: number };
	assert.deepEqual(where.hosts, pairing.hosts);
	assert.equal(where.port, pairing.port);
	assert.equal("id" in where, false, "no id, so a phone from before reads past it");
	socket.destroy();
});

test("an unknown device gets only a refusal; a wrong key or broken frame gets no RPC answer", async () => {
	const pairing = (await invoke("remote.pair", {})) as Pairing;
	const stranger = await session({ ...pairing, id: "not-a-device" });
	await stranger.closed;
	assert.deepEqual(stranger.refusal, { refused: "unknown-device", host: pairing.host });
	const wrongKey = await session({ ...pairing, key: randomBytes(32).toString("base64") });
	// The hello succeeds (the Mac cannot tell yet), but the first sealed request closes the connection unanswered.
	let answered = false;
	void wrongKey.ask("test.echo", { text: "x" }).then(() => (answered = true));
	await wrongKey.closed;
	assert.equal(answered, false);
	const tampered = await session(pairing, true);
	void tampered.ask("test.echo", { text: "x" }).then(() => (answered = true));
	await tampered.closed;
	assert.equal(answered, false);
});

test("pairing an iPhone keeps a computer's link copied before it, and replaces only an unused pairing of its own kind", async () => {
	const computer = (await invoke("remote.pair", { name: "Computer" })) as Pairing;
	const firstCode = (await invoke("remote.pair", { name: "iPhone" })) as Pairing;
	const code = (await invoke("remote.pair", { name: "iPhone" })) as Pairing;
	// The link copied for the computer still opens a session after an iPhone's code was shown.
	const opened = await session(computer);
	assert.equal(await opened.ask("test.echo", { text: "still works" }), "still works");
	// The code shown first was replaced by the second: only the one on the screen works.
	const stale = await session(firstCode);
	await stale.closed;
	const phone = await session(code);
	assert.equal(await phone.ask("test.echo", { text: "phone" }), "phone");
	opened.socket.destroy();
	phone.socket.destroy();
});

test("a request knows which device sent it, and a device names and profiles itself alone", async () => {
	// A pairing never used is replaced by the next, so each connects before the next is paired.
	const pairing = (await invoke("remote.pair", { name: "Anna" })) as Pairing;
	const { ask, socket } = await session(pairing);
	await ask("remote.me");
	const other = (await invoke("remote.pair", { name: "Other" })) as Pairing;
	const theirs = await session(other);
	handle("test.caller", () => caller());
	assert.equal(await ask("test.caller"), pairing.id);
	assert.equal(await invoke("test.caller", {}), "host", "this Mac's own requests are the host's");
	assert.deepEqual(((await ask("remote.me")) as { id: string }).id, pairing.id);
	assert.equal(await ask("remote.profile", { profile: { photo: "uploads/me.jpg" } }), null);
	assert.equal(await ask("remote.name", { name: "Anna's iPhone" }), null);
	// Another device cannot change it; this Mac can.
	assert.match(String(await theirs.ask("remote.name", { id: pairing.id, name: "x" })), /only its own/);
	await invoke("remote.name", { id: other.id, name: "Renamed here" });
	const listed = (await invoke("remote.devices", {})) as { id: string; name: string; profile: Record<string, unknown> }[];
	const mine = listed.find((one) => one.id === pairing.id)!;
	assert.equal(mine.name, "Anna's iPhone");
	assert.deepEqual(mine.profile, { photo: "uploads/me.jpg" });
	assert.equal(listed.find((one) => one.id === other.id)?.name, "Renamed here");
	assert.match(String(await ask("remote.profile", { profile: { photo: "x".repeat(20_000) } })), /at most/);
	await invoke("remote.profile", { profile: { colour: "blue" } });
	assert.deepEqual((current("remote/host").value as { profile: unknown }).profile, { colour: "blue" });
	socket.destroy();
	theirs.socket.destroy();
});

test("what a device presses never acts on this computer: opening, showing and the file dialog are refused for it", async () => {
	const { as } = await import("../src/rpc.ts");
	const { device, onlyHere } = await import("../src/device.ts");
	const { openWith, reveal } = await import("../src/system.ts");
	const { choose } = await import("../src/files.ts");
	const { readFile } = await import("../src/open.ts");
	// A file a link names, outside the app's home (whose own files a device is never sent).
	const linked = mkdtempSync(join(tmpdir(), "note-"));
	writeFileSync(join(linked, "note.md"), "for the device to open itself");
	handle("test.device", () => device());
	handle("test.only", () => (onlyHere("Showing a folder"), "done"));
	// Through the brain's own work too: an addition's `brain.call` runs `as` another caller, and is still the device's.
	handle("test.nested", () => as("addition:x", () => device()));
	handle("test.open", () => (openWith(join(linked, "note.md")), "opened"));
	handle("test.reveal", () => (reveal(join(linked, "note.md")), "shown"));
	handle("test.pick", () => choose({}));
	handle("test.read", (params) => readFile(params.path));
	const pairing = (await invoke("remote.pair", { name: "PC" })) as Pairing;
	const { ask, socket } = await session(pairing);
	assert.equal(await ask("test.device"), pairing.id);
	assert.equal(await ask("test.nested"), pairing.id);
	for (const method of ["test.only", "test.open", "test.reveal", "test.pick"])
		assert.match(String(await ask(method)), /asked from another device/, `${method} must be refused for a device`);
	// It gets the file instead, to open on its own computer.
	const file = (await ask("test.read", { path: join(linked, "note.md") })) as { name: string; data: string; size: number };
	assert.equal(file.name, "note.md");
	assert.equal(Buffer.from(file.data, "base64").toString(), "for the device to open itself");
	assert.match(String(await ask("test.read", { path: linked })), /is a folder/);
	// This computer's own window is not a device: nothing is refused for it.
	assert.equal(await invoke("test.device", {}), null);
	assert.equal(await invoke("test.only", {}), "done");
	socket.destroy();
});

test("each window has its own place: a device looking at a space does not move this computer's person there", async () => {
	const { emitUi, whereIs } = await import("../src/ui.ts");
	handle("test.here", (params) => (emitUi("here", params.value ?? null), null));
	await invoke("test.here", { value: { space: "diet", chat: null, trail: [] } });
	const pairing = (await invoke("remote.pair", { name: "Phone" })) as Pairing;
	const { ask, socket } = await session(pairing);
	await ask("test.here", { value: { space: "slack", chat: 7, trail: [] } });
	assert.equal(whereIs().space, "diet");
	assert.equal(whereIs(pairing.id).space, "slack");
	assert.equal((current("here").value as { space: string }).space, "diet", "the here topic is this computer's window");
	// Work that is at no window (an updater) is told where this computer's person is.
	assert.equal(whereIs("update:weather").space, "diet");
	socket.destroy();
});

test("an unpaired phone can no longer connect", async () => {
	const pairing = (await invoke("remote.pair", {})) as Pairing;
	await invoke("remote.unpair", { id: pairing.id });
	const gone = await session(pairing);
	await gone.closed;
});

test("a phone mirrors the published app and nothing outside it", () => {
	const files = listFiles(join(home, "live")).map(([path]) => path);
	assert.deepEqual(files, ["main.js", "spaces/a/main.js"]);
	assert.equal(readWithin(join(home, "live"), "spaces/a/main.js").toString(), "// a\n");
	for (const bad of ["../secret.txt", "/etc/hosts", "spaces/../../secret.txt"]) assert.throws(() => readWithin(join(home, "live"), bad), bad);
	assert.rejects(() => invoke("remote.file", { root: "home", path: "secret.txt" }) as Promise<unknown>);
});

test("a phone gets only what it runs, marked by what each file holds", () => {
	const live = join(home, "live");
	const extra = ["gpui-kit.d.ts", "jsconfig.json", "spaces/a/gpui-kit.d.ts", "spaces/a/web/index.html", "spaces/a/SPACE.md"];
	mkdirSync(join(live, "spaces", "a", "web"), { recursive: true });
	for (const name of extra) writeFileSync(join(live, name), "for the agent or the Mac\n");
	try {
		assert.deepEqual(
			listFiles(live).map(([path]) => path),
			["main.js", "spaces/a/main.js"],
			"declarations, notes and a web page stay on the Mac",
		);
		const [, size, stamp] = listFiles(live).find(([path]) => path === "main.js") ?? [];
		assert.equal(size, "export default 1;\n".length);
		// A publish writes the same file again: a new time of change, the same stamp.
		utimesSync(join(live, "main.js"), new Date(), new Date(Date.now() + 60_000));
		assert.equal(listFiles(live).find(([path]) => path === "main.js")?.[2], stamp, "the same content, the same stamp");
		writeFileSync(join(live, "main.js"), "export default 2;\n");
		assert.notEqual(listFiles(live).find(([path]) => path === "main.js")?.[2], stamp, "another content of the same size, another stamp");
	} finally {
		writeFileSync(join(live, "main.js"), "export default 1;\n");
		for (const name of extra) rmSync(join(live, name), { force: true });
		rmSync(join(live, "spaces", "a", "web"), { recursive: true, force: true });
	}
	const uploads = join(home, "uploads");
	mkdirSync(join(uploads, "tile"), { recursive: true });
	writeFileSync(join(uploads, "ab12cd34-Receipt.pdf"), "%PDF");
	writeFileSync(join(uploads, "ab12cd34-Meal.jpg"), "jpeg");
	writeFileSync(join(uploads, "tile", "ab12cd34-Meal.jpg.jpg"), "jpg");
	assert.deepEqual(listFiles(uploads, "uploads"), [
		["ab12cd34-Meal.jpg", 4, 0],
		["tile/ab12cd34-Meal.jpg.jpg", 3, 0],
	], "the pictures, which a phone shows; a document it only names");
});

test("a frame opens only with its key and counter", () => {
	const keys = sessionKeys(randomBytes(32), randomBytes(16), randomBytes(16));
	const frame = seal(keys.up, 3n, Buffer.from("hi"));
	const body = frame.subarray(4);
	assert.equal(open(keys.up, 3n, body).toString(), "hi");
	assert.throws(() => open(keys.up, 4n, body));
	assert.throws(() => open(keys.down, 3n, body));
});

test("the pairing is also the link a phone's Camera opens, and its QR code", async () => {
	const pairing = (await invoke("remote.pair", { name: "Linked" })) as Pairing & { link: string; qr: string[] };
	assert.equal(pairing.link, pairLink(pairing));
	const [scheme, fragment] = pairing.link.split("#");
	assert.equal(scheme, "spaces://pair");
	const fields = Object.fromEntries(fragment.split("&").map((pair) => pair.split("=")));
	assert.equal(Number(fields.p), pairing.port);
	assert.equal(decodeURIComponent(fields.i), pairing.id);
	assert.equal(Buffer.from(fields.k, "base64url").toString("base64"), pairing.key);
	assert.deepEqual(fields.h.split(",").map(decodeURIComponent), pairing.hosts);
	assert.ok(!pairing.hosts.some((host) => host.startsWith("169.254.")), "no link-local address");
	assert.ok(typeof pairing.name === "string" && pairing.name !== "", "the link names this computer");
	assert.equal(decodeURIComponent(fields.n), pairing.name);
	assert.match(pairing.host, /^[0-9a-f-]{36}$/);
	assert.equal(fields.host, pairing.host);
	assert.equal(JSON.parse(readFileSync(join(home, "remote.json"), "utf8")).host.id, pairing.host);
	const next = await invoke("remote.pair", {}) as Pairing;
	assert.equal(next.host, pairing.host);
	assert.notEqual(next.id, pairing.id);
	assert.ok(pairing.qr.length >= 21 && pairing.qr.every((row) => row.length === pairing.qr.length && /^[01]+$/.test(row)));
});

test("showing the code again replaces a pairing never used, and keeps one that connected", async () => {
	const used = (await invoke("remote.pair", { name: "Used" })) as Pairing;
	const { socket } = await session(used);
	// Of the same kind: Settings › Devices names every code "iPhone" (a computer's link "Computer").
	const unused = (await invoke("remote.pair", { name: "iPhone" })) as Pairing;
	const again = (await invoke("remote.pair", { name: "iPhone" })) as Pairing;
	const ids = ((await invoke("remote.devices", {})) as { id: string }[]).map((one) => one.id);
	assert.ok(ids.includes(used.id) && ids.includes(again.id));
	assert.ok(!ids.includes(unused.id), "the code shown before and never scanned works no more");
	const refused = await session(unused);
	await refused.closed;
	socket.destroy();
});

test("a phone is given the addresses it can reach, Tailscale's last", () => {
	assert.deepEqual(reachable(["100.101.102.103", "169.254.10.20", "192.168.0.10", "10.0.0.4", "100.127.0.1", "100.128.0.1"]), [
		"192.168.0.10",
		"10.0.0.4",
		"100.128.0.1",
		"100.101.102.103",
		"100.127.0.1",
	]);
});

test("only this computer pairs, forgets, sets secrets, starts over, plays input or signs out; a device is refused in one place", async () => {
	const { isHostOnly, unhandle } = await import("../src/rpc.ts");
	const { addition } = await import("../src/additions.ts");
	// The brain's own marks are made where each method is handled (`HOST_ONLY` in brain.ts, remote.ts here); these
	// stand-ins carry the same mark, so what is tested is the one check every request goes through.
	for (const method of ["secrets.set", "secrets.remove", "app.reset", "dev.input", "providers.logout"]) handle(method, () => "done", undefined, { hostOnly: true });
	assert.ok(isHostOnly("remote.pair") && isHostOnly("remote.unpair"), "pairing is marked where it is handled");
	const pairing = (await invoke("remote.pair", { name: "Teammate" })) as Pairing;
	const { ask, socket } = await session(pairing);
	for (const method of ["remote.pair", "remote.unpair", "secrets.set", "secrets.remove", "app.reset", "dev.input", "providers.logout"])
		assert.match(String(await ask(method, { id: "x", name: "k", value: "v" })), /for the computer Spaces runs on/, `${method} must be refused for a device`);
	// Through work it sets off too: an addition's `brain.call` on its behalf.
	handle("test.relay", (params) => invoke(String(params.method), {}));
	assert.match(String(await ask("test.relay", { method: "secrets.set" })), /for the computer Spaces runs on/);
	// Everything else stays open to it, and this computer calls the marked ones as before.
	assert.equal(await ask("test.echo", { text: "open" }), "open");
	assert.equal(await invoke("secrets.set", {}), "done");
	assert.equal(await invoke("dev.input", {}), "done");
	// An addition marks its own; its other methods stay open.
	const made = addition("vault", true);
	made.brain.method("open", () => "shown");
	made.brain.method("unlock", () => "unlocked", "Only here.", { hostOnly: true });
	assert.equal(await ask("vault.open"), "shown");
	assert.match(String(await ask("vault.unlock")), /for the computer Spaces runs on/);
	assert.equal(await invoke("vault.unlock", {}), "unlocked");
	// Taken away and handled again without the mark, it is open again: the mark goes with the handler.
	unhandle("vault.unlock");
	assert.equal(isHostOnly("vault.unlock"), false);
	socket.destroy();
});

test("files.read never sends a device the app's own files or the usual credentials; any other linked file it does", async () => {
	const { readFile, kept } = await import("../src/open.ts");
	const { homedir } = await import("node:os");
	handle("test.readfile", (params) => readFile(params.path));
	writeFileSync(join(home, "remote-copy.json"), "{}");
	writeFileSync(join(home, "secrets.json"), "{\"exa\":\"k\"}");
	writeFileSync(join(home, "config.json"), "{}");
	mkdirSync(join(home, "uploads"), { recursive: true });
	writeFileSync(join(home, "uploads", "ab12cd34-Photo.jpg"), "jpeg");
	const outside = mkdtempSync(join(tmpdir(), "linked-"));
	writeFileSync(join(outside, "report.pdf"), "%PDF");
	const pairing = (await invoke("remote.pair", { name: "Reader" })) as Pairing;
	const { ask, socket } = await session(pairing);
	for (const path of [join(home, "remote.json"), join(home, "secrets.json"), join(home, "config.json"), join(home, "brain.sqlite"), `${home}/live/../remote.json`])
		assert.match(String(await ask("test.readfile", { path })), /not sent to another device/, `${path} must be refused`);
	assert.match(String(await ask("test.readfile", { path: "~/.ssh/id_ed25519" })), /not sent to another device/);
	assert.ok(kept(join(homedir(), ".ssh", "id_ed25519")) !== null && kept(join(homedir(), ".pi", "agent", "auth.json")) !== null);
	assert.equal(kept(join(homedir(), "Documents", "plan.md")), null);
	// What a link names, the published app and the uploads stay readable.
	assert.equal(((await ask("test.readfile", { path: join(outside, "report.pdf") })) as { name: string }).name, "report.pdf");
	assert.equal(((await ask("test.readfile", { path: "uploads/ab12cd34-Photo.jpg" })) as { name: string }).name, "Photo.jpg");
	assert.equal(((await ask("test.readfile", { path: join(home, "live", "main.js") })) as { name: string }).name, "main.js");
	// This computer's own window is not restricted.
	assert.equal((readFile(join(home, "secrets.json")) as { name: string }).name, "secrets.json");
	socket.destroy();
	rmSync(outside, { recursive: true, force: true });
});

test("a device's web page writes as that device, not as this computer", async () => {
	const { forward, pagesRoot } = await import("../src/pages.ts");
	// A stand-in for the data: it answers who wrote.
	handle("data.set", () => caller());
	handle("test.page", (params) => forward(params));
	handle("test.pageRoot", pagesRoot);
	const localPath = `${new URL(await pagesRoot()).pathname}/call/data.set`;
	const body = Buffer.from(JSON.stringify({ key: "a/x", value: 1 })).toString("base64");
	const pairing = (await invoke("remote.pair", { name: "Page" })) as Pairing;
	const { ask, socket } = await session(pairing);
	const path = `${new URL(String(await ask("test.pageRoot"))).pathname}/call/data.set`;
	const reply = (await ask("test.page", { method: "POST", path, headers: { "content-type": "application/json" }, body })) as { body: string };
	assert.equal(JSON.parse(Buffer.from(reply.body, "base64").toString()).result, pairing.id);
	const mine = (await invoke("test.page", { method: "POST", path: localPath, headers: {}, body })) as { body: string };
	assert.equal(JSON.parse(Buffer.from(mine.body, "base64").toString()).result, "host", "this computer's own page is the host's");
	socket.destroy();
});

test("every window's place and whether it is in front are a topic, and a device never mutes this computer's alerts", async () => {
	const { emitUi, setActive } = await import("../src/ui.ts");
	handle("test.place", (params) => (emitUi("here", params.value ?? null), null));
	handle("test.front", (params) => (setActive(params.active === true), null));
	await invoke("test.front", { active: true });
	const pairing = (await invoke("remote.pair", { name: "Watcher" })) as Pairing;
	const { ask, socket, closed } = await session(pairing);
	await ask("test.place", { value: { space: "diet", chat: 3, trail: [{ space: "diet" }] } });
	await ask("test.front", { active: false });
	const every = () => current("here/devices").value as Record<string, { space: string | null; chat: number | null; active: boolean; at: number | null }>;
	assert.equal(every()[pairing.id]?.space, "diet");
	assert.equal(every()[pairing.id]?.chat, 3);
	assert.equal(every()[pairing.id]?.active, false);
	assert.ok(typeof every()[pairing.id]?.at === "number");
	assert.equal(every().host?.active, true);
	assert.equal((current("here").value as { active: boolean }).active, true, "a device going behind does not say this computer's window did");
	await ask("test.front", { active: true });
	assert.equal(every()[pairing.id]?.active, true);
	socket.destroy();
	await closed;
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(every()[pairing.id]?.active, false, "its window gone, it is in front nowhere");
	assert.equal(every()[pairing.id]?.space, "diet", "its last place is kept");
});

test("remote/devices tells each open connection, when it opened and from where, and when the device last asked", async () => {
	const pairing = (await invoke("remote.pair", { name: "Counted" })) as Pairing;
	const one = await session(pairing);
	const two = await session(pairing);
	await one.ask("test.echo", { text: "x" });
	type Listed = { id: string; connected: boolean; connections: { since: number; address: string | null }[]; lastRequest: number | null };
	const listed = () => (current("remote/devices").value as Listed[]).find((device) => device.id === pairing.id)!;
	assert.equal(listed().connections.length, 2);
	assert.ok(listed().connections.every((connection) => typeof connection.since === "number" && typeof connection.address === "string"));
	const asked = (await invoke("remote.devices", {})) as Listed[];
	assert.ok(typeof asked.find((device) => device.id === pairing.id)?.lastRequest === "number");
	one.socket.destroy();
	await one.closed;
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(listed().connections.length, 1);
	assert.ok(!JSON.stringify(current("remote/devices").value).includes(pairing.key), "never a key");
	two.socket.destroy();
});

test("what a phone mirrors is the app's mirror.json, today's lists when it says nothing", () => {
	const { mirrorRules, mirrored, MIRROR } = awaitedMirror;
	const app = mkdtempSync(join(tmpdir(), "mirror-"));
	try {
		assert.deepEqual(mirrorRules(app), MIRROR, "no file: today's lists");
		writeFileSync(join(app, "mirror.json"), "not json");
		assert.deepEqual(mirrorRules(app), MIRROR, "a broken file: today's lists");
		writeFileSync(join(app, "mirror.json"), JSON.stringify({ uploads: { keep: [...MIRROR.uploads.keep, "**/*.PDF"] } }));
		const rules = mirrorRules(app);
		assert.deepEqual(rules.live, MIRROR.live, "what it does not name stays as it was");
		assert.equal(mirrored("ab12cd34-Receipt.pdf", rules.uploads), true);
		assert.equal(mirrored("ab12cd34-Talk.m4a", rules.uploads), false);
		assert.equal(mirrored("ab12cd34-Receipt.pdf", MIRROR.uploads), false);
		assert.equal(mirrored("spaces/a/web/index.html", MIRROR.live), false);
		assert.equal(mirrored("spaces/a/main.js", MIRROR.live), true);
		// The seed ships exactly today's lists.
		const seed = JSON.parse(readFileSync(new URL("../../seed/mirror.json", import.meta.url), "utf8"));
		assert.deepEqual({ live: { skip: seed.live.skip, keep: seed.live.keep }, uploads: { skip: seed.uploads.skip, keep: seed.uploads.keep } }, MIRROR);
	} finally {
		rmSync(app, { recursive: true, force: true });
	}
});

test("a device's name and profile never reach the agent's prompt", () => {
	// They are written by the device about itself: put in instructions they would be a teammate's words to the agent.
	for (const file of ["agent.ts", "chats.ts", "chat.ts", "hints.ts", "additions.ts"]) {
		const source = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
		assert.doesNotMatch(source, /remote\/devices|remote\.devices|remote\/host|remote\.me|\.profile\b/, `${file} must not read devices' names or profiles`);
	}
});

test("a closed phone connection loses only its own watches, never an accepted write", { timeout: 3000 }, async () => {
	const pairing = await invoke("remote.pair", {}) as Pairing;
	const one = await session(pairing);
	const two = await session(pairing);
	const topic = "quiet-link-test";
	const writes = "accepted-write-test";
	seed(topic, null);
	seed(writes, null);
	handle("watch", () => follow(topic, 1));
	handle("chat.watch", () => wait(topic, 1));
	let completed = false;
	handle("test.write", async () => { await wait(writes, 1); completed = true; return null; });
	try {
		void one.ask("watch");
		void one.ask("chat.watch");
		void one.ask("test.write");
		const live = two.ask("watch");
		await Promise.all([one.ask("test.echo"), two.ask("test.echo")]);
		assert.equal(followers()[topic], 3);
		const gone = wait("remote/devices", current("remote/devices").rev);
		one.socket.destroy();
		await gone;
		assert.equal(followers()[topic], 1);
		assert.equal(followers()[writes], 1);
		publish(topic, "next");
		publish(writes, "go");
		assert.equal((await live as { value: string }).value, "next");
		assert.equal(completed, true);
	} finally { one.socket.destroy(); two.socket.destroy(); }
});

test("stream snapshots identify the run: only another epoch ignores the matching revision", async () => {
	for (const name of ["ui", "notifications/all", "quiet-list"]) {
		seed(name, "snapshot");
		const first = await follow(name, 0);
		assert.equal(typeof first.epoch, "string");
		const same = follow(name, first.rev, first.epoch);
		const legacy = follow(name, first.rev);
		const fresh = follow(name, first.rev, "another-run");
		assert.equal(followers()[name], 2);
		assert.deepEqual(await fresh, first);
		publish(name, "next");
		for (const value of await Promise.all([same, legacy]))
			assert.deepEqual(value, { value: "next", rev: first.rev + 1, epoch: first.epoch });
	}
});

// The listener keeps the process alive.
after(() => setImmediate(() => process.exit(0)));

test("the Mac probes a quiet phone connection, so one that vanished without a word is closed and leaves the list", async () => {
	// A phone that slept or left the network sends no FIN: only TCP keepalive finds the connection dead.
	const { Socket } = await import("node:net");
	const asked: unknown[][] = [];
	const original = Socket.prototype.setKeepAlive;
	Socket.prototype.setKeepAlive = function (this: Socket, ...args: unknown[]) {
		asked.push(args);
		return (original as (...a: unknown[]) => Socket).apply(this, args);
	} as typeof original;
	try {
		const pairing = (await invoke("remote.pair", { name: "Sleepy" })) as Pairing;
		const phone = await session(pairing);
		await phone.ask("test.echo", { text: "x" });
		assert.ok(asked.some(([on, idle, every, count]) => on === true && idle === 20_000 && every === 10_000 && count === 4), JSON.stringify(asked));
		phone.socket.destroy();
	} finally {
		Socket.prototype.setKeepAlive = original;
	}
});
