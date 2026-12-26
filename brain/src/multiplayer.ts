// Native, shown spaces only. The original, its inverse gestures and its public
// discussion commit together. Topics contain no data, only invalidations.
import { randomUUID } from "node:crypto";
import type { Context } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import type { Infer } from "./connections/protocol.ts";
import { checkKey, collaborative, commitCollaboration } from "./data.ts";
import { device } from "./device.ts";
import { authorOf, gesture, object, ownAgent, requireThat, sameAuthor, type Author, type Fields, type Journal } from "./gestures.ts";
import { as, caller, handle, invoke, type Json } from "./rpc.ts";
import { sharedWith, onSharing } from "./shown.ts";
import { publish } from "./topics.ts";

type Message = Author & {
	id: string; seq: number; text: string; at: number;
	ask: boolean; model?: string; answer?: string; status?: "unconfirmed" | "answered";
};
export type Multiplayer = Journal & {
	generation: string; writers: string[]; messages: Message[]; seq: number;
	model: string | null; turns: number; firstTurn: number;
};
type Here = Author & { view: string; state: Json; rev: number; seen: number };
const identifier = (id: unknown): id is string => typeof id === "string" && /^[\w-]{1,100}$/.test(id);

export function startMultiplayer(harness: Harness, context: Context, infer: Infer, ttl = 15000) {
	const sessions = new Map<string, Map<string, string>>();
	const present = new Map<string, Map<string, Here>>();
	const wake = (key: string) => publish("multiplayer/" + key, null);
	function expire() {
		for (const [key, people] of present) {
			const n = people.size;
			for (const [id, person] of people) if (person.seen + ttl <= Date.now()) people.delete(id);
			if (n !== people.size) wake(key);
			if (!people.size) present.delete(key);
		}
	}
	const timer = setInterval(expire, Math.min(3000, ttl));
	timer.unref();
	const changed = () => {
		for (const [key, grants] of sessions) {
			for (const by of grants.keys()) {
				if (sharedWith(by, key.split("/")[0])) continue;
				grants.delete(by);
				const people = present.get(key);
				if (people) for (const [id, person] of people) if ((person.via ?? person.by) === by) people.delete(id);
				wake(key);
			}
		}
	};
	const unsubscribe = onSharing(changed);

	// Access expires on revocation or restart. Durable generation and receipts
	// survive restart; inspect them with a fresh read before resolving a lost ack.
	function access(p: Fields) {
		const key = p.key;
		checkKey(key);
		const via = device() ?? "host";
		const author = authorOf(caller(), via);
		const visible = () => sharedWith(via, key.split("/")[0]);
		requireThat(visible(), "Space not shared");
		const grants = sessions.get(key) ?? new Map<string, string>();
		sessions.set(key, grants);
		const token = grants.get(via) ?? randomUUID();
		grants.set(via, token);
		const check = () => requireThat(visible() && sessions.get(key)?.get(via) === token, "Access changed; read again");
		function write(room?: Multiplayer): Multiplayer {
			check();
			requireThat(room && p.generation === room.generation && p.token === token, "Session changed; read again");
			requireThat(via === "host" || room.writers.includes(via), "Read-only");
			return room;
		}
		return { key, author, via, token, check, write };
	}

	handle("multiplayer.configure", async p => {
		const { key, check } = access(p);
		const { writers, model = null, turns = 0 } = p;
		await commitCollaboration(harness, key, context, draft => {
			check();
			requireThat((draft.room?.generation ?? null) === (p.generation ?? null), "Configuration changed; read again");
			if (p.disable === true) {
				delete draft.room;
				return;
			}
			requireThat(object(draft.value) && JSON.stringify(draft.value).length <= 1048576, "Choose an existing object key");
			requireThat(Array.isArray(writers) && writers.every(id => identifier(id) && id !== "host" && sharedWith(id, key.split("/")[0])),
				"Choose devices already shown this space");
			requireThat(model === null ? turns === 0 : typeof model === "string" && model.length && model.length <= 200 &&
				typeof turns === "number" && Number.isSafeInteger(turns) && turns > 0 && turns <= 100);
			const seq = draft.room?.seq ?? 0;
			draft.room = { generation: randomUUID(), writers: [...new Set(writers as string[])], rev: draft.room?.rev ?? 0,
				history: [], messages: draft.room?.messages ?? [], seq, model: model as string | null, turns: Number(turns), firstTurn: seq + 1 };
		});
		sessions.delete(key);
		present.delete(key);
		wake(key);
		return null;
	}, "Manage an existing object {key,writers:[shown device ids],model?,turns?}. Supply current generation to reset permissions, undo and model allowance, or disable:true to discard history and discussion.", { hostOnly: true });

	handle("multiplayer.read", async p => {
		const { key, author, via, token, check } = access(p);
		const { value, room } = await collaborative(harness, key, context);
		check();
		requireThat(room, "Multiplayer not enabled");
		const { generation, rev, history, seq, messages, model, turns, firstTurn } = room;
		const mine = history.filter(g => sameAuthor(author, g)).map(({ id, rev, undone }) => ({ id, rev, undone: !!undone }));
		const content = { ...author, token, generation, rev, mine, value, writable: via === "host" || room.writers.includes(via) };
		if (p.contentOnly === true) return structuredClone(content);
		// Only the source's own window, which sets the grants, is told who holds them.
		const grants = via === "host" && author.by === "host" ? { writers: room.writers } : {};
		expire();
		// Moving a pointer must not transfer the entire board and transcript.
		// Only a model completion can change the transcript without advancing seq.
		const version = JSON.stringify([author.by, token, generation, rev, seq, messages.filter(m => m.answer).length]);
		const presence = [...(present.get(key)?.values() ?? [])];
		if (p.known === version) return structuredClone({ version, presence });
		return structuredClone({ ...content, ...grants, version, seq, messages, model, turns, firstTurn, presence });
	}, "Read a shared object and public discussion {key}; contentOnly:true excludes discussion and presence.");

	// A chat number is local to the other computer. Bind it to the authenticated
	// pairing, never a request-supplied device. Older peers refuse this by name.
	handle("multiplayer.agent", p => {
		const via = device();
		requireThat(via && caller() === via && typeof p.chat === "number" && Number.isSafeInteger(p.chat) && p.chat > 0);
		const { edit, key } = p;
		requireThat(edit === undefined || object(edit));
		return as(`agent:${via}/${p.chat}`, () => invoke(edit === undefined ? "multiplayer.read" : "multiplayer.edit",
			{ ...edit, key, contentOnly: true }));
	}, "A paired computer’s agent reads content or submits one gesture {key,chat,edit?} with that device’s rights.");

	handle("multiplayer.agentGestures", async p => {
		const { key, author, write } = access(p);
		requireThat(author.via === undefined, "Only a window can choose its agent’s gestures");
		const room = write((await collaborative(harness, key, context)).room);
		return room.history.filter(g => ownAgent(author, g)).map(({ by, id, rev, undone, inverse }) =>
			({ by, id, rev, undone: !!undone, paths: inverse.map(change => [...change.path]) }));
	}, "List this window’s agent receipts separately {key,token,generation}. No chat content.");

	handle("multiplayer.edit", async p => {
		const { key, author, via, check, write } = access(p);
		const id = p.id;
		requireThat(identifier(id));
		let rev = 0;
		await commitCollaboration(harness, key, context, draft => {
			const room = write(draft.room);
			requireThat(object(draft.value));
			rev = gesture(draft.value, room, author.by, id, p, via);
		});
		check();
		return { rev };
	}, "One gesture {key,token,generation,id,base,changes:[{path,set|drop|splice}]} or undo:ownId. A window may choose undo:{by,id,rev} from multiplayer.agentGestures.");

	handle("multiplayer.presence", async p => {
		const { key, author, via, write } = access(p);
		const { view, state } = p;
		requireThat(identifier(view) && state !== undefined && JSON.stringify(state).length <= 1024);
		const room = write((await collaborative(harness, key, context)).room);
		const people = present.get(key) ?? new Map<string, Here>();
		const id = JSON.stringify([via, author.by, view]);
		const before = people.get(id);
		if (state === null) {
			if (people.delete(id)) wake(key);
		} else {
			requireThat(before || people.size < 100, "Too many open views");
			requireThat(typeof p.rev === "number" && Number.isSafeInteger(p.rev) && p.rev >= 0 && p.rev <= room.rev);
			people.set(id, { ...author, view, state, rev: p.rev, seen: Date.now() });
			present.set(key, people);
			if (before?.rev !== p.rev || JSON.stringify(before.state) !== JSON.stringify(state)) wake(key);
		}
		return null;
	}, "Writer heartbeat {key,token,generation,view,state,rev}. State null leaves; otherwise expires after 15 seconds.");

	handle("multiplayer.message", async p => {
		const { key, author, write, check } = access(p);
		const { id, text, base } = p;
		const ask = p.ask === true;
		requireThat(identifier(id) && typeof text === "string" && text.trim() && text.isWellFormed() && text.length <= 4000);
		let seq = 0;
		let input = "";
		let model = "";
		await commitCollaboration(harness, key, context, draft => {
			const room = write(draft.room);
			const seen = room.messages.find(m => m.id === id && sameAuthor(author, m));
			if (seen) {
				requireThat(seen.text === text && seen.ask === ask, "Message id already used");
				seq = seen.seq;
				return;
			}
			requireThat(typeof base === "number" && Number.isSafeInteger(base) && base <= room.seq &&
				base >= room.seq - room.messages.length, "Message base expired; read again");
			seq = ++room.seq;
			const message: Message = { ...author, id, text, ask, seq, at: Date.now() };
			if (ask) {
				requireThat(room.model && room.turns > 0 && room.model === p.model, "Shared assistant unavailable or model changed");
				// A crash or uncertain provider outcome consumes the reservation.
				model = message.model = room.model;
				room.turns--;
				message.status = "unconfirmed";
				const previous = room.messages.filter(m => m.seq >= room.firstTurn && m.seq <= base && m.ask && m.answer)
					.slice(-4).map(m => ({ question: m.text, answer: m.answer }));
				input = JSON.stringify({ previous, question: text });
			}
			room.messages.push(message);
			if (room.messages.length > 100) room.messages.shift();
		});
		check();
		if (input) {
			const pending = (room?: Multiplayer) => {
				const m = write(room).messages.find(m => m.seq === seq);
				requireThat(m && m.status === "unconfirmed", "Question no longer pending");
				return m;
			};
			const authorize = async () => { pending((await collaborative(harness, key, context)).room); };
			let answer = "";
			try { answer = await infer(model, input, authorize); }
			catch { /* Never publish provider errors or resubmit uncertain work. */ }
			if (answer && answer.length <= 8000 && answer.isWellFormed()) {
				await commitCollaboration(harness, key, context, draft => {
					const m = pending(draft.room);
					m.answer = answer;
					m.status = "answered";
				});
			}
		}
		check();
		return { seq };
	}, "Public message {key,token,generation,base:seq,id,text}. Only ask:true with model sends a question and up to four previous explicitly shared exchanges to that model.");
	return () => { unsubscribe(); clearInterval(timer); sessions.clear(); present.clear(); };
}
