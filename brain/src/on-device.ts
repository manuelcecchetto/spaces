// Apple's Foundation Models framework is Swift-only. A signed helper checks availability without generating,
// then a fresh process per answer keeps concurrent chats separate and lets Stop cancel just one generation.
import { execFile, spawn } from "node:child_process";
import { release } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { createAssistantMessageEventStream, createProvider, type AssistantMessage, type Message, type Provider, type ProviderStreams } from "@earendil-works/pi-ai";
import { line, readLines } from "./rpc.ts";

export const LOCAL = "apple-local";
export const LOCAL_MODEL = `${LOCAL}/foundation`;
export const foundationHelper = () => join(process.env.SPACES_BIN ?? join(import.meta.dirname, "../../target/bin"), "spaces-foundation");
const LIMIT = 1024;
const instructions = "Answer briefly in the language of the question. You can only answer in text. You cannot see files, browse, take actions or build spaces. For lists suggest Build a list on Home or Change layout inside a list. For other tasks suggest another model in Settings › Models. Never claim to have performed an action.";

/** A local choice is explicit both ways. Never start on it by default, or quietly send local work to a cloud fallback. */
export const localChoice = (name?: string) => name === LOCAL || name === LOCAL_MODEL;

/** Only conversation text and explicit instructions belong in this small window. The coding agent's own
 * sections and tool results are neither needed nor safe to reinterpret as things the person said. */
function request(messages: Message[], limit: number) {
	const history: { question: string; answer: string }[] = [];
	let prompt = "";
	let notes = "";
	let files = false;
	for (const message of messages) {
		if (message.role === "toolResult") continue;
		const words = typeof message.content === "string" ? message.content : message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n");
		if (message.role === "system") {
			if (message.sections?.instructions !== undefined) notes = message.sections.instructions ?? "";
			if (words) notes += `\n${words}`;
		} else if (message.role === "user") {
			files ||= typeof message.content !== "string" && message.content.some((part) => part.type === "image");
			prompt = prompt ? `${prompt}\n${words}` : words;
		} else if (prompt && !message.content.some((part) => part.type === "toolCall")) {
			if (words && !files) history.push({ question: prompt, answer: words });
			prompt = "";
			files = false;
		}
	}
	if (files) throw new Error("On this Mac only reads text. Paste the words or choose a model that reads images.");
	if (!prompt.trim()) throw new Error("On this Mac needs a text question. Start a new chat or choose another model.");
	// Bound the pipe even when switching from a large model. Swift checks the exact fit where a tokenizer exists.
	const system = [instructions, notes].filter(Boolean).join("\n");
	let room = 10000 - prompt.length - system.length;
	if (room < 0) throw new Error("That is too long for the local model. Try a shorter message.");
	let first = history.length;
	while (first > 0) {
		const turn = history[first - 1];
		room -= turn.question.length + turn.answer.length + 64;
		if (room < 0) break;
		first--;
	}
	return { instructions: system, history: history.slice(first), prompt, limit };
}

/** Each line is a text delta, an error, or the final token counts. A partial reply is not a success. */
function generate(helper: string, input: ReturnType<typeof request>, signal: AbortSignal | undefined, append: (delta: string) => void) {
	return new Promise<{ input: number; output: number }>((resolve, reject) => {
		signal?.throwIfAborted();
		const child = spawn(helper, [], { stdio: ["pipe", "pipe", "ignore"], signal, timeout: 90_000 });
		let counts: { input: number; output: number } | undefined;
		child.on("error", reject);
		child.stdin.on("error", reject);
		child.on("close", (code) => {
			if (code === 0 && counts) resolve(counts);
			else reject(new Error("The local model stopped early. Check Apple Intelligence and try again."));
		});
		readLines(child.stdout, (row) => {
			try {
				const event = JSON.parse(row);
				if (typeof event.error === "string") throw new Error(event.error);
				if (typeof event.delta === "string" && !counts) append(event.delta);
				else if (Number.isSafeInteger(event.input) && Number.isSafeInteger(event.output) && !counts) counts = event;
				else throw new Error("Unexpected response from the local model.");
			} catch (error) {
				child.kill();
				reject(error);
			}
		});
		child.stdin.end(line(input));
	});
}

/** A missing helper, an older OS, an ineligible Mac or a model that hasn't downloaded yet offers no provider. */
export async function onDevice(helper?: string): Promise<Provider | undefined> {
	if (helper === undefined) {
		if (process.platform !== "darwin" || process.arch !== "arm64" || parseInt(release()) < 25) return;
		helper = foundationHelper();
	}
	const executable = helper;
	let window: number;
	try {
		const { stdout } = await promisify(execFile)(executable, ["--check"], { timeout: 3000 });
		const check = JSON.parse(stdout);
		if (check.available !== true || !Number.isSafeInteger(check.window) || check.window <= 0) return;
		window = check.window;
	} catch (error) {
		const failure = error as NodeJS.ErrnoException & { killed?: boolean };
		if (failure.code !== "ENOENT") console.error(`Apple Intelligence check failed: ${failure.killed ? "timeout" : failure.code ?? "invalid response"}`);
		return;
	}

	const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	const stream: ProviderStreams["stream"] = (model, context, options) => {
		const events = createAssistantMessageEventStream();
		const text = { type: "text" as const, text: "" };
		const reply: AssistantMessage = {
			role: "assistant", api: model.api, provider: model.provider, model: model.id, content: [], timestamp: Date.now(),
			stopReason: "pending", usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } },
		};
		void (async () => {
			try {
				const input = request(context.messages, Math.min(options?.maxTokens ?? LIMIT, LIMIT));
				events.push({ type: "start", partial: reply });
				reply.content.push(text);
				events.push({ type: "text_start", contentIndex: 0, partial: reply });
				const tokens = await generate(executable, input, options?.signal, (delta) => {
					text.text += delta;
					events.push({ type: "text_delta", contentIndex: 0, delta, partial: reply });
				});
				if (!text.text.trim()) throw new Error("The local model gave no answer. Try rephrasing the question.");
				reply.usage.input = tokens.input;
				reply.usage.output = tokens.output;
				reply.usage.totalTokens = tokens.input + tokens.output;
				reply.stopReason = tokens.output >= input.limit ? "length" : "stop";
				events.push({ type: "text_end", contentIndex: 0, content: text.text, partial: reply });
				events.push({ type: "done", reason: reply.stopReason, message: reply });
			} catch (error) {
				reply.stopReason = options?.signal?.aborted ? "aborted" : "error";
				reply.errorMessage = error instanceof Error ? error.message : String(error);
				events.push({ type: "error", reason: reply.stopReason, error: reply });
			} finally { events.end(); }
		})();
		return events;
	};
	return createProvider({
		id: LOCAL, name: "On this Mac",
		auth: { apiKey: { name: "Apple Intelligence", resolve: async () => ({ auth: {}, source: "Offline · text answers only" }) } },
		models: [{ id: "foundation", name: "On this Mac", provider: LOCAL, api: LOCAL, baseUrl: "", input: ["text"], reasoning: false, contextWindow: window, maxTokens: LIMIT, cost }],
		api: { stream, streamSimple: stream },
	});
}
