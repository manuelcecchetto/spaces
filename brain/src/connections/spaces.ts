import { mutate, program, records } from "./portable.ts";
import { identity } from "./workspace.ts";
import { type Command, type Room, type Member, type SharedSpace, document, words } from "./protocol.ts";
function permitted(s: SharedSpace, id: string, right: string, now: number) {
	const g = s.grants.find((g) => g.member === id && g.right === right);
	if (!g || g.until <= now || g.remaining < 1) throw Error(`No ${right} permission for this space`);
	g.remaining--;
	return g.until;
}
export function editSpace(r: Room, m: Member, c: Command, now: number, capMinutes?: number) {
	const pages = (r.spaces ??= []);
	const by = m.id,
		at = now;
	if (c.op === "newSpace") {
		if (m.role !== "owner") throw Error("Owner only");
		const page: SharedSpace = {
			id: identity(),
			version: 0,
			document: document({ title: c.title, sections: [] }),
			drafts: [],
			grants: [],
			history: [],
		};
		if (c.program) {
			page.program = program(c.program);
			page.data = records(page.program.owner, c.data);
		}
		pages.push(page);
		r.audit.push({ by, at, kind: "created space", text: page.document.title });
		return;
	}
	const s = pages.find((s) => s.id === c.space);
	if (!s) throw Error("Unknown shared space");
	const log = (kind: string, text: string) => r.audit.push({ by, at, kind, text: `${s.document.title} · ${text}` });
	if (c.op === "mutate") {
		if ((c.atRevision !== undefined && c.atRevision !== r.revision) || !s.program || !s.data || s.version !== c.base) throw Error("View changed. Refresh first.");
		permitted(s, by, "write", now);
		s.data = mutate(s.program.owner, s.data, c.data);
		log("changed records", `revision ${s.data.revision}`);
		return;
	}
	if (c.op === "publicationRule") {
		if (m.role !== "owner") throw Error("Owner only");
		if (typeof c.exact !== "boolean") throw Error("Choose whether to require a specific draft");
		s.exact = c.exact;
		// Removing a restriction later must never restore a permission it superseded.
		if (s.exact) s.grants = s.grants.filter(g => g.right !== "publish");
		log("publication rule", `${s.id} · exact draft ${s.exact}`);
		return;
	}
	if (c.op === "spaceGrant") {
		if (m.role !== "owner") throw Error("Owner only");
		const target = r.members.find((u) => u.id === c.member && !u.revoked && (!u.until || u.until > now));
		const { right, days, credits } = c;
		if (
			!target ||
			!(right === "propose" || right === "publish" || right === "publishDraft" || (right === "write" && s.program)) ||
			typeof days !== "number" ||
			!Number.isInteger(days) ||
			days < 1 ||
			days > 365 ||
			typeof credits !== "number" ||
			!Number.isInteger(credits) ||
			credits < 0 ||
			credits > 1000
		)
			throw Error("Choose a member, right, duration and limit");
		const publishing = right === "publishDraft" || right === "publish";
		if (right === "publish" && credits && (s.exact || c.draft !== undefined)) throw Error("Choose a specific draft");
		const draft = right === "publishDraft" ? s.drafts.find(d => d.id === c.draft) : undefined;
		if (right === "publishDraft" && credits && (credits !== 1 || !draft || (draft.until !== undefined && draft.until <= now) || draft.base !== s.version || c.base !== s.version))
			throw Error("Choose one current draft");
		// Renewing an expired permission must not make an old proposal publishable again.
		if (right === "propose" && (!credits || !s.grants.some((g) => g.member === target.id && g.right === right && g.until > now)))
			s.drafts = s.drafts.filter((d) => d.by !== target.id);
		// Both kinds occupy a single slot. A narrower grant replaces, never supplements, a blanket one.
		s.grants = s.grants.filter(g => g.member !== target.id || g.right !== (publishing ? "publish" : right));
		if (s.approvals) s.approvals = s.approvals.filter(a => (!publishing || a.member !== target.id) && s.drafts.some(d => a.draft === d.id));
		const until = Math.min(target.until || Infinity, draft?.until ?? Infinity, now + (capMinutes ?? days * 1440) * 60000);
		if (credits && draft) (s.approvals ??= []).push({ member: target.id, draft: draft.id, until });
		else if (credits) s.grants.push({ ...(right === "write" ? { id: identity() } : {}), member: target.id, right, until, remaining: credits });
		log("space permission", `${s.id} · ${target.id} · ${right} · ${credits} remaining${draft ? ` · ${draft.id} @ ${draft.base} until ${until}` : ""}`);
		return;
	}
	if (c.op === "propose" || c.op === "recompose") {
		if (c.base !== s.version) throw Error("Space changed. Read the current version and reconcile the edits.");
		const until = permitted(s, by, "propose", now);
		// A selection is a new proposal, never a mutation of the reviewed draft.
		// Modules can depend on one another. Only select a whole known program.
		const source = c.op === "recompose" ? s.drafts.find(d => d.id === c.draft) : undefined;
		if (c.op === "recompose" && (!source || source.base !== s.version || (source.until ?? 0) <= now ||
			typeof c.takeProgram !== "boolean" || c.program !== undefined))
			throw Error("Choose a current draft and one complete view");
		const next = source ? (c.takeProgram ? source.program : s.program)
			: c.program === undefined ? s.program : program(c.program);
		if (next?.owner !== s.program?.owner) throw Error("Cannot change source owner");
		const draft = { ...(source ? { derivedFrom: source.id } : {}), until, program: next, id: identity(), by, at, base: s.version, document: document(c.document) };
		if (s.drafts.length >= 24) throw Error("Discard old drafts first");
		s.drafts.push(draft);
		log("proposed", draft.id);
		return;
	}
	const d = s.drafts.find((d) => d.id === c.draft);
	if (!d) throw Error("Unknown draft");
	if (c.op === "discard") {
		if (d.by !== by && m.role !== "owner") throw Error("Not your draft");
		if (s.approvals) s.approvals = s.approvals.filter(a => a.draft !== d.id);
		log("discarded", d.id);
	} else if (c.op === "publish") {
		if (d.base !== s.version || c.base !== s.version)
			throw Error("Space changed. Read the current version and reconcile the edits.");
		const author = r.members.find((u) => u.id === d.by && !u.revoked && (!u.until || u.until > now));
		if (!author || (d.until !== undefined && d.until <= now) || !s.grants.some((g) => g.member === author.id && g.right === "propose" && g.until > now))
			throw Error("Proposal authorization ended");
		if (!s.approvals?.some(a => a.member === by && a.draft === d.id && a.until > now)) {
			if (s.exact || d.derivedFrom) throw Error("No publish permission for this draft");
			permitted(s, by, "publish", now);
		}
		delete s.approvals; // No other draft can target the new version.
		s.history.unshift({ ...d, program: s.program, document: s.document, publisher: by });
		s.history.length = Math.min(s.history.length, 12);
		s.program = d.program;
		s.document = d.document;
		s.version++;
		log("published", `v${s.version} · proposed by ${author.name} · ${d.id}`);
	} else throw Error("Unsupported edit");
	s.drafts = s.drafts.filter((draft) => draft.id !== d.id);
}
