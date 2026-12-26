// Spaces that keep themselves up to date.
//
// A space may have an updater beside its view, `spaces/<id>/update.js`: a function the agent writes once, which
// fetches what the space shows from outside and writes it to the space's data. From then on an update is plain code,
// and no model is ever asked. The view does not change for it; it follows its data as before.
//
// The updater says its own cadence (`every`, `at`). It runs while the app is open, and when the app starts every
// one whose time passed meanwhile runs once: nothing runs while the app is closed. An updater can also follow files
// (`follows`), such as the log of a long command: it runs whenever one of them changes, so the space follows the
// command while the agent that started it only waits. The topic `updates` holds, for
// each space with an updater, when it last ran, whether that worked, and whether its data changed since the person
// last looked at the space.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, type Stats, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "@earendil-works/chord/context";
import type { Harness } from "@earendil-works/pi-durable";
import { listSpaces } from "./app.ts";
import { addData, checkKey, commitData, editData, edits, getData, insertData, setData } from "./data.ts";
import { HOME, LIVE } from "./home.ts";
import { addedMethod } from "./additions.ts";
import { as, invoke, isHostOnly, type Json } from "./rpc.ts";
import { getSecret, onSecretSet, replaceSecret } from "./secrets.ts";
import { publish, seed } from "./topics.ts";
import { describe, type Fence, type Plan, runUpdater, UPDATER } from "./updater.ts";

const FILE = join(HOME, "updates.json");
const MINUTE = 60_000;
/** How often the clock is read. A sleeping Mac skips ticks, and the first one after it wakes catches up. */
const TICK = 20_000;
// The longest one run may take (5 minutes) and the waits before a failed run is tried again (1, 2, 4, 8, 15 minutes,
// then its usual times) are the updater's to say (`timeout`, `retries`); these are what it gets when it says nothing.
/** How often a file an updater follows is looked at, and how long a change waits for the next before the run. */
const LOOK = 1000;
const SETTLE = 250;
/** The most notifications one run may make, so a loop gone wrong stays quiet. */
const NOTICES = 3;
/** Methods an updater may never call, even when an addition's file is named so: fetched text must not reach them. */
const CLOSED = ["agent.", "commands.", "secrets.", "chat.", "app."];

/** Why a run happens, as the updater is told (`why`). */
export type Why = "schedule" | "retry" | "follows" | "asked" | "published";

/** What is remembered of an updater between runs of the app. */
type Kept = {
	/** The updater's source the last run was of, so a changed one runs at once. */
	hash?: string;
	/** When the last run started, and when the last one that worked ended. */
	ranAt?: number;
	okAt?: number;
	error?: string;
	/** Runs that failed in a row. */
	failures: number;
	/** When a run last changed the space's data or notified, and when the person last looked at the space. */
	changedAt?: number;
	seenAt?: number;
	/** The keys its runs wrote: what in the app's data came from outside. */
	keys: string[];
	/** The person stopped it from running by itself. It still runs when asked to. */
	paused?: boolean;
	/** How the last run went, whole: what it printed, wrote and changed, and why it ran. */
	last?: Outcome & { why: Why; at: number };
	/**
	 * It ran before updaters were fenced and has not changed since, so it runs as it did, with the brain's rights.
	 * Set once, when a record from before the fence is first read; a change to the file clears it.
	 */
	before?: boolean;
	/** The record is from a brain that fences updaters: one without it is from before. */
	fenced?: true;
};
type Entry = {
	plan?: Plan;
	invalid?: string;
	kept: Kept;
	running?: Promise<Outcome>;
	/** The hash of the source the run under way is of: another means it was changed meanwhile, and runs again after. */
	runningHash?: string;
	/** The files it follows, each with what is told of a change to it. */
	watching?: Map<string, (now: Stats, before: Stats) => void>;
	/** A run waits for a change to settle; another change came while it ran, so it runs once more after. */
	soon?: ReturnType<typeof setTimeout>;
	again?: boolean;
	/** It is new or changed and has not run since. */
	fresh?: boolean;
};

export type Outcome = {
	readonly ok: boolean;
	readonly error?: string;
	readonly log: string;
	/** The keys the run wrote, and those whose value it changed. */
	readonly wrote: readonly string[];
	readonly changed: readonly string[];
	readonly ms: number;
};

