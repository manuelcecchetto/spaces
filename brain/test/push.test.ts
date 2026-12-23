// seed/brain/push.mjs: which notifications go to a phone that is away, and that only its key opens them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
// @ts-ignore: a seed addition, plain JavaScript
import push, { aimedAt, seal, shared, wanted } from "../../seed/brain/push.mjs";

test("a notification goes to the phone it names, or to every window but those it leaves out", () => {
	assert.equal(aimedAt({ device: "p1" }, "p1"), true);
	assert.equal(aimedAt({ device: "p2" }, "p1"), false);
	assert.equal(aimedAt({ device: "host" }, "p1"), false);
	assert.equal(aimedAt({}, "p1"), false, "one with no aim stays this computer's");
	assert.equal(aimedAt({ device: "all" }, "p1"), true);
	assert.equal(aimedAt({ device: "all", except: ["p1"] }, "p1"), false);
});

test("a phone away hears only of the spaces shared with it", async (t) => {
	assert.equal(shared({ device: "all", space: "diet" }, { only: ["jotter"] }), false);
	assert.equal(shared({ device: "all" }, { only: ["jotter"] }), false, "of no space");
	assert.equal(shared({ device: "p", space: "diet" }, { only: ["jotter"] }), true, "sent to it by name");
	assert.equal(shared({ device: "all", space: "diet" }, { hidden: ["diet"] }), false);
	assert.equal(shared({ device: "all" }, { hidden: [] }), true);
	assert.equal(shared({ device: "all", space: "jotter" }, undefined), false, "a phone no longer paired");

	const key = randomBytes(32).toString("base64url");
	let tell: (value: object) => void = () => undefined;
	push({
		device: () => null, secret: () => "https://gateway.invalid", method() {},
		follow(topic: string, handler: typeof tell) { if (topic === "notifications/all") tell = handler; },
		async call(name: string) {
			if (name === "data.get") return [{ id: "some", handle: "some", send: "s", key }, { id: "every", handle: "every", send: "s", key }];
			if (name === "spaces.sharing") return [{ device: "some", only: ["jotter"] }, { device: "every", hidden: [] }];
		},
	});
	const sent: string[] = [];
	const saved = globalThis.fetch;
	t.after(() => { globalThis.fetch = saved; });
	globalThis.fetch = async (_url, init) => (sent.push(JSON.parse(String(init?.body)).handle), new Response("{}"));
	tell({ items: [{ n: 1, device: "all", space: "diet", title: "Before the start" }] });
	tell({ items: [{ n: 2, device: "all", space: "diet", title: "Lunch" }, { n: 3, device: "all", space: "jotter", title: "Line" }] });
	// As long as sending takes on a busy computer, then a moment for one that should not come.
	for (const end = Date.now() + 5_000; sent.length < 3 && Date.now() < end; ) await new Promise((resolve) => setTimeout(resolve, 10));
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(sent, ["some", "every", "every"]);
});

test("a push is sealed with the phone's key and opens to the words and where a press goes", async () => {
	const key = randomBytes(32);
	const sealed = Buffer.from(await seal(key.toString("base64url"), wanted({ title: "Errands", subtitle: "Run finished", body: "ok", space: "errands", chat: 4, n: 9 }, "device-a")), "base64url");
	const open = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
	open.setAuthTag(sealed.subarray(sealed.length - 16));
	const words = JSON.parse(Buffer.concat([open.update(sealed.subarray(12, sealed.length - 16)), open.final()]).toString());
	assert.deepEqual(words, { title: "Errands", subtitle: "Run finished", body: "ok", space: "errands", chat: 4, device: "device-a" });
	await assert.rejects(seal("short", {}), /32 bytes/);
});

test("the same token on a different APNs service replaces the handle; reopening reuses it", async (t) => {
	const token = randomBytes(32).toString("hex");
	const key = randomBytes(32).toString("base64url");
	const routes: boolean[] = [];
	const records: Record<string, unknown>[] = [];
	let register!: (args: object) => Promise<{ handle: string }>;
	push({
		device: () => "phone", secret: () => "https://gateway.invalid", follow() {},
		method(name: string, handler: typeof register) { if (name === "register") register = handler; },
		call(name: string, args: any) {
			if (name === "data.get") return records;
			if (name === "data.add") return records.push(...args.records);
			assert.equal(name, "data.edit");
			assert.equal(args.edits[0].id, "phone");
			Object.assign(records[0], args.edits[0].set);
		},
	});
	const saved = globalThis.fetch;
	t.after(() => { globalThis.fetch = saved; });
	globalThis.fetch = async (url, init) => {
		assert.equal(url, "https://gateway.invalid/v1/register");
		const body = JSON.parse(String(init?.body));
		assert.deepEqual(body, { token, sandbox: body.sandbox });
		routes.push(body.sandbox);
		return Response.json({ handle: "route-" + routes.length, send: "sender" });
	};
	for (const [sandbox, handle] of [[false, 1], [true, 2], [true, 2], [false, 3]] as const) {
		const reply = await register({ token, key, sandbox });
		assert.equal(reply.handle, "route-" + handle);
		assert.equal(records.length, 1);
		assert.equal(records[0].sandbox, sandbox);
	}
	assert.deepEqual(routes, [false, true, false]);
});
