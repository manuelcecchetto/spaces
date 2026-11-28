// Spaces keeps itself up to date. It reads a small signed file from the website (`update.json`), and when it names a
// newer version it downloads that version's disk image, checks it against the signed file, and puts the app from it
// aside, ready. Settings › General then offers "Restart to update": a small installer outside the app waits for the
// window and the brain to end, swaps the app in place, and opens it again. The person's home is not touched; the new
// version merges its original into their copy at its start, as any new version does.
//
// What makes it safe is the signature, not the address: `update.json` is `{ manifest, signature }`, the manifest a
// JSON text in base64 signed with the release key (Ed25519, its public half below), and the manifest names the image's
// SHA-256 and size. A file that does not verify, or an image that does not match, is never opened. The private half
// stays on the Mac that releases (`scripts/release-manifest.py`).
//
// The topic `update` is what the window draws:
//   { current, state: "off" | "idle" | "checking" | "downloading" | "ready" | "current" | "failed",
//     version?, notes?, date?, progress?, error?, checkedAt? }
import { createHash, createPublicKey, verify } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { get as getHttp } from "node:http";
import { get as getHttps } from "node:https";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import { HOME, HOST_EXE } from "./home.ts";
import { LOGS_DIR, WINDOWS } from "./system.ts";
import type { Json } from "./rpc.ts";
import { publish, seed } from "./topics.ts";

/** Where the signed description of the newest version is. */
const MANIFEST = process.env.SPACES_UPDATE_URL ?? "https://usespaces.app/update.json";
/** The public half of the release key, as `openssl pkey -pubout -outform DER | base64` prints it. */
const KEY = process.env.SPACES_UPDATE_KEY ?? "MCowBQYDK2VwAyEAQGr3cBQY9A45uihkkrcxixntFuJJjPvVRlCJwx4Ji2U=";
/** A test of this file names where its own description is; only then may the image be on this Mac without TLS. */
const LOCAL = process.env.SPACES_UPDATE_URL !== undefined;
const BUNDLE_ID = "dev.pigna.spaces";
/**
 * What the new copy is opened with, as this one was: its home (the same for an installed app) and, for a test, where
 * it looks for updates. Read at the start, before the login shell's environment is taken in (`shell.ts`).
 */
const KEPT = ["SPACES_HOME", "PI_CODING_AGENT_DIR", "SPACES_UPDATE_URL", "SPACES_UPDATE_KEY", "SPACES_DEV_INPUT"].flatMap((name) =>
	process.env[name] === undefined ? [] : ["--env", `${name}=${process.env[name]}`],
);
/** How long after the start the first look is, and how often after that. */
const FIRST = 20_000;
const EVERY = 6 * 60 * 60_000;
/** Where a version waits until the restart, beside the rest of the app's state. */
const STAGE = join(HOME, "update");
const LOG = join(LOGS_DIR, "update.log");

export type Manifest = {
	readonly version: string;
	readonly url: string;
	readonly sha256: string;
	readonly size: number;
	readonly date?: string;
	readonly notes?: string;
	readonly minimumSystem?: string;
};

type State = {
	current: string | null;
	state: "off" | "idle" | "checking" | "downloading" | "ready" | "current" | "failed";
	version?: string;
	notes?: string;
	date?: string;
	progress?: number;
	error?: string;
	checkedAt?: number;
};

let state: State = { current: null, state: "off" };
/** The app waiting in the stage, once one is. */
let staged: { version: string; app: string } | null = null;
let busy: Promise<void> | null = null;

const set = (change: Partial<State>) => {
	state = { ...state, ...change };
	publish("update", state as unknown as Json);
};

/** The numbers of a version, "0.1.10" as [0, 1, 10]; anything after a "-" is left out. */
const parts = (version: string) => version.split("-")[0].split(".").map((part) => Number.parseInt(part, 10) || 0);

/** Whether `a` is a later version than `b`. */
export function newer(a: string, b: string): boolean {
	const [x, y] = [parts(a), parts(b)];
	for (let i = 0; i < Math.max(x.length, y.length); i++) {
		const d = (x[i] ?? 0) - (y[i] ?? 0);
		if (d !== 0) return d > 0;
	}
	return false;
}

