// Home-local authority. No grants in app data, connections, chat, or a watched topic.
// Only an exact, selected text value may leave its declared list.
import { createHash, randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import { defineDoc, type Harness } from "@earendil-works/pi-durable";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LIVE } from "./home.ts";
import { sensitive } from "./personal-data.ts";
import { ownSpaces } from "./app.ts";
import { originalKey, originalSpace, privateText } from "./connections/catalogue.ts";
import { addData, getData, listKeys } from "./data.ts";
import type { Json } from "./rpc.ts";
import { publish } from "./topics.ts";

type Client = { id: string; label: string; hash: string; revoked: boolean };
type Grant = { client: string; list: string; records: string[]; propose: boolean };
type Request = { id: string; client: string; list: string; operation: string; text: string; status: "pending" | "approved" | "declined" };
type State = { clients: Client[]; grants: Grant[]; requests: Request[] };
const empty = (): State => ({ clients: [], grants: [], requests: [] });
const Access = defineDoc<State>({
	kind: "external.access", version: 1, scope: "session", initial: empty, checkpointWhen: () => true,
});
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function requireThat(value: unknown): asserts value {
	if (!value) throw Error("Access denied or selection changed");
}
function validText(value: Json | undefined): value is string {
	return typeof value === "string" && value.length > 0 && value.length <= 120 && value === value.trim()
		&& value.isWellFormed() && !/[\p{C}\p{Zl}\p{Zp}]/u.test(value) && !privateText.test(value)
		&& !/[A-Za-z0-9_-]{32,}/.test(value);
}
// A published declaration makes a field eligible, never authorized. The scope
// includes both names so changing a declaration cannot redirect an old decision.
function targets() {
	const result = new Map<string, { key: string; field: string }>();
	for (const owner of ownSpaces().filter(originalSpace)) {
		try {
			const spec = JSON.parse(readFileSync(join(LIVE, "spaces", owner, "external.json"), "utf8"));
			for (const [name, field] of Object.entries(spec)) {
				const key = owner + "/" + name;
				if (originalKey(key) && typeof field === "string" && /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(field)
					&& !["id", "constructor", "prototype"].includes(field) && !sensitive.test(field))
					result.set(key + ":" + field, { key, field });
			}
		} catch { /* Missing or invalid declarations expose nothing. */ }
	}
	return result;
}
function records(value: Json, list: string, field: string) {
	if (!Array.isArray(value)) return null;
	const seen = new Set<string>();
	const rows = [];
	for (const row of value) {
		if (!row || typeof row !== "object" || Array.isArray(row) || typeof row.id !== "string" || !row.id || seen.has(row.id)
			|| typeof row[field] !== "string") return null;
		seen.add(row.id);
		const label = row[field];
		if (validText(label)) rows.push({ ref: hash(JSON.stringify([list, row.id, label])), text: label });
	}
	return rows;
}
let revision = 0;
const changed = () => publish("agent-access", ++revision);
type Params = Record<string, Json>;