export type UpdatesHost = {
	readonly harness: () => Harness;
	readonly context: Context;
	/** Whether the person lets updates show notifications. */
	/** Whether the space may show notifications now: all are on, and its own are. */
	readonly notifications: (space: string) => boolean;
};

const entries = new Map<string, Entry>();
let host: UpdatesHost;

const file = (space: string) => join(LIVE, "spaces", space, UPDATER);

function save(): void {
	writeFileSync(FILE, `${JSON.stringify(Object.fromEntries([...entries].map(([space, entry]) => [space, entry.kept])), null, 2)}\n`);
}

function load(): Record<string, Kept> {
	if (!existsSync(FILE)) return {};
	try {
		return JSON.parse(readFileSync(FILE, "utf8")) as Record<string, Kept>;
	} catch {
		return {};
	}
}

/** The first of the times of day that comes after a moment. */
function following(times: readonly string[], after: number): number {
	const found: number[] = [];
	for (const days of [0, 1])
		for (const time of times) {
			const [hours, minutes] = time.split(":").map(Number);
			const moment = new Date(after);
			moment.setDate(moment.getDate() + days);
			moment.setHours(hours, minutes, 0, 0);
			if (moment.getTime() > after) found.push(moment.getTime());
		}
	return Math.min(...found);
}

/** The first moment at or after `time` on one of `days` (0 is Sunday): `time` itself when its day is one. */
export function onDays(time: number, days: readonly number[] | undefined): number {
	if (days === undefined || days.length === 0) return time;
	const moment = new Date(time);
	for (let step = 0; step < 8 && !days.includes(moment.getDay()); step++) {
		moment.setDate(moment.getDate() + 1);
		moment.setHours(0, 0, 0, 0);
	}
	return moment.getTime();
}

/** The first of the times of day after a moment that falls on one of `days`. */
function followingOn(times: readonly string[], after: number, days: readonly number[] | undefined): number {
	let moment = following(times, after);
	for (let step = 0; step < 8 && days !== undefined && !days.includes(new Date(moment).getDay()); step++) moment = following(times, moment);
	return moment;
}

/**
 * When an updater runs next, and why. A time already past means now: that is how a start catches up. A retry is not
 * held to `days`: it finishes a run that was due.
 */
export function next(plan: Plan, kept: Kept): { at: number; why: Why } {
	if (kept.ranAt === undefined) return { at: 0, why: "schedule" };
	const ranAt = kept.ranAt;
	const times: { at: number; why: Why }[] = [];
	if (plan.every !== undefined) times.push({ at: onDays(ranAt + plan.every, plan.days), why: "schedule" });
	if (plan.at !== undefined) times.push({ at: followingOn(plan.at, ranAt, plan.days), why: "schedule" });
	const retry = plan.retries[kept.failures - 1];
	if (retry !== undefined) times.push({ at: ranAt + retry, why: "retry" });
	if (times.length === 0) return { at: Number.POSITIVE_INFINITY, why: "schedule" };
	return times.reduce((first, one) => (one.at < first.at ? one : first));
}

/** How an updater's run is fenced, in a sentence the window can show as it is. */
function fenceOf(plan: Plan | undefined, kept: Kept): { fenced: boolean; unfenced: "runs" | "before" | null; words: string } {
	if (plan?.needs.runs === true)
		return { fenced: false, unfenced: "runs", words: "It starts other programs (runs = true), so it is not fenced: it runs with the brain's rights, its environment and every file." };
	if (kept.before === true)
		return { fenced: false, unfenced: "before", words: "It is from before updaters were fenced and runs with the brain's rights until it is changed." };
	return { fenced: true, unfenced: null, words: "It reaches only its own folder, the network, its data, the secrets it names and what it declares." };
}

const fenceFor = (kept: Kept): Fence => ({ fenced: kept.before !== true });

