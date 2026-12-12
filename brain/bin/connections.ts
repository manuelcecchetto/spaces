// A thin client. Save the original holder before redemption; retry with the invitation on stdin.
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Session } from "../src/connections/session.ts";
import { request, pack, unpack, Challenge } from "../src/connections/wire.ts";
const [, , file, op, name] = process.argv;
if (!file || !op) throw Error("Usage: connections.ts <private connection file> join <name> | read | command");
if (op === "join") {
	if (existsSync(file)) throw Error("Connection file already exists");
	const pending = file + ".pending";
	class Terminal extends Session {
		save() {
			writeFileSync(pending + ".new", JSON.stringify(this.state), { mode: 0o600, flag: "wx" });
			renameSync(pending + ".new", pending);
		}
	}
	const client = new Terminal(
		existsSync(pending) ? JSON.parse(readFileSync(pending, "utf8")) : { links: [] },
		async () => {
			throw Error("No provider");
		},
		() => {},
	);
	const invite = readFileSync(0, "utf8").trim();
	const known = client.state.links.find((l) => l.room === unpack(invite).room);
	if (client.state.links.length && !known) throw Error("Different pending invitation");
	const result = known
		? { status: "complete" }
		: ((await client.act({ op: "attempt", action: { op, name, invite } })) as { status: string });
	if (result.status !== "complete") console.log(JSON.stringify(result));
	else {
		writeFileSync(file, pack(client.state.links[0]), { mode: 0o600, flag: "wx" });
		unlinkSync(pending);
	}
} else {
	const link = unpack(readFileSync(file, "utf8"));
	const attempt = file + ".read";
	const command =
		op === "read"
			? { op, proof: existsSync(attempt) ? readFileSync(attempt, "utf8") : randomBytes(32).toString("hex") }
			: JSON.parse(readFileSync(0, "utf8"));
	if (op === "read" && !existsSync(attempt)) writeFileSync(attempt, command.proof, { mode: 0o600, flag: "wx" });
	try {
		console.log(JSON.stringify(await request(link, command), null, 2));
		if (op === "read") unlinkSync(attempt);
	} catch (e) {
		if (!(e instanceof Challenge)) throw e;
		console.log(JSON.stringify({ status: "pending", ref: e.ref, type: e.type, until: e.until }));
	}
}
