// seed/brain/push.mjs: which notifications go to a phone that is away, and that only its key opens them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
// @ts-ignore: a seed addition, plain JavaScript
import { aimedAt, seal, wanted } from "../../seed/brain/push.mjs";

test("a notification goes to the phone it names, or to every window but those it leaves out", () => {
	assert.equal(aimedAt({ device: "p1" }, "p1"), true);
	assert.equal(aimedAt({ device: "p2" }, "p1"), false);
	assert.equal(aimedAt({ device: "host" }, "p1"), false);
	assert.equal(aimedAt({}, "p1"), false, "one with no aim stays this computer's");
	assert.equal(aimedAt({ device: "all" }, "p1"), true);
	assert.equal(aimedAt({ device: "all", except: ["p1"] }, "p1"), false);
});

test("a push is sealed with the phone's key and opens to the words and where a press goes", async () => {
	const key = randomBytes(32);
	const sealed = Buffer.from(await seal(key.toString("base64url"), wanted({ title: "Errands", subtitle: "Run finished", body: "ok", space: "errands", chat: 4, n: 9 })), "base64url");
	const open = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12));
	open.setAuthTag(sealed.subarray(sealed.length - 16));
	const words = JSON.parse(Buffer.concat([open.update(sealed.subarray(12, sealed.length - 16)), open.final()]).toString());
	assert.deepEqual(words, { title: "Errands", subtitle: "Run finished", body: "ok", space: "errands", chat: 4 });
	await assert.rejects(seal("short", {}), /32 bytes/);
});
