// The brain's start: what the window needs to open, and nothing else.
//
// The window waits for its first answer before it shows anything, so this file loads only a few small modules, makes
// the published app ready, and answers `ready` and the topics that are known from the files alone (the spaces, the
// published commit). The rest of the brain (pi, the models, the conversations: `brain.ts`) takes a second or two to
// load, and loads while the window already draws; a request for something it adds waits for it (`rpc.ts`).
// Measured 2026-11-23: the first answer came 2.8 s after the start when everything loaded first.
// First, so every module after it is read compiled from the last start (`compile-cache.ts`).
import { compiled } from "./compile-cache.ts";
import { mark } from "./start-log.ts";
import { behindOriginal, ensureApp, head, listPlaced, listSpaces, listSpaceSettings } from "./app.ts";
import { provideGit } from "./git.ts";
import { existsSync, readFileSync } from "node:fs";
import { flushCompileCache } from "node:module";
import { CHATS_KEPT, ensureHome, HOME, LIVE, SETTINGS_KEPT, SOCKET } from "./home.ts";
import { anotherBrain } from "./recover.ts";
import { caller, handle, type Json, serve } from "./rpc.ts";
import { seedSecrets } from "./secrets.ts";
import { loginEnv } from "./shell.ts";
import { current, follow, has, seed } from "./topics.ts";
import { installAtStart } from "./update.ts";

// One brain per home: a second one would write the same storage as the first (`recover.ts`). The window that started
// this one exits on its own when it cannot hold the home (`src/home_lock.rs`); this covers a brain started another way.
mark("node runs");
if (await anotherBrain(SOCKET)) {
	console.error(`another brain already serves ${HOME}; this one does not start`);
	process.exit(3);
}

// A new version downloaded in an earlier run takes this one's place before the window shows anything (`update.ts`).
if (await installAtStart()) {
	// The installer ends the window in a moment, and waits for this process too.
	await new Promise((resolve) => setTimeout(resolve, 1000));
	process.exit(0);
}

// A git that works, before the first `git init` (`git.ts`).
provideGit();
// Read while the app is made ready and the rest loads: nothing before the models needs more than /usr/bin.
void loginEnv();
ensureHome();
await ensureApp();
mark("app ensured");
seed("spaces", listSpaces());
seed("space-settings", listSpaceSettings());
seed("space-hints", listPlaced());
seed("published", null);
seedSecrets();
// The settings as the last run left them: the window draws with them at once (the model, whether a provider is
// connected), and `brain.ts` publishes what is true now a second or two later, when it differs. Without them home
// waited for the person's login shell and every provider's sign-in check before it showed anything.
try {
	if (existsSync(SETTINGS_KEPT)) seed("settings", JSON.parse(readFileSync(SETTINGS_KEPT, "utf8")) as Json);
} catch {
	// A file cut short by a crash: the settings come when the brain has them.
}
// The conversations as the last run listed them, for the same reason: the window waits for them before it is shown,
// and the real list comes only once pi has loaded (`chats.ts` publishes it then, when it differs).
try {
	if (existsSync(CHATS_KEPT)) {
		const kept = JSON.parse(readFileSync(CHATS_KEPT, "utf8")) as { chats?: Json; assistants?: Json };
		if (Array.isArray(kept.chats)) seed("chats", kept.chats);
		if (kept.assistants !== null && typeof kept.assistants === "object") seed("assistants", kept.assistants);
	}
} catch {
	// Cut short by a crash: the list comes when the storage is open.
}
// Which commit the window runs. The app reads it to offer taking back the change a conversation just made.
seed("app", { commit: await head(), behind: behindOriginal() ?? null });

