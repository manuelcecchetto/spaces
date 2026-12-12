// A trusted tool provider is separate from the workspace. An operator provisions this channel on both ends.
// A member can name a granted resource, never an address, file, command, credential or local RPC method.
import { readFileSync, lstatSync } from "node:fs";
import { isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";
import { connect } from "node:tls";
import { options, hash } from "./wire.ts";
import type { Workspace } from "./workspace.ts";
import type { Route } from "./actions.ts";

export function adapter() {
	const config = process.env.SPACES_TOOL_CONFIG;
	if (!config || !isAbsolute(config) || !process.getuid) throw Error("No tool provider");
	const stat = lstatSync(config);
	if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > 4096) throw Error("Private configuration required");
	const { path, key, verify, effectNamespace } = JSON.parse(readFileSync(config, "utf8"));
	if (typeof path !== "string" || !isAbsolute(path) || path.includes("\0") || Buffer.byteLength(path) > 100 ||
		typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key)) throw Error("Invalid provider");
	if (effectNamespace !== undefined && (typeof effectNamespace !== "string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(effectNamespace)))
		throw Error("Invalid effect namespace");
	const id = hash(effectNamespace === undefined ? ["tool-v1", path, key] : ["tool-v1", path, key, effectNamespace]);
	return { path, key: Buffer.from(key, "hex"), id, verify: verify === true, effectNamespace: effectNamespace as string | undefined };
}

// Inside the same immediate transaction as the grant debit. In this mode each granted resource
// names one immutable downstream effect, independent of room, actor, verb, revision or key rotation.
export function reserveEffect(db: Workspace, route: Route) {
	const { id, effectNamespace } = adapter();
	if (id !== route.adapter || !db.db.isTransaction) throw Error("Invalid reservation");
	if (!effectNamespace) return;
	const key = "reserved:" + hash([effectNamespace, route.resource]);
	if (db.saved(key) !== undefined) throw Error("Effect unavailable");
	db.save(key, hash(route));
}

// Each frame needs a fresh authenticated peer response. The provider must independently authorize the route,
// validate input and revision, deduplicate the digest durably and never act on an authorization inquiry.
export async function dispatch(route: Route, input: string, fence: (spend: boolean) => Promise<() => void>) {
	return exchange(route, { input, fence });
}

// A fresh authenticated connection and challenge, with no possible transition to execute.
export async function probe(route: Route, check: () => void): Promise<void> {
	await exchange(route, { nonce: randomUUID(), check });
}

type Exchange = { input: string; fence: (spend: boolean) => Promise<() => void> } | { nonce: string; check: () => void };
async function exchange(route: Route, request: Exchange) {
	const { path, key, id, verify } = adapter();
	if ("nonce" in request && !verify) throw Error("Verification not configured");
	if (id !== route.adapter) throw Error("Provider changed");
	const digest = hash(route);
	const socket = connect({ ...options, path, rejectUnauthorized: false, pskCallback: () => ({ identity: "spaces-tool-v1", psk: key }) });
	const failed = Error("Tool did not confirm");
	const timeout = Promise.withResolvers<never>();
	const end = performance.now() + 10000;
	const timer = setTimeout(() => {
		socket.destroy();
		timeout.reject(failed);
	}, 10000);
	// Handshake and reads observe destruction. A verifier may be waiting independently of the socket.
	void timeout.promise.catch(() => {});
	socket.on("error", () => socket.destroy());
	try {
		await new Promise<void>((ok, fail) => {
			socket.once("secureConnect", () => ok());
			socket.once("close", () => fail(failed));
		});
		if (socket.getCipher()?.name !== options.ciphers) throw failed;
		socket.setEncoding("utf8");
		const stream = socket[Symbol.asyncIterator]();
		async function reply(status: string, nonce?: string) {
			let raw = "";
			while (!raw.includes("\n")) {
				const part = await stream.next();
				if (part.done || (raw += part.value).length > 32000) throw failed;
			}
			if (raw.indexOf("\n") !== raw.length - 1) throw failed;
			const v = JSON.parse(raw);
			if (v?.version !== 1 || v.digest !== digest || v.status !== status || v.nonce !== nonce ||
				Object.keys(v).some(k => !["version", "digest", "status", ...(nonce ? ["nonce"] : status === "complete" ? ["output"] : [])].includes(k))) throw failed;
			return v.output;
		}
		if ("nonce" in request) {
			const { nonce, check } = request;
			const frame = JSON.stringify({ version: 1, phase: "verify", digest, nonce }) + "\n";
			const current = adapter();
			if (performance.now() >= end || socket.destroyed || socket.readableEnded || current.id !== id || !current.verify) throw failed;
			check();
			socket.write(frame);
			await reply("verified", nonce);
			if (performance.now() >= end) throw failed;
			return;
		}
		const { input, fence } = request;
		async function send(spend: boolean) {
			const frame = JSON.stringify({ version: 1, phase: spend ? "execute" : "authorize", digest, route, ...(spend ? { input } : {}) }) + "\n";
			const check = await Promise.race([fence(spend), timeout.promise]);
			if (performance.now() >= end || socket.destroyed || socket.readableEnded || adapter().id !== id) throw failed;
			// No async gap between committing the debit and handing bytes to the authenticated socket.
			check();
			socket.write(frame);
		}
		await send(false);
		await reply("ready");
		await send(true);
		// A valid confirmation can carry an unusable answer. Commit the receipt before validating output.
		return await reply("complete") as unknown;
	} finally {
		clearTimeout(timer);
		socket.destroy();
	}
}
