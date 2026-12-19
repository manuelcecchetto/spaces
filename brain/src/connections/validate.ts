// A trusted invitation identifies the sender, not the shape of the sender's JSON. Check everything
// used by a view or by a local inference job before either receives a snapshot.
import { program, records } from "./portable.ts";
import { hash } from "./wire.ts";
import { document, tag } from "./protocol.ts";
import { type Snapshot, type Room, words } from "./protocol.ts";
function requireField(ok: unknown): asserts ok {
	if (!ok) throw Error("Invalid workspace record");
}
const id = (s: unknown) => requireField(typeof s === "string" && /^[a-f0-9-]{36}$/.test(s));
const number = (n: unknown) => requireField(typeof n === "number" && Number.isSafeInteger(n) && n >= 0);
function entries(list: Room["notes"]) {
	requireField(Array.isArray(list));
	for (const e of list) {
		id(e.by);
		number(e.at);
		words(e.kind, 60);
		if (e.text !== "") words(e.text, 8000);
	}
}
// Only the requester's own latest receipt may come back over a connection.
export function editResponse(c: Record<string, unknown>, response: unknown, member: string) {
	const list = c.action === "list";
	const rows = list ? response : [response];
	requireField(Array.isArray(rows) && rows.length <= 1);
	for (const r of rows) {
		id(r.id);
		number(r.at);
		number(r.base);
		requireField(r.space === c.space && r.member === member && (r.right === "write" || r.right === "propose"));
		requireField(words(r.reason, 240) === r.reason && Number.isInteger(r.minutes) && r.minutes > 0 && r.minutes <= 60);
		if (list) {
			number(r.revision);
			requireField(typeof r.stale === "boolean");
		} else {
			requireField(r.operation === c.operation && r.base === c.base && r.right === c.right &&
				r.reason === c.reason && r.minutes === c.minutes);
		}
		if (r.status === "approved") {
			number(r.until);
			requireField(r.until <= 8640000000000000 && Number.isInteger(r.allowed) && r.allowed > 0 && r.allowed <= r.minutes);
		} else requireField(r.status === "pending" || r.status === "cancelled");
	}
	return response;
}
export function validate(s: Snapshot, room: string, member: string) {
	const r = s.room;
	requireField(r.id === room && s.me === member);
	number(s.now);
	number(r.revision);
	if (r.leaseMs !== undefined) number(r.leaseMs);
	if (r.contextLimit !== undefined) {
		number(r.contextLimit);
		requireField(r.contextLimit <= 32);
	}
	words(r.name, 80);
	if (r.model !== "") words(r.model, 160);
	requireField(Array.isArray(r.members) && Array.isArray(r.tasks) && r.members.some((m) => m.id === member));
	const ids = new Set<string>();
	function unique(key: string) {
		id(key);
		requireField(!ids.has(key));
		ids.add(key);
	}
	requireField(r.spaces === undefined || Array.isArray(r.spaces));
	for (const page of r.spaces ?? []) {
		unique(page.id);
		number(page.version);
		if (page.exact !== undefined) requireField(typeof page.exact === "boolean");
		document(page.document);
		if (page.program !== undefined) records(program(page.program).owner, page.data);
		requireField(Array.isArray(page.grants) && Array.isArray(page.drafts) && Array.isArray(page.history));
		if (page.approvals !== undefined) {
			requireField(Array.isArray(page.approvals));
			for (const a of page.approvals) {
				id(a.member);
				id(a.draft);
				number(a.until);
			}
		}
		for (const g of page.grants) {
			if (g.id !== undefined) id(g.id);
			id(g.member);
			number(g.until);
			number(g.remaining);
			requireField(["propose", "publish", "write"].includes(g.right));
			if (page.exact) requireField(g.right !== "publish");
		}
		for (const d of [...page.drafts, ...page.history]) {
			unique(d.id);
			if (d.derivedFrom !== undefined) id(d.derivedFrom);
			id(d.by);
			number(d.base);
			if (d.until !== undefined) number(d.until);
			document(d.document);
			if (d.program !== undefined) requireField(program(d.program).owner === page.program?.owner);
		}
	}
	for (const m of r.members) {
		unique(m.id);
		words(m.name, 60);
		if (m.backupUntil !== undefined) number(m.backupUntil);
		if (m.rights !== undefined) requireField(Array.isArray(m.rights) && m.rights.every((v) => typeof v === "string"));
		number(m.credits);
		number(m.until);
		requireField(["owner", "member", "reader", "worker"].includes(m.role));
		for (const a of Object.values(m.allowances ?? {})) {
			number(a.left);
			number(a.until);
		}
	}
	for (const t of r.tasks) {
		unique(t.id);
		if (t.disclosure) {
			id(t.disclosure.id);
			id(t.disclosure.member);
			number(t.disclosure.version);
			number(t.disclosure.until);
			words(t.disclosure.model, 160);
			requireField(typeof t.disclosure.digest === "string" && /^[a-f0-9]{64}$/.test(t.disclosure.digest));
		}
		words(t.title, 300);
		number(t.version);
		number(t.expires);
		if (t.holder !== "") id(t.holder);
		if (t.result !== "") words(t.result);
		entries(t.events);
		requireField(t.events.length);
		if (t.request) {
			id(t.request.id);
			id(t.request.to);
			id(t.request.from);
			if (t.request.until !== undefined) number(t.request.until);
			number(t.request.version);
			if (t.request.kind === "job") {
				words(t.request.job, 6000);
				number(t.request.until);
			}
			words(t.request.kind, 50);
		}
	}
	for (const f of r.feeds ?? []) {
		unique(f.id);
		requireField(!Object.hasOwn(f, "transform"));
		words(f.title, 100);
		number(f.until);
		number(f.left);
		number(f.sequence);
		requireField(typeof f.automatic === "boolean");
	}
	entries(r.audit);
	entries(r.notes);
	entries(r.artifacts ?? []);
	entries(r.signals ?? []);
	for (const signal of r.signals ?? []) unique(signal.id);
}
// A collection read is separate from the public snapshot and must be checked before native presentation.
export function collectionResponse(action: string, response: unknown, name: unknown, key: unknown) {
	function identifier(x: unknown) {
		requireField(typeof x === "string" && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(x));
		return x;
	}
	if (action === "list") {
		requireField(Array.isArray(response));
		return response.map(identifier);
	}
	if (action === "project") return words(response, 1800);
	const v = response as Record<string, unknown>;
	function item(x: Record<string, unknown>) {
		const k = identifier(x.key);
		number(x.version);
		if (x.value !== undefined) records("record", { revision: 0, values: { "record/value": x.value } });
		return { key: k, version: x.version, value: x.value };
	}
	if (action === "get" && !key) {
		requireField(identifier(v.name) === name && Array.isArray(v.items));
		number(v.leaseMs);
		return { name, writable: v.writable === true, leaseMs: v.leaseMs, items: v.items.map(item) };
	}
	if (action === "lock") {
		id(v.token);
		number(v.until);
		id(v.by);
		return { token: v.token, until: v.until, by: v.by };
	}
	if (action === "permit" || action === "define") throw Error("Host only");
	requireField(v.key === key);
	return item(v);
}

