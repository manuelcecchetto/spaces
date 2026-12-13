import type { Client } from "./client.ts";
import { successionMember } from './succession.ts';
import { mutation } from './outbox.ts';
import { derived } from './derivation.ts';
import { attest, evidence } from "./boundary.ts";
import { provide } from "./borrow.ts";
import { scoped } from "./actions.ts";
import { conditions } from "./conditions.ts";
import { sourceKey, serveSource } from "./sources.ts";
import { admission } from "./admission.ts";
import { collectionOps } from "./protocol.ts";
import { createServer, type TLSSocket } from "node:tls";
import { isIP } from "node:net";
import type { Workspace, Infer } from "./workspace.ts";
import { options, read, holder, Challenge, Refusal } from "./wire.ts";
export * from "./wire.ts";
export async function listen(db: Workspace, host: string, port: number, infer: Infer, closed?: AbortSignal, client?:Client) {
	if (!isIP(host) || host === "0.0.0.0" || host === "::") throw Error("Choose one local IP address");
	const admit = admission(db);
	const verify = conditions(db);
	const ids = new WeakMap<TLSSocket, string>();
	const sources = new WeakSet<TLSSocket>();
	const server = createServer(
		{
			...options,
			dhparam: "auto",
			handshakeTimeout: 5000,
			pskCallback(socket, id) {
				const row = db.key(id);
				if (!row) {
					const key = client?.sources && sourceKey(db, id);
					if (!key || admit || verify) return null;
					ids.set(socket, id);
					sources.add(socket);
					return Buffer.from(key, "hex");
				}
				ids.set(socket, id);
				return Buffer.from(String(row.key), "hex");
			},
		},
		(socket) => {
			const id = ids.get(socket);
			if (!id) return socket.destroy();
			socket.on("error", () => socket.destroy());
			socket.setTimeout(5000, () => socket.destroy());
			read(socket, 420000, async (c) => {
				socket.setTimeout(65000);
				try {
					if (sources.has(socket)) {
						try {
							const active = () => server.listening && !socket.destroyed && !closed?.aborted;
							const value = await serveSource(db, client!.sources!.projection, id, c, active);
							if (active()) socket.end(JSON.stringify({ value }) + "\n");
						} catch { socket.end('{"error":"Source unavailable"}\n'); }
						return;
					}
					const k = db.key(id);
					if (!k || k.room !== c.room) throw Error("Access ended");
					const room = String(k.room);
					const kind = k.invite ? 'invitation' : k.role === 'feed' ? 'feed' : 'member';
					const admitted = async () => {
						if (admit && !(await admit({room,id,kind}))) throw Error('Access ended');
					};
					if (admit) {
						await admitted();
						if (socket.destroyed || db.key(id)?.key !== k.key) throw Error('Access ended');
					}
					if (k.invite && (Number(k.invite) <= db.clock() || (verify && !c.seed)))
						throw Error("Invitation expired or unsupported");
					const prepared =
						k.invite && c.seed !== undefined ? holder({ room, id, key: String(k.key), host: "", port: 0 }, c.seed) : undefined;
					const proof = await verify?.(room,id,kind,c);
					if (verify && admit) await admitted();
					const live = (detached = false) => {
						if (!server.listening || (!detached && socket.destroyed) || db.key(id)?.key !== k.key) throw Error("Access ended");
					};
					live();
					const detachedReview = c.op === "hostReview" || c.op === "reviewInput";
					const recheck = async (phase: string) => {
						await proof?.check(phase);
						if (admit) await admitted();
						live(phase === "disclose" && detachedReview);
					};
					const run: Infer = async (model, input, check) => {
						const result = await infer(model, input, async () => {
							await recheck("dispatch");
							await check();
						});
						await recheck("disclose");
						return result;
					};
					if (k.invite && c.op !== undefined && c.op !== "join") throw Error("Join first");
					if (c.op === "reviewInput" && !c.disclosure) throw Error("Choose a disclosure");
					if (!k.invite && c.op === "reserve") throw Error("Unsupported request");
					if (
						(detachedReview || c.op === "infer" || (c.op === "collection" && c.action === "project")) &&
						c.operation === undefined
					)
						throw Error("Operation id required");
					if (!k.invite && k.role !== 'feed' && (c.op === 'succession' || c.op === 'mutation' || c.op === 'derived')) {
						const handle = c.op === 'succession' ? successionMember : c.op === 'mutation' ? mutation : derived;
						const value = await handle(db,room,id,c,recheck);
						live();
						socket.end(JSON.stringify({ value }) + "\n");
						return;
					}
					if ((c.op === "attest" || c.op === "evidence") && !k.invite && k.role !== "feed") {
						await recheck("disclose");
						live();
						const value = c.op === "attest" ? attest(db,room,id,c) : evidence(db,room,id,c);
						socket.end(JSON.stringify({ value }) + "\n");
						return;
					}
					if (c.op === "borrow" && !k.invite && k.role !== "feed") {
						const control = new AbortController();
						socket.once("close", () => control.abort());
						const signal = AbortSignal.any([control.signal, AbortSignal.timeout(45000), ...(closed ? [closed] : [])]);
						const value = await provide(db,room,id,c,infer.choose,recheck,signal);
						live();
						socket.end(JSON.stringify({ value }) + "\n");
						return;
					}
					if (c.op === "setup" && !k.invite && k.role !== "feed") {
						// Only the accepted run outlives this request. Keep its original listener,
						// PSK holder, admission service and verification session at each handoff.
						const verifyRun = async (phase: string) => {
							live(true);
							await proof?.check(phase);
							if (admit) await admitted();
							live(true);
						};
						// Even a replayed request returns current progress. Check permission for
						// that disclosure before committing and replying, without an intervening await.
						await verifyRun("disclose");
						live();
						const value = db.setups.command(db, room, id, c, { infer, verify:verifyRun });
						socket.end(JSON.stringify({ value }) + "\n");
						return;
					}
					if (c.op === "editRequest" && !k.invite && k.role !== "feed") {
						if (c.action !== "list" && c.action !== "ask") throw Error("Owner only");
						const value = db.editRequest(room, id, c);
						socket.end(JSON.stringify({ value }) + "\n");
						return;
					}
					const value =
						k.role === "feed"
							? await db.ingest(room, id, c, () => recheck("commit"))
							: k.invite
								? db.join(room, id, c.name, prepared, proof?.binding)
								: c.op === "record" || c.op === "capability"
									? await scoped(db, room, id, c, recheck,client,live)
									: c.op === "receipt"
										? db.receipt(room, id, c.operation)
										: c.op === "collection" && typeof c.action === "string" && collectionOps.includes(c.action)
										? c.action === "project"
											? await db.project(room, id, c, run)
											: db.access(room, id, { ...c, op: c.action })
										: c.op === "infer" || detachedReview
											? await db.infer(room, id, { ...c, hostReview: detachedReview }, run)
											: db.apply(room, id, c);

					socket.end(JSON.stringify({ value }) + "\n");
				} catch (e) {
					if (e instanceof Refusal) {
						socket.end(JSON.stringify({ denied: true }) + "\n");
						return;
					}
					if (e instanceof Challenge) {
						socket.end(JSON.stringify({ challenge: { ref: e.ref, type: e.type, until: e.until } }) + "\n");
						return;
					}
					socket.end(
						JSON.stringify({
							error:
								c?.op === "setup" ? "Setup unavailable or changed" :
								c?.op === "capability" && c.action === "execute" ? "Action unavailable; check the receipt" :
								c?.op === "borrow" || c?.action === "project" || c?.op === "infer" || c?.op === "hostReview" || c?.op === "reviewInput"
									? "Shared model unavailable or not authorized"
									: String(e instanceof Error ? e.message : "Request refused"),
						}) + "\n",
					);
				}
			});
		},
	);
	server.maxConnections = 64;
	await new Promise<void>((ok, fail) => {
		server.once("error", fail);
		server.listen(port, host, () => {
			server.off("error", fail);
			ok();
		});
	});
	return server;
}
