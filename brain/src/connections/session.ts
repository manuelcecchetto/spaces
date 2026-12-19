import { randomUUID, randomBytes, createHash, createHmac } from "node:crypto";
import { operationID, privateFields, collectionOps, spaceOps, document, type Command, type Infer, type Snapshot, context, words } from "./protocol.ts";
import { command as turn, route, digest, answer, requireTurn } from './turn.ts';
import { setupFields, setupResponse } from "./setup-contract.ts";
import { collectionResponse, editResponse, scopedResponse, validate } from "./validate.ts";
import { check, empty, controls, type Recipe } from "./recipes.ts";
import { type Link, holder, Challenge, Refusal, request, unpack } from "./wire.ts";
import { listActions } from "./list.ts";
import { execute, type Offer } from "./jobs.ts";
export type Connection = Link & {
	anchor?: string;

	workflow?: string;
	copying?: boolean;
	replica?: number;
	offer?: Offer;
	layouts?: Record<string, string>;
	reviews?: Record<string, string>;
	paused?: boolean;
	name: string;
};
export type State = {
	links: Connection[];
	redemptions?: Record<string, { seed: string }>;
	route?: { host: string; port: number };
	stopped?: boolean;
	address?: { host: string; port: number };
};
const offline = "Workspace offline or access ended";
export abstract class Session {
	state: State = { links: [] };
	views = new Map<string, Snapshot>();
	errors = new Map<string, string>();
	pending = new Set<string>();
	private pollingProof = new WeakMap<Connection, string>();
	private attempts = new Map<string, string>();
	private turnProofs = new Map<string,{proof:string; until:number}>();
	private epochs = new WeakMap<Connection, number>();
	private reads = new WeakMap<Connection, number>();
	private modelEpochs = new WeakMap<Connection,number>();
	private lostModel(l: Connection) {
		this.audienceReads.set(l, (this.audienceReads.get(l) ?? 0)+1);
		this.setupReads.get(l)?.clear();
		this.collectionReads.get(l)?.clear();
		this.modelEpochs.set(l,(this.modelEpochs.get(l) ?? 0)+1);
	}
	private setupReads = new WeakMap<Connection, Set<Command>>();
	private collectionReads = new WeakMap<Connection, Set<Command>>();
	private audienceReads = new WeakMap<Connection, number>();
	private settledReads = new WeakMap<Connection, number>();
	pin(c: Command) {
		const link = this.state.links.find(l => l.room === c.room);
		if (!link?.anchor || link.anchor !== c.anchor) throw Error("Choose the connection explicitly");
		const epoch = this.epochs.get(link);
		const valid = () => { if (!this.active(link,epoch)) throw Error("Disconnected"); };
		valid();
		return {link,valid};
	}
	private active(l: Connection, epoch: number | undefined) {
		return this.state.links.includes(l) && !l.paused && epoch === this.epochs.get(l);
	}
	timer?: NodeJS.Timeout;
	infer: Infer;
	changed: (value: unknown) => void;
	previous = "";
	constructor(state: State, infer: Infer, changed: (value: unknown) => void) {
		this.state = state;
		this.infer = infer;
		this.changed = changed;
	}
	recipes = new Map<string, Recipe>();
	localRecipe(l: Connection) {
		return this.recipes.get(l.workflow ?? "") ?? empty;
	}
	abstract save(): void;
	protected presentation(_link: Connection): object {
		return {};
	}
	protected received(_link: Connection, _snapshot: Snapshot) {}
	protected replicate(_l: Connection, _s?: Snapshot) {}
	protected address(): State["address"] {
		return undefined;
	}
	protected local(_link: Connection, _command: Command): Snapshot {
		throw Error("No local authority");
	}
	protected create(_title: string, _name: string): Connection {
		throw Error("Join a workspace instead");
	}
	protected async host(_link: Connection, _command: Command): Promise<unknown> {
		throw Error("No local authority");
	}
	emit() {
		const value = this.state.links.map((l) => {
			const s = this.views.get(l.room),
				host = !l.key;
			const recipe = this.localRecipe(l);
			const pulse =
				s?.room.tasks
					.filter(
						(t) =>
							!t.result &&
							(t.request?.to === l.id ||
								!t.holder ||
								t.expires <= s.now ||
								(recipe.attention && t.events.at(-1)?.kind === recipe.attention)),
					)
					.map((t) => t.id) ?? [];
			return {
				anchor: l.anchor,
				...this.presentation(l),
				workflow: controls(recipe),
				choice: l.workflow,
				choices: [...this.recipes].map(([id, p]) => ({ id, label: p.title ?? id })),
				id: l.room,
				name: l.name,
				host,
				paused: !!l.paused,
				address: host ? (this.address() ?? null) : { host: l.host, port: l.port },
				error: this.errors.get(l.room) ?? "",
				// Source time controls presentation too. A poll can cross expiry without changing a revision.
				room: s ? {
					...s.room,
					tasks: s.room.tasks.map(t => t.disclosure && t.disclosure.until <= s.now ? { ...t, disclosure: undefined } : t),
					spaces: s.room.spaces?.map(p => ({
						...p,
						grants: p.grants.filter(g => g.until > s.now),
						approvals: p.approvals?.filter(a => a.until > s.now),
					})),
				} : null,
				reviews: l.reviews,
				me: l.id,
				route: host ? this.state.route : undefined,
				replica: l.replica,
				copying: l.copying,
				offer: l.offer,
				layouts: l.layouts ?? {},
				pulse,
				signals: s?.room.signals?.filter((x) => x.suggest && !x.addressed).length ?? 0,
				expired: s?.room.tasks.filter((t) => t.expires <= s.now).map((t) => t.id) ?? [],
			};
		});
		const next = JSON.stringify(value);
		if (next !== this.previous) {
			this.previous = next;
			this.changed(value);
		}
	}
	async start() {
		if (this.state.links.some((l) => !l.anchor)) {
			for (const l of this.state.links) l.anchor ??= randomUUID();
			this.save();
		}
		this.emit();
		this.poll();
		this.timer = setInterval(() => this.poll(), 2500).unref();
	}
	stop() {
		clearInterval(this.timer);
		for (const l of this.state.links) this.epochs.set(l, (this.epochs.get(l) ?? 0) + 1);
	}
	poll() {
		for (const l of this.state.links)
			if (!l.paused && !this.pending.has(l.room)) {
				this.pending.add(l.room);
				void this.refresh(l)
					.then((s) => this.automate(l, s))
					.catch(() => {})
					.finally(() => this.pending.delete(l.room));
			}
	}
	async automate(l: Connection, s: Snapshot) {
		const a = l.offer;
		if (!a || !a.left || a.until <= Date.now() || l.paused) return;
		const t = s.room.tasks.find(
			(t) =>
				t.request?.kind === "job" &&
				!t.request.started &&
				t.request.to === l.id &&
				t.request.from === a.from &&
				t.request.id !== a.last &&
				t.expires > s.now &&
				(t.request.until ?? 0) > s.now,
		);
		if (!t) return;
		a.left--;
		a.last = t.request!.id;
		this.save();
		await this.job(l, t.id, t.version, t.request!.id, a);
	}
	async job(l: Connection, task: string, version: number, requestId: unknown, offer?: Offer) {
		const epoch = this.epochs.get(l);
		const base = { task, version, request: requestId };
		await this.send(l, { ...base, op: "beginJob" });
		if (!this.active(l, epoch)) throw Error("Disconnected");
		const start = performance.now(),
			wall = Date.now();
		const s = await this.send(l, { op: "read" });
		if (!this.active(l, epoch)) throw Error("Disconnected");
		if (l.key) validate(s, l.room, l.id);
		const t = s.room.tasks.find((t) => t.id === task);
		const valid = () => !offer || (l.offer === offer && offer.until > Date.now() && offer.from === t?.request?.from);
		const now = s.now + Math.ceil(Math.max(performance.now() - start, Date.now() - wall));
		if (
			!t?.request?.started ||
			t.result ||
			t.version !== version ||
			t.expires <= now ||
			!t.request.until ||
			t.request.until <= now ||
			t.request.id !== requestId ||
			t.request.to !== l.id ||
			!valid()
		)
			throw Error("Approval changed");
		let text;
		try {
			text = await execute(s.room, t);
		} catch {
			text = null;
		}
		if (!this.active(l, epoch)) throw Error("Disconnected");
		await this.send(l, text && valid() ? { ...base, op: "reply", text } : { ...base, op: "decline" });
		return this.refresh(l);
	}
	async refresh(l: Connection, proof?: string) {
		const epoch = this.epochs.get(l);
		if (!this.active(l, epoch)) throw Error("Disconnected");
		const seq = (this.reads.get(l) ?? 0) + 1;
		this.reads.set(l, seq);
		const current = () => this.active(l, epoch) && seq >= (this.settledReads.get(l) ?? 0);
		try {
			const nonce = proof ?? this.pollingProof.get(l) ?? randomBytes(32).toString("hex");
			if (!proof) this.pollingProof.set(l, nonce);
			const s = await this.send(l, { op: "read", proof: nonce });
			if (!proof && this.pollingProof.get(l) === nonce) this.pollingProof.delete(l);
			if (l.key) validate(s, l.room, l.id);
			// A superseded success is not a denial: skip the access-loss path below.
			if (!current()) return Promise.reject(Error(offline));
			this.settledReads.set(l, seq);
			const old = this.views.get(l.room);
			// Response order need not match source order. Reject a stale success
			// without treating it as a denial or clearing the newer authorized view.
			if (old && old.room.revision > s.room.revision) return Promise.reject(Error("Superseded workspace revision"));
			if (old && (old.room.model !== s.room.model || old.room.members.find(m => m.id === l.id)?.generation !==
				s.room.members.find(m => m.id === l.id)?.generation)) this.lostModel(l);
			if (!l.paused && this.state.links.includes(l)) {
				if (l.copying) this.replicate(l, s);
				this.views.set(l.room, s);
				l.name = s.room.name;
				this.errors.delete(l.room);
				this.received(l, s);
				this.emit();
			}
			return s;
		} catch (e) {
			// An older poll can reach the source last. Preserve the newer public
			// snapshot, but never let a private response outrun an observed denial.
			if (this.active(l,epoch)) this.lostModel(l);
			if (!current()) throw Error(offline);
			this.settledReads.set(l, seq);
			this.views.delete(l.room);
			// Every refresh is a new disclosure. Even a pending decision is not a cache grant.
			this.errors.set(l.room, e instanceof Challenge || e instanceof Refusal ? e.message : offline);
			this.emit();
			if (proof || e instanceof Challenge || e instanceof Refusal) throw e;
			throw Error(offline);
		}
	}
	async send(l: Connection, c: Command, valid?:()=>void) {
		if (l.paused || !this.state.links.includes(l)) throw Error("Disconnected");
		return l.key ? request<Snapshot>(l, c, undefined, valid) : this.local(l, c);
	}
	async place(c: Command) {
		const l = this.state.links.find((x) => x.room === c.room);
		if (!l || l.paused || !l.anchor || c.anchor !== l.anchor) throw Error("Disconnected or connection changed");
		const name = words(c.name, 60),
			space = words(c.space, 36);
		const s = await this.refresh(l);
		if (!s.room.spaces?.some((x) => x.id === space)) throw Error("Source unavailable");
		if (l.paused || !this.state.links.includes(l)) throw Error("Disconnected");
		return { anchor: l.anchor, space, name, link: l };
	}
	// A window may request only a published draw or one action from that draw.
	// The transport supplies the audience and local check, never the caller's JSON.
	private drawKey = randomBytes(32);
	async view(c: Command, audience: string, checkPlacement?: () => void) {
		const { room, anchor, space, base, revision, dark, action, ids } = c;
		if ((ids !== undefined && (!action || !Array.isArray(ids) || !ids.length || ids.length > 500)) ||
			![room, anchor, space].every(v => typeof v === "string" && /^[a-f0-9-]{36}$/.test(v)) ||
			!Number.isSafeInteger(base) || !Number.isSafeInteger(revision) || typeof dark !== "boolean" ||
			Object.keys(c).some(k => !["room", "anchor", "space", "base", "revision", "dark", "action", "ids"].includes(k)) ||
			(action !== undefined && (typeof action !== "string" || !/^[a-f0-9]{32}\.\d{1,13}\.[a-f0-9]{64}$/.test(action))))
			throw Error("Choose a published view");
		const { link, valid } = this.pin(c);
		const id = link.id, epoch = this.epochs.get(link);
		const current = () => {
			valid();
			if (link.id !== id || link.anchor !== anchor || link.room !== room) throw Error("Connection changed");
			checkPlacement?.();
		};
		current();
		const nonce = action?.slice(0, 32) ?? randomBytes(16).toString("hex");
		const read = async () => {
			current();
			const snapshot = await this.refresh(link);
			current();
			const { now, room: state } = snapshot;
			const member = state.members.find(m => m.id === id);
			const page = state.spaces?.find(p => p.id === space);
			if (!member || member.revoked || member.limited || (member.until && member.until <= now) ||
				!page?.program || !page.data || page.version !== base || page.data.revision !== revision)
				throw Error("Refresh the shared space");
			const grant = page.grants.find(g => g.member === id && g.right === "write" && g.remaining && g.until > now);
			// Older sources ignore atRevision. They can still be read, never silently downgraded for a write.
			const writable = snapshot.boundViews === true && !!grant?.id && (!checkPlacement || (!!link.key && member.role !== "owner"));
			if (action && !writable) throw Error("No write permission for this window");
			const binding = createHmac("sha256", this.drawKey).update(JSON.stringify([
				audience, epoch, room, anchor, id, member.generation, space, base, page.program, page.document, page.data, dark, grant, nonce,
			])).digest("hex");
			return { now, binding, writable, program: page.program, data: page.data, atRevision: state.revision };
		};
		const { liveView } = await import("./render.ts");
		const start = await read();
		const selected = action?.slice(33);
		const asOf = selected ? Number(selected.split(".")[0]) : start.now;
		const draw = await liveView(start.program, start.data, dark, start.binding, asOf, nonce, ids ? undefined : selected);
		const batch = (!action || ids) && draw.spec
			? listActions(draw.spec, start.data, start.binding, nonce + "." + asOf) : undefined;
		if (ids && !batch) throw Error("Choose a published list");
		const result = ids ? batch!.apply(action as string, ids) : draw;
		const end = await read();
		current();
		if (start.binding !== end.binding) throw Error("Refresh the shared space");
		if (!action) return { tree: draw.tree, writable: end.writable, ...(batch ? { list: batch.list } : {}) };
		await this.send(link, { op: "mutate", space, base, data: result, atRevision: end.atRevision }, current);
		current();
		await this.refresh(link);
		current();
		return null;
	}
	// Inspection has exactly one source operation: read. No guest output
	// flows to act, send, a native action handler or a later live press.
	private async inspect(l: Connection, c: Command) {
		const { anchor, space, base, revision, draft, dark = false, preview } = c;
		const fields = ["room", "op", "anchor", "space", "base", "revision", "draft", "dark", "preview"];
		if (!anchor || anchor !== l.anchor || typeof space !== "string" || typeof dark !== "boolean" ||
			(draft !== undefined && typeof draft !== "string") || Object.keys(c).some(k => !fields.includes(k)) ||
			(preview !== undefined && (typeof preview !== "string" || !/^\d{1,13}\.[a-f0-9]{64}$/.test(preview))) ||
			((base !== undefined || revision !== undefined || preview !== undefined) &&
				(!Number.isSafeInteger(base) || !Number.isSafeInteger(revision)))) throw Error("Choose an exact preview");
		const epoch = this.epochs.get(l);
		const current = () => {
			if (!this.active(l, epoch) || l.anchor !== anchor) throw Error("Disconnected");
		};
		const read = async () => {
			current();
			const snapshot = await this.refresh(l);
			const s = snapshot.room.spaces?.find(p => p.id === space);
			current();
			if (!s?.data || !s.program || (base !== undefined && (s.version !== base || s.data.revision !== revision)))
				throw Error("Refresh the shared space");
			const d = draft === undefined ? undefined : s.drafts.find(x => x.id === draft && x.base === s.version);
			const program = draft === undefined ? s.program : d?.program;
			if (!program) throw Error("Draft no longer available");
			const input = structuredClone({ base: s.version, data: s.data, program, document: d?.document ?? s.document });
			const binding = createHash("sha256").update(JSON.stringify([l.room, l.id, anchor, space, draft, dark, input])).digest("hex");
			return { ...input, binding, now: snapshot.now };
		};
		const { inspect } = await import("./render.ts");
		const start = await read();
		// Freeze only the simulated view's clock. Authority always uses fresh source time.
		const asOf = preview === undefined ? start.now : Number(preview.split(".")[0]);
		const tree = await inspect(start.program, start.data, dark, start.binding, asOf, preview);
		if ((await read()).binding !== start.binding) throw Error("Refresh the shared space");
		current();
		return { base: start.base, revision: start.data.revision, draft, asOf, tree };
	}
	private receiptOperation(l: Connection, c: Command) {
		const operation = operationID(c.operation);
		// Earlier clients check the last hosted model call from this exact saved link. Its ID is
		// already bound locally. Never send a caller-supplied ID to an implicit destination.
		if ((!l.anchor || c.anchor !== l.anchor) && !(c.anchor === undefined && Object.values(l.reviews ?? {}).includes(operation)))
			throw Error("Choose the connection explicitly");
		return operation;
	}
	// A stale refusal or verification challenge belongs to the old session just as much as a success.
	private async boundRequest(l: Connection, command: Command, epoch: number | undefined) {
		try {
			return await request(l, command, undefined, () => {
				if (!this.active(l,epoch)) throw Error('Disconnected');
			});
		} finally {
			if (!this.active(l, epoch)) throw Error("Disconnected");
		}
	}
	private async receipt(l: Connection, operation: string, proof?: string) {
		const epoch = this.epochs.get(l);
		const value = await this.boundRequest(l, { op: "receipt", operation, proof }, epoch);
		if (typeof value !== "string" || !["absent", "pending", "approved", "cancelled", "unconfirmed", "complete"].includes(value))
			throw Error("Invalid receipt");
		return value;
	}
	// Pin one personal run to this membership and epoch, even across a pause/resume.
	borrow(raw: Command) {
		const l = this.state.links.find(x => x.room === raw.room);
		requireTurn(l?.key && l.anchor && l.anchor === raw.anchor && !l.paused);
		const target = route(raw), epoch = this.epochs.get(l), model = this.modelEpochs.get(l);
		const valid = () => requireTurn(this.active(l,epoch) && model === this.modelEpochs.get(l));
		const attempts = this.turnProofs;
		async function send(c: ReturnType<typeof turn>, signal?:AbortSignal, fence?:()=>void) {
			valid(); signal?.throwIfAborted();
			const binding = digest(l!.room,l!.id,c);
			const key = JSON.stringify([l!.anchor,epoch,model,binding]);
			const now = Date.now();
			for (const [k,v] of attempts) if (v.until <= now) attempts.delete(k);
			const proof = attempts.get(key)?.proof ?? randomBytes(32).toString('hex');
			let r:Command;
			try {
				r = await request<Command>(l!,{...c,proof},signal,() => {valid(); fence?.();});
				attempts.delete(key);
			} catch (error) {
				valid(); signal?.throwIfAborted();
				attempts.delete(key);
				if (error instanceof Challenge) {
					if (attempts.size >= 1024) attempts.delete(attempts.keys().next().value!);
					// Local eviction only. The authority controls expiry, not a requester clock.
					attempts.set(key,{proof,until:now+120000});
				}
				throw error;
			}
			valid(); signal?.throwIfAborted();
			requireTurn(r && r.binding === binding);
			return r;
		}
		const check = async (signal?:AbortSignal,spend=false) => { await send(turn({op:'borrow',action:'check',...target,...(spend?{spend:true}:{})}),signal); valid(); };
		return {valid,check,turn:async (params:Command, signal?:AbortSignal, fence?:()=>void, release?:()=>Promise<void>) => {
			const c = turn({op:'borrow',action:'turn',...target,...params});
			requireTurn(c.action === 'turn' && c.model === target.model && c.grant === target.grant);
			await check(signal,true);
			if (release) await release();
			const value = answer((await send(c,signal,fence)).result,c.choices);
			// Withhold even an authenticated reply if the grant was retired in flight.
			await check(signal);
			valid(); signal?.throwIfAborted();
			return value;
		}};
	}
	async act(c: Command): Promise<unknown> {
		if (c.op === "attempt") {
			const action = c.action as Command;
			if (!action || typeof action.op !== "string" || !["join", "read", "receipt"].includes(action.op))
				throw Error("Expected operation");
			try {
				if (action.op === "join") return { status: "complete", value: await this.act(action) };
				const link = this.state.links.find((l) => l.room === action.room);
				if (!link || !link.key || link.paused || (action.anchor !== undefined && action.anchor !== link.anchor))
					throw Error("Disconnected");
				const epoch = this.epochs.get(link);
				const operation = action.op === "receipt" ? this.receiptOperation(link, action) : undefined;
				const key = JSON.stringify([link.anchor, epoch, action.op, operation]);
				const proof = this.attempts.get(key) ?? randomBytes(32).toString("hex");
				this.attempts.set(key, proof);
				const value = operation ? await this.receipt(link, operation, proof) : await this.refresh(link, proof);
				this.attempts.delete(key);
				if (!this.active(link, epoch)) throw Error("Disconnected");
				return { status: "complete", value };
			} catch (e) {
				if (e instanceof Refusal) return { status: "denied" };
				if (e instanceof Challenge) return { status: "pending", ref: e.ref, type: e.type, until: e.until };
				throw e;
			}
		}
		return this.perform(c);
	}
	private async perform(c: Command): Promise<unknown> {
		if (c.op === "new" || c.op === "join") {
			const name = words(c.name, 60);
			let link: Connection;
			if (c.op === "new") link = this.create(words(c.title, 80), name);
			else {
				const invite = unpack(words(c.invite, 1024));
				if (this.state.links.some((l) => l.room === invite.room)) throw Error("Already connected");
				const key = createHash("sha256")
					.update(JSON.stringify([invite.room, invite.id, invite.key]))
					.digest("hex");
				const attempts = (this.state.redemptions ??= {});
				let a = attempts[key];
				const retry = !!a;
				if (!a) {
					a = attempts[key] = { seed: randomBytes(32).toString("hex") };
					this.save();
				}

				const candidate = holder(invite, a.seed);
				const confirm = {
					op: "read",
					proof: createHash("sha256")
						.update("confirm:" + a.seed)
						.digest("hex"),
				};
				let recovered = false;
				let receipt: Snapshot | undefined;
				if (retry) {
					try {
						receipt = await request<Snapshot>(candidate, confirm);
						validate(receipt, candidate.room, candidate.id);
						recovered = true;
					} catch (e) {
						if (!(e instanceof Error) || e.message !== offline) throw e;
					}
				}
				if (!recovered) {
					const reply = await request<Link>(invite, { op: "join", name, seed: a.seed });
					if (reply?.id !== candidate.id || reply.key !== candidate.key) throw Error("Incompatible authority");
				}
				if (this.state.links.some((l) => l.room === invite.room)) throw Error("Already connected");
				if (!recovered) {
					receipt = await request<Snapshot>(candidate, confirm);
					validate(receipt, candidate.room, candidate.id);
				}
				if (!receipt || this.state.links.some((l) => l.room === invite.room)) throw Error("Already connected");
				delete attempts[key];
				link = { ...candidate, name: receipt.room.name, anchor: randomUUID() };
				this.state.links.push(link);
				this.views.set(link.room, receipt);
				this.save();
				return link.room;
			}
			link.anchor = randomUUID();
			this.state.links.push(link);
			this.save();
			await this.refresh(link);
			this.save();
			return link.room;
		}
		const l = this.state.links.find((one) => one.room === c.room);
		if (!l) throw Error("Unknown connection");
		if (c.anchor !== undefined && c.anchor !== l.anchor) throw Error("Connection changed");
		if (l.key && ["copy", "recover", "eraseCopy"].includes(String(c.op))) return this.host(l, c);
		if (!l.key && ["route", "listen", "stop", "invite", "feed", "unplug"].includes(String(c.op))) return this.host(l, c);
		if (l.key && (c.op === "pause" || c.op === "resume" || c.op === "forget")) {
			this.pollingProof.delete(l);
			this.epochs.set(l, (this.epochs.get(l) ?? 0) + 1);
			l.paused = c.op !== "resume";
			this.views.delete(l.room);
			if (c.op === "forget" && l.replica) this.replicate(l);
			if (c.op === "forget") this.state.links = this.state.links.filter((x) => x !== l);
			this.save();
			if (!l.paused) await this.refresh(l);
			return null;
		}
		if (l.paused || !this.state.links.includes(l)) throw Error("Disconnected");
		if (c.op === "receipt") {
			if (!l.key) throw Error("Choose a connected host");
			return this.receipt(l, this.receiptOperation(l, c));
		}
		if (c.op === "editRequest") {
			if (!l.anchor || c.anchor !== l.anchor) throw Error("Choose the connection explicitly");
			if (!l.key) {
				const result = await this.host(l, c);
				if (c.action === "approve" || c.action === "decline") await this.refresh(l);
				return result;
			}
			const epoch = this.epochs.get(l);
			const { op, action, space, base, right, minutes, reason } = c;
			const command: Command = { op, action, space };
			if (action === "ask") {
				const page = (await this.refresh(l)).room.spaces?.find(p => p.id === space);
				if (!page || page.version !== base) throw Error("Space unavailable");
				Object.assign(command, { base, right, minutes, reason: words(reason, 240), operation: operationID(c.operation ?? randomUUID()) });
			} else if (action !== "list") throw Error("Owner only");
			if (!this.active(l, epoch)) throw Error("Disconnected");
			return editResponse(command, await this.boundRequest(l, command, epoch), l.id);
		}
		if (c.op === "workflow") {
			if (c.name === "") delete l.workflow;
			else if (typeof c.name === "string" && this.recipes.has(c.name)) l.workflow = c.name;
			else throw Error("Unknown local workflow");
			this.save();
			return null;
		}
		if (c.op === "borrow") {
			const {anchor,...command} = c;
			requireTurn(anchor && anchor === l.anchor);
			if (!l.key) return this.host(l,command);
			const parsed = turn(command);
			const remote = this.borrow(c);
			if (parsed.action === 'check') { await remote.check(undefined,parsed.spend === true); return {available:true}; }
			return remote.turn(parsed);
		}
		if (c.op === "setup") {
			const { anchor, ...command } = c;
			if (!anchor || anchor !== l.anchor) throw Error("Choose the connection explicitly");
			if (!l.key) return this.host(l, command);
			setupFields(command, false);
			// Only keep in-flight requests. Invalidate older reads of this operation,
			// not unrelated runs, and fence all acknowledgements after access loss.
			const pending = this.setupReads.get(l) ?? new Set<Command>();
			this.setupReads.set(l, pending);
			for (const prior of pending) {
				if ((prior.action === 'fetch' && (prior.name === c.name || prior.grant === c.grant)) ||
					(prior.action === "describe" && prior.name === c.name) ||
					(prior.operation === c.operation && (prior.action === "result" || prior.action === "status")))
					pending.delete(prior);
			}
			pending.add(command);
			try {
				const response = await this.boundRequest(l, command, this.epochs.get(l));
				if (!pending.has(command)) throw Error("Superseded setup response");
				const answer = setupResponse(command, response, l.id);
				for (const prior of pending) {
					if (prior.name === c.name && prior.grant && prior.grant !== answer.grant) pending.delete(prior);
				}
				return answer;
			} catch (error) {
				if (pending.has(command) && c.action === "describe")
					for (const prior of pending) if (prior.name === c.name) pending.delete(prior);
				throw error;
			} finally {
				pending.delete(command);
			}
		}
		if (c.op === "record" || c.op === "capability") {
			// Never route private text or approvals by room name, remembered selection, or implicit fallback.
			const { anchor, ...command } = c;
			if (!anchor || anchor !== l.anchor) throw Error("Choose the connection explicitly");
			if (!l.key) return this.host(l, command);
			privateFields(command, false);
			const generation = this.epochs.get(l);
			// Any newer audience read may observe a restriction, including a denial or an empty list.
			const seq = (this.audienceReads.get(l) ?? 0) + 1;
			const reading = c.op === "record" && c.action !== "report";
			if (c.op === "record") this.audienceReads.set(l, seq);
			const response = await this.boundRequest(l, command, generation);
			if (reading && this.audienceReads.get(l) !== seq) throw Error("Superseded record read");
			return scopedResponse(command, response, l.id);
		}
		if (c.op === "collection") {
			if (!c.anchor || c.anchor !== l.anchor) throw Error('Choose the connection explicitly');
			const generation = this.epochs.get(l);
			const { action, key, value, version, token, leaseMs, member, right, days, credits, model } = c;
			// Use the very same identifier for dispatch, supersession and response validation.
			const collection = action === 'list' ? undefined : words(c.collection,100);
			if (key !== undefined && words(key,100) !== key) throw Error('Use an exact key');
			if (typeof action !== "string" || !collectionOps.includes(action)) throw Error("Unsupported collection action");
			const command = {
				op: "collection",
				action,
				collection,
				key,
				version,
				token,
				...(action === "put" ? { value } : {}),
				...(action === "project" ? { model, operation: c.operation ?? randomUUID() } : {}),
				...(!l.key ? { leaseMs, member, right, days, credits } : {}),
			};
			if (!l.key) return this.host(l, command);
			const pending = this.collectionReads.get(l) ?? new Set<Command>();
			this.collectionReads.set(l,pending);
			for (const old of pending) if (action === 'list' || old.action === 'list' || old.collection === collection) pending.delete(old);
			const reading = ['get','list','project','unlock'].includes(action);
			if (reading) pending.add(command);
			try {
				const response = await this.boundRequest(l, command, generation);
				if (!this.active(l, generation)) throw Error("Disconnected");
				if (reading && !pending.has(command)) throw Error('Superseded collection response');
				return collectionResponse(action, response, collection, key);
			} finally { pending.delete(command); }
		}
		if (c.op === "read") return this.refresh(l);
		if (c.op === "offerJobs") {
			if (c.credits === 0) delete l.offer;
			else {
				const s = await this.refresh(l);
				const m = s.room.members.find(
					(m) =>
						m.id === c.member &&
						m.id !== l.id &&
						!m.revoked &&
						(m.role === "owner" || m.rights?.includes("claim") || m.role === "worker"),
				);
				const days = c.days ?? 1;
				if (!Number.isSafeInteger(days) || typeof days !== "number" || days < 1 || days > 365) throw Error("Choose a lifetime");
				if (!m || typeof c.credits !== "number" || !Number.isSafeInteger(c.credits) || c.credits < 1 || c.credits > 1000)
					throw Error("Choose a requester and limit");
				l.offer = { from: m.id, until: Date.now() + days * 86400000, left: c.credits };
			}
			this.save();
			return null;
		}
		if (c.op === "layout") {
			const space = words(c.space, 36),
				layout = words(c.layout, 20);
			if (!this.views.get(l.room)?.room.spaces?.some((s) => s.id === space) || !/^[a-z][a-z0-9._-]{0,59}$/i.test(layout))
				throw Error("Choose a layout");
			l.layouts ??= {};
			if (layout === "shared") delete l.layouts[space];
			else l.layouts[space] = layout;
			this.save();
			return null;
		}
		if (c.op === "inspect") return this.inspect(l, c);
		if (c.op === "render" || c.op === "press") {
			const { op, click, draft, ...args } = c;
			if (op === "render" && typeof draft === "string" && click === undefined)
				return (await this.inspect(l, { ...args, op: "inspect", draft })).tree;
			if (draft !== undefined || "action" in args || (op === "press" ? typeof click !== "string" : click !== undefined))
				throw Error("Choose a current published action");
			const result = await this.view({ dark: false, ...args, action: click }, "command");
			return result ? result.tree : this.views.get(l.room);
		}
		if (c.op === "mutate") throw Error("Use the published view");
		if (spaceOps.includes(String(c.op))) {
			if (l.key && (c.op === "newSpace" || c.op === "publicationRule" || c.op === "spaceGrant")) throw Error("Owner only");
			const action: Command = { op: c.op, space: c.space, base: c.base, draft: c.draft };
			const proposing = c.op === "propose" || c.op === "recompose";
			if (proposing) action.document = document(c.document);
			if (c.op === "recompose") action.takeProgram = c.takeProgram;
			if (c.op === "newSpace") Object.assign(action, { title: c.title, program: c.program, data: c.data });
			if (c.op === "propose" && c.program !== undefined) {
				const s = this.views.get(l.room)?.room.spaces?.find((x) => x.id === c.space);
				if (!s?.program || !s.data) throw Error("Select a portable space");
				const { program } = await import("./portable.ts");
				const next = program(c.program);
				await (await import("./render.ts")).render(next, s.data, false);
				action.program = next;
			}
			if (c.op === "publicationRule") action.exact = c.exact;
			if (c.op === "spaceGrant") Object.assign(action, { member: c.member, right: c.right, days: c.days, credits: c.credits });
			const written = await this.send(l, action);
			if (!proposing) return this.refresh(l);
			// Use the last append in THIS transaction, never the last draft in a
			// later read. Concurrent agents can share both the member and the base.
			if (l.key) validate(written, l.room, l.id);
			const draft = written.room.spaces?.find((p) => p.id === c.space)?.drafts.at(-1);
			if (!draft || draft.by !== l.id || draft.base !== c.base) throw Error("Proposal not confirmed. Read back before retrying.");
			try {
				return { ...(await this.refresh(l)), proposed: draft.id };
			} catch {
				// A later poll may win, or read access may end. Keep the write receipt,
				// never return stale read data or suggest spending a second credit.
				throw Error(`Draft ${draft.id} created. Refresh failed. Read back; do not propose again.`);
			}
		}
		const task = typeof c.task === "string" ? c.task : "",
			version = Number(c.version);
		if (c.op === "contextInput") {
			if (l.key) throw Error("Owner only");
			const { room } = this.local(l, { op: "read" });
			const target = room.tasks.find(t => t.id === task);
			if (!target) throw Error("Unknown task");
			return { revision: room.revision, input: context(room, target) };
		}
		if (c.op === "hostReview" || (c.op === "run" && c.shared === true)) {
			if (!l.key) throw Error("Choose a connected host");
			const generation = this.epochs.get(l);
			const snap = await this.refresh(l);
			const grant = snap.room.tasks.find(t => t.id === task)?.disclosure;
			if (!this.active(l, generation)) throw Error("Disconnected");
			if (!grant || grant.version !== version || grant.member !== l.id || grant.model !== c.model || grant.until <= snap.now ||
				(c.disclosure !== undefined && grant.id !== c.disclosure)) throw Error("Current input authorization required from the host");
			// The default action retries the same operation across a lost reply and restart.
			// Explicit operation IDs support independent calls against the same approved input.
			const operation = operationID(c.operation ?? `review-${grant.id}`);
			(l.reviews ??= {})[task] = operation;
			this.save();
			// A legacy host must refuse rather than interpret this as an unprotected review.
			await request(l, { op: "reviewInput", operation, disclosure: grant.id, task, version, model: grant.model });
			if (!this.active(l, generation)) throw Error("Disconnected");
			return this.refresh(l);
		}
		if (c.op === "run" || c.op === "check" || c.op === "accept") {
			// Include the entire request round-trip conservatively. Never compare peer timestamps with a local wall clock.
			const epoch = this.epochs.get(l);
			const start = performance.now(),
				wall = Date.now();
			const s = await this.refresh(l),
				t = s.room.tasks.find((t) => t.id === task);
			const upperNow = () => s.now + Math.ceil(Math.max(performance.now() - start, Date.now() - wall));
			const child = c.op === "accept",
				q = t?.request;
			if (!t || t.version !== version || t.expires <= s.now || t.result) throw Error("Claim expired");
			if (child ? !q || q.id !== c.request || q.to !== l.id || q.kind !== c.kind : t.holder !== l.id)
				throw Error("Claim or request changed");
			if (
				child &&
				(!q?.until ||
					q.until <= upperNow() ||
					q.version !== version ||
					q.from !== t.holder ||
					!s.room.members.some((m) => m.id === q.from && !m.revoked && (!m.until || m.until > s.now)))
			)
				throw Error("Request expired");
			const recipe = this.localRecipe(l);
			if (c.op === "check" && !recipe.checks.some((a) => a.id === c.kind)) throw Error("Choose a local check");
			const kind = child ? q!.kind : c.op === "check" ? c.kind : "review";
			const report = child
				? { op: "reply", request: q!.id, task, version }
				: { op: "append", kind: "output", input: false, task, version };
			let text: string;
			if (kind === "job" && child) return this.job(l, task, version, c.request);
			if (!this.active(l, epoch)) throw Error("Disconnected");
			if (child) {
				if (kind === "review") words(c.model, 160);
				else if (!recipe.checks.some((a) => a.id === kind)) throw Error("Choose a local check");
				await this.send(l, { op: "beginExecution", task, version, request: q!.id });
				if (!this.active(l, epoch)) throw Error("Disconnected");
				const begun = await this.send(l, { op: "read" });
				if (l.key) validate(begun, l.room, l.id);
				const current = begun.room.tasks.find((x) => x.id === task);
				if (
					!current?.request?.started ||
					current.request.id !== q!.id ||
					current.request.to !== l.id ||
					current.version !== version ||
					current.expires <= begun.now ||
					q!.until! <= begun.now ||
					!this.active(l, epoch) ||
					q!.until! <= upperNow()
				)
					throw Error("Request expired");
			}
			if (kind !== "review") text = await check(recipe, kind, c.fixture);
			else {
				const model = words(c.model, 160);
				if (!child)
					await this.send(l, {
						op: "append",
						kind: "status",
						task,
						version,
						text: "Started a personal model review",
					});
				try {
					if (l.paused || !this.state.links.includes(l)) throw Error("Disconnected");
					if (c.shared === true) throw Error("Shared model unavailable");
					const input = context(s.room, t);
					const deadline = child ? q!.until! : t.expires;
					const beforeDispatch = () => {
						if (!this.active(l, epoch) || Math.min(deadline, t.expires) <= upperNow()) throw Error("Request expired");
					};
					const authorize = async () => {
						beforeDispatch();
						const latest = await this.send(l, { op: "read" });
						if (l.key) validate(latest, l.room, l.id);
						const claim = latest.room.tasks.find((x) => x.id === task);
						const req = claim?.request;
						if (
							!claim ||
							claim.result ||
							claim.version !== version ||
							claim.expires <= latest.now ||
							claim.holder !== t.holder ||
							context(latest.room, claim) !== input ||
							(child && (!req?.started || req.id !== q?.id || req.to !== l.id || req.until! <= latest.now))
						)
							throw Error("Request expired");
						beforeDispatch();
					};
					beforeDispatch();
					const answer = await this.infer(model, input, authorize);
					beforeDispatch();
					text = words(`Model review · ${model}\n${words(answer, 1800)}`);
				} catch {
					if (!this.active(l, epoch)) throw Error("Disconnected");
					await this.send(l, {
						...report,
						op: child ? "decline" : "append",
						kind: "error",
						text: "Model review unavailable. No result published.",
					});
					await this.refresh(l);
					throw Error("Model review unavailable");
				}
			}
			if (!this.active(l, epoch)) throw Error("Disconnected");
			await this.send(l, { ...report, text });
		} else {
			if (
				![
					"grant",
					"artifact",
					"emit",
					"resolve",
					"configure",
					"contextGrant",
					"rights",
					"append",
					"dismiss",
					"delegate",
					"cancel",
					"decline",
					"claim",
					"create",
					"renew",
					"release",

					"finish",
					"note",
					"backup",
					"budget",
					"revoke",
					"model",
				].includes(String(c.op))
			)
				throw Error("Unsupported operation");
			// Project rather than forwarding arbitrary caller fields over the wire.
			const command: Command = { op: c.op, task, version };
			if (c.op === "grant") {
				if (l.key) throw Error("Owner only");
				Object.assign(command, { member: c.member, scope: c.scope, credits: c.credits, days: c.days });
			}
			if (c.op === "artifact") command.text = words(c.text, 8000);
			if (c.op === "contextGrant") {
				if (l.key) throw Error("Owner only");
				Object.assign(command, { member: c.member, revision: c.revision, model: c.model, allow: c.allow });
			}
			if (c.op === "configure" || c.op === "rights") {
				if (l.key) throw Error("Owner only");
				Object.assign(command, { member: c.member, rights: c.rights, leaseMs: c.leaseMs, contextLimit: c.contextLimit });
			}
			if (c.op === "append") Object.assign(command, { kind: c.kind, input: c.input === true });
			if (c.op === "emit") {
				command.text = words(c.text);
				command.suggest = c.suggest === true;
			}
			if (c.op === "resolve") command.title = words(c.title, 300);
			if (c.op === "resolve" || c.op === "dismiss") command.signal = words(c.signal, 36);
			if (c.op === "delegate") {
				command.member = words(c.member, 36);
				command.kind = words(c.kind, 41);
				if (c.kind === "job") command.job = words(c.job, 6000);
			}
			if (c.op === "decline" || c.op === "cancel") command.request = words(c.request, 36);
			if (c.op === "create") command.title = words(c.title, 300);
			if (["append", "finish", "note"].includes(String(c.op))) command.text = words(c.text);
			if (["backup", "budget", "revoke", "model"].includes(String(c.op))) {
				if (l.key) throw Error("Owner only");
				Object.assign(command, { member: c.member, credits: c.credits, model: c.model, days: c.days });
			}
			await this.send(l, command);
		}
		return this.refresh(l);
	}
}
