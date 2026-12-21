// Pictures of the window, so the agent can look at what it made instead of guessing.
//
// The host takes the picture itself (src/look.rs): the brain asks through a topic, and the host answers with
// `host.looked` once the file is written. A picture of the person's window is asked for on `host/look`. A picture of
// one space is drawn on a stage instead (`host/stage`, src/kernel.rs): a window of its own that is never on screen,
// as large as the person's sheet, so the person's window is not moved to the space to be pictured.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { HOME } from "./home.ts";
import type { Json } from "./rpc.ts";
import { current, publish } from "./topics.ts";

const LOOKS = join(HOME, "looks");

type Answer = { readonly path?: string; readonly paths?: readonly string[]; readonly pictures?: readonly string[]; readonly cut?: boolean; readonly error?: string };
const waiting = new Map<number, (answer: Answer) => void>();
/** The device each look was asked of, when it was asked of a paired device's window rather than this computer's. */
const askedOf = new Map<number, string>();
let asked = 0;

/** What the window answered. */
export function looked(n: number, answer: Answer, by = "host"): void {
	// A look asked of one device is answered by that device alone; any other answer for it is not heard.
	if ((askedOf.get(n) ?? "host") !== by) return;
	waiting.get(n)?.(answer);
	waiting.delete(n);
	askedOf.delete(n);
}

/** The sheet of the person's window: the window less the sidebar and the glass around. */
function sheet(): { width: number; height: number } {
	const window = current("window").value as { width?: number; height?: number } | null;
	return {
		width: Math.max(560, Math.round((window?.width ?? 1040) - 264 - 8)),
		height: Math.max(420, Math.round((window?.height ?? 720) - 8 - 8)),
	};
}

/** A picture in base64. The host writes it no larger than the model needs (`SIDE` in src/look.rs). */
async function shrink(path: string): Promise<string> {
	return readFileSync(path).toString("base64");
}

/** The most pages one look of a space returns. */
const PAGES = 6;

/**
 * Pictures as JPEGs in base64. Of the person's window as it is drawn now: one. With `space`, of that space alone and
 * whole, drawn as wide as their sheet (or `width`): a tall space comes as pages one sheet high, top first, since one
 * picture of it shrunk to fit would be too small to read. With `page`, of that page of the space (its file under
 * `pages/`, given the `id`). Throws when nothing answers.
 */
export function look(
	space?: string,
	width?: number,
	page?: { page: string; id?: string },
	tray = false,
	how: Played = {},
	device?: string,
): Promise<{ pages: string[]; cut: boolean }> {
	const turn = queue.then(() => take(space, width, page, tray, how, device));
	queue = turn.catch(() => undefined);
	return turn;
}

/**
 * One look at a time. The host draws one stage at a time, and the topics that ask it (`stage`, `host/stage`,
 * `host/look`) hold only the newest request: looks asked for together would overwrite each other, and all but the
 * last would wait for an answer that never comes.
 */
let queue: Promise<unknown> = Promise.resolve();

/** Asks the window for a picture with `send(n)` and waits for its answer. */
function ask(send: (n: number) => void, device?: string): Promise<Answer> {
	const n = ++asked;
	if (device !== undefined) askedOf.set(n, device);
	return new Promise<Answer>((resolve) => {
		const timer = setTimeout(() => {
			waiting.delete(n);
			askedOf.delete(n);
			resolve({ error: device === undefined ? "no window answered" : "the window that asked did not answer" });
		}, 20_000);
		waiting.set(n, (answer) => {
			clearTimeout(timer);
			resolve(answer);
		});
		send(n);
	});
}

/**
 * A picture of the person's window as it is drawn now, at the window's own size, written as a PNG at `path`: for
 * the window itself (a space dissolving as it is deleted), not for the agent. Taken at once, between looks.
 */
