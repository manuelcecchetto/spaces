// Run from the repository root with Node 24. Three independent homes, no windows or real models.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { connect } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const root = mkdtempSync(join(process.env.SPACES_TEST_ROOT || "/tmp", "spaces-team-"));
const brains = new Map();
function rpc(home, method, params) {
	return new Promise((ok, fail) => {
		const socket = connect(join(root, home, "brain.sock"));
		let line = "";
		socket.setEncoding("utf8");
		socket.setTimeout(15000, () => socket.destroy(Error("No reply")));
		socket.on("error", fail);
		socket.on("close", () => fail(Error("Connection closed")));
		socket.on("data", (part) => {
			line += part;
			if (!line.includes("\n")) return;
			socket.end();
			const answer = JSON.parse(line);
			if (answer.error) fail(Error(answer.error));
			else ok(answer.result);
		});
		socket.write(JSON.stringify({ id: 1, method, params }) + "\n");
	});
}
async function start(home, toolConfig, entry = "brain/src/main.ts", { computerUse, synthetic = true } = {}) {
	const dir = join(root, home),
		pi = join(dir, "pi");
	mkdirSync(pi, { recursive: true });
	writeFileSync(join(dir, "config.json"), JSON.stringify({ onboarded: true, computerUse, model: synthetic ? "spaces-dev/synthetic" : undefined }));
	writeFileSync(join(dir, "private.txt"), "LOCAL_ONLY");
	const child = spawn(process.execPath, [entry], {
		env: {
			PATH: process.env.PATH,
			// No subscription CLI or its background config writer in a synthetic home.
			PI_CLAUDE_CODE_COMMAND: join(dir, "no-provider"),
			HOME: dir,
			SPACES_HEADLESS: "1",
			SPACES_HOST_EXE: process.env.SPACES_KERNEL,
			SPACES_DEV_MODEL: synthetic ? "1" : undefined,
			SPACES_TOOL_CONFIG: toolConfig,
			SPACES_HOME: dir,
			PI_CODING_AGENT_DIR: pi,
		},
		stdio: ["ignore", "ignore", "inherit"],
	});
	brains.set(home, child);
	const deadline = Date.now() + 20000;
	while (Date.now() < deadline && child.exitCode === null) {
		try {
			await rpc(home, "watch", { topic: "connections" });
			return;
		} catch (e) {
			if (!["ENOENT", "ECONNREFUSED"].includes(e.code)) throw e;
			await delay(200);
		}
	}
	throw Error(`Could not start ${home}`);
}
async function stop(home) {
	const child = brains.get(home);
	if (child.exitCode !== null || child.signalCode) return;
	const exit = once(child, "exit");
	child.kill("SIGTERM");
	const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
	await exit;
	clearTimeout(timer);
}
let room;
const call = (home, op, rest = {}) => rpc(home, "connections", { room, op, ...rest });
// Two disjoint audiences with a single overlapping home. No starter, pairing or switch.
async function origins() {
	const center = "host";
	const privateRoom = await call(center, "new", { title: "Local", name: "Home" });
	await call(center, "note", { room: privateRoom, text: "PRIVATE_NOTE" });
	const links = async () => (await rpc(center, "watch", { topic: "connections", rev: 0 })).value;
	async function add(source, marker) {
		const room = await call(source, "new", { title: "Room", name: "Owner" });
		const origin = (op, args = {}) => call(source, op, { room, ...args });
		const local = (op, args = {}) => call(center, op, { room, ...args });
		await origin("listen", { host: "127.0.0.1" });
		await local("join", { name: "Contributor", invite: await origin("invite", { role: "worker" }) });
		const member = (await local("read")).me;
		await origin("backup", { member, days: 1 });
		const space = (await origin("newSpace", { title: "Notes" })).room.spaces[0].id;
		for (const right of ["propose", "publish"]) await origin("spaceGrant", { member, space, right, days: 1, credits: 3 });
		const doc = { title: "Notes", sections: [{ kind: "text", title: marker }] };
		const edit = { document: doc, base: 0, space };
		const draft = (await local("propose", edit)).proposed;
		await local("publish", { space, draft, base: 0 });
		const next = (await local("propose", { ...edit, base: 1 })).proposed;
		const task = (await local("create", { title: marker })).room.tasks[0].id;
		const model = "spaces-dev/synthetic";
		await local("claim", { task, version: 0 });
		await origin("model", { model });
		await origin("budget", { member, credits: 1 });
		const { input, revision } = await origin("contextInput", { task });
		assert.deepEqual(JSON.parse(input), { question: marker, evidence: [] });
		const job = { task, version: 1, model };
		await origin("contextGrant", { ...job, member, revision, allow: true });
		await local("hostReview", { ...job, operation: marker });
		await local("copy");
		const { anchor, replica } = (await links()).find(x => x.id === room);
		const id = await local("place", { space, anchor, name: "Notes" });
		return { room, space, id, member, anchor, replica, marker, origin, local, publish: () => local("publish", { space, draft: next, base: 1 }) };
	}
	const a = await add("a", "LEFT_ONLY");
	const b = await add("b", "RIGHT_ONLY");
	assert.notEqual(a.id, b.id);
	for (const [own, other] of [[a, b], [b, a]]) {
		const view = await own.origin("read");
		assert.equal(await own.local("receipt", { anchor: own.anchor, operation: own.marker }), "complete");
		assert.equal(await own.local("receipt", { anchor: own.anchor, operation: other.marker }), "absent");
		assert.equal(view.room.spaces[0].document.sections[0].title, own.marker);
		for (const value of ["PRIVATE_NOTE", other.marker, other.room, other.space, other.member])
			assert(!JSON.stringify(view).includes(value));
		await assert.rejects(own.origin("read", { room: other.room }));
		await assert.rejects(own.local("place", { anchor: other.anchor, space: own.space, name: "Notes" }));
	}
	await stop(center);
	await start(center);
	for (const ref of [a, b]) {
		await ref.local("read");
		assert.equal((await links()).find(x => x.id === ref.room).anchor, ref.anchor);
		const result = await rpc(center, "agent.run", {
			prompt: `synthetic tool shared_draft ${JSON.stringify({ space: ref.id })}`,
			tools: ["shared_draft"], model: "spaces-dev/synthetic", maxTurns: 3,
		});
		assert.match(result, /Shared data/);
		assert.equal(JSON.parse(result.slice(result.indexOf("{"))).document.sections[0].title, ref.marker);
	}
	await stop("a");
	await assert.rejects(a.local("read"));
	assert.equal((await links()).find(x => x.id === a.room).room, null);
	assert.equal((await b.publish()).room.spaces[0].version, 2);
	await call(center, "note", { room: privateRoom, text: "Still local" });
	await start("a");
	await a.origin("revoke", { member: a.member });
	await assert.rejects(a.publish());
	await assert.rejects(a.local("read"));
	assert.equal((await a.origin("read")).room.spaces[0].version, 1);
	const copy = await a.local("recover", { name: "New owner", title: "Local copy", revision: a.replica });
	const recovered = await call(center, "read", { room: copy });
	assert.doesNotMatch(JSON.stringify(recovered), /RIGHT_ONLY|PRIVATE_NOTE/);
	assert.match(JSON.stringify(recovered), /LEFT_ONLY/);
	assert.deepEqual(recovered.room.spaces[0].grants, []);
	assert.equal(recovered.room.tasks[0].disclosure, undefined);
	assert.equal((await b.local("read")).room.spaces[0].version, 2);
	assert.equal((await call(center, "read", { room: privateRoom })).room.notes.length, 2);
	console.log("PASS: separate origins, same-name placements, restart, independent progress during outage, revocation and scoped copy.");
}
async function inspection(member) {
	const program = { owner: "counter", files: { "main.js": `import { View, div } from 'gpui-kit';
	import { data } from '../../lib/brain.js';
	export default class extends View {
		init(_, cx){data.follow(cx, 'counter/total', n => this.total = n)}
		render(){return div().child('Total: '+this.total).on_click(()=>data.set('counter/total',this.total+1))}
	}` } };
	const data = { revision: 0, values: { "counter/total": 8 } };
	const space = (await call("host", "newSpace", { title: "Counter", program, data })).room.spaces.at(-1).id;
	await call("host", "spaceGrant", { member, space, right: "write", credits: 1, days: 1 });
	const links = await rpc("a", "watch", { topic: "connections", rev: 0 });
	const { anchor } = links.value.find(x => x.id === room);
	const id = await call("a", "place", { space, anchor, name: "Total" });
	const run = (tool, args) => rpc("a", "agent.run", {
		prompt: `synthetic tool ${tool} ${JSON.stringify(args)}`,
		tools: ["inspect_shared"], model: "spaces-dev/synthetic", maxTurns: 3,
	});
	const plain = (await call("host", "newSpace", { title: "Text" })).room.spaces.at(-1).id;
	const other = await call("a", "place", { space: plain, anchor, name: "Text" });
	assert.match(await run("inspect_shared", { space: other }), /Refresh the shared space/);
	assert.match(await run("inspect_shared", { space: "missing" }), /placed local space/);
	for (const tool of ["look", "publish", "shared_draft", "connected_space"])
		assert.match(await run(tool, { space: id }), /not found|unknown tool|not available|not allowed/i);
	const inspect = async (choice = {}) => {
		const result = await run("inspect_shared", { space: id, ...choice });
		assert.match(result, /Preview only/);
		return JSON.parse(result.slice(result.indexOf("{")));
	};
	const before = (await call("host", "read")).room;
	const { base, revision, tree } = await inspect();
	assert.deepEqual(tree.children, ["Total: 8"]);
	assert.ok(tree.preview && tree.layout.action === undefined);
	const next = await inspect({ base, revision, preview: tree.preview });
	assert.deepEqual(next.tree.children, ["Total: 9"]);
	assert(!next.tree.preview && next.tree.layout.action === undefined);
	assert.deepEqual((await call("host", "read")).room, before);
	await assert.rejects(call("a", "press", { space, anchor, base, revision, click: 0 }));
	const live = await call("a", "render", { space, anchor, base, revision });
	await call("a", "press", { space, anchor, base, revision, click: live.layout.action });
	const committed = (await call("host", "read")).room.spaces.find(s => s.id === space);
	assert.equal(committed.data.values["counter/total"], 9);
	assert.equal(committed.grants.find(x => x.member === member)?.remaining ?? 0, 0);
	console.log("PASS: inspect-only agent, no persisted change or debit, independent live press spent one grant.");
}
// A single personal caller chooses between two sources with identical names and operations. No discovery,
// personal inference, provider accounts or optional editors. Each source makes its own independent decision.
async function actions() {
	const { toolFixture } = await import("./tool-fixture.mjs");
	const east = await toolFixture(root, "east"), west = await toolFixture(root, "west");
	try {
		await start("host");
		await start("a", east.config);
		await start("b", west.config);
		await start("reader");
		const personal = await call("host", "new", { title: "Local", name: "Home" });
		await call("host", "note", { room: personal, text: "NOT_SHARED" });
		async function setup(home, parent, service, observers) {
			const id = await call(home, "new", { title: "Same title", name: "Owner" });
			const cmd = (who, op, extra = {}) => call(who, op, { room: id, ...extra });
			await cmd(home, "listen", { host: "127.0.0.1" });
			async function actor(who) {
				if (who !== home) await cmd(who, "join", { name: who, invite: await cmd(home, "invite", { role: "reader" }) });
				const { me } = await cmd(who, "read");
				const { anchor } = (await rpc(who, "watch", { topic: "connections", rev: 0 })).value.find(x => x.id === id);
				const op = method => (action, args) => cmd(who, method, { anchor, action, ...args });
				return { me, anchor, cap: op("capability"), record: op("record") };
			}
			const owner = await actor(home), first = await actor(parent), caller = await actor("host"), reader = await actor("reader");
			const before = (await cmd("reader", "read")).room;
			const until = (await cmd(home, "read")).now + 180000;
			const grant = await owner.cap("issue", { member: first.me, resource: "paper", tool: "counter", verbs: ["increment", "read"],
				delegates: [caller.me], credits: 3, depth: 1, until });
			const child = await first.cap("delegate", { parent: grant.id, member: caller.me, depth: 0, credits: 2, slots: 5,
				delegates: [], verbs: ["increment"], until: until - 1 });
			async function approve(operation, revision) {
				const intent = await caller.cap("propose", { grant: child.id, readers: observers ? [reader.me] : [],
					operation, input: " +1 ", revision, verb: "increment" });
				const reviewed = await owner.cap("inspect", { member: caller.me, operation });
				assert.deepEqual(reviewed, intent);
				assert.equal(reviewed.route.room, id);
				assert.equal(reviewed.input, " +1 ");
				const exact = { operation, digest: reviewed.digest };
				await owner.cap("approve", { ...exact, member: caller.me });
				return exact;
			}
			service.allowed.add(id + ":" + caller.me);
			return { owner, first, caller, reader, before, cmd, approve, exact: await approve("one", "v0") };
		}
		const a = await setup("a", "b", east, true);
		const b = await setup("b", "a", west, false);
		assert.notEqual(a.exact.digest, b.exact.digest);
		await assert.rejects(a.caller.cap("execute", b.exact));
		await assert.rejects(a.caller.cap("execute", { ...a.exact, anchor: b.caller.anchor }));
		assert.equal(east.inquiries.length + west.inquiries.length, 0);
		assert.equal((await a.caller.cap("execute", a.exact)).output, "east:1");
		assert.equal(west.read().count, 0);
		assert.deepEqual(await a.first.record("list"), []);
		const [progress] = await a.reader.record("list");
		assert.deepEqual(progress.events.map(e => e.phase), ["approved", "unconfirmed", "complete"]);
		await a.owner.record("restrict", { record: progress.id, readers: [] });
		assert.deepEqual(await a.reader.record("list"), []);
		await stop("a");
		assert.equal((await b.caller.cap("execute", b.exact)).output, "west:1");
		assert.deepEqual(await b.reader.record("list"), []);
		assert.equal(west.read().count, 1);
		await start("a", east.config);
		assert.equal(await a.cmd("host", "receipt", { anchor: a.caller.anchor, operation: "one" }), "complete");
		await assert.rejects(a.caller.cap("execute", a.exact));
		assert.deepEqual(await a.reader.record("list"), []);
		const { id: record } = await a.owner.record("create", { readers: [a.caller.me, a.reader.me], writer: a.caller.me,
			text: "Observations", until: (await a.cmd("a", "read")).now + 60000, credits: 2 });
		const report = { record, text: "Waiting for confirmation", sequence: 1 };
		await a.caller.record("report", report);
		await assert.rejects(a.first.record("read", { record }));
		const next = await a.approve("two", "v1");
		// Close the authority after the outside counter committed, before the provider could reply.
		const stopped = Promise.withResolvers();
		east.beforeReply = async () => { await stop("a"); stopped.resolve(); };
		await assert.rejects(a.caller.cap("execute", next));
		assert.equal(east.read().count, 2);
		await stopped.promise;
		await start("a", east.config);
		assert.equal(await a.cmd("host", "receipt", { anchor: a.caller.anchor, operation: "two" }), "unconfirmed");
		assert.deepEqual(await a.caller.record("report", report), { accepted: 1 });
		assert.deepEqual((await a.reader.record("read", { record })).reports.entries.map(x => x.text), [report.text]);
		await assert.rejects(a.caller.cap("execute", next));
		assert.equal(east.read().count, 2);
		for (const origin of [a, b]) assert.deepEqual((await origin.cmd("reader", "read")).room, origin.before);
		assert.equal((await call("host", "read", { room: personal })).room.notes[0].text, "NOT_SHARED");
		assert.doesNotMatch(JSON.stringify([...east.calls, ...west.calls]), /NOT_SHARED|LOCAL_ONLY/);
		console.log("PASS: four homes, two providers, narrowed grants, exact calls, private progress, outage and restart without replay.");
	} finally {
		await Promise.all([east.close(), west.close()]);
	}
}