function announce(): void {
	publish(
		"updates",
		Object.fromEntries(
			[...entries].map(([space, { plan, invalid, kept, running }]) => {
				const fence = fenceOf(plan, kept);
				const coming = plan === undefined ? undefined : next(plan, kept);
				return [
					space,
					{
						name: nameOf(space),
						cadence: plan?.label ?? null,
						paused: kept.paused === true,
						secrets: [...(plan?.secrets ?? [])],
						running: running !== undefined,
						ranAt: kept.ranAt ?? null,
						okAt: kept.okAt ?? null,
						error: invalid ?? kept.error ?? null,
						changedAt: kept.changedAt ?? null,
						seenAt: kept.seenAt ?? null,
						next: coming === undefined || !Number.isFinite(coming.at) ? null : coming.at,
						failures: kept.failures,
						keys: [...kept.keys],
						days: plan?.days === undefined ? null : [...plan.days],
						retries: plan === undefined ? null : [...plan.retries],
						timeout: plan?.timeout ?? null,
						// What it declared it reaches, and whether that is fenced, said plainly.
						needs: plan === undefined ? null : { reads: [...plan.needs.reads], writes: [...plan.needs.writes], runs: plan.needs.runs, env: [...plan.needs.env] },
						fenced: fence.fenced,
						unfenced: fence.unfenced,
						fence: fence.words,
						// The last run whole: why it ran, what it printed, wrote and changed, how long it took.
						last: (kept.last ?? null) as unknown as Json,
					},
				];
			}),
		),
	);
}

