// A separately configured local verifier. Only the verifier can submit evidence, by its response
// on this private channel. The remote party receives a reference, never a credential or UI.
import { connect } from "node:net";
import { isAbsolute } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { Workspace, Command } from "./workspace.ts";
import { Challenge, Refusal } from "./wire.ts";
export type Binding = { issuer: string; subject: string };
const token = (v: unknown): v is string => typeof v === "string" && /^[a-zA-Z0-9._:-]{1,128}$/.test(v);
function exchange(path: string, body: object): Promise<any> {
	return new Promise((ok, fail) => {
		const socket = connect({ path });
		let raw = "";
		const timer = setTimeout(() => socket.destroy(), 1500);
		const deny = () => fail(Error("Verification unavailable"));
		socket.setEncoding("utf8");
		socket.once("connect", () => socket.write(JSON.stringify(body) + "\n"));
		socket.on("data", (part) => {
			raw += part;
			if (raw.length > 2048) socket.destroy();
		});
		socket.once("error", deny);
		socket.once("close", () => {
			clearTimeout(timer);
			deny();
		});
		socket.once("end", () => {
			try {
				if (raw.length > 2048) return deny();
				ok(JSON.parse(raw));
			} catch {
				deny();
			}
		});
	});
}
export function conditions(db: Workspace, path = process.env.SPACES_VERIFIER_SOCKET) {
	const pinned = db.saved<string>("verifier-socket");
	if (!pinned && path === undefined) return;
	if (!path || !isAbsolute(path) || (pinned && pinned !== path)) throw Error("Required verifier is not configured");
	if (!pinned) db.save("verifier-socket", path);
	const pending = new Map<string, { ref: string; until: number }>();
	return async (room: string, id: string, kind: string, c: Command) => {
		const binding = db.saved<Binding>("identity:" + id);
		if (kind === "member" && !binding) throw Error("Verified membership required");
		if (kind !== "invitation" && (typeof c.proof !== "string" || !/^([a-f0-9]{64})$/.test(c.proof)))
			throw Error("Holder proof required");
		const digest = createHash("sha256")
			.update(JSON.stringify([room, id, kind, c]))
			.digest("hex");
		const purpose = String(c.op ?? "join");
		if (!token(purpose)) throw Error("Invalid purpose");
		const now = db.clock();
		for (const [k, v] of pending) if (v.until <= now) pending.delete(k);
		let challenge = pending.get(digest);
		if (!challenge) {
			if (pending.size >= 1024) throw Error("Verification unavailable");
			challenge = { ref: randomUUID(), until: now + 120000 };
			pending.set(digest, challenge);
		}
		const { ref, until } = challenge;
		const verify = async (phase: string) => {
			const result = await exchange(path, { version: 2, room, id, kind, purpose, digest, ref, until, phase, binding });
			if (db.clock() >= until || result?.version !== 2 || result.ref !== ref || result.digest !== digest)
				throw Error("Verification refused");
			if (result.decision === "deny") throw new Refusal("Verification denied");
			if (phase === "request" && result.decision === "pending" && token(result.type))
				throw new Challenge(ref, result.type, until);
			if (result.decision !== "allow" || !token(result.issuer) || !token(result.subject) || !token(result.session))
				throw Error("Verification refused");
			if (binding && (binding.issuer !== result.issuer || binding.subject !== result.subject)) throw Error("Identity changed");
			return result;
		};
		let evidence;
		try {
			evidence = await verify("request");
		} catch (e) {
			if (!(e instanceof Challenge) && pending.get(digest) === challenge) pending.delete(digest);
			throw e;
		}
		if (pending.get(digest) !== challenge) throw Error("Challenge consumed");
		pending.delete(digest);
		const { issuer, subject, session } = evidence;
		return {
			binding: { issuer, subject },
			check: async (phase: string) => {
				const v = await verify(phase);
				if (v.issuer !== issuer || v.subject !== subject || v.session !== session) throw Error("Verification expired");
			},
		};
	};
}
