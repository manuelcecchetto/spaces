// The brain's start: what the window needs to open, and nothing else.
//
// The window waits for its first answer before it shows anything, so this file loads only a few small modules, makes
// the published app ready, and answers `ready` and the topics that are known from the files alone (the spaces, the
// published commit). The rest of the brain (pi, the models, the conversations: `brain.ts`) takes a second or two to
// load, and loads while the window already draws; a request for something it adds waits for it (`rpc.ts`).
// Measured 2026-11-23: the first answer came 2.8 s after the start when everything loaded first.
import { behindOriginal, ensureApp, head, listPlaced, listSpaces, listSpaceSettings } from "./app.ts";
import { provideGit } from "./git.ts";
import { existsSync, readFileSync } from "node:fs";
import { ensureHome, HOME, LIVE, SETTINGS_KEPT, SOCKET } from "./home.ts";
import { anotherBrain } from "./recover.ts";
import { handle, type Json, serve } from "./rpc.ts";
import { seedSecrets } from "./secrets.ts";
import { loginEnv } from "./shell.ts";
import { current, follow, seed } from "./topics.ts";

// One brain per home: a second one would write the same storage as the first (`recover.ts`). The window that started
// this one exits on its own when it cannot hold the home (`src/home_lock.rs`); this covers a brain started another way.
if (await anotherBrain(SOCKET)) {
	console.error(`another brain already serves ${HOME}; this one does not start`);
	process.exit(3);
}

// A git that works, before the first `git init` (`git.ts`).
provideGit();
// Read while the app is made ready and the rest loads: nothing before the models needs more than /usr/bin.
void loginEnv();
ensureHome();
await ensureApp();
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
// Which commit the window runs. The app reads it to offer taking back the change a conversation just made.
seed("app", { commit: await head(), behind: behindOriginal() ?? null });

// The host: where the published app is. Its window asks this first, and shows nothing before the answer.
let asked: () => void = () => undefined;
const firstAsked = new Promise<void>((resolve) => (asked = resolve));
handle("ready", () => {
	asked();
	return { live: LIVE, app: current("app").rev };
}, "What a window asks first: where the published app is, { live, app (its revision) }.");
// Everything that changes is a topic (`chats`, `chat/<id>`, `spaces`, `settings`, `data/<key>`), and this is how a
// client follows one. A topic `brain.ts` has still to seed is answered as soon as it is there (`follow`).
handle("watch", async (params) => {
	if (typeof params.topic !== "string") throw new Error('"topic" must be a string');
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

const closed = serve();
// The window's `ready` is answered before the rest starts to load, which keeps this process busy for long stretches:
// it was answered half a second later when it arrived in the middle of that. A client that never asks is not waited for.
await Promise.race([firstAsked, new Promise((resolve) => setTimeout(resolve, 200))]);
const brain = await import("./brain.ts");
await closed;
if (staying) await released();
await brain.stop();
process.exit(0);
