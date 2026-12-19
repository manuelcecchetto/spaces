import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scope } from "../src/image-search.ts";
import type { Json } from "../src/rpc.ts";

test("image sources are live references, not an upload directory or a share history", async t => {
	const root = mkdtempSync(join(tmpdir(), "image-scope-"));
	t.after(() => rmSync(root, { recursive:true, force:true }));
	const ids = ["local", "linked-remote", "shared", "closed", "published"];
	for (const id of ids) {
		mkdirSync(join(root, id));
		writeFileSync(join(root,id,"main.js"), 'export const name = "Gallery";');
	}
	writeFileSync(join(root,"closed","capture.json"), '{"accept":[]}');
	writeFileSync(join(root,"local","capture.json"), '{"accept":["area"]}');
	const data:Record<string,Json> = {
		"shares/list": [{keys:["published/web-clips"]}],
		"local/web-clips": [
			{id:"kept",kind:"area",material:"uploads/a.png"},
			{id:"hidden",kind:"image",material:"uploads/b.png"},
			{id:"text",kind:"text",material:"uploads/c.png"},
		],
	};
	const load = () => scope(root, async key => {
		assert.ok(key in data, "must not read "+key);
		return data[key]!;
	}, ids.map(id=>id+"/web-clips"), () => [
		{name:"Inbox",chat:1}, {name:"Local",space:"local",chat:2}, {name:"Other",space:"linked-remote",chat:3},
	]);
	const first = await load();
	assert.deepEqual(first.clips.map(c=>c.id), ["kept"]);
	assert.deepEqual(first.chats.map(c=>c.chat), [1,2]);
	data["local/web-clips"] = [];
	assert.deepEqual((await load()).clips, []);
	data["shares/list"] = [{}];
	await assert.rejects(load, /Invalid link/);
});
