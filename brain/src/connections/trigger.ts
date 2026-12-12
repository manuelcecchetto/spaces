// Local authority only. Neither the schedule nor its receipts belong in a replicated room.
import { randomUUID } from "node:crypto";
import { caller } from "../rpc.ts";
import { device } from "../device.ts";
import { canSchedule, hasCapacity } from "./adoption.ts";
import type { Client } from "./client.ts";
import type { Workspace } from "./workspace.ts";
import { operationID, words, type Command } from "./protocol.ts";

export type Run = (target: string, input: string, operation: string, check: () => void, signal?: AbortSignal) => Promise<string>;
type Spec = {
	id: string; target: string; input: string; until: number; automatic: number;
	next: number | null; every: number | null; missed: "skip" | "catchUp" | null;
	state: string; generation: number;
};
const running = new WeakMap<Workspace,Map<string,AbortController>>();
const ready = new WeakSet<Workspace>();
function local(client: Client) {
	if (caller() !== "host" || device() !== null) throw Error("Local host required");
	const w = client.store();
	if (!ready.has(w)) {
		// One brain owns the store. A previous incarnation cannot finish its committed dispatch.
		w.transaction(() => w.db.exec(`
			CREATE TABLE IF NOT EXISTS triggers(
			 id TEXT PRIMARY KEY, target TEXT, input TEXT, until INTEGER, automatic INTEGER,
			 next INTEGER, every INTEGER, missed TEXT, state TEXT, generation INTEGER);
			CREATE TABLE IF NOT EXISTS occurrences(
			 operation TEXT PRIMARY KEY, id TEXT, signal TEXT, due INTEGER, state TEXT,
			 generation INTEGER, expires INTEGER, UNIQUE(id,signal));
			CREATE INDEX IF NOT EXISTS trigger_due ON triggers(automatic,state,next);
			CREATE INDEX IF NOT EXISTS trigger_queue ON occurrences(state,due);
			CREATE INDEX IF NOT EXISTS trigger_rotation ON triggers(automatic,state,id);
			CREATE INDEX IF NOT EXISTS trigger_pending ON occurrences(id,state);
			CREATE INDEX IF NOT EXISTS trigger_history ON occurrences(id,due);
			CREATE UNIQUE INDEX IF NOT EXISTS trigger_running ON occurrences(id) WHERE state='running';
			UPDATE occurrences SET state='unknown' WHERE state='running';`));
		ready.add(w);
	}
	return w;
}
function integer(v: unknown) {
	if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0 || v > 8640000000000000) throw Error("Invalid trigger time");
	return v;
}
function spec(w: Workspace, id: string) {
	const row = w.db.prepare("SELECT * FROM triggers WHERE id=?").get(id);
	if (!row) throw Error("Unknown trigger");
	return row as Spec;
}
function fields(c: Command, extra = "") {
	const keys = `op action id ${extra}`.trim().split(" ");
	if (keys.length !== Object.keys(c).length || !keys.every(k => Object.hasOwn(c,k))) throw Error("Invalid trigger fields");
}
function create(w: Workspace, id: string, c: Command, now: number) {
	const timer = c.kind === "interval";
	fields(c, "authorize target input until automatic kind" + (timer ? " first every missed" : ""));
	if (c.authorize !== true || typeof c.automatic !== "boolean" || (!timer && c.kind !== "event")) throw Error("Explicit trigger authorization required");
	const target = operationID(c.target), until = integer(c.until);
	words(c.input, 8000); // Validate, but never trim the authorized bytes.
	const first = timer ? integer(c.first) : null, every = timer ? integer(c.every) : null;
	if (until <= now || (timer && (first! < now || first! >= until || !every ||
		(c.missed !== "skip" && c.missed !== "catchUp")))) throw Error("Invalid trigger schedule");
	w.db.prepare(`INSERT INTO triggers VALUES(?,?,?,?,?,?,?,?,'active',0)`)
		.run(id,target,c.input as string,until,Number(c.automatic),first,every,timer ? c.missed as string : null);
}
// Never call provider abort handlers inside a storage transaction. An unsuccessful
// withdrawal must not affect another job, even transiently.
function update<T>(w: Workspace, change: (now: number, abort: string[]) => T) {
	const abort: string[] = [];
	const result = w.transaction(() => {
		const now = integer(w.clock());
		const lost = w.db.prepare("UPDATE occurrences SET state='unknown' WHERE state='running' AND expires<=? RETURNING operation").all(now);
		for (const row of lost) abort.push(String(row.operation));
		reap(w,now);
		return change(now,abort);
	});
	for (const operation of abort) running.get(w)?.get(operation)?.abort();
	return result;
}
function reap(w: Workspace, now: number) {
	const expired = w.db.prepare("UPDATE triggers SET state='expired' WHERE state IN ('active','paused') AND until<=?").run(now);
	if (expired.changes) w.db.exec(`UPDATE occurrences SET state='cancelled' WHERE state='queued' AND id IN (SELECT id FROM triggers WHERE state='expired')`);
}
function enqueue(w: Workspace, id: string, due: number, signal: string | null) {
	w.db.prepare(`INSERT INTO occurrences VALUES(?,?,?,?,'queued',NULL,NULL) ON CONFLICT(id,signal) DO NOTHING`)
		.run(randomUUID(),id,signal,due);
}
// Absolute grid: no drift, no loop proportional to time asleep. Null next means exhausted or event-only.
function advance(w: Workspace, s: Spec, now: number, limit: number) {
	if (!s.every || s.next === null || s.next > now) return;
	const latest = now - ((now - s.next) % s.every);
	let at = !limit ? latest + s.every : s.missed === "skip" ? latest : s.next;
	while (at <= now && limit-- > 0) {
		enqueue(w,s.id,at,null);
		at += s.every;
	}
	w.db.prepare("UPDATE triggers SET next=? WHERE id=?").run(at < s.until ? at : null,s.id);
}
function inspect(w: Workspace, id: string, before?: string) {
	const s = spec(w,id);
	const cursor = before && w.db.prepare("SELECT due,rowid FROM occurrences WHERE id=? AND operation=?").get(id,before);
	if (before && !cursor) throw Error("Unknown history cursor");
	const occurrences = w.db.prepare(`SELECT operation,signal,due,state,generation,expires FROM occurrences
		WHERE id=? ${cursor ? "AND (due,rowid)<(?,?)" : ""} ORDER BY due DESC,rowid DESC LIMIT 33`)
		.all(id,...(cursor ? [cursor.due,cursor.rowid] : []));
	const more = occurrences.length > 32;
	if (more) occurrences.pop();
	return { ...s, automatic: !!s.automatic, occurrences, before: more ? String(occurrences[31].operation) : null };
}
function change(w: Workspace, id: string, c: Command, now: number, abort: string[]) {
	if (c.action === "inspect" && Object.hasOwn(c,"before")) {
		fields(c,"before");
		return inspect(w,id,operationID(c.before));
	}
	if (c.action === "create") create(w,id,c,now);
	else {
		fields(c,c.action === "signal" ? "signal" : c.action === "withdraw" ? "operation" : "");
		const s = spec(w,id);
		switch (c.action) {
			case "inspect": break;
			case "withdraw": {
				const result = w.db.prepare(`UPDATE occurrences SET state=CASE state WHEN 'running' THEN 'unknown' ELSE 'cancelled' END
					WHERE id=? AND operation=? AND state IN ('running','queued')`).run(id,operationID(c.operation));
				if (!result.changes) throw Error("No pending occurrence");
				abort.push(operationID(c.operation));
				break;
			}
			case "cancel":
			case "pause": {
				if (c.action === "pause" && s.state !== "active") throw Error("Not active");
				const active = w.db.prepare("SELECT operation FROM occurrences WHERE id=? AND state='running'").get(id);
				if (active) abort.push(String(active.operation));
				w.db.prepare("UPDATE triggers SET state=?,generation=generation+1 WHERE id=?")
					.run(c.action === "pause" ? "paused" : "cancelled",id);
				w.db.prepare(`UPDATE occurrences SET state=CASE state WHEN 'running' THEN 'unknown' ELSE 'cancelled' END
					WHERE id=? AND state IN ('running','queued')`).run(id);
				break;
			}
			case "resume":
				if (s.state !== "paused") throw Error("Not paused");
				advance(w,s,now,0);
				w.db.prepare("UPDATE triggers SET state='active' WHERE id=?").run(id);
				break;
			case "signal":
				if (s.state !== "active" || s.every !== null) throw Error("Not an active event");
				enqueue(w,id,now,operationID(c.signal));
				break;
			case "scan":
				if (s.state !== "active" || !s.every) throw Error("Not an active interval");
				advance(w,s,now,8);
				break;
			default: throw Error("Unknown trigger action");
		}
	}
	return inspect(w,id);
}

