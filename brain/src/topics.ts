// Values that change over time (the chat, the list of spaces, the published app, a data value) and how a client
// follows one: it asks for the value with the revision it already has, and is answered when the revision differs.
// Nothing is pushed, so a client that went away simply never reads its answer.
import { randomUUID } from "node:crypto";
import { device as asking } from "./device.ts";
import { type Json, watchSignal, whenSettled } from "./rpc.ts";

/** Revisions belong to one run of this brain. */
export const EPOCH = randomUUID();

export type Versioned = { readonly value: Json; readonly rev: number };
type Topic = { value: Json; rev: number; /** Who waits, and for which paired device. */
	readonly waiting: Map<(current: Versioned) => void, string | null> };

const topics = new Map<string, Topic>();

/** Revisions start at 1, so a client that starts at 0 gets the current value at once. */
function topic(name: string, initial: Json = null): Topic {
	let found = topics.get(name);
	if (found === undefined) {
		topics.set(name, (found = { value: initial, rev: 1, waiting: new Map() }));
		for (const tell of awaited.get(name) ?? []) tell();
		awaited.delete(name);
	}
	return found;
}

/** Who waits for a topic that does not exist yet. */
const awaited = new Map<string, (() => void)[]>();

/** Resolves once the topic has its first value: the brain answers before every topic is there (`main.ts`). */
export function seeded(name: string): Promise<void> {
	if (topics.has(name)) return Promise.resolve();
	return new Promise((resolve) => awaited.set(name, [...(awaited.get(name) ?? []), resolve]));
}

export const has = (name: string) => topics.has(name);

/** Every topic there is, for `brain.describe`. A conversation's is `chat/<id>`, a value of the data `data/<key>`. */
export const names = (): string[] => [...topics.keys()].sort();

/** Sets a topic's first value without counting it as a change. */
export function seed(name: string, value: Json): void {
	if (!topics.has(name)) topic(name, value);
}

export function publish(name: string, value: Json): void {
	const found = topic(name);
	found.value = value;
	found.rev += 1;
	const waiting = [...found.waiting.keys()];
	found.waiting.clear();
	for (const wake of waiting) wake({ value, rev: found.rev });
}

/** Answers what one paired device waits on with the value as it is: what it may see changed, not the value. */
export function nudge(device: string, which: (name: string) => boolean): void {
	for (const [name, found] of topics)
		if (which(name))
			for (const [wake, by] of [...found.waiting])
				if (by === device && found.waiting.delete(wake)) wake({ value: found.value, rev: found.rev });
}

export function current(name: string): Versioned {
	const found = topic(name);
	return { value: found.value, rev: found.rev };
}

/** How many clients wait on each topic now: a view follows a topic by always waiting on it, so this counts followers. */
export function followers(): Record<string, number> {
	return Object.fromEntries([...topics].filter(([, found]) => found.waiting.size > 0).map(([name, found]) => [name, found.waiting.size]));
}

// The brain answers before all of it is loaded (`main.ts`), so a client may follow a topic that is still to come.
let provide: (load: (name: string) => Promise<void>) => void = () => undefined;
const store = new Promise<(name: string) => Promise<void>>((resolve) => (provide = resolve));

/** Says how a value kept in the storage (`data/<key>`, `chat/<id>`) is loaded, once the storage is open (`brain.ts`). */
export const provideStore = (load: (name: string) => Promise<void>): void => provide(load);

/**
 * A client's `watch`: as `wait`, once the topic is there. A value of the storage is loaded first; any other topic
 * that has no value yet is waited for until the brain has loaded, after which a name nobody seeded is simply null.
 */
export async function follow(name: string, since: number, epoch?: string): Promise<Versioned & { epoch: string }> {
	if (name.startsWith("data/") || name.startsWith("chat/")) await (await store)(name);
	else if (!topics.has(name)) await Promise.race([seeded(name), whenSettled()]);
	return { ...await wait(name, epoch !== undefined && epoch !== EPOCH ? 0 : since), epoch: EPOCH };
}

/** Resolves at once when the topic's revision is not `since`, and with its next change otherwise. */
export function wait(name: string, since: number): Promise<Versioned> {
	const signal = watchSignal();
	signal?.throwIfAborted();
	const found = topic(name);
	if (found.rev !== since) return Promise.resolve({ value: found.value, rev: found.rev });
	if (!signal) return new Promise((resolve) => found.waiting.set(resolve, asking()));
	return new Promise((resolve, reject) => {
		const wake = (next: Versioned) => {
			signal.removeEventListener("abort", cancel);
			resolve(next);
		};
		const cancel = () => {
			found.waiting.delete(wake);
			reject(signal.reason);
		};
		found.waiting.set(wake, asking());
		signal.addEventListener("abort", cancel, { once: true });
	});
}