async function check() {
	if (process.argv.includes('--relationships')) {
		const { relationships } = await import('./relationships.mjs');
		return relationships({root,start,stop,rpc,call});
	}
	if (process.argv.includes("--borrow") || process.argv.includes("--borrow-mac")) {
		const { borrow } = await import("./borrow-acceptance.mjs");
		return borrow({ root, start, stop, rpc, call },process.argv.includes("--borrow-mac"));
	}
	if (process.argv.includes("--actions")) return actions();
	if (process.argv.includes("--hosted")) {
		const { hosted } = await import("./hosted-acceptance.mjs");
		return hosted({ root, start, stop, rpc, call });
	}
	if (process.argv.includes("--setup")) {
		const { setup } = await import("./setup-acceptance.mjs");
		return setup({ root, start, stop, rpc, call });
	}
	for (const name of ["host", "a", "b"]) await start(name);
	if (process.argv.includes("--dependencies")) {
		const { dependencies } = await import("./dependencies-acceptance.mjs");
		return dependencies({ start, stop, rpc, call });
	}
	if (process.argv.includes("--origins")) return origins();
	room = await call("host", "new", { title: "Intake", name: "Studio" });
	await call("host", "listen", { host: "127.0.0.1" });
	for (const name of ["a", "b"]) await call(name, "join", { name, invite: await call("host", "invite", { role: "worker" }) });
	const a = await call("a", "create", { title: "Investigate filename loss" });
	if (process.argv.includes("--inspect")) return inspection(a.me);
	const task = a.room.tasks[0].id;
	const bMember = (await call("b", "read")).me;
	const space = (await call("host", "newSpace", { title: "Upload dashboard" })).room.spaces[0].id;
	if (process.argv.includes("--placed")) return placed(space, a.me);
	if (process.argv.includes("--authority")) {
		const edit = { space, member: a.me, days: 1 };
		await call("host", "spaceGrant", { ...edit, right: "propose", credits: 2 });
		await call("host", "publicationRule", { space, exact: true });
		const drafts = [];
		for (const title of ["Monday", "Tuesday"]) {
			const proposal = await call("a", "propose", { space, base: 0, document: { title, sections: [] } });
			drafts.push(proposal.proposed);
		}
		const publish = (draft) => call("a", "publish", { space, base: 0, draft });
		await assert.rejects(publish(drafts[0]), /permission/);
		await call("host", "spaceGrant", { ...edit, right: "publishDraft", credits: 1, base: 0, draft: drafts[0] });
		await stop("host");
		await start("host");
		await assert.rejects(publish(drafts[1]), /permission/);
		await publish(drafts[0]);
		assert.equal((await call("b", "read")).room.spaces[0].document.title, "Monday");
		const model = "spaces-dev/synthetic";
		await call("host", "model", { model });
		await call("host", "budget", { member: a.me, credits: 2 });
		await call("a", "claim", { task, version: 0 });
		const job = { task, version: 1, model };
		await assert.rejects(call("a", "hostReview", job));
		const preview = await call("host", "contextInput", { task });
		assert.deepEqual(JSON.parse(preview.input), { question: "Investigate filename loss", evidence: [] });
		await call("host", "contextGrant", { ...job, member: a.me, revision: preview.revision, allow: true });
		await call("a", "hostReview", job);
		await assert.rejects(call("a", "hostReview", job));
		const state = (await call("host", "read")).room;
		assert.equal(state.members.find(m => m.id === a.me).credits, 1);
		assert.equal(state.tasks[0].events.filter(e => e.kind === "output").length, 1);
		console.log("PASS: headless authority, exact publication after restart, separate disclosure and one debit.");
		return;
	}
	const agent = (home, op, options = {}) =>
		rpc(home, "agent.run", {
			prompt: "synthetic tool connected_space " + JSON.stringify({ op, room, space, ...options }),
			model: "spaces-dev/synthetic",
			space: "shared",
			tools: ["connected_space"],
			maxTurns: 3,
		});
	const page = async (home) => (await call(home, "read")).room.spaces[0];
	const first = {
		base: 0,
		title: "Upload dashboard",
		layout: "grouped",
		sections: [{ kind: "references", title: "Naming rules" }],
	};
	assert.match(await agent("a", "propose", first), /permission/);
	for (const member of [a.me, bMember])
		for (const right of ["propose", "publish"]) await call("host", "spaceGrant", { space, member, right, credits: 3, days: 1 });
	await agent("a", "propose", first);
	await agent("b", "propose", { ...first, sections: [{ kind: "signals", title: "Completion rates" }] });
	const [one, two] = (await page("host")).drafts;
	await call("host", "publicationRule", { space, exact: true });
	const authorize = (member, d) => call("host", "spaceGrant", { space, member, right: "publishDraft", credits: 1, days: 1, draft: d.id, base: d.base });
	await authorize(a.me, one);
	await authorize(bMember, two);
	assert.match(await agent("a", "publish", { base: 0, draft: two.id }), /permission/);
	await agent("a", "publish", { base: 0, draft: one.id });
	assert.match(await agent("b", "publish", { base: 0, draft: two.id }), /Space changed/);
	await agent("b", "layout", { layout: "compact" });
	const latestPage = await page("b");
	assert.equal(latestPage.version, 1);
	await agent("b", "propose", {
		...first,
		base: 1,
		sections: [
			{ kind: "work", title: "Failed uploads" },
			{ kind: "signals", title: "Completion rates" },
			...latestPage.document.sections,
		],
	});
	const final = (await page("b")).drafts.at(-1);
	await authorize(bMember, final);
	await agent("b", "publish", { base: 1, draft: final.id });
	const published = await page("a");
	assert.equal(published.version, 2);
	assert.equal(published.document.sections.length, 3);
	assert.deepEqual(published, await page("b"));
	const layouts = async (home) => (await rpc(home, "watch", { topic: "connections", rev: 0 })).value[0].layouts;
	assert.equal((await layouts("a"))[space], undefined);
	assert.equal((await layouts("b"))[space], "compact");
	console.log("PASS: independent agent proposals, stale publication refused, reconciled dashboard with local layout.");
	if (process.argv.includes("--dashboard")) {
		await stop("b");
		await start("b");
		await page("b");
		assert.equal((await layouts("b"))[space], "compact");
		console.log("PASS: layout restored.");
	} else {
		const model = "spaces-dev/synthetic";
		await call("host", "model", { model });
		await call("host", "budget", { member: a.me, credits: 2 });
		await call("a", "claim", { task, version: 0 });
		await call("a", "workflow", { name: "starter" });
		await call("a", "check", { task, version: 1, kind: "compare", fixture: '[["LOCAL_ONLY",""]]' });
		await assert.rejects(call("a", "run", { task, version: 1, model, shared: true }));
		await call("host", "contextGrant", { task, model, member: a.me, version: 1, allow: true, revision: (await call("host", "read")).room.revision });
		await call("a", "run", { task, version: 1, model, shared: true });
		const report = await call("a", "hostReview", { task, version: 1, model, operation: "another-call" });
		assert.ok(report.room.tasks[0].events.some((e) => e.kind === "output" && e.text.startsWith(model + "\n")));
		await call("a", "pause");
		const b = await call("b", "read");
		assert.deepEqual(b.room, report.room);
		assert.doesNotMatch(JSON.stringify(b), /LOCAL_ONLY/);
		assert.match(JSON.stringify(b), /First mismatch: row 1/);
		await assert.rejects(call("b", "claim", { task, version: 1 }), /claimed/);
		const wait = b.room.tasks[0].expires - b.now;
		assert.ok(wait > 0 && wait <= 120000);
		console.log("Early takeover denied; waiting for the real lease to expire.");
		await delay(wait + 50);
		await call("b", "claim", { task, version: 1 });
		await call("b", "run", { task, version: 2, model });
		await call("b", "finish", { task, version: 2, text: "Add a regression for row one." });
		await call("a", "resume");
		await assert.rejects(call("a", "finish", { task, version: 1, text: "Late" }), /Closed/);
		for (const name of ["host", "a", "b"]) {
			await stop(name);
			await start(name);
		}
		const latest = await call("b", "read");
		assert.deepEqual(latest.room, (await call("a", "read")).room);
		assert.equal(latest.room.tasks[0].events.filter((e) => e.kind === "completed").length, 1);
		await call("host", "revoke", { member: a.me });
		await assert.rejects(call("a", "read"), /access ended/);
		console.log("PASS: shared and personal model, bounded check, takeover, stale write, restart, convergence and revocation.");
	}
}
try {
	await check();
} finally {
	await Promise.all([...brains.keys()].map(stop));
	rmSync(root, { recursive: true, force: true });
}