// The host: where the published app is. Its window asks this first, and shows nothing before the answer.
let asked: () => void = () => undefined;
const firstAsked = new Promise<void>((resolve) => (asked = resolve));
handle("ready", () => {
	asked();
	mark("ready asked");
	return { live: LIVE, app: current("app").rev };
}, "What a window asks first: where the published app is, { live, app (its revision) }.");
// Everything that changes is a topic (`chats`, `chat/<id>`, `spaces`, `settings`, `data/<key>`), and this is how a
// client follows one. A topic `brain.ts` has still to seed is answered as soon as it is there (`follow`).
handle("watch", async (params) => {
	if (typeof params.topic !== "string") throw new Error('"topic" must be a string');
	// What one device is shown is for that device and this computer only (`shown.ts`).
	const by = caller();
	for (const own of ["shown/", "through/", "spaces/", "refused/", "ui/", "look/", "stage/"])
		if (params.topic.startsWith(own) && by !== "host" && params.topic !== `${own}${by}`) throw new Error("another device's topic");
	const rev = typeof params.rev === "number" ? params.rev : 0;
	return follow(params.topic, rev, typeof params.epoch === "string" ? params.epoch : undefined);
}, "Follows a topic: { topic, rev, epoch? } gives { value, rev, epoch } when the revision differs or the brain has restarted. brain.describe lists every topic.");

// A window that switches to another computer's Spaces (`switch_to` in `src/kernel.rs`) asks this brain to stay: its
// spaces' updaters, the phone and the agents go on, and the window of the other computer holds it (`brain.hold`) for as
// long as that window runs. A window of this home that comes back takes it up over its socket (`Brain::spawn`).
let staying = false;
const holders = new Set<number>();
handle("brain.stay", () => {
	staying = true;
	return null;
}, "Keeps this brain running once its window closes, while a window of another computer's Spaces on this Mac holds it.");
handle("brain.hold", (params) => {
	if (typeof params.pid === "number") holders.add(params.pid);
	return null;
}, "Holds a staying brain for as long as the process { pid } runs.");
const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};
/** Once its window has closed, a staying brain runs for as long as a holder does, and waits `GRACE` without one: the
 * next window takes a few seconds to start, and a window that starts again (a reload, an update) holds it anew. */
const GRACE = 30_000;
const released = async (): Promise<void> => {
	let empty = Date.now();
	for (;;) {
		for (const pid of holders) if (!alive(pid)) holders.delete(pid);
		if (holders.size > 0) empty = Date.now();
		else if (Date.now() - empty > GRACE) return;
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
};

// The window says when it is shown (`src/ready.rs`): its sidebar and the place it opened on are drawn.
let shown: () => void = () => undefined;
const firstShown = new Promise<void>((resolve) => (shown = resolve));
handle("brain.shown", () => {
	shown();
	return null;
}, "What the window says once it is shown at start: the brain loads the rest of itself after it.");

// An explicit headless home keeps serving its private socket after the launching shell exits.
const closed = process.env.SPACES_HEADLESS === "1" ? new Promise<void>((resolve) => {
 process.once("SIGINT", () => resolve());
 process.once("SIGTERM", () => resolve());
}) : serve();
// The window's `ready` is answered before the rest starts to load, which keeps this process busy for long stretches:
// it was answered half a second later when it arrived in the middle of that. A client that never asks is not waited for.
await Promise.race([firstAsked, new Promise((resolve) => setTimeout(resolve, 200))]);
// Loading the rest blocks this process for about half a second (pi is compiled and run), and every request the window
// makes meanwhile waits behind it: the window was shown only once it was all in. So when what the window waits for to
// be shown is already here (its spaces, and the conversations the last run kept), the rest loads once it is shown, or
// after `SHOWN_WAIT` at most, for a window that never says it (an older one, a script on the socket). Measured
// 2026-12-11 (`scripts/cold-start.sh`): see docs/notes/brain.md.
const SHOWN_WAIT = 1500;
if (has("chats")) await Promise.race([firstShown, new Promise((resolve) => setTimeout(resolve, SHOWN_WAIT))]);
mark("loading the rest");
const brain = await import("./brain.ts");
// Written now, not only at a clean exit: a brain that is stopped by its window's end would never write it.
if (compiled) flushCompileCache();
await closed;
if (staying) await released();
await brain.stop();
process.exit(0);