// Two independent round robins. A failed catch-up still moves both cursors;
// queued events need a turn even when all timers remain overdue after every tick.
function rotate(w: Workspace, phase: "scan" | "dispatch", now: number, limit: number) {
	const key = `trigger:cursor:${phase}`, cursor = w.saved<string>(key) ?? "";
	const eligible = phase === "scan"
		? `t.next<=? AND NOT EXISTS (SELECT 1 FROM occurrences o WHERE o.id=t.id AND o.state IN ('queued','running'))`
		: `EXISTS (SELECT 1 FROM occurrences o WHERE o.id=t.id AND o.state='queued' AND o.due<=?)
			AND NOT EXISTS (SELECT 1 FROM occurrences r WHERE r.id=t.id AND r.state='running')`;
	const page = (side: ">" | "<=", n: number) => w.db.prepare(`SELECT * FROM triggers t
		WHERE automatic=1 AND state='active' AND id${side}? AND ${eligible} ORDER BY id LIMIT ?`).all(cursor,now,n) as Spec[];
	const rows = page(">",limit);
	if (cursor && rows.length < limit) rows.push(...page("<=",limit-rows.length));
	if (rows.length) w.save(key,rows[rows.length-1].id);
	return rows;
}

// Only for an idle trigger, in the same transaction as scan, claim or settlement.
// A replacement is a different authorization, never a way to reopen this queue.
function retainAuthority(w: Workspace, s: Spec) {
	if (canSchedule(w,s.target)) return true;
	w.db.prepare("UPDATE triggers SET state='blocked',next=NULL WHERE id=? AND state='active'").run(s.id);
	w.db.prepare("UPDATE occurrences SET state='cancelled' WHERE id=? AND state='queued'").run(s.id);
	return false;
}

