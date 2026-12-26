// The rule every window of Spaces is built on: the brain holds the state, and the window a person presses in does the
// act. A window on another device (a phone, another Mac, a PC: a paired device, `remote.ts`) is a Spaces of its own
// that happens to be served by this brain. So whatever a press there sets off that a person would see or touch
// (a file opened in its app, a folder shown in Finder, a page in the browser, the file dialog, a notification's
// settings, a download) happens on that device, by that window, never on the computer the brain runs on. Before
// this (2026-11-27) pressing a picture on the PC opened Preview on the Mac.
//
// This file is the brain's half of it. A request from a paired device carries the device through everything it sets
// off (`fromDevice`, set by `answer` in rpc.ts and by a page's request forwarded from a device, pages.ts), and
// whatever would act on this computer asks `onlyHere` first, which refuses it for a device with a sentence that says
// what to do instead. The window's half is `host.save` and `host.pick` (src/theme.rs), `away()` and `openFile` in
// seed/lib/bus.js: it asks for the bytes (`files.read`) and opens its own copy.
import { AsyncLocalStorage } from "node:async_hooks";

const asking = new AsyncLocalStorage<string>();

/** The paired device whose request this work serves, or null for this computer's own window, scripts and work. */
export const device = (): string | null => asking.getStore() ?? null;

/** Older records identify a window directly. An addition or agent could have served any device. */
export function writerDevice(writer?: { by?: string | null; via?: string | null }): string | null | undefined {
	if (writer?.via !== undefined) return writer.via;
	const by = writer?.by;
	return by === "host" ? null : typeof by === "string" && by && !by.includes(":") ? by : undefined;
}

/** Runs `work` as set off by the paired device `id`. Unlike `as` (rpc.ts) nothing inside takes it away again. */
export const fromDevice = <T>(id: string, work: () => T): T => asking.run(id, work);

/** Runs `work` as this computer's own, whoever set it off: for what goes on after the request that started it. */
export const asThisComputer = <T>(work: () => T): T => asking.exit(work);

/**
 * Refuses `what` ("Showing a folder in Finder") when a paired device asked for it: it would happen on this computer,
 * in front of whoever sits there, not where it was pressed.
 */
export function onlyHere(what: string): void {
	if (device() === null) return;
	throw new Error(
		`${what} happens on the computer Spaces runs on, and this was asked from another device. ` +
			"A window on another device does it itself (files.read and host.save to open a file there, host.pick for its file dialog), or does not offer it (away() in lib/bus.js).",
	);
}
