// Opening a file of this Mac from a link in an answer (`openFile` in seed/lib/bus.js): in the app for it, as a
// double-click in the Finder would, except that something that would run (an app, a script) is only shown in Finder.
//
//   files.open { path }   { revealed } : true when it was only shown in Finder
import { existsSync, readFileSync, realpathSync, statSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from "node:path";
import { device } from "./device.ts";
import { UPLOADS } from "./files.ts";
import { HOME, LIVE } from "./home.ts";
import { openWith, reveal, WINDOWS } from "./system.ts";

/** What a double-click would run rather than show. A link can come from anywhere, so these are only revealed. */
const RUNS = new Set(["app", "command", "tool", "terminal", "pkg", "mpkg", "workflow", "scpt", "applescript", "action", "dmg", "jar", "fileloc", "webloc", "inetloc", "sh", "zsh", "bash", "exe", "bat", "cmd", "com", "msi", "ps1", "vbs", "lnk", "scr"]);
/** Kinds that have an app to show them; any other text file opens in the text editor, not in what claims its extension. */
const SHOWN = new Set([
	"png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "avif", "svg",
	"pdf", "docx", "doc", "rtf", "pages", "xlsx", "xls", "numbers", "pptx", "ppt", "key", "odt", "ods", "odp", "csv",
	"md", "markdown", "txt", "html", "htm", "mp4", "mov", "m4v", "mp3", "m4a", "wav",
]);

const extOf = (path: string) => extname(path).slice(1).toLowerCase();

/** A full path from what a link says: `~/…`, `file://…`, absolute, or a kept picture (`uploads/…`). */
export function where(path: unknown): string {
	if (typeof path !== "string" || path.trim() === "") throw new Error("Which file? The path is missing.");
	let full = path.trim();
	if (full.startsWith("uploads/")) return resolve(UPLOADS, full.slice("uploads/".length));
	if (full.startsWith("file://")) full = decodeURIComponent(new URL(full).pathname);
	if (full === "~" || full.startsWith("~/")) full = join(homedir(), full.slice(1));
	if (WINDOWS && /^\/[A-Za-z]:\//.test(full)) full = full.slice(1);
	if (!isAbsolute(full)) throw new Error(`${path} is not a full path.`);
	return resolve(full);
}

/** Whether opening it would run something rather than show it. */
export function runs(full: string, stat: Stats): boolean {
	if (RUNS.has(extOf(full))) return true;
	// Windows has no executable bit; what runs there is known by its extension (`RUNS`).
	return !WINDOWS && stat.isFile() && (stat.mode & 0o111) !== 0 && !SHOWN.has(extOf(full));
}

const settle = (done: () => void, fail: (error: Error) => void) => (error: Error | null) => (error ? fail(error) : done());

export async function openFile(path: unknown): Promise<{ revealed: boolean }> {
	const full = where(path);
	const stat = existsSync(full) ? statSync(full) : undefined;
	if (stat === undefined) throw new Error(`There is no ${full}.`);
	if (runs(full, stat)) {
		await new Promise<void>((done, fail) => reveal(full, settle(done, fail)));
		return { revealed: true };
	}
	const text = stat.isFile() && !SHOWN.has(extOf(full));
	await new Promise<void>((done, fail) => openWith(full, { text }, settle(done, fail)));
	return { revealed: false };
}

/**
 * What a paired device is never sent by `files.read`, though a link may name anything else: the app's own home (its
 * device keys in remote.json, secrets.json, config.json, the store) but for the published app and the uploads, which
 * a device mirrors anyway, and the usual places credentials are kept. A device holding remote.json could pose as every
 * other device. This computer's own window reads what it likes.
 */
const CREDENTIALS = [
	".ssh", ".gnupg", ".aws", ".azure", ".kube", ".docker/config.json", ".netrc", ".npmrc", ".pypirc", ".git-credentials",
	".config/gh", ".config/gcloud", ".pi/agent/auth.json", ".claude/.credentials.json", ".codex/auth.json", "Library/Keychains",
];

/** A path as the disk knows it (links resolved), folded for comparing, since the Mac's disk ignores case. */
function real(path: string): string {
	let full = path;
	try {
		full = realpathSync(path);
	} catch {
		try {
			full = join(realpathSync(dirname(path)), basename(path));
		} catch {
			// Neither it nor its folder is there: compared as written.
		}
	}
	return full.normalize("NFC").toLowerCase();
}

const within = (path: string, folder: string) => path === folder || path.startsWith(folder + sep);

/** Why a paired device may not read `full`, or null when it may. */
export function kept(full: string): string | null {
	const path = real(full);
	const home = real(HOME);
	if (within(path, home) && !within(path, real(LIVE)) && !within(path, real(UPLOADS)))
		return "it is one of Spaces' own files (its keys, secrets and settings)";
	const agent = process.env.PI_CODING_AGENT_DIR;
	const places = [...CREDENTIALS.map((place) => join(homedir(), place)), ...(agent ? [join(agent, "auth.json")] : [])];
	if (places.some((place) => within(path, real(place)))) return "it is where credentials are kept";
	return null;
}

/** The most a window on another device is sent of one file, as the most the app keeps of one (`LIMIT` in files.ts). */
const READ_LIMIT = 100 * 1024 * 1024;

/**
 * A file as a window on another device opens it: its name and bytes. The window keeps a copy and opens that in its
 * own computer's app (`host.save`, `host.open`), where the same rule holds: what would run is only shown.
 */
export function readFile(path: unknown): { name: string; data: string; size: number } {
	const full = where(path);
	// Before it is looked for: a device is not told whether such a file exists.
	const why = device() === null ? null : kept(full);
	if (why !== null) throw new Error(`${basename(full)} is not sent to another device: ${why}.`);
	const stat = existsSync(full) ? statSync(full) : undefined;
	if (stat === undefined) throw new Error(`There is no ${full}.`);
	if (!stat.isFile()) throw new Error(`${full} is a folder on the computer Spaces runs on: it cannot be opened from another device.`);
	if (stat.size > READ_LIMIT) throw new Error(`${basename(full)} is larger than 100 MB: open it on the computer Spaces runs on.`);
	// A kept upload is named `<8 hex>-<its own name>`: the person gets it back under its own.
	const name = full.startsWith(UPLOADS) ? basename(full).replace(/^[0-9a-f]{8}-/, "") : basename(full);
	return { name, data: readFileSync(full).toString("base64"), size: stat.size };
}
