// A replica is evidence, not an authority. Even a stale copy cannot revive a ticket, caller or in-flight operation.
import type { Room } from "./protocol.ts";
export function archive(source: Room): Room {
	const r = structuredClone(source);
	r.model = "";r.contextLimit=0;
	delete r.feeds;
	r.members = r.members.map(({ id, name }) => ({ id, name, role:"member", rights:[],revoked: true, until: 0, credits: 0 }));
	for (const t of r.tasks) {
		delete t.request;
		delete t.disclosure;
		t.holder = "";
		t.expires = 0;
	}
	for (const page of r.spaces ?? []) {
		page.grants = [];
		delete page.approvals;
		page.drafts = [];
	}
	return r;
}