// Private operations are explicit responses, not cached view state. Treat even authenticated output as data.
export function scopedResponse(c: Record<string, unknown>, response: unknown, actor: string) {
	function entry(v: any) {
		id(v.id);
		number(v.at);
		if (v.kind === "entry") {
			const item = { id: v.id, at: v.at, kind: v.kind, text: words(v.text, 8000) };
			if (v.reports === undefined) return item;
			const { writer, until, credits, entries } = v.reports;
			id(writer);
			number(until);
			number(credits);
			requireField(credits >= 1 && credits <= 16 && Array.isArray(entries) && entries.length <= credits);
			return { ...item, reports: { writer, until, credits, entries: entries.map(e => {
				number(e.at);
				return { at: e.at, text: words(e.text, 400) };
			}) } };
		}
		requireField(v.kind === "progress" && Array.isArray(v.events) && v.events.length <= 3);
		return { id: v.id, at: v.at, kind: v.kind, events: v.events.map((e: any) => {
			number(e.at);
			requireField(["approved", "cancelled", "unconfirmed", "complete"].includes(e.phase));
			return { at: e.at, phase: e.phase };
		}) };
	}
	if (c.op === "record") {
		if (c.action === "report") {
			const ack = response as Record<string, unknown>;
			requireField(ack.room === c.room && ack.actor === actor && ack.record === c.record &&
				ack.accepted === c.sequence && typeof c.sequence === "number");
			return { accepted: c.sequence };
		}
		if (c.action === "list") {
			requireField(Array.isArray(response) && response.length <= 20);
			return response.map(entry);
		}
		const item = entry(response);
		requireField(c.action === "read" && item.id === c.record);
		return item;
	}
	const v = records("reply", { revision: 0, values: { "reply/body": response } }).values["reply/body"] as Record<string, unknown>;
	if (c.action === "execute") {
		requireField(v.room === c.room && v.actor === actor && v.operation === c.operation &&
			typeof v.digest === "string" && v.digest === c.digest && typeof v.output === "string" && v.output.length <= 8000);
		return { digest: v.digest, output: v.output };
	}
	if (c.action === "withdraw") {
		requireField(v.room === c.room && v.actor === actor && v.grant === c.grant && v.withdrawn === true);
		return { withdrawn: true };
	}
	function ids(value: unknown) {
		requireField(Array.isArray(value) && value.length <= 32);
		value.forEach(id);
		return value;
	}
	if (c.action === "grant" || c.action === "delegate") {
		id(v.id);
		id(v.issuer);
		id(v.member);
		if (v.parent !== undefined) id(v.parent);
		requireField(v.room === c.room && (v.issuer === actor || v.member === actor));
		for (const n of [v.depth, v.until, v.left, v.slots]) number(n);
		requireField(typeof v.adapter === "string" && /^[a-f0-9]{64}$/.test(v.adapter));
		requireField(Array.isArray(v.verbs) && v.verbs.length > 0 && v.verbs.length <= 32);
		const verbs = v.verbs.map(tag), delegates = ids(v.delegates);
		if (c.action === "grant") requireField(v.id === c.grant);
		else requireField(v.issuer === actor && v.member === c.member && v.parent === c.parent &&
			v.until === c.until && v.slots === c.slots && v.depth === c.depth && v.left === c.credits &&
			Array.isArray(c.verbs) && Array.isArray(c.delegates) && hash(verbs) === hash(c.verbs.toSorted()) && hash(delegates) === hash(c.delegates.toSorted()));
		return { id: v.id, room: v.room, issuer: v.issuer, member: v.member, ...(v.parent ? { parent: v.parent } : {}),
			adapter: v.adapter, tool: tag(v.tool), resource: tag(v.resource), verbs, delegates, depth: v.depth,
			until: v.until, left: v.left, slots: v.slots };
	}
	requireField(["inspect", "propose", "cancel"].includes(String(c.action)));
	const r = v.route as Record<string, unknown>;
	const readers = ids(v.readers), lineage = ids(r.lineage);
	id(v.record);
	number(r.until);
	requireField(r.version === 1 && r.room === c.room && r.actor === actor && r.operation === c.operation);
	requireField(typeof r.adapter === "string" && /^[a-f0-9]{64}$/.test(r.adapter) && lineage.length > 0 && lineage.length <= 9);
	requireField(typeof v.input === "string" && v.input.length <= 8000);
	requireField(typeof v.status === "string" && ["pending", "approved", "cancelled", "unconfirmed", "complete"].includes(v.status));
	const route = { version: 1, room: r.room, actor, operation: c.operation, lineage, adapter: r.adapter, until: r.until,
		tool: tag(r.tool), resource: tag(r.resource), verb: tag(r.verb), revision: tag(r.revision),
		inputHash: hash(v.input), audienceHash: hash([v.record, readers]) };
	requireField(hash(route) === v.digest);
	if (c.action === "propose") requireField(v.input === c.input && lineage[0] === c.grant && r.verb === c.verb &&
		r.revision === c.revision && Array.isArray(c.readers) && hash(c.readers.toSorted()) === hash(readers));
	if (c.action === "cancel") requireField(c.digest === v.digest && (v.stopped === true || v.status === "cancelled"));
	return { route, digest: v.digest, input: v.input, readers, record: v.record, status: v.status, ...(v.stopped === true ? { stopped: true } : {}) };
}
