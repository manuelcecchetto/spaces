// A native checkpoint belongs to a single Codex account. The durable entry's model text stays portable:
// only the final authenticated HTTP request can replace it. No authentication or session cache of our own.
import { createHash } from "node:crypto";
import { zstdDecompressSync } from "node:zlib";
import type { Api, Message, Model, Models, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { CompactionHooks } from "@earendil-works/pi-durable";
import { cut } from "./chat.ts";

type Selection = Parameters<CompactionHooks["beforeCompact"]>[0];
type Item = { type: "compaction"; id: string; encrypted_content: string };
type State = { provider: string; api: string; account: string; item: Item };
type Head = { state: State; message: Message };
const endpoint = "https://chatgpt.com/backend-api/codex/responses";
const codex = (model: Model<Api>) => model.api === "openai-codex-responses" && /^openai-codex(?:-[a-z0-9]+)*$/.test(model.provider)
	&& /^https:\/\/chatgpt\.com\/backend-api(?:\/codex(?:\/responses)?)?\/?$/.test(model.baseUrl);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function checkpoint(value: unknown): Item | undefined {
	if (!record(value) || value.type !== "compaction" || typeof value.id !== "string" || !value.id ||
		typeof value.encrypted_content !== "string" || !value.encrypted_content.trim()) return;
	return { type: "compaction", id: value.id, encrypted_content: value.encrypted_content };
}
function words(message: Message) {
	return typeof message.content === "string" ? message.content : message.content.flatMap(b => b.type === "text" ? [b.text] : []).join("\n");
}

// No second model call. On another provider keep the checkpoint instructions, original request and recent
// dialogue. Never flatten a tool result, thinking or an attachment into the person's words.
function portable(messages: readonly Message[], instructions?: string) {
	const dialogue = messages.filter(m => m.role === "user" || m.role === "assistant")
		.map(m => ({ role: m.role, text: words(m) })).filter(m => m.text.trim());
	const first = dialogue.shift();
	const excerpts = first ? [`${first.role}: ${cut(first.text, 4000)}`] : [];
	let remaining = 8000;
	const tail: string[] = [];
	for (const m of dialogue.reverse()) {
		const line = `${m.role}: ${cut(m.text, Math.min(3000, remaining))}`;
		tail.unshift(line);
		remaining -= line.length;
		if (remaining < 100) break;
	}
	return ["Earlier dialogue (excerpts only; consult the transcript for details):", ...excerpts, ...tail, instructions ?? ""].join("\n");
}

// The adapter can compress its SSE body. Keep its original bytes unless substituting this exact head;
// the caller's payload hooks, tools, developer messages and retained tail have already been applied.
function wire(options: SimpleStreamOptions, head?: Head, capture?: (account: string) => void): SimpleStreamOptions {
	const send = options.fetch ?? globalThis.fetch;
	let body: unknown;
	return {
		...options, transport: "sse", disableContinuation: true,
		onPayload: async (payload, model) => {
			body = (await options.onPayload?.(payload, model)) ?? payload;
			if (capture) {
				if (!record(body) || !Array.isArray(body.input)) throw Error("Missing Codex input");
				body = { ...body, input: [...body.input, { type: "compaction_trigger" }] };
			}
			return body;
		},
		fetch: async (url, init) => {
			const headers = new Headers(init?.headers);
			const id = headers.get("chatgpt-account-id");
			if (String(url) !== endpoint || !id) {
				if (capture) throw Error("Not a ChatGPT account request");
				return send(url, init);
			}
			const account = createHash("sha256").update(id).digest("hex");
			capture?.(account);
			if (!head || head.state.account !== account || !record(body) || !Array.isArray(body.input)) return send(url, init);
			const item = checkpoint(head.state.item);
			const index = body.input.findIndex(row => row?.role === "user");
			const parts = body.input[index]?.content;
			if (!item || parts?.length !== 1 || parts[0]?.type !== "input_text" || parts[0].text !== words(head.message)) return send(url, init);
			const input = body.input.with(index, item);
			headers.delete("content-encoding");
			headers.delete("content-length");
			return send(url, { ...init, headers, redirect: "error", body: JSON.stringify({ ...body, input }) });
		},
	};
}

/** Strip the engine-only field before dispatch, even if the request changed provider. */
/**
 * ChatGPT sometimes answers a compressed request with 400 {"detail":"Bad Request"} and takes the same one plain
 * (earendil-works/pi#12060). Nothing ran, so it is sent once more, uncompressed. Any other answer is returned as it came.
 */
export function plainResend(send: typeof fetch): typeof fetch {
	return async (input, init) => {
		const response = await send(input, init);
		const headers = new Headers(init?.headers);
		if (response.status !== 400 || headers.get("content-encoding") !== "zstd" || !(init?.body instanceof Uint8Array)) return response;
		if (!/^\s*\{\s*"detail"\s*:\s*"Bad Request"\s*\}\s*$/.test(await response.clone().text())) return response;
		headers.delete("content-encoding");
		headers.delete("content-length");
		return send(input, { ...init, headers, body: zstdDecompressSync(init.body) });
	};
}

export function replay(model: Model<Api>, options: SimpleStreamOptions & { nativeHead?: Head }) {
	const { nativeHead: head, ...given } = options;
	const rest = codex(model) ? { ...given, fetch: plainResend(given.fetch ?? globalThis.fetch) } : given;
	return head && codex(model) && head.state.provider === model.provider && head.state.api === model.api ? wire(rest, head) : rest;
}

/** Run outside the editable policy hook's deadline. A missing/failed terminal event falls through to the
 * ordinary summarizer, never to an empty summary. Durable still owns admission, stale checks and cancellation. */
export async function compactCodex(selection: Selection, models: Models) {
	const { model, entries, messages, instructions, signal } = selection;
	if (!codex(model)) return;
	signal.throwIfAborted();
	const previous = entries[0];
	const data = previous?.data;
	const message = previous?.model?.[0];
	const state = previous?.kind === "pi.compaction" && record(data) ? data.native as State | undefined : undefined;
	const head = state?.provider === model.provider && state.api === model.api && message && messages.includes(message) ? { state, message } : undefined;
	const source = [...messages];
	if (instructions) source.push({ role: "user", content: `Additional focus for this checkpoint:\n${instructions}`, timestamp: Date.now() });
	let account: string | undefined, item: Item | undefined;
	const deadline = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
	try {
		const reply = await models.completeSimple(model, { messages: source }, wire({
			signal: deadline, maxRetries: 0, cacheRetention: "none",
			onProviderStreamEvent(event) {
				if (!record(event) || (event.type !== "response.completed" && event.type !== "response.done") || !record(event.response)) return;
				if (event.response.status !== undefined && event.response.status !== "completed") return;
				const output = event.response.output;
				item = Array.isArray(output) && output.length === 1 ? checkpoint(output[0]) : undefined;
			},
		}, head, key => { account = key; }));
		deadline.throwIfAborted();
		if (reply.stopReason !== "stop" || !item || !account) return;
		return { kind: "summary" as const, summary: portable(messages, instructions), usage: reply.usage,
			native: { provider: model.provider, api: model.api, account, item } };
	} catch {
		signal.throwIfAborted();
		return undefined;
	}
}