export function pictureWindow(path: string): Promise<void> {
	const turn = queue.then(async () => {
		const answer = await ask((n) => publish("host/look", { n, path, full: true }));
		if (answer.error !== undefined) throw new Error(answer.error);
	});
	queue = turn.catch(() => undefined);
	return turn;
}

/** The spaces a space is within, the outermost first: the stage draws it in their looks under its own. */
function within(space: string): string[] {
	const placed = (current("space-hints").value ?? {}) as Record<string, { within?: string | null } | undefined>;
	const line: string[] = [];
	for (let at = placed[space]?.within; typeof at === "string" && at !== space && !line.includes(at); at = placed[at]?.within) line.unshift(at);
	return line;
}

/** How a space is drawn on the stage: its width and the height of a picture, in points, how many pictures at most, and whether they are the pages of a print. */
type Staging = { width: number; height: number; pages: number; print?: boolean } & Played;

/**
 * What a look does before its picture: `steps` of input played into the stage as `dev.input` plays them (`click`,
 * `move` for a hover, `down`/`drag`/`up`, `scroll` with `dy`, `key` with `keystroke`, `text`, `touch`, `swipe`, and
 * `wait` with `ms`), in the stage's points; and `phone`, a stage that answers `host.phone()` as an iPhone does
 * (its safe areas, the bottom notch, the dock), at an iPhone's size unless `width` says otherwise.
 */
export type Played = { steps?: readonly Record<string, unknown>[]; phone?: boolean };

/** The kinds of step a look plays; anything else is refused before the stage is drawn. */
export const STEP_KINDS = ["move", "down", "up", "click", "drag", "scroll", "key", "text", "touch", "swipe", "wait", "exit", "pressure"] as const;
/** The most steps one look plays (`STEPS` in src/kernel.rs). */
export const MOST_STEPS = 40;
/** An iPhone's size in points, standing (`PHONE` in src/kernel.rs). */
export const PHONE = { width: 402, height: 874 } as const;

/** Checks steps of a look, and says what is wrong with the first that is not one. */
export function checkSteps(steps: readonly unknown[]): string | undefined {
	if (steps.length > MOST_STEPS) return `A look plays ${MOST_STEPS} steps at most.`;
	for (const [index, step] of steps.entries()) {
		const kind = step !== null && typeof step === "object" ? (step as Record<string, unknown>).type : undefined;
		if (typeof kind !== "string" || !(STEP_KINDS as readonly string[]).includes(kind))
			return `Step ${index + 1} is not one a look plays: its type is one of ${STEP_KINDS.join(", ")}.`;
	}
	return undefined;
}

/** Asks the host to draw `space` (or the person's window, without one) and resolves with its answer. */
function draw(path: string, space?: string, page?: { page: string; id?: string }, staging?: Staging, tray = false): Promise<Answer> {
	return ask((n) => {
		// `tray`: the panel under the menu bar's icon, while it is open (`src/tray.rs`).
		if (space === undefined || staging === undefined) publish("host/look", { n, path, ...(tray ? { tray: true } : {}) });
		else {
			publish("stage", { n, space, within: within(space), height: staging.height, ...(page === undefined ? {} : { page: page.page, ...(page.id === undefined ? {} : { id: page.id }) }) });
			publish("host/stage", {
				n,
				path,
				width: staging.width,
				height: staging.height,
				pages: staging.pages,
				...(staging.print === true ? { print: true } : {}),
				...(staging.phone === true ? { phone: true } : {}),
				...(staging.steps !== undefined && staging.steps.length > 0 ? { steps: staging.steps as Json[] } : {}),
			} as Json);
		}
	});
}

/** A sheet of paper's height over its width (A4). */
const PAPER = Math.SQRT2;
/** The most pages an export has. */
const EXPORT_PAGES = 60;

/**
 * A space, or a page of it, drawn whole for a PDF: as wide as the person's sheet, in pictures as tall as a sheet of
 * A4 at that width, broken where nothing is cut (`capture_page` in src/look.rs), at the full resolution of the display. Resolves with the files (JPEGs, top first), the width in
 * points, and whether the space went on past the last. The caller removes the files.
 */
