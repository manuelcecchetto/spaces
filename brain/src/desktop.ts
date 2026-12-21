// The source owns offers, reviewed bytes and receipts. These are not app.value:
// a paired device with every space still cannot edit or grant itself an offer.
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { publishView, viewBase } from "./app.ts";
import { device } from "./device.ts";
import { HOME } from "./home.ts";
import { changes, paths, selectProject, type Item, type Project } from "./projects.ts";
import { configure, isolated, resources, type Container } from "./isolated.ts";
import { askPaired, destination, pairedComputers } from "./paired.ts";
import { handle, unhandle, type Json } from "./rpc.ts";
import { onSharing, sharedWith } from "./shown.ts";

type Fields = Record<string, Json>;
type Offer = { id: string; peer: string; space: string; kind: "compute" | "view"; model: boolean; env?: Container; project?: boolean; label?: string };
type Entry = { digest: string; receipt: Fields; proposal?: { base: string; source: string } };
const hash = (...parts: string[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex");
function field(p: Fields, key: string, limit = 128): string {
	const s = p[key];
	if (typeof s !== "string" || !s || !s.isWellFormed() || s.includes("\0") || Buffer.byteLength(s) > limit)
		throw Error("Invalid " + key);
	return s;
}
const allowed = (o: Offer) => o.peer !== "host" && sharedWith(o.peer, o.space);

export function startDesktop() {
	const file = join(HOME, "desktop.sqlite");
	let db: DatabaseSync | undefined;
	const offers = new Map<string, Offer>();
	const active = new Map<string, AbortController>();
	function store() {
		if (!db) {
			db = new DatabaseSync(file);
			chmodSync(file, 0o600);
			db.exec(`PRAGMA foreign_keys=ON;
				CREATE TABLE IF NOT EXISTS offers (id TEXT PRIMARY KEY, config TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS projects (
					id TEXT PRIMARY KEY, mode TEXT NOT NULL, revision INTEGER NOT NULL,
					initial TEXT NOT NULL, current TEXT NOT NULL);
				CREATE TABLE IF NOT EXISTS receipts (
					offer TEXT REFERENCES offers(id) ON DELETE CASCADE,
					request TEXT, entry TEXT NOT NULL, PRIMARY KEY(offer,request));`);
		}
		return db;
	}
	// Project edits outlive the pairing for source review. No peer can
	// enumerate or attach a saved project outside its original offer.
	function workspace(id: string) {
		const row = store().prepare("SELECT current FROM projects WHERE id=?").get(id);
		if (!row) throw Error("Project unavailable.");
		return JSON.parse(String(row.current)) as Project;
	}
	function summary(o: Offer) {
		if (!o.env) return {};
		const info = { ...resources(o.env), ...(o.label ? { label:o.label } : {}) };
		const remaining = Math.max(0,info.limits.runs-count(o.id));
		if (!o.project) return { ...info,remaining };
		const row = store().prepare("SELECT mode,revision FROM projects WHERE id=?").get(o.id);
		return { ...info,remaining,project:{ mode:String(row?.mode),revision:Number(row?.revision) } };
	}
	function transaction<T>(change: () => T) {
		const db = store();
		db.exec("BEGIN IMMEDIATE");
		try {
			const result = change();
			db.exec("COMMIT");
			return result;
		} catch (error) { db.exec("ROLLBACK"); throw error; }
	}
	if (existsSync(file)) {
		for (const row of store().prepare("SELECT config FROM offers").all()) {
			const offer: Offer = JSON.parse(String(row.config));
			offers.set(offer.id, offer);
		}
		// A crash can lose a reply, not permission to replay the work.
		store().exec(`UPDATE receipts SET entry=json_set(entry,'$.receipt.status','unconfirmed')
			WHERE json_extract(entry,'$.receipt.status') IN ('running','publishing')`);
	}
	function revoke(id: string) {
		offers.delete(id);
		active.get(id)?.abort();
		store().prepare("DELETE FROM offers WHERE id=?").run(id);
		store().prepare("DELETE FROM projects WHERE id=? AND revision=0").run(id);
	}
	const refresh = () => {
		for (const o of offers.values()) if (!allowed(o)) revoke(o.id);
	};
	refresh();
	const unsubscribe = onSharing(refresh);
	function find(p: Fields, peer?: string) {
		const o = offers.get(field(p, "offer"));
		if (!o || !allowed(o) || (peer !== undefined && (o.peer !== peer || o.space !== p.space)))
			throw Error("No current offer for this device and space.");
		return o;
	}
	function get(id: string, request: string): Entry | undefined {
		const row = store().prepare("SELECT entry FROM receipts WHERE offer=? AND request=?").get(id, request);
		return row ? JSON.parse(String(row.entry)) : undefined;
	}
	function save(id: string, request: string, entry: Entry) {
		store().prepare("INSERT OR REPLACE INTO receipts VALUES (?,?,?)").run(id, request, JSON.stringify(entry));
		return entry.receipt;
	}
	function count(id: string) {
		return Number(store().prepare("SELECT count(*) AS n FROM receipts WHERE offer=?").get(id)?.n);
	}
	function history(id: string) {
		return store().prepare(`SELECT request,json_extract(entry,'$.receipt.status') AS status,
			json_extract(entry,'$.digest') AS digest FROM receipts WHERE offer=?`).all(id)
			.map(row => ({ request:String(row.request), status:String(row.status), digest:String(row.digest) }));
	}

	async function manage(p: Fields): Promise<Json> {
		if (p.op === "preview") return (await selectProject(p.project)).preview;
		if (p.op === "list") return [...offers.values()].map(o => {
			const { env, ...offer } = o;
			return { ...offer, ...summary(o), requests:history(o.id) };
		});
		if (p.op === "projects") return store().prepare("SELECT id,revision FROM projects").all()
			.map(row => ({ offer:String(row.id), revision:Number(row.revision), active:offers.has(String(row.id)) }));
		if (p.op === "changes" || p.op === "file" || p.op === "discard") {
			const id = field(p,"offer");
			const project = workspace(id);
			if (p.op === "discard") {
				if (offers.has(id) || p.revision !== project.revision) throw Error("Revoke first and name the current revision.");
				store().prepare("DELETE FROM projects WHERE id=?").run(id);
				return { discarded:id };
			}
			const initial: Item[] = JSON.parse(String(store().prepare("SELECT initial FROM projects WHERE id=?").get(id)?.initial));
			const { revision,commit } = project;
			if (p.op === "changes") return { commit,revision,changes:changes(initial,project.files) };
			const path = field(p,"path",512);
			return { commit,revision,before:initial.find(f => f.path === path) ?? null, after:project.files.find(f => f.path === path) ?? null };
		}
		if (p.op === "offer") {
			const { kind, model } = p;
			const peer = field(p,"device"), space = field(p,"space");
			if ((kind !== "view" && kind !== "compute") || typeof model !== "boolean" || !/^[a-z0-9][a-z0-9-]*$/.test(space))
				throw Error("Choose compute or view, a space and model disclosure.");
			const o: Offer = { id: randomUUID(), peer, space, kind, model };
			if (!allowed(o)) throw Error("Share the space with this paired device first.");
			let project: Project | undefined;
			if (kind !== "compute" && (p.project || p.runners || p.limits)) throw Error("Use a compute offer.");
			if (kind === "compute") {
				if (p.label !== undefined) o.label = field(p,"label",80);
				const image = field(p,"image"), socket = field(p,"socket",1024);
				if (!/^sha256:[0-9a-f]{64}$/.test(image) || !socket.startsWith("/"))
					throw Error("Use a pinned local image ID and an absolute Unix socket.");
				o.env = { image, socket, input: p.input === undefined ? "" : field(p,"input",65536), ...configure(p.limits,p.runners) };
				if (p.project !== undefined) {
					// Taking back the space even briefly cancels in-progress setup.
					let withdrawn = false;
					const stop = onSharing(() => { if (!allowed(o)) withdrawn = true; });
					try {
						const selected = await selectProject(p.project);
						if (withdrawn) throw Error("Access changed.");
						if (p.digest !== selected.preview.digest) throw Error("Preview this exact selection first.");
						project = selected.project;
						o.project = true;
					} finally { stop(); }
				}
			}
			if (!allowed(o)) throw Error("Access changed.");
			transaction(() => {
				store().prepare("INSERT INTO offers VALUES (?,?)").run(o.id, JSON.stringify(o));
				if (project) store().prepare("INSERT INTO projects VALUES (?,?,?,?,?)")
					.run(o.id,project.mode,0,JSON.stringify(project.files),JSON.stringify(project));
			});
			offers.set(o.id, o);
			return { offer: o.id };
		}
		const o = find(p);
		if (p.op === "revoke") { revoke(o.id); return { revoked: o.id }; }
		const request = field(p,"request");
		const entry = get(o.id,request);
		if (!entry) throw Error("No such request.");
		if (p.op === "review") return { device: o.peer, space: o.space, request, ...entry };
		if (p.op === "approve" && entry.proposal && entry.receipt.status === "proposed" && p.digest === entry.digest) {
			entry.receipt.status = "approved";
			return save(o.id,request,entry);
		}
		throw Error("Expected an exact pending view proposal.");
	}

	async function act(p: Fields): Promise<Json> {
		const peer = device();
		if (!peer) throw Error("Use this method over a pairing.");
		if (p.op === "offers") return [...offers.values()].filter(o => o.peer === peer && o.space === p.space && allowed(o))
			.map(o => ({ offer: o.id, kind: o.kind, model: o.model, ...summary(o) }));
		const o = find(p,peer);
		const check = () => { if (offers.get(o.id) !== o || !allowed(o)) throw Error("Access changed."); };
		if (o.project && p.op === "files") {
			if (!o.model) throw Error("Project listing withheld.");
			const { files,revision,mode } = workspace(o.id);
			const offset = p.offset ?? 0;
			if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw Error("Invalid offset.");
			return { revision,mode,total:files.length,files:files.slice(offset,offset+100).map(f => f.path) };
		}
		if (o.kind === "view" && p.op === "read") {
			const { base, source } = await viewBase(o.space);
			check();
			return o.model ? { base, source } : { base };
		}
		const request = field(p,"request");
		const prior = get(o.id,request);
		if (p.op === "receipt") return prior?.receipt ?? { status: "unknown" };
		if (o.kind === "view" && p.op === "publish") {
			if (!prior?.proposal || prior.digest !== p.digest) throw Error("Wrong proposal.");
			if (prior.receipt.status === "proposed") throw Error("Not approved on the source.");
			if (prior.receipt.status !== "approved") return prior.receipt;
			prior.receipt.status = "publishing";
			save(o.id,request,prior);
			let committed = false;
			try {
				await publishView(o.space, prior.proposal, check, commit => {
					committed = true;
					Object.assign(prior.receipt, { status: "committed", commit });
					save(o.id,request,prior);
				});
				prior.receipt.status = "live";
			} catch {
				prior.receipt.status = committed ? "committed" : "rejected";
			}
			check();
			return save(o.id,request,prior);
		}
		if (!prior && count(o.id) >= (o.env?.limits?.runs ?? 32)) throw Error("Offer full. Ask the owner for a new offer.");
		const digestOf = (...args: string[]) => {
			const digest = hash(o.id, o.space, peer, request, ...args);
			if (prior && prior.digest !== digest) throw Error("Request ID already used.");
			return digest;
		};
		if (o.kind === "view" && p.op === "propose") {
			const base = field(p,"base"), source = field(p,"source",128*1024);
			const digest = digestOf(base,source);
			if (prior) return prior.receipt;
			if (base !== (await viewBase(o.space)).base) throw Error("Stale base.");
			check();
			// A second request can arrive while Git is reading HEAD.
			if (get(o.id,request) || count(o.id) >= 32) throw Error("Read the receipt before continuing.");
			return save(o.id,request,{ digest, proposal: { base,source }, receipt: { status:"proposed", digest, base } });
		}
		if (o.kind !== "compute" || !o.env || p.op !== "run") throw Error("Operation not offered.");
		const language = field(p,"language"), code = field(p,"code",32768);
		const env = o.env;
		if (!resources(env).tools.includes(language)) throw Error("Runner not offered.");
		const selected = p.save === undefined ? [] : paths(p.save,128);
		if (!o.project && (selected.length || p.revision !== undefined)) throw Error("No project on this offer.");
		const digest = o.project ? digestOf(language,code,JSON.stringify([p.revision,selected])) : digestOf(language,code);
		if (prior) return prior.receipt;
		if (active.has(o.id) || active.size >= 2) throw Error("Source busy.");
		const project = o.project ? workspace(o.id) : undefined;
		if (project && p.revision !== project.revision) throw Error("Stale project revision. Read offers again.");
		if (selected.length && project?.mode !== "edit") throw Error("Read-only project.");
		const controller = new AbortController();
		const running = save(o.id,request,{ digest,receipt:{status:"running"} });
		active.set(o.id,controller);
		const execute = async () => {
			try {
				const result = await isolated(env,{language,code},controller.signal,project ? {project,save:selected} : undefined)
					.catch(() => ({ status:"unconfirmed",next:undefined }));
				check();
				const { next, ...output } = result;
				const receipt: Fields = o.model ? { ...output } : {status:"withheld"};
				if (project) receipt.revision = next?.revision ?? project.revision;
				return transaction(() => {
					if (next) {
						const updated = store().prepare("UPDATE projects SET current=?, revision=? WHERE id=? AND revision=?")
							.run(JSON.stringify(next),next.revision,o.id,next.revision-1);
						if (!updated.changes) throw Error("Project changed.");
					}
					return save(o.id,request,{digest,receipt});
				});
			} finally { active.delete(o.id); }
		};
		// A build may outlast the paired RPC deadline. Do not retry it.
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			return await Promise.race([execute(),new Promise<Fields>(resolve => {
				timer = setTimeout(() => { resolve(running); }, 10000);
			})]);
		} finally { clearTimeout(timer); }
	}

	handle("desktop.manage",manage,"Source only: preview selected files, configure tools and limits on an offer, list, review, approve exact view digest, revoke or inspect saved projects. See guide/desktop.md.",{hostOnly:true});
	handle("desktop.act",act,"On a paired source: offers, files, read, propose, publish, run or receipt for this device and space.");
	handle("desktop.targets", () => pairedComputers().map(c => ({
		computer: c.side, name: c.name, destination: destination(c.pairing),
	})), "Exact local pairing IDs and routing stamps, not permission.", {hostOnly:true});
	handle("desktop.request",p => {
		const {computer: _side, destination: _stamp, ...params} = p;
		return askPaired(field(p,"computer"), "desktop.act", params, field(p,"destination"));
	},"Ask a specific paired source by computer ID and destination stamp; never fall back.",{hostOnly:true});
	return () => {
		unsubscribe();
		for (const c of active.values()) c.abort();
		offers.clear();
		db?.close();
		for (const method of ["manage","act","request","targets"]) unhandle("desktop." + method);
	};
}
