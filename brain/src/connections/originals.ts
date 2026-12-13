// A request is not an execution grant. Only a local decision at the original can consume it.
// The two homes keep separate receipts. Neither a lost response nor restarting replays the act.
import { randomUUID } from "node:crypto";
import type { Workspace } from "./workspace.ts";
import type { Scope } from "./sources.ts";
import type { Command } from "./protocol.ts";
import { words } from "./protocol.ts";
import { hash } from "./wire.ts";
import type { Json } from "../rpc.ts";

export type Action =
	| { tool: "data_set" | "data_add" | "data_edit"; key: string; value: Json; previous?: string }
	| { tool: "continue"; chat: number; text: string }
	| { tool: "run_update"; space: string }
	| { tool: "command"; space: string; name: string; inputs: Record<string, string> };
export type Rule = "deny" | "review" | "allow";
export type Rules = Partial<Record<"data" | "tools" | "chats", Rule>>;
export const group = (a: Action) => ("key" in a ? "data" : a.tool === "continue" ? "chats" : "tools");
export type Originals = {
	check: (scope: Scope, action: Action) => Promise<string>;
	apply: (action: Action, valid: () => void, grant: string, version: string) => Promise<void>;
};
const states = ["review", "sent", "unconfirmed", "pending", "declined", "started", "applied", "submitted", "failed", "changed"];
type Job = {
	id: string;
	decision?: string;
	side: "here" | "there";
	origin: string;
	label: string;
	action: Action;
	status: string;
	until: number;
	version?: string;
};
const key = "source:work";
function inbox(db: Workspace) {
	return (db.saved<Job[]>(key) ?? []).filter((job) => job.until > db.clock());
}
function refuse(): never {
	throw Error("Request expired, changed or not permitted");
}
function create(db: Workspace, job: Job) {
	const all = inbox(db);
	if (all.length >= 100 || all.some((r) => r.id === job.id)) return refuse();
	db.save(key, [...all, job]);
	return job.status;
}
function change(db: Workspace, job: Job, status: string) {
	const all = inbox(db),
		current = all.find((x) => x.id === job.id);
	if (
		!current ||
		current.origin !== job.origin ||
		current.decision !== job.decision ||
		current.status !== job.status ||
		!states.includes(status)
	)
		return refuse();
	current.status = job.status = status;
	db.save(key, all);
	return status;
}
function actionOf(c: unknown): Action {
	if (!c || typeof c !== "object" || JSON.stringify(c).length > 6000 || /[\u202a-\u202e\u2066-\u2069]/.test(JSON.stringify(c)))
		return refuse();
	const { tool, key, value, chat, text, name, inputs, space, previous } = c as Command;
	if (tool === "continue" && typeof chat === "number" && Number.isSafeInteger(chat)) return { tool, chat, text: words(text, 3000) };
	if (tool === "run_update") return { tool, space: words(space, 63) };
	if (
		tool === "command" &&
		inputs &&
		typeof inputs === "object" &&
		!Array.isArray(inputs) &&
		Object.values(inputs).every((v) => typeof v === "string")
	)
		return { tool, space: words(space, 63), name: words(name, 80), inputs: inputs as Record<string, string> };
	if ((tool === "data_set" || tool === "data_add" || tool === "data_edit") && value !== undefined)
		return { tool, key: words(key, 240), value: value as Json, ...(typeof previous === "string" ? { previous } : {}) };
	return refuse();
}
export function stage(db: Workspace, origin: string, label: string, input: unknown) {
	const action = actionOf(input),
		id = randomUUID();
	create(db, { id, origin, label, action, side: "here", status: "review", until: db.clock() + 1800000 });
	return { id, status: "review" };
}
// A change of mind ends old requests. Re-enabling a rule never re-arms a stale approval.
export function withdraw(db: Workspace, origin: string, part?: keyof Rules) {
	const all = inbox(db);
	for (const job of all)
		if (job.origin === origin && job.side === "there" && job.status === "pending" && (!part || part === group(job.action)))
			job.status = "declined";
	db.save(key, all);
}
export function jobs(db: Workspace, live: (origin: string, here: boolean) => boolean) {
	return inbox(db)
		.filter((j) => live(j.origin, j.side === "here"))
		.map(({ version: _, ...job }) => job);
}
export async function receive(
	db: Workspace,
	original: Originals,
	scope: Scope,
	origin: string,
	label: string,
	c: Command,
	valid: () => void,
	rule: (a: Action) => Rule,
) {
	const id = c.id;
	if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) return refuse();
	const old = inbox(db).find((j) => j.id === id);
	if (old) {
		if (old.side !== "there" || old.origin !== origin || (c.action === "submit" && hash(old.action) !== hash(actionOf(c.input))))
			return refuse();
		return old.status;
	}
	if (c.action !== "submit") return refuse();
	const action = actionOf(c.input);
	if (rule(action) === "deny") return "declined";
	let version;
	try {
		version = await original.check(scope, action);
	} catch {
		return "declined";
	}
	valid();
	const permission = rule(action);
	if (permission === "deny") return "declined";
	const decision = randomUUID();
	create(db, { id, decision, origin, label, action, side: "there", status: "pending", until: db.clock() + 1800000, version });
	if (permission === "allow")
		return decide(db, { op: "approve", id, decision }, original, () => {
			valid();
			if (rule(action) !== "allow") return refuse();
			return scope;
		});
	return "pending";
}
export async function send(db: Workspace, c: Command, dispatch: (origin: string, command: Command) => Promise<unknown>) {
	const job = inbox(db).find((j) => j.id === c.id && j.side === "here");
	if (!job) return refuse();
	if (c.op === "cancel" && job.status === "review") return change(db, job, "declined");
	const submit = c.op === "send";
	if (submit ? job.status !== "review" : !["sent", "unconfirmed", "pending", "started"].includes(job.status)) return refuse();
	if (submit) change(db, job, "unconfirmed");
	const status = await dispatch(job.origin, {
		op: "source",
		action: submit ? "submit" : "status",
		id: job.id,
		...(submit ? { input: job.action } : {}),
	});
	if (typeof status !== "string" || !["pending", "declined", "started", "applied", "submitted", "failed", "changed"].includes(status))
		return refuse();
	return change(db, job, status);
}
export async function decide(db: Workspace, c: Command, original: Originals, authority: (origin: string, action: Action) => Scope) {
	const job = inbox(db).find((j) => j.id === c.id && j.decision === c.decision && j.side === "there" && j.status === "pending");
	if (!job) return refuse();
	if (c.op === "decline") return change(db, job, "declined");
	if (c.op !== "approve") return refuse();
	const valid = () => {
		authority(job.origin, job.action);
		if (job.until <= db.clock()) refuse();
	};
	let version;
	try {
		version = await original.check(authority(job.origin, job.action), job.action);
	} catch {
		return change(db, job, "changed");
	}
	if (!version || version !== job.version) return change(db, job, "changed");
	valid();
	change(db, job, "started");
	try {
		await original.apply(job.action, valid, job.origin, version);
		return change(db, job, "key" in job.action ? "applied" : "submitted");
	} catch {
		return change(db, job, "failed");
	}
}
