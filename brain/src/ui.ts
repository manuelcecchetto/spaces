// Messages from the brain to the views of every copy of the app, such as { name: "open", value: "<space id>" } when
// the agent shows a space. Each copy passes them on to its own views (`src/bus.rs`); what the views send each other
// stays in their copy, and only where the person is ("here") comes here.
import { caller, type Json } from "./rpc.ts";
import { publish, seed } from "./topics.ts";

type Message = { readonly n: number; readonly name: string; readonly value: Json };

/** A reader that was busy for a moment finds the messages it missed here. */
const KEPT = 32;
const recent: Message[] = [];
let sent = 0;

seed("ui", { n: 0, recent: [] });

/** Where the person is, as the window last said: the space shown, if any, and the trail that led there. */
export type Here = {
	readonly space: string | null;
	/** The conversation open in full, if one is. */
	readonly chat: number | null;
	readonly trail: readonly { readonly home?: boolean; readonly space?: string; readonly page?: string; readonly id?: string; readonly title?: string }[];
};
const NOWHERE: Here = { space: null, chat: null, trail: [] };
/** Each window's own place, by who it is (`caller`): this computer's is "host". A phone looking at Diet does not put
 * the person at the Mac there. */
const places = new Map<string, Here>();
let here: Here = NOWHERE;
/** Where the person at the window `by` is: read `caller()` before the first await and pass it. */
/** The brain's own work (an updater, an addition) is at no window: it is told where this computer's person is. */
export const whereIs = (by = "host"): Here => places.get(by) ?? places.get("host") ?? NOWHERE;

/** Whether the window is in front, as the host last said (`host.active`). A run with no window is not. */
let active = false;
export const isActive = (): boolean => active;
/** Whether each window is in front, by who it is, as each said (`host.active`). */
const fronts = new Map<string, boolean>();
/** When each window last said where it is or whether it is in front. */
const saidAt = new Map<string, number>();

/** The window asking (`caller`) is in front or not. Only this computer's own says so for the `here` topic: a window of
 * another device keeps its own (`here/devices`), so it never mutes this computer's alerts. */
export function setActive(value: boolean, by = caller()): void {
	fronts.set(by, value);
	saidAt.set(by, Date.now());
	tellDevices();
	if (by !== "host") return;
	active = value;
	tell();
}

/** A device's windows all went away (`remote.ts`): it is no longer in front anywhere, its last place is kept. */
export function windowGone(by: string): void {
	if (!fronts.get(by)) return;
	fronts.set(by, false);
	tellDevices();
}

// Where the person is, as a topic: `{ active, space, chat, trail }`, for the app's additions (the agent's
// notifications, `seed/brain/alerts.mjs`, are for a person who is not looking).
seed("here", { active, ...here } as unknown as Json);
const tell = () => publish("here", { active, ...here } as unknown as Json);

// Every window's place, by who it is ("host" for this computer, else a paired device's id as in `remote/devices`):
// `{ [id]: { space, chat, trail, active, at } }`. What the app makes of it (faces on a space's row, "follow my
// phone", alerting only where the person is not looking) is the app's.
const everyWindow = (): Json => {
	const all: Record<string, Json> = {};
	for (const by of new Set([...places.keys(), ...fronts.keys()]))
		all[by] = { ...(places.get(by) ?? NOWHERE), active: fronts.get(by) ?? false, at: saidAt.get(by) ?? null } as unknown as Json;
	return all;
};
seed("here/devices", {});
const tellDevices = () => publish("here/devices", everyWindow());

export function emitUi(name: string, value: Json): void {
	// The window says where the person is after every step they take, so work started from a space knows the page.
	if (name === "here" && value !== null && typeof value === "object" && !Array.isArray(value)) {
		const told = value as { space?: unknown; chat?: unknown; trail?: unknown };
		const place = {
			space: typeof told.space === "string" ? told.space : null,
			chat: typeof told.chat === "number" ? told.chat : null,
			trail: Array.isArray(told.trail) ? (told.trail as Here["trail"]) : [],
		};
		const by = caller();
		places.set(by, place);
		saidAt.set(by, Date.now());
		tellDevices();
		// The `here` topic is this computer's window: whether its person is looking (`active`) is only known of it.
		if (by !== "host") return;
		here = place;
		tell();
		// The brain's to know: another copy of the app has a place of its own.
		return;
	}
	recent.push({ n: ++sent, name, value });
	recent.splice(0, Math.max(0, recent.length - KEPT));
	publish("ui", { n: sent, recent: [...recent] });
}

/** Messages for one device's window only (`ui/<device>`), by device: the agent's `show` for the window that asked. */
const addressed = new Map<string, Message[]>();
let sentTo = 0;

/**
 * Posts a message to the window of one paired device alone (`ui/<device>`, which only that device may follow): the
 * agent shows a space where the person who asked is, not on every window of this brain.
 */
export function emitUiTo(device: string, name: string, value: Json): void {
	const list = addressed.get(device) ?? [];
	list.push({ n: ++sentTo, name, value });
	list.splice(0, Math.max(0, list.length - KEPT));
	addressed.set(device, list);
	publish(`ui/${device}`, { n: sentTo, recent: [...list] });
}
