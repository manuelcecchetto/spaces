// A trusted operator may require a live session in an external identity system as well as PSK.
// One local exchange per incoming request. Never pass remote payloads, names, credentials or scopes.
import { connect } from "node:net";
import { isAbsolute } from "node:path";
import type { Workspace } from "./workspace.ts";
export type Admission = (identity: { room: string; id: string; kind: "invitation" | "member" | "feed" }) => Promise<boolean>;
export function admission(db: Workspace, path = process.env.SPACES_ADMISSION_SOCKET): Admission | undefined {
	const pinned = db.saved<string>("admission-socket");
	if (path === undefined && !pinned) return;
	if (path === undefined || !isAbsolute(path) || (pinned && path !== pinned))
		throw Error("Required identity service is not configured");
	if (!pinned) db.save("admission-socket", path);
	return (identity) =>
		new Promise((resolve) => {
			const socket = connect({ path });
			const end = (allowed = false) => {
				clearTimeout(timer);
				socket.destroy();
				resolve(allowed);
			};
			const timer = setTimeout(() => end(), 1500);
			let reply = "";
			socket.on("connect", () => socket.write(JSON.stringify({ version: 1, ...identity }) + "\n"));
			socket.on("error", () => end());
			socket.on("close", () => end());
			socket.on("data", (chunk) => {
				reply += chunk.toString("hex");
				if (reply.length > 12) end();
			});
			socket.on("end", () => end(reply === Buffer.from("allow\n").toString("hex")));
		});
}
