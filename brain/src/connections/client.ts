// Composition root for a home with a brain. A standalone client implements only Session.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { Server } from "node:tls";
import { endorsement } from './endorsement.ts';
import { reconcile } from './reconcile.ts';
import { outbox } from './outbox.ts';
import { succession } from './succession.ts';
import { derivation } from './derivation.ts';
import { stopAdoptions, adoption, runActivation, pinAdoption } from './adoption.ts';
import { trigger, tick, type Run } from './trigger.ts';
import { meter } from './meter.ts';
import { condition, forward } from "./boundary.ts";
import { allow } from "./borrow.ts";
import { scoped } from "./actions.ts";
import { recipes } from "./recipes.ts";
import { archive } from "./recovery.ts";
import { endpoint } from "./wire.ts";
import type { Room, Snapshot } from "./protocol.ts";
import { pendingEdits } from "./edit-requests.ts";
import { listen, pack } from "./link.ts";
import { Workspace, words, type Command, type Infer } from "./workspace.ts";
import { Session, type State, type Connection } from "./session.ts";
import { PersonalLists } from "./personal.ts";
export class Client extends Session {
	readonly personal = new PersonalLists();
	protected received(link: Connection, snapshot: Snapshot) {
		this.personal.observe(this, link, snapshot);
	}
	sources?: import("./sources.ts").Sources;
	db?: Workspace;
	dir: string;
	server?: Server;
	starting = false;
	private generation = 0;
	private listener?: AbortController;
	constructor(dir: string, infer: Infer, changed: (value: unknown) => void, root?: string) {
		super({ links: [] }, infer, changed);
		this.dir = dir;
		if (root) this.recipes = recipes(root);
		if (existsSync(dir)) this.state = this.store().saved<State>("connections") ?? this.state;
	}
	private schedule?: NodeJS.Timeout;
	private lifecycle = 0;
	private runner():Run {
		const life = this.lifecycle;
		return async (id,input,operation,fence,signal) => {
			const answer = await runActivation(this,{id,input,operation},() => {
				if (life !== this.lifecycle) throw Error('Stopped');
				fence();
			}, signal);
			return answer.output;
		};
	}
	async act(c:Command):Promise<unknown> {
		switch(c.op) {
			case 'endorsement': return endorsement(this,c);
			case 'reconcile': return reconcile(this,c);
			case 'meter': return meter(this,c);
			case 'outbox': return outbox(this,c);
			case 'succession': return succession(this,c);
			case 'forget': {
				const link = this.state.links.find(l=>l.room===c.room);
				if (link?.key && this.store().saved(`succession:${link.anchor}:accept`))
					throw Error('Resolve the pending transfer before forgetting this connection');
				return super.act(c);
			}
			case 'derivation': return derivation(this,c);
			case 'adoption': return adoption(this,c);
			case 'trigger':
				if (c.action === 'create') pinAdoption(this,String(c.target));
				return trigger(this,c,this.runner());
			case 'condition': return condition(this,c);
			case 'forward': return forward(this,c);
			default: return super.act(c);
		}
	}
	store() {
		return (this.db ??= new Workspace(this.dir));
	}
	save() {
		this.store().save("connections", this.state);
		this.emit();
	}
	async start() {
		const life = this.lifecycle;
		const a = this.state.address;
		if (a && !this.state.stopped)
			try {
				await this.open(a.host, a.port);
			} catch {
				for (const l of this.state.links) if (!l.key) this.errors.set(l.room, "Could not resume hosting");
			}
		if (life !== this.lifecycle) return;
		this.sources?.maintain();
		await super.start();
		if (life !== this.lifecycle) return;
		// Do not create a store on an unconfigured home. No automatic run without an
		// explicit registration and a freshly checked activation in this same home.
		const step = () => {
			if (life === this.lifecycle && this.db?.db.isOpen) void tick(this,this.runner()).catch(() => console.error('Trigger scan unavailable'));
		};
		step();
		this.schedule = setInterval(step,2500).unref();
	}
	stop() {
		clearInterval(this.schedule);
		if (this.db) stopAdoptions(this.db);
		this.lifecycle++;
		this.sources?.stop();
		super.stop();
		this.closeListener();
	}
	stopHosting() {
		this.closeListener();
		this.state.stopped = true;
		this.store().save("source:listener", null);
		this.save();
	}
	private closeListener() {
		this.generation++;
		this.listener?.abort();
		this.db?.setups.stop();
		this.server?.close();
		this.server = undefined;
	}
	async open(host: string, port: number) {
		if (this.server || this.starting) throw Error("Already hosting");
		this.starting = true;
		try {
			const generation = this.generation;
			this.listener = new AbortController();
			const server = await listen(this.store(), host, port, this.infer, this.listener.signal, this);
			if (this.generation !== generation) {
				server.close();
				throw Error("Hosting stopped");
			}
			this.server = server;
			const address = this.server.address();
			if (!address || typeof address === "string") throw Error("No network address");
			this.state.stopped = false;
			this.state.address = { host, port: address.port };
			this.save();
		} finally {
			this.starting = false;
		}
	}
	// Only the local host sees counts. Reasons require opening a specific inbox.
	protected presentation(link: Connection) {
		const snapshot = this.views.get(link.room);
		if (link.key || !snapshot || !this.db) return {};
		return { pendingEdits: pendingEdits(this.db, snapshot) };
	}
	protected address() {
		return this.server ? this.state.address : undefined;
	}
	protected create(title: string, name: string) {
		return { ...this.store().create(title, name), name: title, host: "", port: 0 };
	}
	protected local(l: Connection, c: Command) {
		return this.store().apply(l.room, l.id, c);
	}
	protected replicate(l: Connection, s?: Snapshot) {
		const key = `copy:${l.room}`;
		if (!s) {
			this.store().save(key, null);
			delete l.replica;
			delete l.copying;
			this.save();
			return;
		}
		if ((s.room.members.find((m) => m.id === l.id)?.backupUntil ?? 0) <= s.now) {
			delete l.copying;
			this.save();
			return;
		}
		if (l.replica !== undefined && l.replica >= s.room.revision) return;
		this.store().save(key, archive(s.room));
		l.replica = s.room.revision;
		this.save();
	}
	protected async host(l: Connection, c: Command) {
		if (c.op === "editRequest") return this.store().editRequest(l.room, l.id, c);
		if (c.op === "borrow") return allow(this.store(),l.room,l.id,c);
		if (c.op === "setup") return this.store().setups.command(this.store(), l.room, l.id, c);
		if (c.op === "record" || c.op === "capability")
			return scoped(this.store(), l.room, l.id, c, async () => { throw Error("No local execution"); });
		if (c.op === "collection") return this.store().access(l.room, l.id, { ...c, op: c.action });
		if (c.op === "route") {
			this.state.route = c.clear === true ? undefined : endpoint(c.host, c.port);
			this.save();
			return null;
		}
		if (c.op === "copy") {
			const s = await this.refresh(l);
			if ((s.room.members.find((m) => m.id === l.id)?.backupUntil ?? 0) <= s.now)
				throw Error("Ask the owner to allow a recovery copy");
			l.copying = true;
			this.replicate(l, s);
			this.save();
			return null;
		}
		if (c.op === "eraseCopy") {
			this.replicate(l);
			return null;
		}
		if (c.op === "recover") {
			const source = this.store().saved<Room>(`copy:${l.room}`);
			if (!source || source.revision !== c.revision) throw Error("Check the recovery revision");
			const name = words(c.title, 80);
			const link = { anchor: randomUUID(), ...this.store().recover(source, words(c.name, 60), name), name, host: "", port: 0 };
			this.state.links.push(link);
			this.save();
			await this.refresh(link);
			return link.room;
		}
		if (c.op === "listen") {
			const host = words(c.host, 60);
			await this.open(host, this.state.address?.host === host ? this.state.address.port : 0);
			return this.state.address;
		}
		if (c.op === "stop") {
			this.stopHosting();
			return null;
		}
		if (c.op === "unplug") {
			this.store().feed(l.room, l.id, c);
			await this.refresh(l);
			return null;
		}
		if (c.op === "invite" || c.op === "feed") {
			const a = this.state.route ?? this.state.address;
			if (!this.server || !a) throw Error("Start hosting first");
			if (c.op === "feed") {
				const transform = c.transform === true ? this.localRecipe(l).feed : undefined;
				if ((c.transform === true || c.automatic === true) && !transform)
					throw Error("Select a local workflow with an event rule");
				const token = this.store().feed(l.room, l.id, { ...c, transform })!;
				await this.refresh(l);
				return pack({ ...a, ...token });
			}
			return pack({ ...a, ...this.store().invite(l.room, l.id, c.role, c.days, c.access, c.until) });
		}
		throw Error("Unsupported operation");
	}
}
