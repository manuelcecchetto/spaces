// A device may use this computer's existing pairings. Only the original serves
// files, compares writes and decides which spaces this computer can see.
import { setImmediate as nextTurn, setTimeout as pause } from "node:timers/promises";
import { device } from "./device.ts";
import { askPaired, closePaired, computerId, destination, reconcilePaired, type Paired } from "./paired.ts";
import { drained } from "./remote.ts";
import { handle, type Json, watchSignal } from "./rpc.ts";
import { DATA, onSharing, passingOn } from "./shown.ts";
import { publish } from "./topics.ts";

const methods = new Set([...DATA, "data.commit", "data.keys", "multiplayer.read", "multiplayer.edit", "multiplayer.presence",
	"multiplayer.message", "multiplayer.agentGestures", "remote.files", "remote.file", "remote.me", "pages.root", "pages.stamp"]);

// A full pairing on the far end might also allow conversations, settings or
// a page's /here. Neither watch nor the page proxy is a general tunnel.
function operation(method: string, params: Record<string, Json>, id: string): string | undefined {
	if (method === "watch") {
		const topic = params.topic;
		if (typeof topic === "string" && (["app", "spaces", `shown/${id}`].includes(topic) || /^(data|multiplayer)\//.test(topic))) return method;
		return;
	}
	if ((method === "remote.files" || method === "remote.file") && params.root !== undefined && params.root !== "live" && params.root !== "uploads") return;
	if (method !== "pages.request") return methods.has(method) ? method : undefined;
	if (typeof params.path !== "string") return;
	const path = params.path.split(/[?#]/, 1)[0];
	if (params.method === "POST") {
		const route = /^\/[\w-]+\/(follow|call\/([\w.]+))$/.exec(path);
		if (route?.[1] === "follow") return method;
		const name = route?.[2];
		return name && (DATA.has(name) || name === "data.commit" || name === "remote.me") ? name : undefined;
	}
	if (params.method !== undefined && params.method !== "GET" && params.method !== "HEAD") return;
	// Keep escaped spaces and non-ASCII file names, but never let URL normalization change the route.
	if (!/^\/[\w-]+\/(uploads|spaces\/[a-z0-9-]+\/web)\/.+$/u.test(path) || /[\\\x00-\x1f]|%(?:2f|5c|2e)|\/\.{1,2}(?:\/|$)/i.test(path)) return;
	return method;
}

const writes = new Set(["data.set", "data.add", "data.edit", "data.insert", "data.delete", "data.deliver", "data.commit",
	"multiplayer.edit", "multiplayer.message", "multiplayer.presence"]);

type Source = { computer: string; peer: Paired; stamp: string; stop: AbortController; online: boolean; spaces: Json };
const denied = "Passing on spaces is not enabled for this device.";

export function startThrough() {
	const grants = new Map<string, AbortController>();
	const sources = new Map<string, Source>();
	function tell() {
		const list = Array.from(sources, ([computer, { peer, online, spaces }]) => ({ computer, name: peer.name, online, spaces }));
		for (const id of grants.keys()) publish(`through/${id}`, list);
	}

	// One follower per computer, not per phone. Never retry a device's operation.
	async function follow(source: Source) {
		const { peer, stop: { signal } } = source;
		const topic = `shown/${peer.pairing.id}`;
		let rev = 0, delay = 1000;
		while (!signal.aborted) {
			try {
				const next = await askPaired(peer.side, "watch", { topic, rev }, source, signal) as { rev: number; value: Json };
				if (signal.aborted) return;
				if (!Array.isArray(next.value) || !Number.isSafeInteger(next.rev)) throw Error("No list of spaces");
				source.online = true;
				source.spaces = next.value;
				rev = next.rev;
				delay = 1000;
				tell();
			} catch {
				if (signal.aborted) return;
				if (source.online) { source.online = false; tell(); }
				rev = 0; // A restarted brain may reuse the same revision.
				await pause(delay, null, { signal }).catch(() => undefined);
				delay = Math.min(30_000, delay * 2);
			}
		}
	}

	// The kernel writes and retires pairings outside the brain. Reconcile even
	// when no call arrives; a removed computer can have a parked watch.
	function refresh(force = false) {
		const live = new Map<string, Paired>();
		const peers = reconcilePaired();
		if (grants.size) for (const peer of peers) live.set(computerId(peer.pairing), peer);
		let changed = false;
		for (const [id, source] of sources) {
			const peer = live.get(id);
			if (peer && peer.side === source.peer.side && destination(peer.pairing) === source.stamp) {
				if (source.peer.name !== peer.name) { source.peer = peer; changed = true; }
				continue;
			}
			sources.delete(id);
			source.stop.abort(Error("Pairing changed; check the destination."));
			changed = true;
		}
		for (const [id, peer] of live) if (!sources.has(id)) {
			const source = { computer: id, peer, stamp: destination(peer.pairing), stop: new AbortController(), online: false, spaces: [] };
			sources.set(id, source);
			void follow(source);
			changed = true;
		}
		if (changed || force) tell();
	}
	function sharing() {
		const devices = passingOn();
		for (const [id, grant] of grants) if (!devices.includes(id)) {
			grants.delete(id);
			grant.abort(Error(denied));
			publish(`through/${id}`, []);
		}
		for (const id of devices) if (!grants.has(id)) grants.set(id, new AbortController());
		refresh(true);
	}
	const unsubscribe = onSharing(sharing);
	sharing();
	const timer = setInterval(refresh, 2000).unref();

	// Fetch only one large body at a time. Keep only the completion in the
	// queue, never the base64 answer. A parked data watch must not block it.
	const transfers = new WeakMap<AbortSignal, Promise<void>>();
	handle("through.call", async ({ computer, method, params: input }) => {
		const params = input ?? {}; // As in rpc.dispatch, a no-argument call can carry JSON null.
		const grant = grants.get(device() ?? "");
		if (!grant) throw Error(denied);
		const source = typeof computer === "string" && sources.get(computer);
		if (!source) throw Error("Unknown computer.");
		if (typeof method !== "string" || typeof params !== "object" || Array.isArray(params)) throw Error(`Cannot pass on ${method}.`);
		const action = operation(method, params, source.peer.pairing.id);
		if (!action) throw Error(`Cannot pass on ${method}.`);
		const closed = watchSignal();
		const signal = AbortSignal.any([grant.signal, source.stop.signal, ...(closed ? [closed] : [])]);
		const ask = async () => {
			signal.throwIfAborted();
			if (!source.online) throw Error("That computer is offline.");
			let sent = false;
			try {
				return await askPaired(source.peer.side, method, params, source, signal, () => { sent = true; });
			} finally {
				// The kernel may have removed the pairing since the last poll.
				if (!signal.aborted) refresh();
				if (signal.aborted && sent && writes.has(action)) throw Error("It is not known whether the change was saved. Check the original before trying again.");
				signal.throwIfAborted();
			}
		};
		if (!closed || (method !== "remote.file" && (method !== "pages.request" || params.method === "POST"))) return ask();
		const reply = (transfers.get(closed) ?? Promise.resolve()).then(ask);
		// Let dispatch write the answer before checking for backpressure.
		transfers.set(closed, reply.then(async () => { await nextTurn(); await drained(closed); }).catch(() => undefined));
		return reply;
	}, "Use a space passed on by this computer: { computer, method, params } from through/<device>. The original checks each call.");
	return () => {
		clearInterval(timer);
		unsubscribe();
		for (const source of sources.values()) source.stop.abort();
		closePaired();
	};
}