/** The manifest a signed `update.json` holds, or why it cannot be trusted. Exported for the tests. */
export function opened(text: string, key = KEY): Manifest {
	let outer: { manifest?: unknown; signature?: unknown };
	try {
		outer = JSON.parse(text);
	} catch {
		throw new Error("the update description is not JSON");
	}
	if (typeof outer.manifest !== "string" || typeof outer.signature !== "string") throw new Error("the update description has no signature");
	const payload = Buffer.from(outer.manifest, "base64");
	const publicKey = createPublicKey({ key: Buffer.from(key, "base64"), format: "der", type: "spki" });
	if (!verify(null, payload, publicKey, Buffer.from(outer.signature, "base64"))) throw new Error("the update description's signature does not match");
	const found = JSON.parse(payload.toString("utf8")) as Partial<Manifest>;
	const ok =
		typeof found.version === "string" &&
		/^\d+(\.\d+){1,3}$/.test(found.version) &&
		typeof found.url === "string" &&
		(/^https:\/\//.test(found.url) || (LOCAL && found.url.startsWith("http://127.0.0.1:"))) &&
		typeof found.sha256 === "string" &&
		/^[0-9a-f]{64}$/.test(found.sha256) &&
		typeof found.size === "number" &&
		found.size > 0;
	if (!ok) throw new Error("the update description is incomplete");
	return found as Manifest;
}

/** The bundle this brain runs from, when it runs from one: `…/Spaces.app`. */
function bundle(): string | null {
	if (HOST_EXE === undefined || !HOST_EXE.endsWith("/Contents/MacOS/Spaces")) return null;
	return dirname(dirname(dirname(HOST_EXE)));
}

const run = (file: string, args: string[]) =>
	new Promise<string>((resolve, reject) =>
		execFile(file, args, { encoding: "utf8", maxBuffer: 4 << 20 }, (error, stdout, stderr) =>
			error ? reject(new Error(`${file.split("/").pop()} failed: ${(stderr || error.message).trim()}`)) : resolve(stdout),
		),
	);

const plist = (app: string, key: string) => run("/usr/bin/plutil", ["-extract", key, "raw", "-o", "-", join(app, "Contents", "Info.plist")]).then((value) => value.trim());

/** Why this copy cannot replace itself, if it cannot. */
function where(app: string): string | null {
	if (app.includes("/AppTranslocation/") || app.startsWith("/Volumes/")) return "Move Spaces to your Applications folder to keep it up to date.";
	try {
		accessSync(dirname(app), constants.W_OK);
	} catch {
		return "Spaces cannot replace itself in this folder. Download the new version from usespaces.app.";
	}
	return null;
}

/** Fetches the description and, when it names a newer version, downloads and stages it. */
async function check(): Promise<void> {
	const app = bundle();
	if (app === null || state.current === null) return;
	set({ state: state.state === "ready" ? "ready" : "checking", error: undefined });
	try {
		const manifest = opened(await text(MANIFEST));
		const checkedAt = Date.now();
		if (!newer(manifest.version, state.current)) {
			set({ state: "current", checkedAt, version: undefined, notes: undefined, date: undefined });
			return;
		}
		if (staged?.version === manifest.version) {
			set({ state: "ready", checkedAt });
			return;
		}
		const blocked = where(app);
		if (blocked !== null) {
			set({ state: "failed", checkedAt, version: manifest.version, error: blocked });
			return;
		}
		set({ state: "downloading", checkedAt, version: manifest.version, notes: manifest.notes, date: manifest.date, progress: 0 });
		// The download clears the stage, so an older staged version is gone from here on.
		staged = null;
		staged = { version: manifest.version, app: await download(manifest) };
		set({ state: "ready", progress: undefined });
	} catch (error) {
		console.error(`update: ${error instanceof Error ? error.message : String(error)}`);
		set({ ...failing(error, staged), progress: undefined, checkedAt: Date.now() });
	}
}

/**
 * What a failed look leaves: a version already staged stays ready to install (a later look that could not reach the
 * site does not take its Restart away), else the failure in words a person can act on, not Node's own. Exported for
 * the tests.
 */
export function failing(error: unknown, ready: { version: string } | null): Partial<State> {
	if (ready !== null) return { state: "ready", version: ready.version, error: undefined };
	const text = error instanceof Error ? error.message : String(error);
	const code = (error as { code?: unknown } | null)?.code;
	const offline =
		typeof code === "string" ||
		/^the download (answered|stalled)/.test(text) ||
		/ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|ENETUNREACH|socket hang up/.test(text);
	return {
		state: "failed",
		error: offline
			? "Could not reach usespaces.app. Check the connection; Spaces tries again by itself every few hours."
			: `The new version could not be checked (${text}). Spaces tries again in a few hours.`,
	};
}

/** Downloads the image, checks it, and copies the app out of it into the stage. Returns the staged app. */
async function download(manifest: Manifest): Promise<string> {
	rmSync(STAGE, { recursive: true, force: true });
	mkdirSync(STAGE, { recursive: true });
	const image = join(STAGE, `Spaces-${manifest.version}.dmg`);
	const response = await opening(manifest.url);
	const hash = createHash("sha256");
	let got = 0;
	let shown = 0;
	response.on("data", (chunk: Buffer) => {
		hash.update(chunk);
		got += chunk.length;
		if (got > manifest.size) response.destroy(new Error("the download is larger than it should be"));
		const progress = Math.floor((got / manifest.size) * 100);
		if (progress >= shown + 5) set({ progress: (shown = progress) });
	});
	await pipeline(response, createWriteStream(image));
	if (got !== manifest.size || hash.digest("hex") !== manifest.sha256) {
		rmSync(STAGE, { recursive: true, force: true });
		throw new Error("the download does not match the signed description");
	}
	const mount = join(STAGE, "mount");
	mkdirSync(mount);
	await run("/usr/bin/hdiutil", ["attach", "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount, image]);
	const app = join(STAGE, "Spaces.app");
	try {
		const inside = readdirSync(mount).find((name) => name.endsWith(".app"));
		if (inside === undefined) throw new Error("the disk image holds no app");
		await run("/usr/bin/ditto", [join(mount, inside), app]);
	} finally {
		await run("/usr/bin/hdiutil", ["detach", mount, "-force"]).catch(() => undefined);
	}
	rmSync(image, { force: true });
	if ((await plist(app, "CFBundleIdentifier")) !== BUNDLE_ID) throw new Error("the downloaded app is not Spaces");
	if ((await plist(app, "CFBundleShortVersionString")) !== manifest.version) throw new Error("the downloaded app is not the version described");
	await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app]);
	return app;
}

/** The body of a small GET, as text: the description, a few hundred bytes. */
async function text(url: string): Promise<string> {
	const response = await opening(url);
	let body = "";
	response.setEncoding("utf8");
	for await (const chunk of response) {
		body += chunk;
		if (body.length > 64 * 1024) throw new Error("the update description is too large");
	}
	return body;
}

/**
 * The answer to a GET, once it is a 200; a redirect is followed, a few times at most. Node's own http client, not
 * fetch: undici's fetch threw from inside its parser (an assertion, uncaught, which ends the brain) against a local
 * HTTP/1.0 server, after the download and after a small read alike (2026-11-19).
 */
function opening(url: string, hops = 3): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		const request = (url.startsWith("https:") ? getHttps : getHttp)(url, { headers: { "user-agent": `Spaces/${state.current}` } }, (response) => {
			const status = response.statusCode ?? 0;
			if (status >= 300 && status < 400 && response.headers.location !== undefined && hops > 0) {
				response.resume();
				resolve(opening(new URL(response.headers.location, url).toString(), hops - 1));
			} else if (status === 200) resolve(response);
			else {
				response.resume();
				reject(new Error(`the download answered ${status}`));
			}
		});
		request.setTimeout(60_000, () => request.destroy(new Error("the download stalled")));
		request.on("error", reject);
	});
}

