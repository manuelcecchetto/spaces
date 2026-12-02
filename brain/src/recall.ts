// The recall index: every word of every conversation, searchable at once (`chat.search`). It lives in `recall.sqlite`
// beside the engine's store, built and searched on a thread of its own (`recall-worker.ts`), and is only ever derived
// from the store: deleting the file rebuilds it at the next start. What the agent does with it (a recall tool, when to
// use it, what ranks first) is the app's, in `seed/brain/recall.mjs`.
import { Worker } from "node:worker_threads";
import { join } from "node:path";
import { HOME, STORAGE } from "./home.ts";
import type { Hit, SearchParams } from "./recall-worker.ts";

export type { Kind, SearchParams } from "./recall-worker.ts";
export { KINDS } from "./recall-worker.ts";

export const RECALL = join(HOME, "recall.sqlite");
/** How often a long run's work is indexed while it goes on; the end of each turn indexes it at once. */
const EVERY = 10 * 60_000;

export class Recall {
	private worker: Worker | undefined;
	private timer: ReturnType<typeof setInterval> | undefined;
	private next = 0;
	private readonly waiting = new Map<number, { resolve: (value: { found: Hit[]; partial: boolean }) => void; reject: (error: Error) => void }>();
	private readonly store: string;
	private readonly index: string;

	constructor(store = STORAGE, index = RECALL) {
		this.store = store;
		this.index = index;
	}

	/**
	 * Starts the thread, which catches up with everything committed since it last ran, and again every `EVERY` for a
	 * run that goes on for an hour: what it did so far is findable without a write per step.
	 */
	start(): void {
		if (this.worker !== undefined) return;
		this.timer ??= setInterval(() => this.catchUp(), EVERY).unref();
		const worker = new Worker(new URL("./recall-worker.ts", import.meta.url), { workerData: { store: this.store, index: this.index } });
		// The brain may exit while the index is busy: the next start goes on from its mark.
		worker.unref();
		worker.on("message", (message: { id?: number; result?: { found: Hit[]; partial: boolean }; error?: string }) => {
			if (message.id === undefined) {
				if (message.error !== undefined) console.error(message.error);
				return;
			}
			const waiting = this.waiting.get(message.id);
			this.waiting.delete(message.id);
			if (message.error !== undefined) waiting?.reject(new Error(message.error));
			else waiting?.resolve(message.result!);
		});
		const failed = (error: unknown) => {
			console.error(`the recall index stopped: ${String(error)}`);
			for (const one of this.waiting.values()) one.reject(new Error("the recall index stopped"));
			this.waiting.clear();
			this.worker = undefined;
		};
		worker.on("error", failed);
		worker.on("exit", (code) => code !== 0 && this.worker === worker && failed(`exit ${code}`));
		this.worker = worker;
	}

	/** Indexes what was committed since: called when a turn ends, so it is one batch a turn. */
	catchUp(): void {
		this.worker?.postMessage({ type: "catchUp" });
	}

	/** Takes a deleted conversation out of the index. */
	forget(chat: number): void {
		this.worker?.postMessage({ type: "forget", chat });
	}

	search(params: SearchParams): Promise<{ found: Hit[]; partial: boolean }> {
		this.start();
		const id = ++this.next;
		return new Promise((resolve, reject) => {
			this.waiting.set(id, { resolve, reject });
			this.worker!.postMessage({ id, type: "search", params });
		});
	}

	async stop(): Promise<void> {
		const worker = this.worker;
		this.worker = undefined;
		clearInterval(this.timer);
		this.timer = undefined;
		await worker?.terminate();
	}
}
