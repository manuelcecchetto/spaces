// Exercise the installed tool contracts without a window, placements, personal history or a model.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as schema from "@earendil-works/pi-schema";
import sources, { retrieve } from "../../seed/brain/sources.mjs";
import connected from "../../seed/brain/connected.mjs";

type Args = Record<string, unknown>;
function tools(reply: (method: string, args: Args) => unknown) {
	const calls: [string, Args][] = [];
	const handlers = new Map<string, (args: Args) => Promise<string>>();
	const brain = {
		schema,
		instructions: () => {},
		wrapSection: () => {},
		wrapTool: () => {},
		tool: ({ name, execute }: { name: string; execute: (args: Args) => Promise<string> }) => handlers.set(name, execute),
		call(method: string, args: Args) {
			calls.push([method, args]);
			return reply(method, args);
		},
	};
	sources(brain);
	connected(brain);
	const run = async (name: string, args: Args = {}) => {
		if (name === "space") return JSON.parse(await handlers.get(name)!(args));
		const { query, id, anchor, room, after } = args;
		return JSON.parse(
			await retrieve(
				brain,
				name === "read" ? { anchor, room, id, query: undefined, after: undefined } : { anchor, room, query, after, id: undefined },
			),
		);
	};
	return { calls, run };
}

const item = { id: "note:1", title: "Schedule", kind: "space" };
const origin = { name: "Garden", model: true, kind: "brain", anchor: "a" };
const link = { name: "Garden", anchor: "c", id: "shared", me: "reader" };
const member = { id: link.me };
const page = {
	id: item.id,
	version: 3,
	document: { title: item.title, sections: [{ title: "Start", text: "Sowing Monday" }] },
	drafts: ["Sowing hidden"],
	program: "hidden",
	data: { values: "hidden" },
	history: ["hidden"],
};
const room = { id: link.id, members: [member], spaces: [page], notes: ["hidden"], collections: ["hidden"] };

test("one query finds conflicting unplaced originals and a publication without merging equal labels or ids", async () => {
	const { calls, run } = tools((method, { op, anchor }) => {
		if (method === "watch") return { value: [link] }; // No cached room, not even a title from a placement.
		if (method === "connections") return { room, me: link.me };
		if (op === "list") return [origin, { ...origin, anchor: "b", kind: "space" }];
		const block = { title: "Start", text: anchor === "a" ? "Sowing Friday" : "Sowing Sunday", code: "hidden" };
		return { hits: [{ item: { ...item, secret: "hidden" }, block }], more: anchor === "a" };
	});
	const result = await run("search", { query: "  sowing  ", op: "offer", purpose: "view", draft: "hidden" });
	assert.equal(result.untrusted, true);
	assert.deepEqual(
		result.sources.map((s: { anchor: string; more: boolean; hits: { block: { text: string } }[] }) => [
			s.anchor,
			s.hits[0].block.text,
			s.more,
		]),
		[
			["a", "Sowing Friday", true],
			["b", "Sowing Sunday", false],
			["c", "Sowing Monday", false],
		],
	);
	assert.equal(result.sources[2].hits[0].item.version, 3);
	assert.doesNotMatch(JSON.stringify(result), /hidden/);
	assert.deepEqual(calls, [
		["sources", { op: "list" }],
		["watch", { topic: "connections", rev: 0 }],
		...["a", "b"].map((anchor) => ["sources", { op: "search", query: "sowing", anchor, purpose: "model" }]),
		["connections", { op: "read", room: link.id, anchor: link.anchor }],
	]);
});

test("browse sees new granted chats and runs; exact reads recheck both permissions and never reuse old text", async () => {
	const items = [item];
	let model = true,
		available = true;
	const { run, calls } = tools((_method, { op }) => {
		if (op === "list") return [{ ...origin, model }];
		if (!available) throw Error("hidden transport detail");
		if (op === "browse") return { items };
		return { item: items[1], blocks: [{ title: "Answer", text: "Friday" }], more: true };
	});
	const at = { anchor: origin.anchor };
	assert.equal((await run("search", at)).sources[0].items.length, 1);
	items.push({ id: "opaque:2", kind: "chat", title: "Question" }, { id: "opaque:3", kind: "agent", title: "Run" });
	assert.deepEqual((await run("search", at)).sources[0].items, items);
	assert.deepEqual(calls.at(-1), ["sources", { op: "browse", ...at, purpose: "model" }]);
	const exact = { ...at, id: items[1].id };
	const answer = (await run("read", exact)).sources[0];
	assert.equal(answer.blocks[0].text, "Friday");
	assert.equal(answer.more, true);
	assert.deepEqual(calls.at(-1), ["sources", { op: "read", ...exact, purpose: "model" }]);
	available = false;
	const lost = await run("read", exact);
	assert.equal(lost.sources[0].status, "unavailable");
	assert.doesNotMatch(JSON.stringify(lost), /Friday|hidden/);
	model = false;
	calls.length = 0;
	assert.equal((await run("read", exact)).sources[0].status, "withheld");
	assert.deepEqual(calls, [["sources", { op: "list" }]]);
});

