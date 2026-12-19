// The recall index's own thread (`recall.ts`): it reads the engine's store read-only and keeps `recall.sqlite`, a
// full-text index (SQLite FTS5) of every entry's words, so neither the backfill nor a search ever holds up the brain.
//
// What is indexed, one row per piece: what the person said ("said", also a run's prompt), the agent's text ("text") and
// thinking ("thinking"), each tool call with its arguments ("tool"), each tool's output ("output") and the summaries of
// compactions ("summary"). System prompts are not: they are the same sections over and over. Which of them a search
// reads is the caller's choice (`kinds`). A piece past `PIECE` characters keeps its head and tail.
//
// The engine commits an entry only once it is whole (a reply in progress lives in a live document), so reading what
// is new by entry id never meets half a message. The brain asks it to catch up at start, when a run ends and before a
// search, so one batch is written per turn and a search still sees everything.
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";

import { cites } from "./web-url.ts";

export type Kind = "said" | "text" | "thinking" | "tool" | "output" | "summary";
export const KINDS: readonly Kind[] = ["said", "text", "thinking", "tool", "output", "summary"];

/** The most of one piece that is indexed: its head and tail, a log's middle is left out. */
const PIECE = 64_000;
/** Entries read per transaction while catching up, so a search waits at most one batch. */
const BATCH = 500;
/** The best pieces a search reads, over every conversation, before keeping to the ones asked for. */
const MATCHES = 5_000;
/** Batches a search reads before answering; more is the index's first build, which it does not wait for. */
const CATCH_UP = 4;

type Piece = { kind: Kind; tool: string | null; text: string };
type Record_ = { kind?: string; data?: { text?: unknown }; model?: { role?: string; content?: unknown; toolName?: unknown; timestamp?: unknown }[] };

/** The words of one stored entry, by kind. Exported for the tests. */
export function piecesOf(record: Record_): Piece[] {
	const message = record.model?.[0];
	const parts = Array.isArray(message?.content) ? (message.content as { type?: string; text?: string; thinking?: string; name?: string; arguments?: unknown }[]) : [];
	const texts = (kind: Kind, tool: string | null = null): Piece[] => {
		const text = (typeof message?.content === "string" ? [message.content] : parts.filter((part) => part.type === "text").map((part) => part.text ?? "")).join("\n");
		return text.trim() === "" ? [] : [{ kind, tool, text }];
	};
	switch (record.kind) {
		case "app.said":
			return typeof record.data?.text === "string" && record.data.text.trim() !== "" ? [{ kind: "said", tool: null, text: record.data.text }] : [];
		case "pi.user":
			return texts("said");
		case "pi.compaction":
			return texts("summary");
		case "pi.tool-result":
			return texts("output", typeof message?.toolName === "string" ? message.toolName : null);
		case "pi.assistant":
			return parts.flatMap((part): Piece[] => {
				if (part.type === "text" && part.text?.trim()) return [{ kind: "text", tool: null, text: part.text }];
				if (part.type === "thinking" && part.thinking?.trim()) return [{ kind: "thinking", tool: null, text: part.thinking }];
				if (part.type === "toolCall" && typeof part.name === "string") return [{ kind: "tool", tool: part.name, text: `${part.name} ${JSON.stringify(part.arguments ?? {})}` }];
				return [];
			});
		default:
			return [];
	}
}

/** A piece cut to `PIECE` characters, keeping its start and its end. */
const trimmed = (text: string): string => (text.length <= PIECE ? text : `${text.slice(0, PIECE / 2)}\n…\n${text.slice(-PIECE / 2)}`);

/**
 * A person's query as FTS5 reads it: "quoted words" stay a phrase, every other word must appear and matches as a
 * prefix ("deploy" finds "deploying"). Punctuation splits words as the index does, so `pages.ts` is the phrase
 * "pages ts". Nothing typed is read as FTS5's own syntax. Exported for the tests.
 */
export function ftsQuery(query: string): string | null {
	const terms: string[] = [];
	for (const match of query.matchAll(/"([^"]*)"|(\S+)/g)) {
		const words = (match[1] ?? match[2] ?? "").split(/[^\p{L}\p{N}_]+/u).filter((word) => word !== "");
		if (words.length === 0) continue;
		const phrase = `"${words.join(" ")}"`;
		terms.push(match[1] === undefined ? `${phrase}*` : phrase);
	}
	return terms.length === 0 ? null : terms.join(" AND ");
}

