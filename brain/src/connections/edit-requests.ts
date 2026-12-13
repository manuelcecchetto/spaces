// The private inbox indexes the latest receipt per member and space. Never put reasons
// in Room: it is replicated, exported and visible to every ordinary member.
import { type Command, type Snapshot, type SharedSpace, operationID, words } from "./protocol.ts";
import { type Workspace, identity } from "./workspace.ts";
import { editSpace } from "./spaces.ts";

type Ask = {
	id: string; member: string; space: string; base: number; operation: string;
	right: "write" | "propose"; reason: string; minutes: number; at: number;
	status: "pending" | "approved" | "cancelled"; allowed?: number; until?: number;
};

const inboxKey = (room: string, space: string) => "edit-inbox:" + room + ":" + space;

function current(page: SharedSpace, a: Ask, now: number) {
	return page.grants.find(g => g.member === a.member && g.right === a.right && g.remaining && g.until > now);
}

function valid({ room, now }: Snapshot, page: SharedSpace, a: Ask) {
	return page.version === a.base && a.at + 86400000 > now && !current(page, a, now) &&
		room.members.some(m => m.id === a.member && !m.limited && !m.revoked && (!m.until || m.until > now));
}

export function pendingEdits(db: Workspace, snapshot: Snapshot) {
	const pending: Record<string, number> = {};
	for (const page of snapshot.room.spaces ?? []) {
		const rows = db.saved<Ask[]>(inboxKey(snapshot.room.id, page.id));
		const count = rows?.filter(a => a.status === "pending" && valid(snapshot, page, a)).length;
		if (count) pending[page.id] = count;
	}
	return pending;
}

function duration(value: unknown, limit = 60) {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > limit)
		throw Error("Choose a shorter duration");
	return value;
}

export function editRequests(db: Workspace, snapshot: Snapshot, c: Command, commit: () => void) {
	const { room, me, now } = snapshot;
	const actor = room.members.find(m => m.id === me)!;
	const page = room.spaces?.find(p => p.id === c.space);
	if (actor.limited || !page) throw Error("Space unavailable");
	const owner = actor.role === "owner";
	const key = inboxKey(room.id, page.id);
	const inbox = db.saved<Ask[]>(key) ?? [];
	const save = (a: Ask) => {
		db.save(db.receiptKey(room.id, a.member, a.operation), { status: a.status, edit: a });
		db.save(key, [a, ...inbox.filter(x => x.member !== a.member)]);
	};
	if (c.action === "list") {
		return inbox.filter(a => owner || a.member === me).map(a => ({
			...a, stale: a.status === "pending" && !valid(snapshot, page, a), revision: room.revision,
		}));
	}
	if (!owner && c.action === "ask") {
		const { right, base } = c;
		if (base !== page.version || !(right === "propose" || (right === "write" && page.program)))
			throw Error("Check the space and requested right");
		const operation = operationID(c.operation);
		const reason = words(c.reason, 240);
		if (/[\r\n\t\u2028\u2029]/.test(reason)) throw Error("Use one line for the reason");
		const minutes = duration(c.minutes);
		const prior = db.saved<{edit?: Ask}>(db.receiptKey(room.id, me, operation));
		if (prior) {
			const a = prior.edit;
			if (!a || a.space !== page.id || a.base !== base || a.right !== right || a.reason !== reason || a.minutes !== minutes)
				throw Error("Operation changed");
			return a;
		}
		const a: Ask = { id: identity(), member: me, space: page.id, base, operation, reason, right, minutes, at: now, status: "pending" };
		if (current(page, a, now) || inbox.some(x => x.member === me && x.status === "pending" && valid(snapshot, page, x)))
			throw Error("Already allowed or awaiting review");
		save(a);
		return a;
	}
	if (!owner || (c.action !== "approve" && c.action !== "decline")) throw Error("Owner only");
	const a = inbox.find(x => x.id === c.id);
	if (!a || a.status !== "pending" || c.revision !== room.revision) throw Error("Refresh requests first");
	if (c.action === "approve") {
		if (!valid(snapshot, page, a)) throw Error("Request no longer current");
		a.allowed = duration(c.minutes, a.minutes);
		editSpace(room, actor, { op: "spaceGrant", space: a.space, member: a.member, right: a.right,
			days: 1, credits: 10 }, now, a.allowed);
		a.until = current(page, a, now)!.until;
		a.status = "approved";
		commit();
	} else a.status = "cancelled";
	save(a);
	return a;
}
