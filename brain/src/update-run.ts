// The process one updater runs in: `node update-run.ts describe|run <file>`.
//
// An updater is `spaces/<id>/update.js`, written by the agent. It runs here, apart from the brain, so that a
// request that never answers or a loop that never ends can be stopped without stopping anything else. Everything it
// may touch is handed to it and goes through the brain, which decides: the app's data, the secrets it named, a
// notification. It has no model: an update is code, and costs nothing.
//
// Fenced (`forkOptions` in updater.ts: Node's `--permission`, and `fence.ts` for what that leaves open), it reads only
// this file, its folder and what it declares, and its environment holds no secret. What it is refused is said as the
// export that would allow it.
import { pathToFileURL } from "node:url";
import { fence, FENCED } from "./fence.ts";

type Needs = { reads: string[]; writes: string[]; runs: boolean; env: string[] };
type Reply = { reply: number; value?: unknown; error?: string };
type Start = { start: { secrets: Record<string, string>; files: string[]; context: Record<string, unknown>; needs: Needs | null } };

const fenced = (process as { permission?: unknown }).permission !== undefined;
if (fenced) fence({ network: process.env.SPACES_FENCE_NETWORK === "1" });
delete process.env.SPACES_FENCE_NETWORK;
/** The names of the environment its update looked for and was not handed, to say which to declare. */
const missed = new Set<string>();
/** Noted only while its own code runs: Node and the runner read names of their own while loading. */
function noteMissed(): void {
	if (!fenced) return;
	const env = process.env;
	process.env = new Proxy(env, {
		get(target, name) {
			if (typeof name === "string" && !(name in target) && !/^(NODE_|WATCH_REPORT_DEPENDENCIES$|FORCE_COLOR$|NO_COLOR$)/.test(name)) missed.add(name);
			return Reflect.get(target, name);
		},
	});
}

const [mode, file] = process.argv.slice(2);
const send = (message: unknown) => new Promise<void>((resolve) => process.send?.(message, () => resolve()));
/** What a refusal of the fence means, as the export that lifts it. */
function lift(error: unknown): string | undefined {
	const failure = error as { code?: string; permission?: string; resource?: string };
	if (failure?.code === FENCED) return "That is outside what an updater may reach.";
	if (failure?.code !== "ERR_ACCESS_DENIED") return undefined;
	const path = failure.resource === undefined ? "<the full path>" : JSON.stringify(failure.resource);
	if (failure.permission === "FileSystemRead") return `To read it, declare it: \`export const reads = [${path}]\` (a folder lets it read what is inside).`;
	if (failure.permission === "FileSystemWrite") return `To write it, declare it: \`export const writes = [${path}]\`.`;
	if (failure.permission === "ChildProcess" || failure.permission === "WorkerThreads")
		return "To start other programs, declare `export const runs = true`: it then runs with the brain's rights, unfenced, and the app says so.";
	return undefined;
}
const said = (error: unknown) => {
	const text = error instanceof Error ? (error.stack ?? error.message) : String(error);
	const hint = lift(error) ?? (error instanceof Error && error.cause !== undefined ? lift(error.cause) : undefined);
	const env = missed.size === 0 ? "" : `\nIt looked for ${[...missed].map((name) => `process.env.${name}`).join(", ")}, which it is not handed: declare \`export const env = [${[...missed].map((name) => JSON.stringify(name)).join(", ")}]\` if it needs them.`;
	return hint === undefined ? `${text}${env}` : `${hint}\n${text}${env}`;
};

const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
let asked = 0;
let begin: (start: Start["start"]) => void = () => {};
const started = new Promise<Start["start"]>((resolve) => (begin = resolve));
// The brain went away: nothing is left to write to.
process.on("disconnect", () => process.exit(1));
process.on("message", (message: Reply | Start) => {
	if ("start" in message) return begin(message.start);
	const call = waiting.get(message.reply);
	waiting.delete(message.reply);
	if (message.error !== undefined) call?.reject(new Error(message.error));
	else call?.resolve(message.value);
});