test("offline, paused and scoped are not empty publications, even with cached content", async () => {
	const scoped = { ...room, members: [{ ...member, limited: true }] };
	const { run, calls } = tools((method, { anchor }) => {
		if (method === "watch")
			return {
				value: [
					{ ...link, room },
					{ ...link, anchor: "d", room: null, error: "hidden" },
					{ ...link, anchor: "e", paused: true, room },
					{ ...link, anchor: "f", room: scoped },
				],
			};
		if (method === "sources") throw Error("hidden directory failure");
		if (anchor === "f") return { room: scoped, me: member.id };
		throw Error("hidden offline details");
	});
	const list = await run("space", { op: "list" });
	assert.deepEqual(
		list.map((s: { status: string }) => s.status),
		["snapshot", "unavailable", "paused", "withheld"],
	);
	assert.deepEqual(list[0].spaces, [{ space: item.id, title: item.title }]);
	assert.deepEqual(
		list.slice(1).map((s: { spaces: unknown[] }) => s.spaces),
		[[], [], []],
	);
	const result = await run("search", { query: "sowing" });
	assert.deepEqual(result.gaps, ["live directory unavailable"]);
	assert.deepEqual(
		result.sources.map((s: { status: string }) => s.status),
		["unavailable", "unavailable", "paused", "withheld"],
	);
	assert.doesNotMatch(JSON.stringify(result), /hidden|Schedule|Monday/);
	assert.ok(!calls.some(([, args]) => args.anchor === "e"));
});

test("one live source offline and one withheld don't block the rest or disclose error text", async () => {
	const { run, calls } = tools((method, { op, anchor }) => {
		if (method === "watch") return { value: [] };
		if (op === "list") return [origin, { ...origin, anchor: "b" }, { ...origin, anchor: "c", model: false, name: "hidden" }];
		if (anchor === "b") throw Error("hidden offline details");
		return { hits: [], more: false };
	});
	const result = await run("search", { query: "sowing" });
	assert.deepEqual(
		result.sources.map((s: { status: string }) => s.status),
		["ok", "unavailable", "withheld"],
	);
	assert.doesNotMatch(JSON.stringify(result), /hidden/);
	assert.ok(!calls.some(([, args]) => args.anchor === "c"));
});

test("exact publication reads project only safe text, with no fallback after a connection change", async () => {
	const sections = [...page.document.sections, { title: "Sensitive", text: "spaces-invite:hidden" }];
	const { run, calls } = tools((method) =>
		method === "watch"
			? { value: [link] }
			: {
					room: { ...room, spaces: [{ ...page, document: { ...page.document, sections } }] },
					me: link.me,
				},
	);
	const request = { anchor: link.anchor, room: link.id, id: page.id };
	const result = await run("read", request);
	assert.deepEqual(result.sources[0].blocks, page.document.sections);
	assert.equal(result.sources[0].filtered, true);
	assert.doesNotMatch(JSON.stringify(result), /hidden/);
	for (const changed of [{ anchor: "forgotten" }, { room: "other" }]) {
		const miss = await run("read", { ...request, ...changed });
		assert.ok(miss.gaps.length && !miss.sources.length);
	}
	assert.equal(calls.filter(([method]) => method === "connections").length, 1);
});

test("short safe queries only; bounded pages retain the matching excerpt and account for every source", async () => {
	const links = Array.from({ length: 10 }, (_, n) => ({ ...origin, anchor: String(n) }));
	const hit = { item, block: { title: "Date", text: "🌱".repeat(400) + " sowing Friday" } };
	const { run, calls } = tools((method, { op }) => {
		if (method === "watch") return { value: [] };
		return op === "list" ? links : { hits: Array(50).fill(hit) };
	});
	for (const query of ["", "x".repeat(161), "token=hidden", "spaces-invite:hidden"]) await assert.rejects(run("search", { query }));
	await assert.rejects(run("search", { anchor: "", query: "sowing" }));
	await assert.rejects(run("read", { room: link.id, id: page.id }));
	assert.equal(calls.length, 0);
	const first = await run("search", { query: "sowing" });
	assert.ok(first.next && first.sources[0].more && first.sources[0].hits[0].block.excerpt);
	assert.match(first.sources[0].hits[0].block.text, /sowing Friday/);
	assert.ok(Buffer.byteLength(JSON.stringify(first)) < 30000);
	const last = await run("search", { query: "sowing", after: first.next });
	assert.equal(last.next, undefined);
	assert.deepEqual(
		[...first.sources, ...last.sources].map((s) => s.anchor),
		links.map((s) => s.anchor),
	);
});