/** The name the sidebar shows for a space, for a notification's title. */
export function nameOf(space: string): string {
	try {
		const source = readFileSync(join(LIVE, "spaces", space, "main.js"), "utf8");
		return /^export\s+const\s+name\s*=\s*(["'`])(.+?)\1/m.exec(source)?.[2] ?? space;
	} catch {
		return space;
	}
}

type Posted = { n: number; space: string; chat?: number; title: string; subtitle: string; body: string; device?: string; except?: string[] } & Extra;

/**
 * What a notification may carry beyond its words, each left out unless given: `sound` (true for the system's, or the
 * name of one in /System/Library/Sounds), `thread` (notifications with the same one are grouped), `level` ("passive"
 * shows it without a sound or a banner, "active" as usual), `actions` (up to four buttons; `reply: true` makes one a
 * field to type in) and `tag` (comes back with the answer). An answer (a button, a reply) is the topic
 * `notifications/answered` and the bus message `notification` in that window: nothing is done with it by itself.
 */
export type Extra = {
	sound?: boolean | string;
	thread?: string;
	level?: "passive" | "active";
	actions?: { id: string; title: string; reply?: boolean; destructive?: boolean }[];
	tag?: string;
};

/** The extras a caller gave, checked and cut to size; anything else is dropped. */
export function extraOf(params: Record<string, unknown>): Extra {
	const extra: Extra = {};
	if (params.sound === true || (typeof params.sound === "string" && params.sound !== "" && !/[\\/]/.test(params.sound))) extra.sound = params.sound;
	if (typeof params.thread === "string" && params.thread !== "") extra.thread = params.thread.slice(0, 120);
	if (params.level === "passive" || params.level === "active") extra.level = params.level;
	if (typeof params.tag === "string" && params.tag !== "") extra.tag = params.tag.slice(0, 120);
	if (Array.isArray(params.actions)) {
		const actions = params.actions
			.filter((one): one is Record<string, unknown> => one !== null && typeof one === "object" && typeof one.id === "string" && one.id !== "" && typeof one.title === "string")
			.slice(0, 4)
			.map((one) => ({ id: String(one.id).slice(0, 60), title: String(one.title).slice(0, 40), ...(one.reply === true ? { reply: true } : {}), ...(one.destructive === true ? { destructive: true } : {}) }));
		if (actions.length > 0) extra.actions = actions;
	}
	return extra;
}

/** The answers to notifications (a button pressed, a reply typed), the newest few: `{ n, items: [{ n, space, chat?, action, reply?, tag?, at }] }`. */
const answered: { n: number; space: string; chat?: number; action: string; reply?: string; tag?: string; at: number }[] = [];
let answers = 0;
seed("notifications/answered", { n: 0, items: [] });

/** A window says the person answered a notification. */
export function notificationAnswered(answer: { space?: unknown; chat?: unknown; action?: unknown; reply?: unknown; tag?: unknown }): void {
	if (typeof answer.action !== "string" || answer.action === "") return;
	answered.push({
		n: ++answers,
		space: typeof answer.space === "string" ? answer.space : "",
		...(typeof answer.chat === "number" ? { chat: answer.chat } : {}),
		action: answer.action.slice(0, 60),
		...(typeof answer.reply === "string" ? { reply: answer.reply.slice(0, 4000) } : {}),
		...(typeof answer.tag === "string" ? { tag: answer.tag } : {}),
		at: Date.now(),
	});
	answered.splice(0, Math.max(0, answered.length - 20));
	publish("notifications/answered", { n: answers, items: answered } as unknown as Json);
}
/** The newest notifications this computer's window posts (`host/notify`, `src/notify.rs`): it posts those it has not. */
const posted: Posted[] = [];
/**
 * Every notification, with who it is for (`notifications/all`): `device`, the one window that shows it ("host" for
 * this computer, else a paired device's id), and `except`, the ones that do not. This computer's share is `host/notify`
 * as before; a window of another device follows this topic to show its own.
 */
const all: Posted[] = [];
let numbered = 0;
seed("notifications/all", { items: [] });

/**
 * Who a notification is for: `device` alone, else every window but `except`. A window of another device posts only
 * what names it, or `device: "all"` (every window, this computer's too, but `except`): one with no aim stays this
 * computer's, as it always was (`src/notify.rs`, `aimed_at`).
 */
export type Aim = { device?: string; except?: readonly string[] };
const reaches = (aim: Aim, by: string) =>
	aim.device === undefined || aim.device === "all" ? !(aim.except ?? []).includes(by) : aim.device === by;

/**
 * Shows a notification of the system, posted by the app (`src/notify.rs`), so it carries Spaces' icon and a click
 * opens the space. The space's name is its title (`heading`, else "Spaces", for none), `title` what happened, `body`
 * more of it. With `chat`, a click opens that conversation, in its space's notch when it has a space.
 */
export function notify(space: string, title: string, body: string, chat?: number, heading?: string, aim: Aim = {}, extra: Extra = {}): void {
	const top = space === "" ? heading || "Spaces" : nameOf(space);
	const item: Posted = {
		n: ++numbered,
		space,
		...(chat === undefined ? {} : { chat }),
		title: top.slice(0, 80),
		subtitle: title.slice(0, 120),
		body: body.slice(0, 240),
		...(aim.device === undefined ? {} : { device: aim.device }),
		...(aim.except === undefined || aim.except.length === 0 ? {} : { except: [...aim.except] }),
		...extra,
	};
	all.push(item);
	all.splice(0, Math.max(0, all.length - 10));
	publish("notifications/all", { items: all } as unknown as Json);
	if (!reaches(aim, "host") || (chat !== undefined && process.env.SPACES_DEV_MODEL)) return;
	posted.push(item);
	posted.splice(0, Math.max(0, posted.length - 10));
	publish("host/notify", { items: posted } as unknown as Json);
}

/**
 * Answers a call of an updater to a method an addition adds. Only those: the brain's own methods stay closed, and so
 * are the agent, commands, secrets, conversations and the app, whatever an addition is named, since what an updater
 * fetched is someone else's text.
 */
async function callAdded(space: string, params: Record<string, Json>): Promise<Json> {
	const method = params.method;
	if (typeof method !== "string") throw new Error("call(method, params) needs the name of a method");
	if (CLOSED.some((prefix) => method.startsWith(prefix)) || isHostOnly(method) || !addedMethod(method))
		throw new Error(`an updater may call only a method an addition to the brain adds (brain/<name>.mjs); "${method}" is not one`);
	const given = params.params;
	return invoke(method, given !== null && typeof given === "object" && !Array.isArray(given) ? given : {});
}

async function once(space: string, entry: Entry, why: Why): Promise<Outcome> {
	const started = Date.now();
	const wrote = new Set<string>();
	const changed = new Set<string>();
	let noticed = false;
	let error: string | undefined;
	let log = "";
	// One that could not be read (a describe that timed out on a busy start) is read again when the person asks.
	if (entry.plan === undefined && entry.invalid !== undefined && why === "asked") await describeAgain(space, entry);
	const plan = entry.plan;
	const secrets: Record<string, string> = {};
	/** Every value it held or made, to hide: a renewed one too. */
	const hidden: [string, string][] = [];
	for (const name of plan?.secrets ?? []) {
		const value = getSecret(name);
		if (value === undefined) error ??= `it needs the secret "${name}", which is not stored yet`;
		else ((secrets[name] = value), hidden.push([name, value]));
	}
	if (plan === undefined) error = entry.invalid ?? "there is no updater";
	if (error === undefined) {
		let notices = 0;
		const run = await runUpdater(file(space), {
			secrets,
			files: plan?.follows ?? [],
			timeout: plan?.timeout ?? 0,
			needs: plan?.needs ?? { reads: [], writes: [], runs: false, env: [] },
			fence: fenceFor(entry.kept),
			context: { space, why, last: (entry.kept.last ?? null) as unknown as Json },
			onCall: (method, params) => as(`update:${space}`, async () => {
				// Taken away while it ran (deleted, or deleted and brought back): what it still says is no longer wanted.
				if (entries.get(space) !== entry) throw new Error("this updater was removed while it ran");
				if (method === "secret.replace") {
					const name = String(params.name);
					if (!Object.hasOwn(secrets, name)) throw new Error(`an updater replaces only a secret it declares; got "${name}"`);
					if (typeof params.value !== "string") throw new Error("a secret is text");
					hidden.push([name, params.value.trim()]);
					return replaceSecret(name, params.value);
				}
				if (method === "data.get") return getData(host.harness(), params.key as string, host.context);
				// What comes from outside stays in the keys of the space that fetched it.
				const own = (key: unknown): string => {
					checkKey(key);
					if (!key.startsWith(`${space}/`))
						throw new Error(`an updater writes only its own space's keys ("${space}/..."); got "${key}"`);
					wrote.add(key);
					return key;
				};
				if (method === "data.commit") {
					for (const write of Array.isArray(params.writes) ? params.writes : []) own((write as { key?: unknown } | null)?.key);
					const result = await commitData(host.harness(), params, host.context);
					if (result.ok) for (const key of result.changed) changed.add(key);
					return result;
				}
				if (method === "data.set" || method === "data.add" || method === "data.edit" || method === "data.insert") {
					const key = own(params.key);
					if (method === "data.insert") {
						const inserted = await insertData(host.harness(), key, params.record ?? null, host.context);
						if (inserted) changed.add(key);
						return inserted;
					}
					if (method === "data.edit") {
						const count = await editData(host.harness(), key, edits(params.edits), host.context);
						if (count > 0) changed.add(key);
						return count;
					}
					if (method === "data.add") {
						changed.add(key);
						return addData(host.harness(), key, Array.isArray(params.records) ? params.records : [], host.context);
					}
					const before = await getData(host.harness(), key, host.context);
					if (JSON.stringify(before) !== JSON.stringify(params.value ?? null)) {
						await setData(host.harness(), key, params.value ?? null, host.context);
						changed.add(key);
					}
					return null;
				}
				if (method === "notify") {
					if (++notices > NOTICES) throw new Error(`one run may notify ${NOTICES} times at most`);
					noticed = true;
					const chat = typeof params.chat === "number" ? params.chat : undefined;
					const heading = typeof params.heading === "string" ? params.heading : undefined;
					if (host.notifications(space)) notify(space, params.title as string, params.body as string, chat, heading, {}, extraOf(params));
					return null;
				}
				if (method === "call") return callAdded(space, params);
				throw new Error(`an updater cannot call "${method}"`);
			}),
		});
		// A secret never leaves in what the run printed or threw: those reach the agent, the log and the window.
		const hide = (text: string) =>
			hidden.reduce(
				(shown, [name, value]) =>
					value.length < 4 ? shown : shown.split(value).join(`[secret ${name}]`).split(encodeURIComponent(value)).join(`[secret ${name}]`),
				text,
			);
		error = run.error === undefined ? undefined : hide(run.error);
		log = hide(run.log);
	}
	const kept = entry.kept;
	kept.ranAt = started;
	kept.keys = [...new Set([...kept.keys, ...wrote])].sort();
	if (changed.size > 0 || noticed) kept.changedAt = Date.now();
	if (error === undefined) {
		kept.okAt = Date.now();
		kept.error = undefined;
		kept.failures = 0;
	} else {
		// The first lines say what failed; the rest is where.
		kept.error = error.split("\n").slice(0, 3).join("\n").slice(0, 400);
		kept.failures += 1;
		console.error(`the updater of ${space} failed: ${kept.error}`);
	}
	const outcome: Outcome = { ok: error === undefined, error, log, wrote: [...wrote], changed: [...changed], ms: Date.now() - started };
	kept.last = { ...outcome, why, at: started };
	return outcome;
}

/**
 * Runs a space's updater now, for `why` ("asked" when the person or the agent asks). While it is running, another
 * call waits for the same run.
 */
export function runUpdate(space: string, why: Why = "asked", reviewedHash?: string): Promise<Outcome> {
	const entry = entries.get(space);
	if (entry === undefined) return Promise.reject(new Error(`the space "${space}" has no published ${UPDATER}`));
	// A connected request cannot join, queue behind, or re-describe a different updater.
	if (reviewedHash !== undefined && (entry.running || !entry.plan || entry.kept.hash !== reviewedHash ||
		createHash("sha256").update(readFileSync(file(space))).digest("hex") !== reviewedHash)) throw Error("Updater busy or changed");
	// The run under way is of a source changed since: the caller (a publish) wants the run of the new one, after it.
	if (entry.running !== undefined && entry.runningHash !== entry.kept.hash)
		return entry.running.then(
			() => runUpdate(space, why),
			() => runUpdate(space, why),
		);
	if (entry.running === undefined) {
		const hash = entry.kept.hash;
		entry.runningHash = hash;
		entry.running = once(space, entry, entry.fresh === true && why !== "asked" ? "published" : why).finally(() => {
			entry.running = undefined;
			entry.runningHash = undefined;
			// Published again while it ran: what it recorded is the old source's, and the new one runs at once.
			const stale = entry.kept.hash !== hash;
			if (stale) {
				entry.kept.ranAt = undefined;
				entry.kept.failures = 0;
			} else entry.fresh = undefined;
			save();
			announce();
			// A file it follows changed while it ran, whoever started it: one more run reads that change.
			const again = entry.again === true;
			entry.again = false;
			if (stale) void runUpdate(space, "published").catch(() => undefined);
			else if (again) changed(space);
		});
		announce();
	}
	return entry.running;
}

/** Reads an updater that could not be read again, as `readUpdaters` does. */
async function describeAgain(space: string, entry: Entry): Promise<void> {
	try {
		entry.plan = await describe(file(space), fenceFor(entry.kept));
		entry.invalid = undefined;
		watch();
	} catch (error) {
		entry.invalid = error instanceof Error ? error.message : String(error);
	}
}

/** A secret was stored: the updaters that name it and are failing run again now, instead of at their next turn. */
function secretGiven(name: string): void {
	for (const [space, entry] of entries)
		if (entry.plan?.secrets.includes(name) && entry.kept.error !== undefined && !entry.kept.paused && entry.running === undefined)
			void runUpdate(space, "retry").catch(() => undefined);
}

let reading: Promise<unknown> = Promise.resolve();
/**
 * Brings the updaters in step with the published app, after a start and after every publish. Returns the spaces
 * whose updater is new or was changed: those run at once, whatever their cadence.
 */
export function readUpdaters(): Promise<string[]> {
	const result = reading.then(async () => {
		const kept = load();
		const fresh: string[] = [];
		const spaces = listSpaces().filter((space) => existsSync(file(space)));
		for (const [space, entry] of [...entries])
			if (!spaces.includes(space)) {
				for (const [path, listener] of entry.watching ?? []) unwatchFile(path, listener);
				entries.delete(space);
			}
		for (const space of spaces) {
			const hash = createHash("sha256").update(readFileSync(file(space))).digest("hex");
			const entry = entries.get(space) ?? { kept: kept[space] ?? { failures: 0, keys: [], fenced: true } };
			entries.set(space, entry);
			// A record from a brain before the fence: that updater keeps running as it did until its file changes.
			if (entry.kept.fenced !== true) {
				entry.kept.fenced = true;
				if (entry.kept.hash === hash) entry.kept.before = true;
			}
			if (entry.kept.hash === hash && (entry.plan !== undefined || entry.invalid !== undefined)) continue;
			if (entry.kept.hash !== hash) entry.kept.before = undefined;
			try {
				entry.plan = await describe(file(space), fenceFor(entry.kept));
				entry.invalid = undefined;
			} catch (error) {
				entry.plan = undefined;
				entry.invalid = error instanceof Error ? error.message : String(error);
			}
			if (entry.kept.hash !== hash) {
				entry.kept.hash = hash;
				entry.kept.failures = 0;
				// As if it had never run, so the next look at the clock runs it.
				entry.kept.ranAt = undefined;
				entry.fresh = true;
				fresh.push(space);
			}
		}
		watch();
		save();
		announce();
		return fresh;
	});
	reading = result.catch(() => undefined);
	return result;
}

/**
 * A file an updater follows changed. It runs once the change settles, and once more after a run that was under way,
 * so the last change is always read.
 */
function changed(space: string): void {
	const entry = entries.get(space);
	if (entry === undefined || entry.kept.paused) return;
	if (entry.running !== undefined) return void (entry.again = true);
	if (entry.soon !== undefined) clearTimeout(entry.soon);
	entry.soon = setTimeout(() => {
		entry.soon = undefined;
		// A change that comes while this runs sets `again`, which the end of the run reads (`runUpdate`).
		void runUpdate(space, "follows").catch(() => undefined);
	}, SETTLE);
}

/** Looks at the files each updater follows, and at no others. A file that is not there yet is looked at until it is. */
function watch(): void {
	for (const [space, entry] of entries) {
		const wanted = new Set(entry.plan?.follows ?? []);
		for (const [path, listener] of entry.watching ?? [])
			if (!wanted.has(path)) (unwatchFile(path, listener), entry.watching?.delete(path));
		for (const path of wanted) {
			entry.watching ??= new Map();
			if (entry.watching.has(path)) continue;
			const listener = (now: Stats, before: Stats) => {
				if (now.mtimeMs !== before.mtimeMs || now.size !== before.size) changed(space);
			};
			watchFile(path, { interval: LOOK, persistent: false }, listener);
			entry.watching.set(path, listener);
		}
	}
}

/** Runs every updater whose time has come. */
function tick(): void {
	const now = Date.now();
	let moved = false;
	for (const entry of entries.values()) moved = settleClock(entry.kept, now) || moved;
	if (moved) (save(), announce());
	for (const [space, entry] of entries) {
		if (entry.plan === undefined || entry.running !== undefined || entry.kept.paused) continue;
		const coming = next(entry.plan, entry.kept);
		if (coming.at <= now) void runUpdate(space, entry.fresh === true ? "published" : coming.why).catch(() => undefined);
	}
}

/**
 * Times kept from when the clock was ahead (a wrong time, a VM, a manual change) are set to now once it was set back,
 * so the space does not say it was updated in the future and its next run is not put off until the clock catches up.
 * Whether one was moved.
 */
export function settleClock(kept: Kept, now: number): boolean {
	let moved = false;
	for (const key of ["ranAt", "okAt", "changedAt", "seenAt"] as const)
		if ((kept[key] ?? 0) > now) ((kept[key] = now), (moved = true));
	return moved;
}

/** Stops a space's updater from running by itself, or lets it again. Let again, it catches up at once if due. */
export function pause(space: string, paused: boolean): void {
	const entry = entries.get(space);
	if (entry === undefined) throw new Error(`the space "${space}" has no published ${UPDATER}`);
	entry.kept.paused = paused || undefined;
	save();
	announce();
	if (!paused) tick();
}

/** The person is looking at a space: what its updater changed is no longer news. */
export function seen(space: string): void {
	const entry = entries.get(space);
	if (entry === undefined) return;
	entry.kept.seenAt = Date.now();
	save();
	announce();
}

/** Which space fetched a key's value from outside, if one did. */
export function fetchedBy(key: string): string | undefined {
	for (const [space, entry] of entries) if (entry.kept.keys.includes(key)) return space;
	return undefined;
}

/**
 * What the agent is told of the updaters: each one's cadence and whether its last run worked. It holds no times or
 * counts, because it is part of the agent's instructions: every change to it adds a patch to each conversation's
 * history, and a clock here added one every minute.
 */
export function updatersReport(): string {
	return [...entries]
		.map(([space, { plan, invalid, kept }]) => {
			if (plan === undefined) return `- ${space}: not running, ${invalid}`;
			if (kept.paused) return `- ${space}: ${plan.label}, paused by the person in Settings (it still runs with run_update)`;
			const last =
				kept.ranAt === undefined
					? "has not run yet"
					: kept.error === undefined
						? "its last run worked"
						: "its last run failed (run_update shows why)";
			return `- ${space}: ${plan.label}, ${last}`;
		})
		.join("\n");
}

export async function startUpdates(from: UpdatesHost): Promise<void> {
	host = from;
	seed("updates", {});
	onSecretSet(secretGiven);
	await readUpdaters();
	tick();
	// The brain is kept alive by its clients; the clock alone does not hold a process (a test) open.
	setInterval(tick, TICK).unref();
}