/** Up to 240 characters of a piece around the first word of the query in it, on one line. Exported for the tests. */
export function passage(text: string, query: string): string {
	const flat = text.replace(/\s+/g, " ").trim();
	const lower = flat.toLowerCase();
	const words = query.toLowerCase().split(/[^\p{L}\p{N}_]+/u).filter((word) => word !== "");
	const found = words.map((word) => lower.indexOf(word)).filter((index) => index >= 0);
	const at = found.length === 0 ? 0 : Math.min(...found);
	const start = Math.max(0, at - 80);
	const end = Math.min(flat.length, start + 240);
	return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

export type SearchParams = {
	page?: string;
	query: string;
	/** The conversations it may answer from, by id. */
	chats: number[];
	kinds?: Kind[];
	/** Pieces written at or after / before this time, ms. */
	since?: number;
	until?: number;
	/** How many conversations, and passages each. */
	limit: number;
	passages: number;
	/** "best" by rank, else whatever order `chats` came in (the caller's newest first). */
	order: "best" | "newest";
};
export type Hit = { chat: number; hits: number; rank: number; passages: { entry: number; kind: Kind; tool: string | null; at: number | null; text: string }[] };

function open(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
		CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value INTEGER NOT NULL) STRICT;
		CREATE VIRTUAL TABLE IF NOT EXISTS pieces USING fts5(text, chat UNINDEXED, entry UNINDEXED, kind UNINDEXED, tool UNINDEXED, at UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');`);
	return db;
}

/** The index over a store: catches up, forgets a conversation and searches. Used by the thread below and the tests. */
export function recallIndex(store: string, index: string) {
	const db = open(index);
	let source: DatabaseSync | undefined;
	const read = () => (source ??= new DatabaseSync(store, { readOnly: true }));
	const mark = () => (db.prepare("SELECT value FROM state WHERE key = 'entry'").get()?.value as number | undefined) ?? 0;
	const insert = db.prepare("INSERT INTO pieces (text, chat, entry, kind, tool, at) VALUES (?, ?, ?, ?, ?, ?)");
	const setMark = db.prepare("INSERT INTO state (key, value) VALUES ('entry', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");

	/** Indexes one batch of entries past the mark; answers how many it read (0: up to date). */
	const step = (): number => {
		const rows = read().prepare("SELECT id, conversation_id AS chat, record FROM entries WHERE id > ? ORDER BY id LIMIT ?").all(mark(), BATCH) as { id: number; chat: number; record: string }[];
		if (rows.length === 0) return 0;
		db.exec("BEGIN");
		try {
			for (const row of rows) {
				let record: Record_;
				try {
					record = JSON.parse(row.record) as Record_;
				} catch {
					continue;
				}
				const at = typeof record.model?.[0]?.timestamp === "number" ? (record.model[0].timestamp as number) : null;
				for (const piece of piecesOf(record)) insert.run(trimmed(piece.text), row.chat, row.id, piece.kind, piece.tool, at);
			}
			setMark.run(rows.at(-1)!.id);
			db.exec("COMMIT");
		} catch (error) {
			db.exec("ROLLBACK");
			throw error;
		}
		return rows.length;
	};

	const search = (params: SearchParams): Hit[] => {
		if (params.page) {
			// Use the existing inverted index for candidates; verify complete links before returning IDs only.
			const allowed = new Set(params.chats), matches = new Set<number>();
			const target = new URL(params.page);
			const plainHost = /^[a-z0-9.-]+$/.test(target.hostname) && !target.hostname.includes("xn--") && !/^\d+[.]/.test(target.hostname);
			const candidate = target.protocol.slice(0,-1) + (plainHost ? ` AND "${target.hostname}"` : "");
			for (const row of db.prepare("SELECT chat,text FROM pieces WHERE pieces MATCH ? AND kind IN ('said','text')").iterate(candidate)) {
				const id = Number(row.chat);
				if (allowed.has(id) && !matches.has(id) && cites(String(row.text),params.page)) matches.add(id);
			}
			return [...matches].map(chat=>({chat,hits:1,rank:0,passages:[]}));
		}
		const match = ftsQuery(params.query);
		if (match === null || params.chats.length === 0) return [];
		const kinds = new Set(params.kinds?.length ? params.kinds : KINDS);
		const allowed = new Map(params.chats.map((chat, index) => [chat, index]));
		const keep = (row: { chat: number; kind: Kind; at: number | null }) =>
			allowed.has(row.chat) && kinds.has(row.kind) && (params.since === undefined || (row.at ?? 0) >= params.since) && (params.until === undefined || (row.at ?? 0) < params.until);
		// FTS5 ranks inside its own query only (bm25 is lower for a better match); which chats, kinds and times count is
		// read after, so the query stays a plain MATCH.
		type Row = { id: number; chat: number; entry: number; kind: Kind; tool: string | null; at: number | null; rank: number };
		const rows = (db.prepare("SELECT rowid AS id, chat, entry, kind, tool, at, bm25(pieces) AS rank FROM pieces WHERE pieces MATCH ? ORDER BY rank LIMIT ?").all(match, MATCHES) as Row[]).filter(keep);
		const chats = new Map<number, { chat: number; hits: number; rank: number; rows: Row[] }>();
		for (const row of rows) {
			const hit = chats.get(row.chat) ?? { chat: row.chat, hits: 0, rank: row.rank, rows: [] };
			hit.hits += 1;
			if (hit.rows.length < params.passages) hit.rows.push(row);
			chats.set(row.chat, hit);
		}
		const found = [...chats.values()].sort(params.order === "best" ? (a, b) => a.rank - b.rank : (a, b) => allowed.get(a.chat)! - allowed.get(b.chat)!);
		// A passage costs a read of the piece: only those answered get one. Read by rowid alone: FTS5's snippet() with
		// `MATCH ? AND rowid = ?` answers the first matching row whatever the rowid (SQLite 3.53, Node 24.22).
		const piece = db.prepare("SELECT text FROM pieces WHERE rowid = ?");
		return found.slice(0, params.limit).map(({ rows: kept, ...hit }) => ({
			...hit,
			passages: kept
				.sort((a, b) => a.entry - b.entry)
				.map(({ entry, kind, tool, at, id }) => ({ entry, kind, tool, at, text: passage(String((piece.get(id) as { text?: string } | undefined)?.text ?? ""), params.query) })),
		}));
	};

	return {
		step,
		search,
		mark,
		forget: (chat: number) => void db.prepare("DELETE FROM pieces WHERE chat = ?").run(chat),
		close: () => {
			source?.close();
			db.close();
		},
	};
}

// The thread: one request at a time, in order; catching up goes a batch at a time so a search answers in between.
if (parentPort !== null && workerData !== null && typeof workerData === "object") {
	const port = parentPort;
	const { store, index } = workerData as { store: string; index: string };
	const recall = recallIndex(store, index);
	let catching = false;
	let again = false;
	const catchUp = () => {
		if (catching) return void (again = true);
		catching = true;
		const next = () => {
			let read = 0;
			try {
				read = recall.step();
			} catch (error) {
				port.postMessage({ error: `the recall index could not catch up: ${String(error)}` });
			}
			if (read > 0) return void setImmediate(next);
			catching = false;
			port.postMessage({ caught: recall.mark() });
			if (again) {
				again = false;
				catchUp();
			}
		};
		next();
	};
	port.on("message", (message: { id?: number; type: string; chat?: number; params?: SearchParams }) => {
		try {
			if (message.type === "catchUp") catchUp();
			else if (message.type === "forget") recall.forget(message.chat!);
			else if (message.type === "search") {
				// What was committed before the search is in it, unless the index is still being built (its first start):
				// then it answers from what is there, and says so.
				let left = CATCH_UP;
				while (left > 0 && recall.step() > 0) left -= 1;
				port.postMessage({ id: message.id, result: { found: recall.search(message.params!), partial: left === 0 && recall.step() > 0 } });
			}
		} catch (error) {
			if (message.id !== undefined) port.postMessage({ id: message.id, error: String(error) });
			else port.postMessage({ error: String(error) });
		}
	});
	catchUp();
}