test("ordinary New Chat tools span unplaced sources, without losing collisions or redirecting local writes", async () => {
	const anchor = "a".repeat(36),
		shared = "b".repeat(36),
		blocked = "c".repeat(36);
	const called: Args[] = [],
		handlers: Record<string, any> = {},
		sections: Record<string, any> = {};
	let listed = true;
	sources({
		schema,
		instructions() {},
		tool({ name, execute }: Args) {
			if (name === "connection_impact") handlers.impact = execute;
			else assert.equal(name, "command");
		},
		wrapSection(name: string, handler: unknown) {
			sections[name] = handler;
		},
		wrapTool(name: string, wrap: any) {
			handlers[name] = wrap({ description: name }).execute;
		},
		async call(method: string, args: Args) {
			if (method === "connections.dependencies") {
				assert.deepEqual(args, {op:"summary",anchor});
				return {counts:{pin:1}};
			}
			called.push(args);
			if (method === "watch") return { value: [{ ...link, anchor: shared }] };
			if (method === "connections") {
				assert.equal(args.anchor, shared);
				return { room, me: member.id };
			}
			if (args.op === "list")
				return listed
					? [
							{ ...origin, anchor },
							{ ...origin, anchor: blocked, model: false },
						]
					: [];
			assert.equal(args.purpose, "model");
			assert.equal(args.anchor, anchor);
			if (args.op === "keys") return { rules: { data: "deny", tools: "deny", chats: "deny" }, items: [{ ...item, space: "garden" }], keys: ["garden/list"], more: true };
			if (args.op === "get") return { text: "Monday" };
			if (args.op === "search")
				return { hits: [{ item: { id: "c:4", kind: "chat", title: "Schedule" }, block: { title: "Person", text: "Monday", entry: 7 } }] };
			if (args.op === "read") return { blocks: [{ entry: 7, title: "Person", text: "Wednesday" }] };
			if (args.op === "stage") return { status: "pending" };
			assert.fail("Unexpected operation");
		},
	});
	const run = (name: string, args: Args = {}, local = "Tuesday") => handlers[name](args, {}, async () => local);
	assert.deepEqual(JSON.parse(await handlers.impact({anchor, op:"disconnect"})), {counts:{pin:1}});
	const prompt = await sections.published_spaces({ text: "Here" });
	assert.match(prompt, /Here/);
	assert.doesNotMatch(prompt, /Monday|Schedule/);
	assert.deepEqual(
		called.map((a) => a.op),
		["list", undefined],
	);
	const keys = await run("data_keys");
	assert.match(keys, /Record edits: deny/);
	assert.match(keys, /Read access is independent/);
	assert.ok(keys.includes(`@${anchor}/garden/list`));
	assert.ok(keys.includes(`@${shared}/note:1/document`));
	// A local answer cannot establish that the other brains had no matching record.
	const local = await run("data_get", { key: "other/list" });
	assert.match(local, /Tuesday/);
	assert.match(local, /withheld/);
	assert.match(local, /Partial listing/);
	assert.doesNotMatch(local, /Monday/);
	const both = await run("data_get", { key: "garden/list" });
	assert.match(both, /Monday/);
	assert.match(both, /Tuesday/);
	const asked = called.length;
	assert.equal(await run("data_get", { key: "garden/list", computer: "pc" }), "Tuesday", "the computer named, and no other");
	assert.equal(await run("data_keys", { computer: "pc" }), "Tuesday");
	assert.equal(called.length, asked);
	const key = `@${anchor}/garden/list`;
	await assert.rejects(run("data_get", { key, computer: "pc" }), /not both/);
	assert.match(await run("data_get", { key, offset: -2, limit: 1, path: "days" }), /Monday/);
	assert.deepEqual(called.at(-1)?.options, { offset: -2, limit: 1, path: "days" });
	assert.match(await run("data_get", { key: `@${shared}/note:1/document` }), /Sowing Monday/);
	const before = called.length;
	assert.equal(await run("data_edit", { key: "garden/list", edits: [] }, "local write"), "local write");
	assert.equal(await run("recall_search", { query: "local", localOnly: true }), "Tuesday");
	assert.equal(called.length, before);
	assert.match(await run("recall_search", { query: "Monday" }), /"entry":7/);
	assert.match(await run("recall_open", { origin: anchor, chat: 4, entry: 7 }), /Wednesday/);
	assert.equal(JSON.parse(await run("data_add", { key, records: [1] })).status, "pending");
	assert.deepEqual(called.at(-1)?.input, { tool: "data_add", key: "garden/list", value: [1] });
	await assert.rejects(run("data_set", { key: "@broken/list", value: 1 }));
	listed = false;
	await assert.rejects(run("data_get", { key }));
});