// No reclaimable gap between claiming and committing dispatch. A crash even just before Run
// costs an occurrence, never an extra spend. A later generation can only take a different one.
function claim(w: Workspace, now: number, id?: string) {
	// Never advance past a runnable job when there is no capacity to start it.
	if (!id && !hasCapacity(w)) return;
	if (!id) {
		const active = w.db.prepare(`SELECT count(*) AS n FROM occurrences o JOIN triggers t ON t.id=o.id
			WHERE o.state='running' AND t.automatic=1`).get();
		if (Number(active?.n) >= 4) return;
		id = rotate(w,"dispatch",now,1)[0]?.id;
		if (!id) return;
	}
	const row = w.db.prepare(`SELECT o.operation,o.id FROM occurrences o JOIN triggers t ON t.id=o.id
		WHERE o.state='queued' AND o.due<=? AND t.state='active' AND t.id=?
		AND NOT EXISTS (SELECT 1 FROM occurrences r WHERE r.id=t.id AND r.state='running')
		ORDER BY o.due,o.rowid LIMIT 1`).get(now,id);
	if (!row) return;
	const s = spec(w,String(row.id)), operation = String(row.operation);
	if (s.until <= now || !retainAuthority(w,s) || !hasCapacity(w)) return;
	const expires = Math.min(s.until,now + integer(w.lease));
	if (expires <= now) throw Error("Invalid trigger lease");
	const generation = s.generation + 1;
	w.db.prepare("UPDATE triggers SET generation=? WHERE id=?").run(generation,s.id);
	w.db.prepare("UPDATE occurrences SET state='running',generation=?,expires=? WHERE operation=?").run(generation,expires,operation);
	function check() {
		const at = integer(w.clock());
		if (at < now || at >= expires || !w.db.prepare(`SELECT 1 FROM occurrences o JOIN triggers t ON o.id=t.id
			WHERE o.operation=? AND o.state='running' AND o.generation=? AND t.generation=? AND t.state='active'
			AND t.id=? AND t.target=? AND t.input=? AND t.until=?`).get(operation,generation,generation,s.id,s.target,s.input,s.until))
			throw Error("Trigger authority changed");
	}
	return { ...s, operation, generation, check, expires };
}
async function dispatch(w: Workspace, run: Run, id?: string) {
	// Reap before claiming: abort handlers may synchronously consume capacity.
	// Tick already reaped its batch. No callbacks or awaits between admission
	// and runActivation's synchronous reservation and first guest evaluation.
	if (id) update(w,() => {});
	const job = w.transaction(() => claim(w,integer(w.clock()),id));
	if (!job) return null;
	const { operation, generation } = job;
	const active = running.get(w) ?? new Map<string,AbortController>();
	running.set(w,active);
	const control = new AbortController(), { signal } = control;
	active.set(operation,control);
	const check = () => {
		if (signal.aborted) throw Error("Trigger authority changed");
		job.check();
	};
	const timer = setTimeout(() => control.abort(),Math.min(2147483647,Math.max(0,job.expires-w.clock())));
	try {
		check();
		const cancelled = new Promise<never>((_,reject) => {
			signal.addEventListener("abort",() => reject(signal.reason),{ once:true });
		});
		const output = await Promise.race([run(job.target,job.input,operation,check,signal),cancelled]);
		w.transaction(() => {
			check();
			w.db.prepare("UPDATE occurrences SET state='done' WHERE operation=?").run(operation);
			w.save(`outcome:${operation}`,{target:job.target,output});
			retainAuthority(w,job);
		});
		return { operation, state: "done" };
	} catch {
		w.transaction(() => {
			const lost = w.db.prepare("UPDATE occurrences SET state='unknown' WHERE operation=? AND generation=? AND state='running'").run(operation,generation);
			if (lost.changes) retainAuthority(w,job);
		});
		return { operation, state: "unknown" };
	} finally {
		clearTimeout(timer);
		active.delete(operation);
	}
}
export async function trigger(client: Client, c: Command, run: Run) {
	if (c.op !== "trigger") throw Error("Expected trigger");
	const w = local(client), id = operationID(c.id);
	if (c.action === 'result') {
		fields(c,'operation');
		const operation = operationID(c.operation);
		if (!w.db.prepare("SELECT 1 FROM occurrences WHERE id=? AND operation=? AND state='done'").get(id,operation)) throw Error('No outcome');
		const answer = w.saved<{target:string;output:string}>(`outcome:${operation}`);
		if (!answer) throw Error('Outcome unavailable');
		return {...answer,state:'done',operation};
	}
	if (c.action === "dispatch") {
		fields(c);
		return dispatch(w,run,id);
	}
	return update(w,(now,abort) => change(w,id,c,now,abort));
}
export async function tick(client: Client, run: Run) {
	const w = local(client);
	update(w,now => {
		for (const row of rotate(w,"scan",now,4)) if (retainAuthority(w,row)) advance(w,row,now,1);
	});
	return Promise.all(Array.from({ length: 4 }, () => dispatch(w,run)));
}