async function placed(space, member) {
	const links = (await rpc("a", "watch", { topic: "connections", rev: 0 })).value;
	const local = await call("a", "place", { space, anchor: links[0].anchor, name: "My queue" });
	const run = (tool, args, tools = ["publish", "shared_draft"]) => rpc("a", "agent.run", {
		prompt: `synthetic tool ${tool} ${JSON.stringify(args)}`, tools, model: "spaces-dev/synthetic", maxTurns: 3,
	});
	const page = async (args = {}) => {
		const reply = await run("shared_draft", { space: local, ...args });
		assert.match(reply, /Shared data/);
		return JSON.parse(reply.slice(reply.indexOf("{")));
	};
	const commit = async () => (await rpc("a", "watch", { topic: "app", rev: 0 })).value.commit;
	const before = await commit();
	const refs = [];
	await call("host", "publicationRule", { space, exact: true });
	await call("host", "spaceGrant", { space, member, right: "propose", days: 1, credits: 2 });
	for (const base of [0, 1]) {
		const document = { title: `Release ${base + 1}`, layout: "reading", sections: [] };
		const result = await page({ base, document });
		assert.deepEqual(result.drafts.find((d) => d.id === result.proposed).document, document);
		const shared = { space: local, base, draft: result.proposed };
		refs.push(shared);
		await call("host", "spaceGrant", { space, member, right: "publishDraft", days: 1, credits: 1, base, draft: result.proposed });
		assert.equal((await page()).approvals[0].draft, result.proposed);
		assert.match(await run("publish", { shared }, ["publish"]), /requires shared_draft/);
		assert.match(await run("publish", { shared, paths: ["theme.js"], message: "Mixed" }), /shared alone/);
		assert.equal((await page()).version, base);
		assert.match(await run("publish", { shared }), /publication confirmed/);
	}
	// Simulate lost confirmation: recover both receipts after another publish, with no more writes.
	const read = await page();
	for (const ref of refs) assert(read.publications.some((p) => p.draft === ref.draft && p.version === ref.base + 1 && p.publisher === member));
	assert.equal(await commit(), before);
	assert.equal((await call("host", "read")).room.spaces[0].version, 2);
	console.log("PASS: native draft, restricted publisher, mixed refusal, remote-only commit, exact reconciliation without a window.");
}
