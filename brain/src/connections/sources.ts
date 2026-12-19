import { withdraw, decide, jobs, receive, send, stage, group, type Originals, type Rules } from "./originals.ts";
// A live source grants a projection of this home, never membership or a general RPC channel.
// Share the listener and PSK handshake with connections. Keep these keys OUT of both membership tables.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { Client } from "./client.ts";
import type { Workspace } from "./workspace.ts";
import { type Command, words } from "./protocol.ts";
import { endpoint, holder, request, type Link } from "./wire.ts";

export type Scope = { kind: "brain" | "space"; space?: string; model: boolean };
type Grant = Scope & { rules?: Rules; id: string; label: string; pending: boolean; until: number; ticket: Link };
type Incoming = Scope & { direct?: boolean; anchor: string; name: string; link: Link };
export type Projection = {
	originals?: Originals;
	spaces: () => { id: string; title: string }[];
	fetch: (scope: Scope, command: Command) => Promise<unknown>;
};
const prefix = "spaces-source:";
const grantsKey = "source:issued";
const linksKey = "source:received";
const issued = (db: Workspace) => (db.saved<Grant[]>(grantsKey) ?? []).filter((g) => !g.pending || g.until > db.clock());
const incoming = (db: Workspace) => db.saved<Incoming[]>(linksKey) ?? [];
const fail = (): never => {
	throw Error("Live source unavailable or access ended");
};
const label = (v: unknown) => words(v, 60).replace(/\s+/g, " ").trim();
function scope(c: Command): Scope {
	const { kind, space, model } = c;
	if (typeof model !== "boolean") throw Error("Choose whether New Chat may use this source");
	if (kind === "brain" && space === undefined) return { kind, model };
	if (kind === "space" && typeof space === "string" && /^[a-z0-9][a-z0-9-]{0,62}$/.test(space)) return { kind, space, model };
	throw Error("Choose a brain or an original space");
}
function address(host: unknown) {
	if (typeof host !== "string" || !isIP(host) || host === "0.0.0.0" || host === "::" || host.includes("%"))
		throw Error("Choose one local IP address");
	return host;
}
function invitation(value: unknown) {
	try {
		if (typeof value !== "string" || !value.trim().startsWith(prefix) || value.length > 1500) throw Error();
		const c = JSON.parse(Buffer.from(value.trim().slice(prefix.length), "base64url").toString());
		const { room, id, key } = c;
		if (
			![room, id].every((x) => typeof x === "string" && /^[a-f0-9-]{36}$/.test(x)) ||
			typeof key !== "string" ||
			!/^[a-f0-9]{64}$/.test(key)
		)
			throw Error();
		return { ticket: { room, id, key, ...endpoint(address(c.host), c.port) }, grant: scope(c) };
	} catch {
		throw Error("Paste a live source invitation");
	}
}
function onlyDirect(db: Workspace) {
	// Membership verifiers cannot verify a non-member. Never silently omit a configured check.
	if (
		process.env.SPACES_ADMISSION_SOCKET ||
		process.env.SPACES_VERIFIER_SOCKET ||
		db.saved("admission-socket") ||
		db.saved("verifier-socket")
	)
		throw Error("This host requires verified membership and cannot offer direct sources");
}
export function sourceKey(db: Workspace, id: string) {
	return issued(db).find((g) => g.ticket.id === id)?.ticket.key;
}
export async function serveSource(db: Workspace, projection: Projection, id: string, c: Command, active: () => boolean) {
	onlyDirect(db);
	const all = issued(db);
	const g = all.find((x) => x.ticket.id === id);
	if (!g || !active() || c.room !== g.ticket.room || c.op !== "source") return fail();
	if (g.pending) {
		if (c.action !== "accept" || typeof c.seed !== "string" || JSON.stringify(scope(c)) !== JSON.stringify(scope(g))) return fail();
		g.ticket = holder(g.ticket, c.seed);
		g.pending = false;
		db.save(grantsKey, all);
		return true;
	}
	if (c.action === "receipt") return scope(g);
	const valid = () => {
		onlyDirect(db);
		if (!active() || sourceKey(db, id) !== g.ticket.key) return fail();
	};
	if (c.action === "submit" || c.action === "status") {
		if (!projection.originals) return fail();
		return receive(
			db,
			projection.originals,
			scope(g),
			g.id,
			g.label,
			c,
			valid,
			(a) => issued(db).find((r) => r.id === g.id)?.rules?.[group(a)] ?? "deny",
		);
	}
	if (
		typeof c.action !== "string" ||
		!["browse", "read", "search", "keys", "get"].includes(c.action) ||
		(!g.model && (c.purpose === "model" || c.action === "keys" || c.action === "get" || c.action === "search"))
	)
		return fail();
	const value = await projection.fetch(scope(g), { op: c.action, id: c.id, query: c.query, options: c.options });
	valid();
	const { rules = {} } = issued(db).find((r) => r.id === g.id)!;
	return { ...(value as object), rules };
}
function entry({ link: _, ...info }: Incoming) {
	return info;
}
// Do not hand an authenticated but untrusted peer's reply to the UI or an addition verbatim.
// A peer supplies no layout, actions, nesting or file references.
function response(v: unknown, op: string, id: unknown) {
	function record(x: unknown) {
		if (!x || Array.isArray(x) || typeof x !== "object") return fail();
		return x as Command;
	}
	function text(x: unknown, limit: number) {
		if (typeof x !== "string" || x.length > limit || !x.isWellFormed()) return fail();
		return x;
	}
	function array(x: unknown, limit: number) {
		if (!Array.isArray(x) || x.length > limit) return fail();
		return x;
	}
	function item(x: unknown) {
		const r = record(x);
		if (r.kind !== "space" && r.kind !== "chat" && r.kind !== "agent") return fail();
		return { id: text(r.id, 200), title: text(r.title, 150), kind: r.kind, ...(r.space === undefined ? {} : { space: text(r.space, 160) }) };
	}
	function block(x: unknown) {
		const r = record(x);
		return {
			...(r.edit !== undefined ? { edit: text(r.edit, 240) } : {}),
			title: text(r.title, 160),
			text: text(r.text, 16000),
			...(Number.isSafeInteger(r.entry) ? { entry: Number(r.entry) } : {}),
		};
	}
	const r = record(v),
		more = r.more;
	const rules: Rules = {};
	for (const part of ["data", "tools", "chats"] as const) {
		const rule = record(r.rules)[part];
		rules[part] = rule === "review" || rule === "allow" ? rule : "deny";
	}
	if (typeof more !== "boolean") return fail();
	if (op === "get") return { text: text(r.text, 48000), more };
	if (op === "keys") {
		const items = array(r.items, 1000).map(item),
			tools = record(r.tools);
		return {
			rules,
			keys: array(r.keys, 5000).map((k) => {
				const key = text(k, 240);
				if (!/^[a-z0-9-]+\/[.a-zA-Z0-9_/-]+$/.test(key)) return fail();
				return key;
			}),
			items,
			tools: Object.fromEntries(items.map((i) => [i.space, array(tools[i.space!], 100).map((t) => text(t, 200))])),
			more,
		};
	}
	if (op === "browse") return { items: array(r.items, 1000).map(item), more };
	if (op === "search") return { hits: array(r.hits, 32).map((h) => ({ item: item(record(h).item), block: block(record(h).block) })), more };
	const found = item(r.item);
	if (found.id !== id) return fail();
	return { rules, item: found, blocks: array(r.blocks, 200).map(block), more };
}
export class Sources {
	private client: Client;
	private timer?: NodeJS.Timeout;
	stop() {
		clearTimeout(this.timer);
	}
	// Grants are bound to an original. Deleting the space must not leave a grant for its replacement.
	maintain() {
		this.stop();
		const db = this.client.db;
		if (!db) return;
		const before = db.saved<Grant[]>(grantsKey) ?? [];
		const names = before.some((g) => g.space) ? new Set(this.projection.spaces().map((s) => s.id)) : null;
		const active = before.filter((g) => (!g.pending || g.until > db.clock()) && (!g.space || names?.has(g.space)));
		if (active.length !== before.length) db.save(grantsKey, active);
		const first = Math.min(...active.filter((g) => g.pending).map((g) => g.until));
		if (Number.isFinite(first)) this.timer = setTimeout(() => this.maintain(), Math.max(1, first - db.clock())).unref();
		if (!active.length && this.client.server && db.saved("source:listener") && !this.client.state.links.some((l) => !l.key)) {
			this.client.stopHosting();
		}
	}
	private pending = new Set<string>();
	projection: Projection;
	constructor(client: Client, projection: Projection) {
		this.client = client;
		this.projection = projection;
	}
	private async connect(db: Workspace, c: Command) {
		const { ticket, grant } = invitation(c.invite);
		const name = label(c.name);
		if (typeof c.model !== "boolean" || (c.model && !grant.model)) throw Error("The source has not allowed model use");
		const k = "source:pending:" + createHash("sha256").update(JSON.stringify(ticket)).digest("hex");
		if (this.pending.has(k)) throw Error("Already connecting");
		this.pending.add(k);
		try {
			const saved = db.saved<string>(k);
			const seed = saved ?? randomBytes(32).toString("hex");
			const link = holder(ticket, seed);
			if (!saved) db.save(k, seed);
			// A lost reply is not a second grant. Only the new holder can retrieve this receipt.
			try {
				await request(ticket, { op: "source", action: "accept", seed, ...grant });
			} catch {
				/* check the receipt */
			}
			const answer = await request<Command>(link, { op: "source", action: "receipt" });
			if (!answer || JSON.stringify(scope(answer)) !== JSON.stringify(grant)) return fail();
			const origin = { ...grant, name, link, anchor: randomUUID(), model: c.model };
			db.transaction(() => {
				db.save(linksKey, [...incoming(db), origin]);
				db.save(k, null);
			});
			return entry(origin);
		} catch {
			throw Error("Cannot connect. Check the invitation and that the source is online.");
		} finally {
			this.pending.delete(k);
		}
	}
	directory() {
		return this.client.db ? incoming(this.client.db).map(entry) : [];
	}
	async act(c: Command): Promise<unknown> {
		const client = this.client;
		if (c.op === "list" && !client.db) return [];
		const db = client.store();
		const listening = client.server?.listening ? client.state.address : undefined;
		switch (c.op) {
			case "manage":
				return {
					host: listening?.host ?? "",
					port: listening?.port ?? 0,
					spaces: this.projection.spaces(),
					work: jobs(db, (id, here) => (here ? incoming(db).some((l) => l.anchor === id) : issued(db).some((g) => g.id === id))),
					grants: issued(db).map(({ ticket: _, until: __, ...g }) => g),
				};
			case "rule": {
				const all = issued(db),
					grant = all.find((g) => g.id === c.id && !g.pending);
				const part = c.part,
					rule = c.rule;
				if (
					!grant ||
					(part !== "data" && part !== "tools" && (part !== "chats" || grant.kind !== "brain" || !grant.model)) ||
					(rule !== "review" && rule !== "deny" && rule !== "allow")
				)
					return fail();
				db.transaction(() => {
					withdraw(db, grant.id, part);
					grant.rules = { ...grant.rules, [part]: rule };
					db.save(grantsKey, all);
				});
				return true;
			}
			case "direct": {
				const list = incoming(db),
					item = list.find((l) => l.anchor === c.anchor);
				if (!item?.model || typeof c.allow !== "boolean") return fail();
				item.direct = c.allow;
				db.save(linksKey, list);
				return true;
			}
			case "approve":
			case "decline": {
				if (!this.projection.originals) return fail();
				return decide(db, c, this.projection.originals, (id, action) => {
					onlyDirect(db);
					const grant = issued(db).find((g) => !g.pending && g.id === id && g.rules?.[group(action)] === "review");
					if (!client.server?.listening || !grant) return fail();
					return scope(grant);
				});
			}
			case "send":
			case "cancel":
			case "status":
				return send(db, c, async (origin, cmd) => {
					const link = incoming(db).find((l) => l.anchor === origin);
					if (!link) return fail();
					const result = await request(link.link, cmd, undefined, () => {
						const current = incoming(db).find((l) => l.anchor === origin);
						if (!current || (c.auto && !current.direct)) return fail();
					});
					if (!incoming(db).some((l) => l.anchor === origin)) return fail();
					return result;
				});
			case "offer": {
				onlyDirect(db);
				const host = address(c.host),
					permission = scope(c),
					name = label(c.label);
				if (permission.space && !this.projection.spaces().some((s) => s.id === permission.space)) throw Error("Choose an original space");
				if (listening && listening.host !== host) throw Error("Use the current hosting address");
				if (!listening) {
					await client.open(host, client.state.address?.host === host ? client.state.address.port : 0);
					if (!client.state.links.some((l) => !l.key)) db.save("source:listener", true);
				}
				if (!client.server?.listening || client.state.address?.host !== host) return fail();
				const ticket = { host, port: client.state.address.port, room: randomUUID(), id: randomUUID(), key: randomBytes(32).toString("hex") };
				const grant: Grant = { ...permission, ticket, id: ticket.room, pending: true, until: db.clock() + 600000, label: name };
				db.save(grantsKey, [...issued(db), grant]);
				this.maintain();
				return prefix + Buffer.from(JSON.stringify({ ...ticket, ...permission })).toString("base64url");
			}
			case "inspect": {
				const { ticket, grant } = invitation(c.invite);
				return { host: ticket.host, port: ticket.port, ...grant };
			}
			case "connect":
				return this.connect(db, c);
			case "revoke": {
				const all = issued(db);
				if (!all.some((g) => g.id === c.id)) throw Error("Unknown grant");
				db.save(
					grantsKey,
					all.filter((g) => g.id !== c.id),
				);
				this.maintain();
				return true;
			}
			case "list":
				return incoming(db).map(entry);
		}
		const links = incoming(db),
			source = links.find((x) => x.anchor === c.anchor);
		if (!source) return fail();
		if (c.op === "forget") {
			db.save(
				linksKey,
				links.filter((x) => x !== source),
			);
			return true;
		}
		if (c.op === "stage" && (source.model || c.purpose !== "model")) {
			if (!source.model && (c.input as Command)?.tool === "continue") return fail();
			const job = stage(db, source.anchor, source.name, c.input);
			if (!source.direct || c.purpose !== "model") return job;
			try {
				return { ...job, status: await this.act({ op: "send", id: job.id, auto: true }) };
			} catch {
				return { ...job, status: "unconfirmed" };
			}
		}
		if (c.op !== "keys" && c.op !== "get" && c.op !== "search" && c.op !== "browse" && c.op !== "read") return fail();
		if ((c.purpose === "model" || ["keys", "get", "search"].includes(c.op)) && !source.model) throw Error("Not available to New Chat");
		try {
			const result = await request(
				source.link,
				{ op: "source", action: c.op, id: c.id, query: c.query, options: c.options, purpose: c.purpose },
				undefined,
				() => {
					if (!incoming(db).some((x) => x.anchor === source.anchor)) return fail();
				},
			);
			if (!incoming(db).some((x) => x.anchor === source.anchor)) return fail();
			return response(result, c.op, c.id);
		} catch {
			return fail();
		}
	}
}
