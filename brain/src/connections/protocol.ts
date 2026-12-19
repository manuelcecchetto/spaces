// Pure wire contract. The client must not import host storage, listeners or providers.
import type { Program, Records } from "./portable.ts";
import type { Allowances } from "./policy.ts";
export const collectionOps = ["define", "permit", "list", "get", "lock", "put", "remove", "unlock", "project"];
export type Command = Record<string, unknown>;
export type Member = {
	limited?: boolean;
	rights?: string[];
	backupUntil?: number;
	allowances?: Allowances;
	id: string;
	name: string;
	role: "owner" | "member" | "worker" | "reader";
	until: number;
	credits: number;
	generation?: number;
	revoked: boolean;
};
export type Entry = { input?: boolean; by: string; at: number; kind: string; text: string };
export type Task = {
	disclosure?: { id: string; member: string; version: number; until: number; model: string; digest: string };
	request?: {
		job?: string;
		until?: number;
		started?: boolean;
		id: string;
		to: string;
		kind: string;
		from: string;
		version: number;
	};
	id: string;
	title: string;
	version: number;
	holder: string;
	expires: number;
	result: string;
	events: Entry[];
};
export type Room = {
	leaseMs?: number;
	contextLimit?: number;
	feeds?: import("./feeds.ts").Feed[];
	spaces?: SharedSpace[];
	artifacts?: Entry[];
	signals?: (Entry & { id: string; addressed?: boolean; suggest: boolean })[];
	id: string;
	name: string;
	revision: number;
	members: Member[];
	tasks: Task[];
	audit: Entry[];
	model: string;
	notes: Entry[];
};
export type Ticket = { room: string; id: string; key: string };
export type Snapshot = { boundViews?: boolean; room: Room; me: string; now: number };
export type Infer = ((model: string, context: string, beforeDispatch: () => void | Promise<void>, signal?: AbortSignal) => Promise<string>) & { choose?: import("./turn.ts").Choose };
export function words(v: unknown, limit = 2000): string {
	if (
		typeof v !== "string" ||
		!v.trim() ||
		v.length > limit ||
		/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(v) ||
		!v.isWellFormed()
	)
		throw Error(`Use 1–${limit} printable characters`);
	return v.trim();
}
export function context(room: Room, t: Task) {
	const limit = room.contextLimit ?? 0;
	// The complete disclosure list. No tools, session, home instructions, other tasks or personal context.
	return JSON.stringify({
		question: t.title,
		evidence: !limit
			? []
			: t.events
					.filter((e) => e.input === true)
					.slice(-limit)
					.map((e) => ({ kind: e.kind, text: e.text })),
	});
}
export type Section = { kind: string; title: string; text: string };
type Document = { layout: string; title: string; sections: Section[] };
type Draft = { derivedFrom?: string; until?: number; program?: Program; id: string; by: string; at: number; base: number; document: Document };
type Grant = { id?: string; member: string; right: string; until: number; remaining: number };
export type SharedSpace = {
	exact?: boolean;
	approvals?: { member: string; draft: string; until: number }[];
	program?: Program;
	data?: Records;
	id: string;
	version: number;
	document: Document;
	grants: Grant[];
	drafts: Draft[];
	history: (Draft & { publisher: string })[];
};
export const spaceOps = ["mutate", "newSpace", "publicationRule", "spaceGrant", "propose", "recompose", "publish", "discard"];
export function tag(v: unknown) {
	if (typeof v !== "string" || !/^[a-z][a-z0-9._-]{0,59}$/i.test(v) || Object.hasOwn(Object.prototype, v))
		throw Error("Use identifiers only");
	return v;
}
export function document(input: unknown): Document {
	const doc = input as Document;
	if (
		!doc ||
		!Array.isArray(doc.sections) ||
		doc.sections.length > 24 ||
		Object.keys(doc).some((k) => !["sections", "title", "layout"].includes(k))
	)
		throw Error("Use a title and up to 24 sections");
	const layout = doc.layout ?? "grouped";
	tag(layout);
	const value = {
		layout,
		title: words(doc.title, 80),
		sections: doc.sections.map((s) => {
			if (!s || !tag(s.kind) || Object.keys(s).some((k) => !["kind", "title", "text"].includes(k)))
				throw Error("Use inert sections only");
			return { kind: s.kind, title: words(s.title, 100), text: s.text === undefined || s.text === "" ? "" : words(s.text) };
		}),
	};
	if (JSON.stringify(value).length > 12000) throw Error("Keep this page below 12,000 characters");
	return value;
}

// Validate the envelope before a private field leaves its home and again on raw wire requests.
// A member cannot issue, approve, set an audience on a record, or supply another member as the caller.
export function operationID(v: unknown) {
	if (typeof v !== "string" || !/^[-a-zA-Z0-9_]{1,80}$/.test(v)) throw Error("Expected operation id");
	return v;
}
export function privateFields(c: Command, owner: boolean) {
	const grant = "member verbs delegates depth credits until slots";
	const target = owner ? "operation member" : "operation";
	const commands: Record<string, string> = c.op === "record" ? {
		list: "after", read: "record",
		...(owner ? { create: "readers text writer until credits", restrict: "record readers" } : { report: "record sequence text" }),
	} : {
		grant: "grant", withdraw: "grant", inspect: target, cancel: `${target} digest`,
		...(owner ? { issue: `${grant} tool resource signer requires`, approve: `${target} digest` } : {
			delegate: `${grant} parent`, propose: "grant operation verb revision input readers", execute: "operation digest",
		}),
	};
	if (typeof c.action !== "string" || !Object.hasOwn(commands, c.action)) throw Error("Unsupported private action");
	const fields = ["op", "action", "room", "proof", ...commands[c.action].split(" ")];
	if (fields.includes("digest") && (typeof c.digest !== "string" || !/^[a-f0-9]{64}$/.test(c.digest))) throw Error("Missing digest");
	if (fields.includes("operation")) operationID(c.operation);
	for (const [k,v] of Object.entries(c)) {
		if (!fields.includes(k)) throw Error("Unexpected field");
		if (k === "proof" && (typeof v !== "string" || !/^[a-f0-9]{64}$/.test(v))) throw Error("Invalid proof");
		if (k === "requires" && owner && c.action === "issue") continue; // validated by the issuing authority
		if (["readers", "verbs", "delegates"].includes(k)) {
			if (!Array.isArray(v) || !v.every(x => typeof x === "string")) throw Error("Invalid list");
		} else if (["depth", "credits", "until", "slots", "sequence"].includes(k) ? !Number.isSafeInteger(v) : typeof v !== "string")
			throw Error("Invalid field");
	}
}