/** Asks the brain for something and resolves with its answer. */
function brain(method: string, params: Record<string, unknown>): Promise<any> {
	const call = ++asked;
	return new Promise((resolve, reject) => {
		waiting.set(call, { resolve, reject });
		void send({ call, method, params });
	});
}

try {
	if (mode === "describe") {
		let module: Record<string, unknown>;
		try {
			module = await import(pathToFileURL(file).href);
		} catch (error) {
			// Loading runs its top level with its folder alone and no network, as the publish checks it.
			throw fenced && (lift(error) !== undefined || (error as { code?: string })?.code === FENCED)
				? new Error(`its top level reached outside its folder while it was loaded to be checked: do that inside the update function, which gets what it declares.\n${said(error)}`)
				: error;
		}
		const named = (name: string) => module[name] ?? null;
		await send({
			described: {
				every: named("every"),
				at: named("at"),
				follows: named("follows"),
				secrets: named("secrets"),
				reads: named("reads"),
				writes: named("writes"),
				runs: named("runs"),
				env: named("env"),
				days: named("days"),
				retries: named("retries"),
				timeout: named("timeout"),
				update: typeof module.default === "function",
			},
		});
	} else {
		const { secrets, files, context } = await started;
		const module = await import(pathToFileURL(file).href);
		noteMissed();
		await module.default({
			data: {
				get: (key: string) => brain("data.get", { key }),
				set: (key: string, value: unknown) => brain("data.set", { key, value: value ?? null }),
				add: (key: string, ...records: unknown[]) => brain("data.add", { key, records: records.map((record) => record ?? null) }),
				edit: (key: string, edits: unknown) => brain("data.edit", { key, edits }),
				insert: (key: string, record: unknown) => brain("data.insert", { key, record: record ?? null }),
				// An undefined field is expected not to be set: the message to the brain would leave it out.
				commit: (request: { expect?: unknown; writes: unknown }) =>
					brain("data.commit", { ...request, expect: JSON.parse(JSON.stringify(request.expect ?? [], (_, value) => (value === undefined ? null : value))) }),
			},
			// A request that gets no answer fails after half a minute instead of holding the run.
			fetch: (input: string | URL | Request, init?: RequestInit) =>
				fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(30_000) }),
			secret: (name: string) => {
				if (!(name in secrets))
					throw new Error(`secret("${name}") is not among this updater's \`export const secrets = [...]\``);
				return secrets[name];
			},
			// A sign-in that is replaced each time it is renewed: only a secret it declares, for this run and the next.
			setSecret: async (name: string, value: string) => {
				if (!(name in secrets))
					throw new Error(`setSecret("${name}") is not among this updater's \`export const secrets = [...]\``);
				secrets[name] = await brain("secret.replace", { name, value });
			},
			// `options.chat` makes a click open that conversation; `options.heading` is its title when it has no space.
			// The other options (sound, thread, level, actions, tag) are those of `notifications.post` (`extraOf`).
			notify: (title: string, body?: string, options?: { chat?: number; heading?: string } & Record<string, unknown>) =>
				brain("notify", {
					...(options !== null && typeof options === "object" ? options : {}),
					title: String(title),
					body: body === undefined ? "" : String(body),
					...(typeof options?.chat === "number" ? { chat: options.chat } : {}),
					...(typeof options?.heading === "string" ? { heading: options.heading } : {}),
				}),
			// A method an addition to the brain adds (`brain/<name>.mjs`), such as a parser two spaces share.
			call: (method: string, params: Record<string, unknown> = {}) => brain("call", { method: String(method), params: params ?? {} }),
			// The files it follows, by their full paths, in the order `follows` names them.
			files,
			// Its space, why it runs ("schedule", "retry", "follows", "asked", "published") and how its last run went.
			...context,
		});
		await send({ done: true });
	}
	process.exit(0);
} catch (error) {
	await send({ failed: said(error) });
	process.exit(1);
}
