// A workspace has one writer. No device pairing, app files, general RPC, client clocks or client-supplied authors.
import { Setups } from "./setups.ts";
import { collection, projected } from "./collections.ts";
import { archive } from "./recovery.ts";
import { editSpace } from "./spaces.ts";
import { emit, transform } from "./feeds.ts";
import { editRequests } from "./edit-requests.ts";
import { grant, use, scope } from "./policy.ts";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export * from "./protocol.ts";
import {
	operationID,
	type Entry,
	type Room,
	type Ticket,
	type Snapshot,
	type Member,
	type Task,
	type Command,
	type Infer,
	words,
	context,
	spaceOps,
} from "./protocol.ts";
const rights = ["create", "claim", "receive"];
function grants(value: unknown) {
	if (!Array.isArray(value) || !value.every((v) => rights.includes(v))) throw Error("Invalid rights");
	return [...new Set<string>(value)];
}
function can(m: Member, k: string) {
	return m.role === "owner" || (m.rights ?? (m.role === "worker" ? rights : [])).includes(k);
}
export const secret = () => randomBytes(32).toString("hex");
export const identity = () => randomUUID() as string;
function count(v: unknown, max: number) {
	if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > max) throw Error("Invalid allowance");
	return v;
}
function disclosureDigest(r: Room, t: Task) {
	return createHash("sha256").update(context(r, t)).digest("hex");
}
function disclosed(r: Room, t: Task, member: string, now: number) {
	const grant = t.disclosure;
	if (!grant || grant.member !== member || grant.until <= now || grant.version !== t.version ||
		grant.model !== r.model || grant.digest !== disclosureDigest(r, t)) throw Error("No current disclosure grant");
	return grant.id;
}
function current(t: Task, member: string, version: unknown, now: number) {
	if (t.result || t.holder !== member || t.version !== version || t.expires <= now)
		throw Error("Claim expired or changed. Refresh before continuing.");
}
export class Workspace {
	readonly setups = new Setups();
	// Called inside the same transaction that reserves the turn. No separate pool of model credits.
	spendModelTurn(room: string, member: string) {
		const s = this.snapshot(room,member);
		const m = s.room.members.find(m => m.id === member)!;
		if (!this.db.isTransaction || m.credits < 1) throw Error("No model allowance");
		m.credits--;
		this.store(s.room);
	}
	db: DatabaseSync;
	clock: () => number;
	lease: number;
	constructor(home: string, clock = Date.now, lease = 120000) {
		mkdirSync(home, { recursive: true, mode: 0o700 });
		this.db = new DatabaseSync(join(home, "record.sqlite"));
		this.clock = clock;
		this.lease = lease;
		this.db.exec(`PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;
   CREATE TABLE IF NOT EXISTS audience(room TEXT,id TEXT,body TEXT NOT NULL,PRIMARY KEY(room,id));
   CREATE TABLE IF NOT EXISTS collections(room TEXT,name TEXT,body TEXT NOT NULL,PRIMARY KEY(room,name));
   CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, body TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS retired(room TEXT PRIMARY KEY, frozen TEXT NOT NULL, delivery TEXT NOT NULL);
   CREATE TRIGGER IF NOT EXISTS prevent_revival BEFORE INSERT ON rooms
     WHEN EXISTS(SELECT 1 FROM retired WHERE room=NEW.id)
     BEGIN SELECT RAISE(ABORT,'Retired workspace'); END;
   CREATE TABLE IF NOT EXISTS limited_keys(id TEXT PRIMARY KEY, room TEXT NOT NULL, key TEXT NOT NULL, invite INTEGER NOT NULL, role TEXT, lifetime INTEGER, deadline INTEGER);
   CREATE TABLE IF NOT EXISTS keys(id TEXT PRIMARY KEY, room TEXT NOT NULL, key TEXT NOT NULL, invite INTEGER NOT NULL, role TEXT, lifetime INTEGER);
   CREATE TABLE IF NOT EXISTS local(id TEXT PRIMARY KEY, body TEXT NOT NULL);`);
	}
	transaction<T>(change: () => T): T {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const result = change();
			this.db.exec("COMMIT");
			return result;
		} catch (e) {
			this.db.exec("ROLLBACK");
			throw e;
		}
	}
	saved<T>(id: string): T | undefined {
		const row = this.db.prepare("SELECT body FROM local WHERE id=?").get(id);
		return row ? JSON.parse(String(row.body)) : undefined;
	}
	save(id: string, value: unknown) {
		// A cancelled setup can still try to settle its receipt after its provider returns.
		if (id.startsWith("effect:") && this.retired(id.split(":")[1])) throw Error("Retired workspace");
		this.db.prepare("INSERT OR REPLACE INTO local VALUES(?,?)").run(id, JSON.stringify(value));
	}
	key(id: string) {
		// Do not hand a capability-only PSK to an older binary which would return a room snapshot.
		return this.db.prepare("SELECT * FROM keys WHERE id=?").get(id) ??
			this.db.prepare("SELECT * FROM limited_keys WHERE id=? AND room IN (SELECT id FROM rooms)").get(id);
	}
	retired(room: string) {
		return !!this.db.prepare("SELECT 1 FROM retired WHERE room=?").get(room);
	}
	private load(id: string): Room {
		const row = this.db.prepare("SELECT body FROM rooms WHERE id=?").get(id);
		if (!row) throw Error(this.retired(id) ? "Retired workspace" : "Unknown workspace");
		const room = JSON.parse(String(row.body)) as Room;
		// A legacy grant may already have been extended. Preserve the draft for comparison, never infer authority.
		for (const space of room.spaces ?? []) for (const draft of space.drafts) draft.until ??= 0;
		// Pre-release records may have inline transforms. Never send or execute those; reissue the source.
		for (const source of room.feeds ?? [])
			if (Object.hasOwn(source, "transform")) {
				Reflect.deleteProperty(source, "transform");
				source.left = 0;
				source.automatic = false;
			}
		return room;
	}
	private store(r: Room, control = false) {
		r.revision++;
		const body = JSON.stringify(r);
		if (!control && Buffer.byteLength(body) > 1_800_000) throw Error("Workspace size limit reached");
		this.db.prepare("INSERT OR REPLACE INTO rooms VALUES(?,?)").run(r.id, body);
	}
	recover(source: Room, owner: string, name: string) {
		const r = archive(source),
			id = identity(),
			room = identity();
		r.audit.push({ kind: "recovered", text: `From ${r.id} at revision ${r.revision}`, at: this.clock(), by: id });
		r.name = words(name, 80);
		r.id = room;
		r.revision = 0;
		r.members.unshift({ id, name: words(owner, 60), role: "owner", revoked: false, until: 0, credits: 0 });
		this.store(r);
		return { room, id, key: "" };
	}
	create(name: string, owner: string): Ticket {
		const id = identity(),
			room = identity();
		const member: Member = { id, name: words(owner, 60), role: "owner", until: 0, credits: 0, revoked: false };
		this.store({
			id: room,
			name: words(name, 80),
			revision: 0,
			leaseMs: this.lease,
			contextLimit: 0,
			members: [member],
			tasks: [],
			audit: [],
			notes: [],
			model: "",
		});
		// No network key exists for the owner. Only a local call can administer the workspace.
		return { room, id, key: "" };
	}
	invite(room: string, owner: string, role: unknown, days: unknown = 30, access?:unknown, until?:unknown): Ticket {
		return this.transaction(() => this.issue(room, owner, role, days, access, until));
	}
	private issue(room: string, owner: string, role: unknown, days: unknown, access:unknown, deadline:unknown): Ticket {
		const r = this.snapshot(room, owner).room;
		if (r.members[0].id !== owner) throw Error("Owner only");
		const limited = access === 'scoped';
		if (limited ? role !== undefined : access !== undefined || deadline !== undefined) throw Error('Choose a single invitation scope');
		if (deadline !== undefined && (typeof deadline !== 'number' || !Number.isSafeInteger(deadline) || deadline <= this.clock())) throw Error('Check deadline');
		const preset = limited ? [] : Array.isArray(role) ? grants(role) : role === "reader" ? [] : role === "worker" ? rights : null;
		if (!preset) throw Error("Choose invitation rights");
		const id = identity(),
			key = secret(),
			until = this.clock() + 600000;
		const lifetime = count(days, 365);
		if (!lifetime) throw Error("An invitation needs a lifetime");
		this.db.prepare("DELETE FROM keys WHERE invite>0 AND invite<=?").run(this.clock());
		if (limited) {
			this.db.prepare('DELETE FROM limited_keys WHERE invite>0 AND invite<=?').run(this.clock());
			this.db.prepare("INSERT INTO limited_keys VALUES(?,?,?,?,?,?,?)").run(id,room,key,Math.min(until,Number(deadline ?? until)),"scoped",lifetime,Number(deadline ?? 0));
		} else this.db.prepare("INSERT INTO keys VALUES(?,?,?,?,?,?)").run(id, room, key, until, JSON.stringify(preset), lifetime);
		return { room, id, key };
	}
	join(room: string, id: string, name: unknown, prepared?: Ticket, binding?: import("./conditions.ts").Binding): Ticket {
		return this.transaction(() => {
			const k = this.key(id);
			if (!k || k.room !== room || Number(k.invite) <= this.clock()) throw Error("Invitation expired or already used");
			const r = this.load(room),
				key = prepared?.key ?? secret(),
				member = prepared?.id ?? identity(),
				display = words(name, 60);
			const limited = k.role === 'scoped';
			if (!limited && r.members.some((m) => !m.revoked && m.name.toLowerCase() === display.toLowerCase())) throw Error("Choose another name");
			if (r.members.filter((m) => !m.revoked).length >= 256) throw Error("Membership limit reached");
			r.members.push({
				id: member,
				name: limited ? member : display,
				...(limited ? {limited:true} : {}),
				role: "member",
				rights: limited ? [] : k.role === "worker" ? rights : k.role === "reader" ? [] : grants(JSON.parse(String(k.role))),
				credits: 0,
				until: Math.min(this.clock() + Number(k.lifetime) * 86400000, Number(k.deadline) || Infinity),
				revoked: false,
			});
			r.audit.push({ at: this.clock(), by: member, kind: "joined", text: String(k.role) });
			if (limited) {
				this.db.prepare('DELETE FROM limited_keys WHERE id=?').run(id);
				this.db.prepare("INSERT INTO limited_keys VALUES(?,?,?,0,'scoped',NULL,NULL)").run(member,room,key);
			} else {
				this.db.prepare("DELETE FROM keys WHERE id=?").run(id);
				this.db.prepare("INSERT INTO keys VALUES(?,?,?,0,NULL,NULL)").run(member, room, key);
			}
			if (binding) this.save("identity:" + member, binding);
			this.store(r);
			return { room, id: member, key };
		});
	}
	snapshot(room: string, id: string): Snapshot {
		const r = this.load(room),
			m = r.members.find((m) => m.id === id),
			now = this.clock();
		if (!m || m.revoked || (m.until && m.until <= now)) throw Error("Access ended");
		return { room: r, me: id, now };
	}
	feed(room: string, owner: string, c: Command) {
		return this.transaction(() => {
			const { room: r, now } = this.snapshot(room, owner);
			if (r.members[0].id !== owner) throw Error("Owner only");
			if (c.op === "unplug") {
				const f = r.feeds?.find((x) => x.id === c.feed);
				if (!f) throw Error("Unknown source");
				this.db.prepare("DELETE FROM keys WHERE room=? AND id=? AND role=?").run(room, f.id, "feed");
				this.save(`transform:${f.id}`, null);
				f.left = 0;
				r.audit.push({ by: owner, at: now, kind: "disconnected", text: f.title });
				this.store(r, true);
				return null;
			}
			const id = identity(),
				key = secret(),
				title = words(c.title, 100),
				left = count(c.credits, 1000),
				days = count(c.days, 365);
			if (!left || !days || !c.arity) throw Error("Choose a limit and lifetime");
			(r.feeds ??= []).push({
				id,
				title,
				until: now + days * 86400000,
				left,
				sequence: 0,
				arity: count(c.arity, 32),
				transformed: !!c.transform,
				automatic: c.automatic === true && !!c.transform,
			});
			if (c.transform) this.save(`transform:${id}`, words(c.transform, 6000));
			this.db.prepare("INSERT INTO keys VALUES(?,?,?,0,?,NULL)").run(id, room, key, "feed");
			r.audit.push({
				by: owner,
				at: now,
				kind: "connected",
				text: `${title} · ${left} reports · ${days} ${days === 1 ? "day" : "days"} · automatic ${c.automatic === true}`,
			});
			this.store(r);
			return { id, key, room };
		});
	}
	async ingest(room: string, id: string, c: Command, commit?: () => Promise<void>) {
		const source = this.load(room).feeds?.find((f) => f.id === id);
		if (
			!source ||
			c.op !== "report" ||
			source.until <= this.clock() ||
			!source.left ||
			c.sequence !== source.sequence + 1 ||
			this.key(id)?.role !== "feed"
		)
			throw Error("Source unavailable");
		const output = await transform(source, c.values, this.saved<string>(`transform:${id}`));
		await commit?.();
		return this.transaction(() => {
			const r = this.load(room),
				now = this.clock(),
				f = r.feeds?.find((f) => f.id === id);
			if (!f || c.op !== "report" || f.until <= now || !f.left || this.key(id)?.role !== "feed")
				throw Error("Source unavailable");
			if (c.sequence !== f.sequence + 1) throw Error("Expected next report number");
			emit(r, id, now, output.text, !!output.open, f.automatic ? output.open : "");
			f.left--;
			f.sequence++;
			r.audit.push({ by: id, at: now, kind: "report", text: `${f.title} · ${f.sequence}` });
			this.store(r);
			return { accepted: f.sequence };
		});
	}
	access(room: string, id: string, c: Command) {
		if (c.op === "project") throw Error("Use projection");
		return this.transaction(() => collection(this.db, this.snapshot(room, id), c));
	}
	// Do not persist private model output. A durable reservation survives a crash or a lost reply.
	receiptKey(room: string, id: string, value: unknown) {
		return `effect:${room}:${id}:${operationID(value)}`;
	}
	receipt(room: string, id: string, value: unknown) {
		this.snapshot(room, id);
		const item = this.saved<{ status: string; setup?: unknown }>(this.receiptKey(room,id,value));
		if (item?.setup) throw Error("Use setup status");
		return item?.status ?? "absent";
	}
	private reserve(room: string, id: string, c: Command) {
		if (c.operation === undefined) return;
		const key = this.receiptKey(room, id, c.operation);
		const digest = createHash("sha256")
			.update(JSON.stringify([c.op, c.hostReview, c.task, c.version, c.model, c.collection, c.key]))
			.digest("hex");
		const old = this.saved<{ status: string; digest: string }>(key);
		if (old) throw Error(old.digest === digest ? "Operation already reserved" : "Operation changed");
		this.save(key, { digest, status: "unconfirmed" });
	}
	private complete(room: string, id: string, c: Command) {
		if (c.operation === undefined) return;
		const key = this.receiptKey(room, id, c.operation);
		this.save(key, { ...this.saved<object>(key), status: "complete" });
	}
	async project(room: string, id: string, c: Command, run: Infer) {
		const { model, generation, epoch, text } = this.transaction(() => {
			const s = this.snapshot(room, id),
				m = s.room.members.find((m) => m.id === id)!;
			if (!s.room.model || m.credits < 1 || c.model !== s.room.model) throw Error("No model allowance");
			const input = collection(this.db, s, { ...c, op: "project" }) as { text: string; epoch: string };
			this.reserve(room, id, c);
			m.credits--;
			this.store(s.room);
			return { model: s.room.model, generation: m.generation, ...input };
		});
		const check = () => {
			const s = this.snapshot(room, id);
			if (
				s.room.model !== model ||
				s.room.members.find((m) => m.id === id)?.generation !== generation ||
				!projected(this.db, s, c, epoch)
			)
				throw Error("Projection ended");
		};
		const result = words(await run(model, text, check), 1800);
		this.transaction(() => {
			check();
			this.complete(room, id, c);
		});
		return result;
	}
	editRequest(room: string, id: string, c: Command) {
		return this.transaction(() => {
			const s = this.snapshot(room, id);
			return editRequests(this, s, c, () => this.store(s.room));
		});
	}
	apply(room: string, id: string, c: Command, completion?: { command: Command; check: (snapshot: Snapshot) => void }): Snapshot {
		const result = this.transaction(() => {
			const s = this.snapshot(room, id),
				{ room: r, now } = s,
				m = r.members.find((x) => x.id === id)!;
			if (m.limited) {
				if (c.op !== "read") throw Error('No common record access');
				// No title, model, other memberships, activity counts, revision or common data.
				const { id, name, role, revoked, until, credits, generation } = m;
				return {me:id,now,room:{id:r.id,name:'Connection',revision:0,model:'',notes:[],tasks:[],audit:[],
					members:[{id,name,role,revoked,until,credits,generation,limited:true,rights:[]}]}};
			}
			if (c.op === "read") return { ...s, boundViews: true };
			const event = (kind: string, text = ""): Entry => ({ kind, text, by: id, at: now });
			if (c.op === "configure" || c.op === "rights") {
				if (m.role !== "owner") throw Error("Owner only");
				if (c.op === "configure") {
					const duration = count(c.leaseMs, 86400000);
					if (duration < 1000) throw Error("Choose at least one second");
					r.leaseMs = duration;
					const limit = count(c.contextLimit, 32);
					if (limit !== (r.contextLimit ?? 0)) for (const t of r.tasks) delete t.disclosure;
					r.contextLimit = limit;
					r.audit.push(event("limits", `${duration} ms · ${r.contextLimit} inputs`));
				} else {
					const who = r.members.find((u) => u.id === c.member && u.id !== id && !u.revoked && u.until > now);
					if (!who) throw Error("Choose a member");
					who.rights = grants(c.rights);
					who.role = "member";
					for (const t of r.tasks) {
						if (!can(who, "claim") && t.holder === who.id && !t.result) {
							t.expires = 0;
							t.holder = "";
							t.version++;
							delete t.request;
						}
						if (!can(who, "receive") && t.request?.to === who.id) delete t.request;
					}
					r.audit.push(event("rights", `${who.name}: ${who.rights.join(", ")}`));
				}
			} else if (((c.op === "create" || c.op === "resolve") && !can(m, "create")) || (c.op === "claim" && !can(m, "claim")))
				throw Error("Read only");
			else if (spaceOps.includes(String(c.op))) editSpace(r, m, c, now);
			else if (c.op === "backup") {
				const who = r.members.find((x) => x.id === c.member && !x.revoked && x.role !== "owner" && x.until > now);
				if (m.role !== "owner" || !who) throw Error("Choose a current contributor");
				const days = count(c.days, 365);
				who.backupUntil = days ? Math.min(who.until, now + days * 86400000) : 0;
				r.audit.push(event("backup", `${who.name} · ${days} ${days === 1 ? "day" : "days"}`));
			} else if (c.op === "grant" || c.op === "revoke" || c.op === "budget" || c.op === "model") {
				if (m.role !== "owner") throw Error("Owner only");
				if (c.op === "model") {
					for (const t of r.tasks) delete t.disclosure;
					r.model = c.model === "" ? "" : words(c.model, 160);
					for (const member of r.members) {
						member.credits = 0;
						member.generation = (member.generation ?? 0) + 1;
					}
					r.audit.push(event("model", r.model || "disabled"));
				} else {
					const who = r.members.find((x) => x.id === c.member && !x.revoked && x.role !== "owner");
					if (!who) throw Error("Unknown member");
					if (c.op === "grant") {
						const key = scope(c.scope),
							left = count(c.credits, 1000),
							days = count(c.days, 365);
						if (!days) throw Error("Choose a lifetime");
						if (!["memory", "storage", "events"].includes(key) && !key.startsWith("request-")) throw Error("Choose a capability");
						grant(who, key, left, now, days);
						for (const t of r.tasks)
							if (t.request?.from === who.id && `request-${t.request.kind}` === key) {
								delete t.request;
								t.events.push(event("withdrawn", key));
							}
						r.audit.push(event("grant", `${who.name}: ${left} ${key} · ${days} ${days === 1 ? "day" : "days"} maximum`));
					} else if (c.op === "revoke") {
						for (const t of r.tasks) if (t.request?.to === who.id || t.request?.from === who.id) delete t.request;
						for (const s of r.spaces ?? []) {
							s.drafts = s.drafts.filter((d) => d.by !== who.id);
							s.grants = s.grants.filter((g) => g.member !== who.id);
							if (s.approvals) s.approvals = s.approvals.filter(a => a.member !== who.id && s.drafts.some(d => a.draft === d.id));
						}
						who.revoked = true;
						this.db.prepare("DELETE FROM keys WHERE id=?").run(who.id);
						this.db.prepare("DELETE FROM limited_keys WHERE id=?").run(who.id);
						for (const t of r.tasks)
							if (!t.result && t.holder === who.id) {
								t.holder = "";
								t.version++;
								t.expires = 0;
								t.events.push(event("revoked", who.name));
							}
						r.audit.push(event("revoked", who.name));
					} else {
						who.generation = (who.generation ?? 0) + 1;
						who.credits = count(c.credits, 1000);
						r.audit.push(event("budget", `${who.name}: ${who.credits}`));
					}
				}
			} else if (c.op === "note") {
				use(m, "memory", now);
				r.notes.push(event("note", words(c.text)));
			} else if (c.op === "artifact") {
				use(m, "storage", now);
				(r.artifacts ??= []).push(event("reference", words(c.text, 8000)));
			} else if (c.op === "emit") {
				use(m, "events", now);
				emit(r, id, now, words(c.text), c.suggest === true);
			} else if (c.op === "resolve" || c.op === "dismiss") {
				const signal = r.signals?.find((e) => e.id === c.signal);
				if (!signal || signal.addressed) throw Error("Signal already handled");
				if (c.op === "dismiss" && m.role !== "owner") throw Error("Owner only");
				signal.addressed = true;
				r.audit.push(event(c.op, signal.id));
				if (c.op === "resolve")
					r.tasks.unshift({
						id: identity(),
						title: words(c.title, 300),
						version: 0,
						holder: "",
						expires: 0,
						result: "",
						events: [event("opened")],
					});
			} else if (c.op === "create")
				r.tasks.unshift({
					id: identity(),
					title: words(c.title, 300),
					version: 0,
					holder: "",
					expires: 0,
					result: "",
					events: [event("opened")],
				});
			else {
				const t = r.tasks.find((task) => task.id === c.task);
				if (!t || t.result) throw Error("Closed or unknown task");
				if (c.op === "contextGrant") {
					if (m.role !== "owner") throw Error("Owner only");
					if (c.allow === false) {
						delete t.disclosure;
						r.audit.push(event("withdrew disclosure", t.id));
					} else {
						current(t, t.holder, c.version, now);
						const target = r.members.find(u => u.id === t.holder && !u.revoked && u.until > now);
						if (c.allow !== true || !target || c.member !== target.id || c.revision !== r.revision || !r.model || c.model !== r.model)
							throw Error("Read the current input and choose its holder and model");
						const digest = disclosureDigest(r, t);
						t.disclosure = { id: identity(), member: target.id, version: t.version, until: Math.min(t.expires, target.until), model: r.model, digest };
						r.audit.push(event("authorized disclosure", `${t.id} · ${target.id} · ${r.model} · ${digest} · ${t.disclosure.until}`));
					}
				} else if (c.op === "beginExecution" || c.op === "beginJob" || c.op === "reply" || c.op === "decline") {
					const q = t.request;
					if (!q || q.id !== c.request || q.to !== id || q.version !== c.version) throw Error("No matching request");
					current(t, q.from, c.version, now);
					const author = r.members.find((x) => x.id === q.from);
					if (!author || author.revoked || (author.until && author.until <= now) || (q.until !== undefined && q.until <= now))
						throw Error("Request expired");
					if (c.op === "beginJob" || c.op === "beginExecution") {
						if ((q.kind === "job") !== (c.op === "beginJob") || q.started) throw Error("Job unavailable");
						q.started = true;
						t.events.push(event("progress", q.kind === "job" ? "Started isolated job" : "Started delegated work"));
					} else {
						if (c.op === "reply" && !q.started) throw Error("Accept first");
						t.events.push(
							c.op === "decline" ? event("declined", q.kind) : event("output", words(c.text)),
						);
						delete t.request;
					}
				} else if (c.op === "claim") {
					delete t.request;
					if (t.version !== c.version || (t.holder && t.expires > now)) throw Error("Already claimed or changed");
					t.holder = id;
					t.version++;
					t.expires = now + (r.leaseMs ?? this.lease);
					t.events.push(event("claimed"));
				} else {
					current(t, id, c.version, now);
					switch (c.op) {
						case "delegate": {
							const peer = r.members.find(
								(x) => x.id === c.member && x.id !== id && can(x, "receive") && !x.revoked && (!x.until || x.until > now),
							);
							if (!peer || t.request) throw Error("Choose an available executor");
							const capability = scope(`request-${scope(c.kind)}`);
							use(m, capability, now);
							t.request = { id: identity(), from: id, to: peer.id, kind: String(c.kind), version: t.version };
							t.request.until = Math.min(
								m.until || Infinity,
								peer.until || Infinity,
								m.allowances?.[capability]?.until ?? Infinity,
								t.expires,
							);
							if (c.kind === "job") t.request.job = words(c.job, 6000);
							t.events.push(event("requested", `${c.kind} from ${peer.name}`));
							break;
						}
						case "cancel":
							if (!t.request || t.request.id !== c.request) throw Error("No matching request");
							delete t.request;
							t.events.push(event("withdrawn"));
							break;
						case "renew":
							t.expires = now + (r.leaseMs ?? this.lease);
							break;
						case "release":
							delete t.request;
							t.holder = "";
							t.expires = 0;
							t.version++;
							t.events.push(event("released"));
							break;
						case "append": {
							const kind = scope(c.kind);
							if (["opened", "claimed", "released", "completed", "requested", "withdrawn", "revoked", "declined"].includes(kind))
								throw Error("Reserved event");
							if (c.input === true && r.contextLimit) delete t.disclosure;
							t.events.push({ ...event(kind, words(c.text)), input: c.input === true });
							break;
						}
						case "finish":
							delete t.request;
							t.result = words(c.text);
							t.expires = 0;
							t.events.push(event("completed", t.result));
							break;
						case "reserve":
							this.reserve(room, id, c);
							if (!r.model || m.credits < 1 || c.model !== r.model) throw Error("No shared model allowance");
							const approved = disclosed(r, t, id, now);
							if (c.disclosure !== undefined && c.disclosure !== approved) throw Error("Disclosure changed");
							m.credits--;
							if (c.hostReview) t.events.push(event("status", "Inference started"));
							r.audit.push(event("model call", t.id));
							break;
						default:
							throw Error("Unsupported workspace operation");
					}
				}
			}
			if (completion) {
				completion.check(s);
				this.complete(room, id, completion.command);
			}
			for (const t of r.tasks) if (t.disclosure && (t.result || t.version !== t.disclosure.version || t.expires <= now)) delete t.disclosure;
			this.store(r, c.op === "revoke" || c.op === "release" || c.op === "finish" ||
				(c.op === "contextGrant" && c.allow === false) || (c.op === "spaceGrant" && c.credits === 0));
			return s;
		});
		if (c.op === "model") this.setups.stop(room);
		if (c.op === "revoke" || c.op === "budget") this.setups.stop(room,c.member as string);
		return result;
	}
	async infer(room: string, id: string, c: Command, run: Infer) {
		const s = this.apply(room, id, { ...c, op: "reserve" }),
			r = s.room,
			t = r.tasks.find((x) => x.id === c.task)!;
		const check = (latest = this.snapshot(room, id)) => {
			current(latest.room.tasks.find((x) => x.id === t.id)!, id, c.version, latest.now);
			if (
				latest.room.members.find((m) => m.id === id)?.generation !== r.members.find((m) => m.id === id)?.generation ||
				disclosed(latest.room, latest.room.tasks.find((x) => x.id === t.id)!, id, latest.now) !== t.disclosure?.id ||
				latest.room.model !== r.model
			)
				throw Error("Model withdrawn");
		};
		let answer: string;
		try {
			answer = words(await run(r.model, context(r, t), () => check()), 1800);
		} catch {
			if (c.hostReview)
				this.apply(room, id, { op: "append", kind: "error", task: t.id, version: c.version, text: "Inference unavailable." });
			throw Error("Model unavailable");
		}
		if (c.hostReview)
			this.apply(room, id, { op: "append", kind: "output", task: t.id, version: c.version, text: `${r.model}\n${answer}` }, { command: c, check });
		else this.transaction(() => {
			check();
			this.complete(room, id, c);
		});
		return answer;
	}
}
