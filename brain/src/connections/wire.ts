// A single request per connection. TLS PSK identities are random handles, not names or secrets.
import { connect, type TLSSocket, type TlsOptions } from "node:tls";
import { constants, createHash, createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { type Ticket, type Command } from "./protocol.ts";
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export type Link = Ticket & { host: string; port: number };
export const options: TlsOptions = {
	minVersion: "TLSv1.2",
	maxVersion: "TLSv1.2",
	ciphers: "DHE-PSK-AES256-GCM-SHA384",
	secureOptions: constants.SSL_OP_NO_TICKET,
};
export function pack({ room, id, key, host, port }: Link) {
	const link = { room, id, key, host, port };
	return "spaces-invite:" + Buffer.from(JSON.stringify(link)).toString("base64url");
}
export function endpoint(host: unknown, port: unknown) {
	if (
		typeof host !== "string" ||
		(!isIP(host) && !(host.length <= 253 && host.split(".").every((s) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s)))) ||
		typeof port !== "number" ||
		!Number.isInteger(port) ||
		port < 1 ||
		port > 65535
	)
		throw Error("Use a network name or IP and a port");
	return { host, port };
}
export function unpack(s: string): Link {
	if (!s.startsWith("spaces-invite:") || s.length > 1024) throw Error("Paste a Spaces invitation");
	const { room, id, key, host, port } = JSON.parse(Buffer.from(s.slice("spaces-invite:".length), "base64url").toString());
	endpoint(host, port);
	if (
		![id, room, key].every((x) => typeof x === "string") ||
		![id, room].every((x) => /^[a-f0-9-]{36}$/.test(x)) ||
		!/^[a-f0-9]{64}$/.test(key)
	)
		throw Error("Invalid invitation");
	return { room, id, key, host, port };
}
export function read(socket: TLSSocket, max: number, receive: (v: any) => void) {
	let line = "",
		done = false;
	socket.setEncoding("utf8");
	socket.on("data", (part) => {
		if (done) return;
		line += part;
		if (line.length > max) return socket.destroy();
		if (!line.includes("\n")) return;
		done = true;
		try {
			receive(JSON.parse(line));
		} catch {
			socket.destroy();
		}
	});
}
export function request<T>(l: Link, command: Command, signal?: AbortSignal, valid?: () => void): Promise<T> {
	return new Promise((ok, fail) => {
		const socket = connect(
			{
				...options,
				host: l.host,
				port: l.port,
				rejectUnauthorized: false,
				pskCallback: () => ({ identity: l.id, psk: Buffer.from(l.key, "hex") }),
			},
			() => {
				// PSK authenticates both peers instead of certificates. Never send data if a different suite was negotiated.
				if (signal?.aborted || socket.getCipher().name !== options.ciphers) return socket.destroy();
				try { valid?.(); } catch { return socket.destroy(); }
				socket.write(
					JSON.stringify({
						...command,
						...(command.seed === undefined ? { proof: command.proof ?? randomBytes(32).toString("hex") } : {}),
						room: l.room,
					}) + "\n",
				);
			},
		);
		const cancel = () => socket.destroy();
		if (signal?.aborted) cancel();
		else signal?.addEventListener('abort',cancel,{once:true});
		const deadline = setTimeout(
			() => socket.destroy(),
			(command.op === "capability" && command.action === "execute") || command.op === "borrow" || command.op === "infer" || command.op === "hostReview" || command.op === "reviewInput" || (command.op === "collection" && command.action === "project")
				? 65000
				: 7000,
		);
		socket.on("error", () => socket.destroy());
		socket.on("close", () => {
			signal?.removeEventListener('abort',cancel);
			clearTimeout(deadline);
			fail(Error("Workspace offline or access ended"));
		});
		read(socket, 2200000, (result) => {
			const x = result?.challenge;
			if (
				x &&
				typeof x.ref === "string" &&
				/^[a-f0-9-]{36}$/.test(x.ref) &&
				typeof x.type === "string" &&
				/^[a-zA-Z0-9._:-]{1,128}$/.test(x.type) &&
				Number.isSafeInteger(x.until)
			)
				fail(new Challenge(x.ref, x.type, x.until));
			else if (result?.denied === true) fail(new Refusal("Verification denied"));
			else if (result?.error) fail(Error(String(result.error).slice(0, 200)));
			else ok(result?.value);
			socket.destroy();
		});
	});
}

export class Refusal extends Error {}
export class Challenge extends Error {
	ref: string;
	type: string;
	until: number;
	constructor(ref: string, type: string, until: number) {
		super("Verification pending");
		this.ref = ref;
		this.type = type;
		this.until = until;
	}
}
// Persist before redemption. The authority installs this independent client-generated PSK
// in the same transaction that consumes the invite. A normal authenticated read is the receipt.
export function holder(invite: Link, seed: string) {
	if (typeof seed !== "string" || !/^[a-f0-9]{64}$/.test(seed)) throw Error("Invalid holder");
	const derive = (label: string) =>
		createHmac("sha256", Buffer.from(seed, "hex"))
			.update(JSON.stringify([label, invite.room, invite.id, invite.key]))
			.digest("hex");
	const hex = derive("member");
	const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
	return { ...invite, id, key: derive("session") };
}