export async function external(harness: Harness, context: Context, owner: boolean, p: Params): Promise<Json> {
	const snapshot = async (): Promise<State> => structuredClone(await harness.snapshot(Access, context) ?? empty()) as State;
	const read = async (list: string) => {
		const target = targets().get(list);
		requireThat(target);
		return records(await getData(harness, target.key, context), list, target.field);
	};
	if (owner && p.op === "inspect") {
		const keys = await listKeys(harness, context);
		const lists = [];
		for (const [list, { key, field }] of targets()) {
			if (!keys.includes(key)) continue;
			const rows = records(await getData(harness, key, context), list, field);
			if (rows) lists.push({ list, records: rows });
		}
		const { clients, grants, requests } = await snapshot();
		return { clients: clients.map(({ id, label, revoked }) => ({ id, label, revoked })),
			grants, requests, lists };
	}
	if (owner && p.op === "approve") {
		const proposal = (await snapshot()).requests.find(r => r.id === p.id);
		requireThat(proposal && proposal.status === "pending");
		const { id, text, list, client } = proposal;
		// Decision and record commit together; a lost response or competing click cannot append twice.
		const target = targets().get(list);
		requireThat(target && validText(text));
		await addData(harness, target.key, [{ id, [target.field]: text }], context, async (current, tx) => {
			const state = await tx.doc(Access);
			const request = state.requests.find(r => r.id === id);
			requireThat(request?.status === "pending" && request.text === text && request.list === list && request.client === client);
			requireThat(targets().has(list) && state.clients.some(c => c.id === client && !c.revoked)
				&& state.grants.some(g => g.client === client && g.list === list && g.propose));
			requireThat(records(current, list, target.field) && Array.isArray(current) && !current.some(r => r && typeof r === "object" && !Array.isArray(r) && r.id === id));
			request.status = "approved";
		});
		changed();
		return null;
	}
	if (owner) {
		const list = p.list;
		if (p.op === "grant") {
			requireThat(typeof list === "string" && targets().has(list));
			const choices = await read(list);
			requireThat(choices && Array.isArray(p.records) && p.records.length <= 100
				&& p.records.every(ref => choices.some(r => r.ref === ref)) && typeof p.propose === "boolean"
				&& (p.records.length || p.propose));
		}
		const result = await harness.commit(async tx => {
			const state = await tx.doc(Access);
			if (p.op === "register") {
				requireThat(typeof p.hash === "string" && /^[a-f0-9]{64}$/.test(p.hash) && typeof p.label === "string"
					&& /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,31}$/.test(p.label) && !state.clients.some(c => c.hash === p.hash));
				const id = randomUUID();
				state.clients.push({ id, label: p.label, hash: p.hash, revoked: false });
				return id;
			}
			const c = state.clients.find(c => c.id === p.client && !c.revoked);
			requireThat(c);
			if (p.op === "grant") {
				requireThat(!state.grants.some(g => g.client === c.id && g.list === list));
				state.grants.push({ client: c.id, list: list as string, records: p.records as string[], propose: p.propose as boolean });
			} else if (p.op === "revoke") {
				c.revoked = true;
				for (const r of state.requests) if (r.client === c.id && r.status === "pending") r.status = "declined";
			} else {
				const r = state.requests.find(r => r.id === p.id && r.client === c.id);
				requireThat(p.op === "decline" && r?.status === "pending");
				r.status = "declined";
			}
			return null;
		}, context);
		changed();
		return result;
	}

	requireThat(typeof p.token === "string" && /^[a-f0-9]{64}$/.test(p.token));
	const digest = hash(p.token);
	const scope = (state: State) => {
		const client = state.clients.find(c => !c.revoked && c.hash === digest);
		requireThat(client);
		const local = targets();
		return state.grants.filter(g => g.client === client.id && local.has(g.list));
	};
	const a = p.arguments;
	requireThat(a && typeof a === "object" && !Array.isArray(a));
	const exact = (...names: string[]) => requireThat(Object.keys(a).length === names.length && names.every(k => Object.hasOwn(a, k)));
	if (p.tool === "list_collections") {
		exact();
		return { collections: scope(await snapshot()).map(g => ({ list: g.list, read: !!g.records.length, propose: g.propose })) };
	}
	const list = a.list;
	requireThat(typeof list === "string");
	const grant = scope(await snapshot()).find(g => g.list === list);
	requireThat(grant);
	if (p.tool === "read_records") {
		exact("list");
		requireThat(grant.records.length);
		const rows = await read(list);
		requireThat(rows);
		requireThat(scope(await snapshot()).some(g => g.client === grant.client && g.list === list));
		return { records: rows.filter(r => grant.records.includes(r.ref)).map(r => ({ text: r.text })) };
	}
	exact("list", "operation", "text");
	const { operation, text } = a;
	requireThat(p.tool === "propose_record" && grant.propose && validText(text)
		&& typeof operation === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(operation));
	const receipt = await harness.commit(async tx => {
		const state = await tx.doc(Access);
		requireThat(scope(state).some(g => g.list === list && g.propose));
		const client = grant.client;
		const prior = state.requests.find(r => r.client === client && r.operation === operation);
		if (prior) {
			requireThat(prior.list === list && prior.text === text);
			return { id: prior.id, status: prior.status };
		}
		requireThat(state.requests.filter(r => r.client === client && r.status === "pending").length < 20);
		const id = randomUUID();
		state.requests.push({ id, client, list, operation, text, status: "pending" });
		return { id, status: "pending" };
	}, context);
	changed();
	return receipt;
}