/**
 * Restarts into the staged version: a shell outside the app waits for the window and this brain to end, swaps the
 * bundle (keeping the old one until the new one is in place), and opens it. The window is asked to end by a TERM
 * signal, which ends its process; the brain sees its input close and closes its storage in order.
 */
export function install(): null {
	const app = bundle();
	if (app === null || staged === null || state.state !== "ready") throw new Error("there is no update ready");
	const window = process.ppid;
	const script = join(STAGE, "install.sh");
	writeFileSync(
		script,
		`#!/bin/sh
# Written by Spaces (brain/src/update.ts) to install ${staged.version}.
APP="$1"; NEW="$2"; WINDOW="$3"; BRAIN="$4"; shift 4
echo "--- installing ${staged.version} into $APP, $(date)"
i=0; while { kill -0 "$WINDOW" 2>/dev/null || kill -0 "$BRAIN" 2>/dev/null; } && [ $i -lt 120 ]; do sleep 0.5; i=$((i+1)); done
if kill -0 "$WINDOW" 2>/dev/null; then echo "the window did not end: not installed"; exit 1; fi
rm -rf "$APP.old"
if mv "$APP" "$APP.old" && { mv "$NEW" "$APP" 2>/dev/null || ditto "$NEW" "$APP"; }; then
  rm -rf "$APP.old" "$NEW"
  echo "installed"
else
  echo "the swap failed: the version before stays"
  [ -e "$APP" ] || mv "$APP.old" "$APP"
fi
# A new instance, by path: by bundle id another copy of Spaces could be brought forward instead.
open -n "$@" "$APP"
`,
	);
	mkdirSync(dirname(LOG), { recursive: true });
	// The installer writes to the log itself, through a descriptor of its own, so what it says outlives this process.
	const log = openSync(LOG, "a");
	const child = spawn("/bin/sh", [script, app, staged.app, String(window), String(process.pid), ...KEPT], {
		detached: true,
		stdio: ["ignore", log, log],
		env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
	});
	child.unref();
	setTimeout(() => {
		try {
			process.kill(window, "SIGTERM");
		} catch (error) {
			console.error(`update: could not end the window: ${String(error)}`);
		}
	}, 300);
	return null;
}

/** Starts following: reads this copy's version, then looks soon and every few hours. */
export async function startUpdate(version: string | null): Promise<void> {
	seed("update", state as unknown as Json);
	// Windows takes new versions from its installer for now: nothing is looked for or put in place by itself.
	const app = WINDOWS ? null : bundle();
	let current = version;
	if (app !== null) current = await plist(app, "CFBundleShortVersionString").catch(() => version);
	// A stage left by a version that has since been installed, or by an install that did not finish, is dropped.
	if (existsSync(STAGE)) rmSync(STAGE, { recursive: true, force: true });
	set({ current, state: app === null ? "off" : "idle" });
	if (app === null) return;
	setTimeout(() => void checkNow(), FIRST).unref();
	setInterval(() => void checkNow(), EVERY).unref();
}

/** Looks now, unless a look is under way; resolves when it is done. */
export function checkNow(): Promise<void> {
	busy ??= check().finally(() => (busy = null));
	return busy;
}