export function drawForPrint(space: string, page?: { page: string; id?: string }): Promise<{ files: readonly string[]; width: number; cut: boolean }> {
	const turn = queue.then(async () => {
		mkdirSync(LOOKS, { recursive: true });
		const width = sheet().width;
		const answer = await draw(join(LOOKS, `${process.pid}-${++printed}-print.jpg`), space, page, {
			width,
			height: Math.round(width * PAPER),
			pages: EXPORT_PAGES,
			print: true,
		});
		const files = answer.paths ?? (answer.path === undefined ? [] : [answer.path]);
		if (answer.error !== undefined) throw new Error(answer.error);
		if (files.length === 0) throw new Error("nothing was drawn");
		return { files, width, cut: answer.cut === true };
	});
	queue = turn.catch(() => undefined);
	return turn;
}
let printed = 0;

async function take(space?: string, width?: number, page?: { page: string; id?: string }, tray = false, how: Played = {}, device?: string): Promise<{ pages: string[]; cut: boolean }> {
	if (device !== undefined) return takeOn(device, space, width, page, how);
	mkdirSync(LOOKS, { recursive: true });
	const path = join(LOOKS, `${process.pid}-${asked + 1}.jpg`);
	const size = how.phone === true ? PHONE : sheet();
	const staging = space === undefined ? undefined : { width: width ?? size.width, height: size.height, pages: PAGES, ...how };
	const answer = await draw(path, space, page, staging, tray);
	const made = answer.paths ?? (answer.path === undefined ? [] : [answer.path]);
	try {
		if (answer.error !== undefined) throw new Error(answer.error);
		const pages: string[] = [];
		for (const file of made) pages.push(await shrink(file));
		if (pages.length === 0) throw new Error("no picture was taken");
		return { pages, cut: answer.cut === true };
	} finally {
		for (const file of made) rmSync(file, { force: true });
	}
}

/** The device sizes it draws at when its window has not said (an iPhone's, else a laptop's sheet). */
const DEVICE_SHEET = { width: 780, height: 660 } as const;

/**
 * A look drawn by a paired device's window instead of this computer's: for a brain with no window of its own
 * (`HEADLESS`), whose conversation was written from that device. The device draws the space from the copy of this
 * brain's published app it mirrors, on a stage of its own, and sends the pictures back as bytes (`host.looked` with
 * `pictures`), never paths. It names the commit it must have drawn, so a copy behind the publish is refused there.
 * Steps are not played: they run live handlers, whose writes would land in this brain's data from a window that
 * only views it.
 */
async function takeOn(device: string, space: string | undefined, width: number | undefined, page: { page: string; id?: string } | undefined, how: Played): Promise<{ pages: string[]; cut: boolean }> {
	if (space === undefined) throw new Error("this brain has no window, so there is no window to picture: look at a space instead");
	if (how.steps !== undefined && how.steps.length > 0) throw new Error("steps are not played on another device's window: look without them");
	const size = how.phone === true ? PHONE : DEVICE_SHEET;
	const commit = (current("app").value as { commit?: unknown } | null)?.commit;
	const answer = await ask((n) => {
		publish(`stage/${device}`, { n, space, within: within(space), height: size.height, ...(page === undefined ? {} : { page: page.page, ...(page.id === undefined ? {} : { id: page.id }) }) });
		publish(`look/${device}`, {
			n,
			space,
			width: width ?? size.width,
			height: size.height,
			pages: PAGES,
			...(typeof commit === "string" ? { commit } : {}),
			...(how.phone === true ? { phone: true } : {}),
		} as Json);
	}, device);
	if (answer.error !== undefined) throw new Error(answer.error);
	const pages = [...(answer.pictures ?? [])];
	if (pages.length === 0) throw new Error("no picture was taken");
	return { pages, cut: answer.cut === true };
}
