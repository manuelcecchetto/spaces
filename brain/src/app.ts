// The app the window draws: a git repository of scripts the agent edits, and the published copy the window runs.
//
// The two are separate on purpose. The agent works in the repository's working tree, where a change is half written
// most of the time, and several conversations may be writing in it at once. `publish` takes the last commit with only
// the paths its conversation changed, checks that tree in a scratch copy with the runtime that will run it, and only
// a tree that passes is committed and exported as the new published copy. So the window only ever runs code that was
// checked and committed, what another conversation is still writing stays out, and every state it ran can be
// returned to.
import { execFile, execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { promisify } from "node:util";
import { ADDITIONS, APP, CHECKS, HEADLESS, HOST_EXE, LIVE } from "./home.ts";
import { caller, type Json } from "./rpc.ts";
import { publish as announce, current } from "./topics.ts";
import { HINT as HINT_FILE, hintProblems, placed, type Placed } from "./hints.ts";
import { commandProblems } from "./commands.ts";
import { hazardProblems, ruleProblems } from "./hazards.ts";
import { followRename } from "./moved.ts";
import { iconProblems } from "./icons.ts";
import { referenceProblems } from "./references.ts";
import { newer } from "./update.ts";
import { describe, UPDATER } from "./updater.ts";

const run = promisify(execFile);
/** The app a new installation starts with. */
export const SEED = join(import.meta.dirname, "..", "..", "seed");
const MANIFEST = "gpui-shell.json";
const ENTRY = "main.js";

const IDENTITY = ["-c", "user.name=Spaces", "-c", "user.email=agent@spaces.local"];

async function git(...args: string[]): Promise<string> {
	const { stdout } = await run("git", [...IDENTITY, ...args], { cwd: APP, maxBuffer: 16 * 1024 * 1024 });
	return args.includes("-z") ? stdout : stdout.trim();
}

/** Runs git with an index of its own, so the shared index and what other conversations changed stay as they are. */
async function gitWithIndex(index: string, ...args: string[]): Promise<string> {
	const env = { ...process.env, GIT_INDEX_FILE: index };
	return (await run("git", [...IDENTITY, ...args], { cwd: APP, env, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
}

/** Writes the files of a commit or tree into an empty directory. */
async function exportTree(tree: string, directory: string): Promise<void> {
	rmSync(directory, { recursive: true, force: true });
	mkdirSync(directory, { recursive: true });
	// Through a file rather than a pipe between two programs, which needs a shell: Windows has none to count on. Its
	// own tar (bsdtar, in every Windows since 10) reads it as a Mac's does.
	const archive = `${directory}.tar`;
	try {
		await run("git", ["archive", "--format=tar", "-o", archive, tree], { cwd: APP });
		await run("tar", ["-x", "-f", archive, "-C", directory], { cwd: APP });
	} finally {
		rmSync(archive, { force: true });
	}
}

const spacesIn = (directory: string): string[] =>
	existsSync(join(directory, "spaces"))
		? readdirSync(join(directory, "spaces"), { withFileTypes: true })
				.filter((entry) => entry.isDirectory() && existsSync(join(directory, "spaces", entry.name, ENTRY)))
				.map((entry) => entry.name)
				.sort()
		: [];

/** Every script the window can load, from the root of the app. */
function scripts(directory: string, relative = ""): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(join(directory, relative), { withFileTypes: true })) {
		const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
		if (entry.isDirectory()) {
			// A space's page (`web/`) runs in a browser, not in the window: its scripts are not views.
			if (entry.name !== "node_modules" && entry.name !== "web" && !entry.name.startsWith(".")) found.push(...scripts(directory, path));
		} else if (entry.name.endsWith(".js")) found.push(path);
	}
	return found;
}

/**
 * Every module that default-exports a View, the entry first. Each is checked as a root of its own: the check of a
 * view does not render the views nested in it, and a space is not even loaded until it is opened.
 */
function viewModules(directory: string, all = scripts(directory)): string[] {
	return all
		.filter((path) => {
			const source = readFileSync(join(directory, path), "utf8");
			// What the window opens is a view however it is made (`export default listSpace(…)`); elsewhere, a class that says so.
			return (/^spaces\/[^/]+\/(main|pages\/[^/]+)\.js$/.test(path) ? /^\s*export\s+default\b/m : /^\s*export\s+default\s+class\s+\w*\s*extends\s+\w+/m).test(source);
		})
		.sort((a, b) => Number(b === ENTRY) - Number(a === ENTRY) || a.localeCompare(b));
}

/** The modules of the app a script imports by a relative path: `import … from`, `export … from` and `import("…")`. */
function importsOf(directory: string, path: string): string[] {
	const source = readFileSync(join(directory, path), "utf8");
	return [...source.matchAll(/(?:from|import)\s*\(?\s*["'](\.\.?\/[^"']+)["']/g)].map((match) => {
		const imported = posix.normalize(posix.join(posix.dirname(path), match[1] as string));
		return posix.extname(imported) === "" ? `${imported}.js` : imported;
	});
}

/** What changes every view: the manifest's capabilities, and the fonts the theme names. */
const reachesEveryView = (path: string): boolean => path === MANIFEST || path.startsWith("fonts/");

/**
 * The views a change reaches: those changed, and those that import a changed module, directly or through other
 * modules. A deleted module reaches the views that still import it, so their check reports what is missing.
 */
function viewsReached(directory: string, changed: readonly string[]): string[] {
	const all = scripts(directory);
	const views = viewModules(directory, all);
	if (changed.some(reachesEveryView)) return views;
	const importers = new Map<string, string[]>();
	for (const script of all)
		for (const imported of importsOf(directory, script)) importers.set(imported, [...(importers.get(imported) ?? []), script]);
	const reached = new Set<string>();
	const next = changed.filter((path) => path.endsWith(".js"));
	for (let path = next.pop(); path !== undefined; path = next.pop()) {
		if (reached.has(path)) continue;
		reached.add(path);
		next.push(...(importers.get(path) ?? []));
	}
	return views.filter((view) => reached.has(view));
}

/** What is changed in the working tree and not published: work in progress, this conversation's or another's. */
export const unpublished = async (): Promise<string[]> =>
	(await git("status", "--porcelain", "-z", "--no-renames", "--untracked-files=all")).split("\0").filter(Boolean).map((line) => line.slice(3));

/** The commit the published copy was made from. */
export const head = (): Promise<string> => git("rev-parse", "--short", "HEAD");

/** The spaces of the published copy: what the window can show. */
export const listSpaces = (): string[] => spacesIn(LIVE);
/**
 * The published spaces the person (or their agent) made: those the app ships (`seed/spaces/`, such as Shared) are in
 * every new home, so they say nothing about whether it was used. Exported with its folders for the tests.
 */
export const ownSpaces = (live = LIVE, seed = SEED): string[] => {
	const shipped = new Set(spacesIn(seed));
	return spacesIn(live).filter((space) => !shipped.has(space));
};

/** The folder of a space's pages: one file each, `pages/<page>.js`, which a link of the space opens. */
export const PAGES = "pages";
/** The pages of a published space, by name. */
export function listPages(space: string): string[] {
	const directory = join(LIVE, "spaces", space, PAGES);
	if (!existsSync(directory)) return [];
	return readdirSync(directory)
		.filter((name) => /^[a-z0-9][a-z0-9-]*\.js$/.test(name))
		.map((name) => name.slice(0, -".js".length))
		.sort();
}

/** The file of a space that adds a section of its own to Settings. */
export const SPACE_SETTINGS = "settings.js";
/** The spaces of the published copy that have a section in Settings. */
export const listSpaceSettings = (): string[] => listSpaces().filter((space) => existsSync(join(LIVE, "spaces", space, SPACE_SETTINGS)));
/** Each published space with the space it is within and its folder (`hints.ts`). */
export const listPlaced = (): Record<string, Placed> => placed(LIVE, listSpaces());

/**
 * Tells the window what a publish changed, once it has loaded it: the published spaces whose files it touched, and
 * the conversation that made it. The sidebar marks them for a moment (`published` topic).
 */
export async function announcePublished(commit: string, chat: number | undefined): Promise<void> {
	const paths = (await git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", commit)).split("\n");
	const live = listSpaces();
	const spaces = [...new Set(paths.flatMap((path) => /^spaces\/([^/]+)\//.exec(path)?.[1] ?? []))].filter((space) => live.includes(space));
	announce("published", { commit, at: Date.now(), spaces, chat: chat ?? null });
}

/**
 * What a space's `web/` folder holds in the published copy, as git's name for it, which changes exactly when one of
 * its files does: the window loads a backdrop page anew only then (`pages.stamp`). Empty when the space has none.
 */
export async function webStamp(space: string): Promise<string> {
	if (!/^[a-z0-9][a-z0-9-]*$/.test(space)) throw new Error(`"${space}" is not the name of a space`);
	const commit = (current("app").value as { commit?: unknown } | null)?.commit;
	if (typeof commit !== "string") return "";
	return git("rev-parse", "--verify", "--quiet", `${commit}:spaces/${space}/web`).catch(() => "");
}

/** Replaces the published copy with HEAD and tells the window. */
/**
 * Puts the published commit's files in the window's place. `checked` is a copy of those files that already exists,
 * the one a publish was checked in: it is moved there, which saves writing them all a second time (0.3 s of a
 * publish that took 1.1 s, 2026-11-23).
 */
/**
 * What a change of the published copy reaches, from the paths it changed: whether the window must load the app anew,
 * and the spaces whose `web/` page changed, which reload alone (`lib/page.js`). The window runs the scripts and what
 * they draw; the brain's additions, the agent's words, the notes of spaces, updaters and commands it never loads, so a
 * change to only those is published without the window moving at all (gate-1, swap-1 of the publish sweep).
 */
export function reach(paths: readonly string[] | undefined): { window: boolean; web: string[] } {
	if (paths === undefined) return { window: true, web: [] };
	const web = new Set<string>();
	let window = false;
	for (const path of paths) {
		const page = /^spaces\/([^/]+)\/web\//.exec(path);
		if (page !== null) web.add(page[1]);
		else if (!quiet(path)) window = true;
	}
	return { window, web: [...web] };
}
/**
 * The spaces a publish can swap alone inside the running window, without loading the app anew (design-8, swap-9):
 * every script it changed that the window runs is a module of one of these spaces that was there before (modified,
 * not added or removed) and that nothing outside the space imports. Its settings section, pictures and the rest load
 * the app anew, as before. `importers(path)` says which scripts import a module. Empty: load the app anew.
 */
export function swappable(changes: readonly { status: string; path: string }[], importers: (path: string) => string[]): string[] {
	const spaces = new Set<string>();
	for (const { status, path } of changes) {
		if (/^spaces\/[^/]+\/web\//.test(path) || quiet(path)) continue;
		const own = /^spaces\/([^/]+)\/(.+\.js)$/.exec(path);
		if (own === null || status !== "M" || own[2] === "settings.js") return [];
		const space = own[1] as string;
		if (importers(path).some((script) => !script.startsWith(`spaces/${space}/`))) return [];
		spaces.add(space);
	}
	return [...spaces];
}

const quiet = (path: string): boolean =>
	path.endsWith(".md") ||
	/^(brain|skills|prompts)\//.test(path) ||
	/^spaces\/[^/]+\/(update\.js|commands\.json)$/.test(path) ||
	["checks.json", "mirror.json"].includes(path);

/**
 * Each change of the published copy in order: a window that loaded a later one also runs an earlier one, which is
 * how a publish learns the window took it when a quicker one after it was loaded instead (`afterLoad`).
 */
const order = new Map<string, number>();
let made = 0;
/** When the window was last told to load the app anew, and a later word waiting for the end of a burst. */
let toldAt = 0;
/** The last change the window was told to load the whole app for. */
let toldCommit: string | undefined;
let telling: ReturnType<typeof setTimeout> | undefined;
/** Publishes closer than this to the one before load in the window once, when the burst pauses (design-5). */
const BURST = 1_200;

/**
 * The views among `paths` that let the person choose how to look (a `segmented`, a `picker`, a `searchField`) and keep
 * nothing of it (`local`, `kept`): their choice snaps back on the next publish (publish sweep, views-10). A hint for the
 * agent, never a refusal; `source` reads a file of the app, for a test to hand its own.
 */
export function forgetful(paths: readonly string[], source: (path: string) => string | undefined = (path) => {
	try {
		return readFileSync(join(APP, path), "utf8");
	} catch {
		return undefined;
	}
}): string[] {
	return paths.filter((path) => {
		if (!/^spaces\/[^/]+\/(main\.js|pages\/[^/]+\.js)$/.test(path)) return false;
		const text = source(path);
		if (text === undefined || !/extends View\b/.test(text)) return false;
		return /\b(segmented|picker|searchField)\(/.test(text) && !/\blocal\.(follow|set|get)\(|\bkept(\.save)?\(/.test(text);
	});
}

async function goLive(checked?: string): Promise<string> {
	const before = (current("app").value as { commit?: unknown } | null)?.commit;
	const commit = await head();
	const changes =
		typeof before === "string" && before !== commit
			? await git("diff-tree", "-r", "--name-status", "--no-renames", before, commit).then(
					(out) =>
						out
							.split("\n")
							.filter(Boolean)
							.map((line) => {
								const [status, ...rest] = line.split("\t");
								return { status: status ?? "", path: rest.join("\t") };
							}),
					() => undefined,
				)
			: undefined;
	const changed = changes?.map((change) => change.path);
	const reached = reach(changed);
	order.set(commit, ++made);
	const next = `${LIVE}.next`;
	const previous = `${LIVE}.previous`;
	if (checked === undefined) await exportTree("HEAD", next);
	else {
		rmSync(next, { recursive: true, force: true });
		renameSync(checked, next);
	}
	rmSync(previous, { recursive: true, force: true });
	if (existsSync(LIVE)) renameSync(LIVE, previous);
	renameSync(next, LIVE);
	rmSync(previous, { recursive: true, force: true });
	// Receipt follows promotion. A crash before it causes one harmless re-export on restart.
	writeFileSync(`${LIVE}.commit`, await git("rev-parse", "HEAD"));
	announce("spaces", listSpaces());
	announce("space-settings", listSpaceSettings());
	announce("space-hints", listPlaced());
	// The agent merged the waiting original by hand and published it: nothing is waiting any more.
	if (behind !== undefined && (await contains(ORIGINAL))) behind = undefined;
	const images = changed?.filter((path) => /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(path)) ?? [];
	const value = { commit, behind: behind ?? null, window: reached.window, web: reached.web, images };
	// What the window need not load is said at once, and so is the first of a burst; the rest of a burst is said once
	// it pauses, so the window loads the app anew once for it instead of once a publish (design-5, design-9). The
	// topic moves on meanwhile without asking for a load, so a window that follows it is never behind.
	const pending = telling !== undefined;
	// One space changed alone: the window imports that space anew and keeps everything else as it is, unless a load of
	// the whole app is still to come for the burst, which brings it too (`swap` in seed/main.js).
	// Not while a copy of the whole app is still loading: it reads the spaces' files as it goes, and would miss it.
	const settled = toldCommit === undefined || runs(toldCommit);
	const swap = reached.window && changes !== undefined && !pending && settled ? swappable(changes, importersIn(LIVE)) : [];
	if (swap.length > 0) {
		announce("app", { ...value, window: false, swap });
	} else if (!reached.window) {
		announce("app", { ...value, window: false });
		// Nothing to load, unless a load of the burst before it is still to come: that one brings it too.
		if (!pending) reportLoaded(commit, undefined, true);
	} else {
		if (telling !== undefined) clearTimeout(telling);
		telling = undefined;
		const wait = toldAt + BURST - Date.now();
		if (wait <= 0) {
			toldAt = Date.now();
			toldCommit = commit;
			announce("app", value);
		} else {
			announce("app", { ...value, window: false, web: [] });
			telling = setTimeout(() => {
				telling = undefined;
				toldAt = Date.now();
				toldCommit = (current("app").value as { commit?: string }).commit;
				announce("app", { ...(current("app").value as object), window: true, web: [] });
			}, wait);
		}
	}
	for (const listener of onLive) listener(commit);
	return commit;
}

/** Which scripts of the published copy import each module. */
function importersIn(directory: string): (path: string) => string[] {
	const importers = new Map<string, string[]>();
	for (const script of scripts(directory))
		for (const imported of importsOf(directory, script)) importers.set(imported, [...(importers.get(imported) ?? []), script]);
	return (path) => importers.get(path) ?? [];
}

/** Whether the window runs the change `commit` made: it loaded that one or one after it. */
const runs = (commit: string): boolean => loaded !== undefined && (order.get(loaded.commit) ?? 0) >= (order.get(commit) ?? Number.POSITIVE_INFINITY);

export async function ensureApp(): Promise<void> {
	if (!existsSync(join(APP, ".git"))) {
		cpSync(realpathSync(SEED), APP, { recursive: true });
		await git("init", "--quiet");
		await git("add", "-A");
		await git("commit", "--quiet", "-m", "Start from the original app");
	}
	// A home that came over from the app's old name: the paths in its spaces follow, before anything else changes.
	const renamed = await followRename(
		async () => (await git("ls-files", "-z")).split("\0").filter((name) => name !== "" && lstatSync(join(APP, name)).isFile()),
		async (message) => {
			await git("add", "-A");
			await git("commit", "--quiet", "-m", message);
		},
	);
	const taken = await takeInOriginal();
	if (behind !== undefined) console.error(`the app is behind the original: ${behind}`);
	const receipt = `${LIVE}.commit`;
	if (renamed || taken || !existsSync(join(LIVE, ENTRY)) || !existsSync(receipt) || readFileSync(receipt, "utf8") !== await git("rev-parse", "HEAD")) await goLive();
	if (HOST_EXE !== undefined) {
		// The declarations the agent reads. The runtime writes them; they are not committed.
		// Not waited for: it takes a quarter of a second, and the window's start needs none of it.
		void run(HOST_EXE, ["types", "-d", APP]).catch((error) => console.error(`could not write declarations: ${error}`));
	}
}

export class PublishError extends Error {}

/**
 * Loads and draws each view module once, as the window would, in one process of the host that shows no window and
 * no Dock icon (`check-views`, `src/checks.rs`). Returns what failed, by module.
 */
async function checkViews(directory: string, entries: string[]): Promise<string[]> {
	if (entries.length === 0) return [];
	if (HOST_EXE === undefined) return ["the host executable is unknown, so nothing can be checked"];
	// A change to a module most views import (the theme, ui.js) reaches about every view, which took 22 s in one
	// process for 113 of them; every other publish waits behind it. Up to four processes check a share each, in
	// turn, so a share stays the same set of views (publish sweep, gate-5).
	// Each share in a folder of its own: the check writes the entry it loads into the folder's manifest. On a Mac the
	// copies are clones (APFS, `cp -c`), there in well under a second for the whole app; elsewhere one process.
	const shares = process.platform === "darwin" ? Math.min(4, Math.ceil(entries.length / 12)) : 1;
	if (shares <= 1) return checkShare(directory, entries);
	const folders = [directory];
	try {
		for (let share = 1; share < shares; share++) {
			const copy = `${directory}.share${share}`;
			rmSync(copy, { recursive: true, force: true });
			await run("cp", ["-cR", directory, copy]);
			folders.push(copy);
		}
	} catch {
		// No clone here: as many shares as there are folders.
	}
	try {
		const parts = folders.map((_, share) => entries.filter((_, index) => index % folders.length === share));
		const failed = await Promise.all(parts.map((part, share) => checkShare(folders[share] as string, part)));
		return failed.flat();
	} finally {
		for (const copy of folders.slice(1)) rmSync(copy, { recursive: true, force: true });
	}
}

/** One process of `checkViews`. */
async function checkShare(directory: string, entries: string[]): Promise<string[]> {
	if (HOST_EXE === undefined) return [];
	let stdout = "";
	let stopped: string | undefined;
	try {
		// With no window to open a hidden one in, the views are drawn on the runtime's in-memory platform instead: the
		// same load and draw, the platform's own text measuring, no desktop session (`windowless` in src/checks.rs).
		const env = HEADLESS ? { ...process.env, SPACES_CHECK_WINDOWLESS: "1" } : process.env;
		stdout = (await run(HOST_EXE, ["check-views", directory, ...entries], { timeout: 30_000 + 5_000 * entries.length, maxBuffer: 16 * 1024 * 1024, env })).stdout;
	} catch (error) {
		const failure = error as { stdout?: string; stderr?: string; message: string };
		stdout = failure.stdout ?? "";
		stopped = (failure.stderr ?? "").trim().split("\n").slice(-20).join("\n") || failure.message;
	}
	const checked = new Map<string, string | null>();
	for (const line of stdout.split("\n")) {
		if (!line.startsWith("{")) continue;
		try {
			const { entry, error } = JSON.parse(line) as { entry: string; error: string | null };
			checked.set(entry, error);
		} catch {
			// A script printed something of its own.
		}
	}
	const failures: string[] = [];
	for (const entry of entries) {
		if (!checked.has(entry)) {
			// The check stopped on this one, a crash or a hang of what it loads.
			failures.push(`${entry}:\nthe check stopped while loading it${stopped === undefined ? "" : `: ${stopped}`}`);
			break;
		}
		const error = checked.get(entry);
		if (error) failures.push(`${entry}:\n${error}`);
	}
	return failures.map((failure) => failure.replaceAll(directory, "."));
}

let scratch = 0;
let queue: Promise<unknown> = Promise.resolve();
/** One repository operation at a time: they share the index and the published copy. */
function exclusive<T>(operation: () => Promise<T>): Promise<T> {
	const result = queue.then(operation, operation);
	queue = result.catch(() => undefined);
	return result;
}

/**
 * Publishes what one conversation changed: the last commit with `paths` (files or folders, from the root of the app or
 * absolute; "." for all of it) as they are in the working tree, deletions included. What other conversations are
 * changing elsewhere in the tree stays out. Checks that tree and, when it passes, commits it and makes it the
 * published copy. Returns the commit, or undefined when those paths did not change since the last one.
 */
export const publish = (message: string, paths: readonly string[]): Promise<string | undefined> =>
	exclusive(() => commitPaths(message, paths, true));

/**
 * Deletes a space, as the person asked from the sidebar, with the spaces within it, in one publish: the window
 * leaves it if it is open, and undo brings it back. Its data stays in the store, so a space brought back has it.
 * A deletion that does not pass the check (another space imports one of its files) puts the folders back.
 * Returns the spaces deleted.
 */
export const deleteSpace = (space: string): Promise<string[]> =>
	exclusive(async () => {
		const live = listSpaces();
		if (!live.includes(space)) throw new Error(`There is no space "${space}".`);
		const places = placed(LIVE, live);
		const gone = [space];
		for (let at = 0; at < gone.length; at++)
			for (const [id, place] of Object.entries(places)) if (place.within === gone[at] && !gone.includes(id)) gone.push(id);
		mkdirSync(CHECKS, { recursive: true });
		const trash = join(CHECKS, `deleted-${process.pid}-${++scratch}`);
		mkdirSync(trash);
		const moved: string[] = [];
		try {
			for (const id of gone) {
				if (!existsSync(join(APP, "spaces", id))) continue;
				renameSync(join(APP, "spaces", id), join(trash, id));
				moved.push(id);
			}
			const within = gone.length === 1 ? "" : ` and the spaces within it (${gone.slice(1).join(", ")})`;
			// The person deletes only the space; what refers to it is left for them and the agent (`references.ts`).
			await commitPaths(`Delete the space ${space}${within}`, gone.map((id) => `spaces/${id}`), false);
			return gone;
		} catch (error) {
			for (const id of moved) renameSync(join(trash, id), join(APP, "spaces", id));
			throw error;
		} finally {
			rmSync(trash, { recursive: true, force: true });
		}
	});

/** Install a reviewed set of view files, never a command, updater, agent instructions or a change to an
 * existing space. The new directory and the check are one repository operation, just like Delete. */
export const installSpace = (id: string, files: Json): Promise<string> => exclusive(async () => {
	if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) || !files || typeof files !== "object" || Array.isArray(files)) throw new Error("Expected a new space and its scripts.");
	if (typeof files[ENTRY] !== "string" || !/^export\s+default\s+class\s+\w*\s*extends\s+\w+/m.test(files[ENTRY])) throw new Error("The space needs a main view to check.");
	const paths = Object.keys(files);
	for (const path of paths) {
		if ((!/^(pages\/)?[a-z0-9][a-z0-9-]{0,62}\.js$/.test(path) && path !== "origin.json") || path === UPDATER || typeof files[path] !== "string")
			throw new Error("Only view scripts and origin.json can be installed.");
	}
	const parent = join(APP, "spaces");
	const root = join(parent, id);
	if (!lstatSync(parent).isDirectory() || listSpaces().includes(id) || existsSync(root) || (await git("ls-files", "--", `spaces/${id}`)))
		throw new Error("That space already exists. Get a fresh copy instead.");
	mkdirSync(root);
	try {
		if (paths.some((name) => name.startsWith("pages/"))) mkdirSync(join(root, "pages"));
		for (const path of paths) writeFileSync(join(root, path), files[path] as string, { flag: "wx" });
		const commit = await commitPaths(`Install the space ${id}`, paths.map((path) => `spaces/${id}/${path}`), true);
		if (!commit) throw new Error("The copy was not installed.");
		return commit;
	} catch (error) {
		// An error exporting a commit is not a failed check. Never remove the files if git already took them.
		if (!(await git("ls-files", "--", `spaces/${id}`))) rmSync(root, { force: true, recursive: true });
		throw error;
	}
});

/** Refuses to change a space whose files the agent is changing now: publishing them would take its half-done work. */
async function untouched(space: string): Promise<void> {
	if (!listSpaces().includes(space)) throw new Error(`There is no space "${space}".`);
	if ((await git("status", "--porcelain", "--", `spaces/${space}`)) !== "")
		throw new Error("The agent is changing this space right now. Try again when it is done.");
}

/** A paired proposal is never a path or a working copy. Read only the published
 * regular file, at the exact full revision its owner will be asked to approve. */
function viewBytes(root: string, space: string) {
	const dir = join(root, "spaces", space);
	const file = join(dir, ENTRY);
	if (!lstatSync(join(root, "spaces")).isDirectory() || !lstatSync(dir).isDirectory() ||
		!lstatSync(file).isFile() || lstatSync(file).size > 128 * 1024) throw Error("Unsupported view.");
	return readFileSync(file);
}

async function currentView(space: string) {
	if (!/^[a-z0-9][a-z0-9-]*$/.test(space) || !listSpaces().includes(space)) throw Error("Unknown view.");
	const base = await git("rev-parse", "HEAD");
	if (readFileSync(`${LIVE}.commit`, "utf8") !== base) throw Error("Not live.");
	const bytes = viewBytes(LIVE, space);
	const path = `spaces/${space}/${ENTRY}`;
	if (await git("hash-object", "--no-filters", join(LIVE, path)) !== await git("rev-parse", base + ":" + path))
		throw Error("Not live.");
	return { base, source: bytes.toString("utf8") };
}

export const viewBase = (space: string) => exclusive(() => currentView(space)).catch(() => {
	throw Error("Source view unavailable.");
});

/** Only after exact source approval: stage immutable bytes in a private index.
 * A local edit during the runtime check must survive, even inside this space. */
export const publishView = (space: string, proposal: { base: string; source: string },
	authorize: () => void, committed: (revision: string) => void) => exclusive(async () => {
	authorize();
	const { base, source } = await currentView(space);
	if (proposal.base !== base || source === proposal.source || !HOST_EXE) throw Error("Cannot publish this revision.");
	await untouched(space);
	const path = `spaces/${space}/${ENTRY}`;
	const file = join(APP, path);
	const mode = (await git("ls-tree", base, "--", path)).split(" ")[0];
	if (mode !== "100644" && mode !== "100755") throw Error("Not an ordinary view.");
	mkdirSync(CHECKS, { recursive: true });
	const index = join(CHECKS, `index-${process.pid}-${++scratch}`);
	let checked: string | undefined;
	try {
		await gitWithIndex(index, "read-tree", base);
		const blob = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: APP, input: proposal.source }).toString().trim();
		await gitWithIndex(index, "update-index", "--cacheinfo", mode, blob, path);
		const tree = await gitWithIndex(index, "write-tree");
		const fresh = await added(tree);
		const verify = (directory: string) => {
			authorize();
			if (!viewBytes(directory, space).equals(Buffer.from(proposal.source))) throw Error("View changed.");
		};
		checked = await check(tree, [path], true, fresh, { keep: true, reviewed: verify });
		const revision = await git("commit-tree", tree, "-p", base, "-m", "Update the shared view of " + space, "-m", `${BY}: ${caller()}`);
		await untouched(space);
		if (!checked || !viewBytes(APP, space).equals(Buffer.from(source))) throw Error("Local edit.");
		verify(checked);
		// Revocation and the compare-and-swap have no asynchronous gap.
		execFileSync("git", ["update-ref", "HEAD", revision, base], { cwd: APP });
		committed(revision);
		if (viewBytes(APP, space).equals(Buffer.from(source))) writeFileSync(file, proposal.source);
		await git("reset", "--quiet", "HEAD", "--", path);
		await goLive(checked);
	} finally {
		rmSync(index, { force: true });
		if (checked) rmSync(checked, { recursive: true, force: true });
	}
});

/** Layout-only change. Compare again under the repository lock after local inference. */
export const replaceView = (id: string, before: string, next: string) => exclusive(async () => {
	await untouched(id);
	const root = join(APP, "spaces", id);
	const file = join(root, ENTRY);
	if (!lstatSync(join(APP, "spaces")).isDirectory() || !lstatSync(root).isDirectory() ||
		!lstatSync(file).isFile() || readFileSync(file, "utf8") !== before)
		throw new Error("The space changed. Open it again before revising.");
	writeFileSync(file, next);
	try {
		await commitPaths("Change list layout", [`spaces/${id}/${ENTRY}`], true);
	} catch (error) {
		if (readFileSync(file, "utf8") === next) writeFileSync(file, before);
		throw error;
	}
});

/** Renames a space, as the person asked from the sidebar: the `name` its main.js exports, in one publish. */
export const renameSpace = (space: string, name: string): Promise<string> =>
	exclusive(async () => {
		const next = name.replace(/\s+/g, " ").trim();
		if (next === "" || next.length > 60) throw new Error("A name is 1 to 60 characters.");
		await untouched(space);
		const file = join(APP, "spaces", space, ENTRY);
		const text = readFileSync(file, "utf8");
		const line = `export const name = ${JSON.stringify(next)};`;
		const named = /^export const name\s*=\s*(["'`]).*?\1;?[ \t]*$/m;
		const changed = named.test(text)
			? text.replace(named, line)
			: // A space without a name of its own is named by its id: the name goes before what it exports by default.
				/^export default /m.test(text)
				? text.replace(/^export default /m, `${line}\n\nexport default `)
				: `${line}\n${text}`;
		writeFileSync(file, changed);
		try {
			await commitPaths(`Rename the space ${space} to ${next}`, [`spaces/${space}/${ENTRY}`], true);
		} catch (error) {
			writeFileSync(file, text);
			throw error;
		}
		return next;
	});

/**
 * Moves a space into another one, or out to the top of the sidebar (`within` null), as the person asked from the
 * sidebar: the `within` of its SPACE.md, in one publish. A space whose folder is inside another space's folder stays
 * within that one at the top: that is said, and nothing changes.
 */
/**
 * Sets one field of a space's SPACE.md frontmatter, or takes it away with `null`, keeping the rest. Returns how to
 * put the file back as it was.
 */
function writeHintField(space: string, field: string, value: string | null): () => void {
	const file = join(APP, "spaces", space, HINT_FILE);
	const before = existsSync(file) ? readFileSync(file, "utf8") : undefined;
	const text = before ?? "";
	const match = /^---\n([\s\S]*?)\n?---\n?/.exec(text);
	const lines = (match?.[1] ?? "").split("\n").filter((line) => line.trim() !== "" && !line.startsWith(`${field}:`));
	if (value !== null) lines.push(`${field}: ${value}`);
	const body = match === null ? text : text.slice(match[0].length);
	const next = lines.length === 0 ? body.replace(/^\n+/, "") : `---\n${lines.join("\n")}\n---\n${body.startsWith("\n") || body === "" ? "" : "\n"}${body}`;
	writeFileSync(file, next);
	return () => (before === undefined ? rmSync(file, { force: true }) : writeFileSync(file, before));
}

/**
 * The model a space runs on (`model:` in its SPACE.md, which the spaces within it take too), or the person's own
 * again with `null`: one commit, which Undo takes back. `label` is how the commit names the model.
 */
export const setSpaceModel = (space: string, model: string | null, label = model): Promise<void> =>
	exclusive(async () => {
		await untouched(space);
		const undo = writeHintField(space, "model", model);
		try {
			await commitPaths(model === null ? `Run the space ${space} on your model` : `Run the space ${space} on ${label}`, [`spaces/${space}/${HINT_FILE}`], true);
		} catch (error) {
			undo();
			throw error;
		}
	});

export const moveSpace = (space: string, within: string | null): Promise<void> =>
	exclusive(async () => {
		await untouched(space);
		if (within !== null && !listSpaces().includes(within)) throw new Error(`There is no space "${within}".`);
		const undo = writeHintField(space, "within", within);
		if (within === null) {
			const parent = placed(APP, listSpaces())[space]?.within ?? null;
			if (parent !== null) {
				undo();
				throw new Error(`It stays within ${parent}: its folder is inside that space's folder.`);
			}
		}
		try {
			await commitPaths(within === null ? `Move the space ${space} to the top` : `Move the space ${space} into ${within}`, [`spaces/${space}/${HINT_FILE}`], true);
		} catch (error) {
			undo();
			throw error;
		}
	});

/** The folder a space works in (`folder` in its SPACE.md, or the one of a space it is within), when it has one. */
export const spaceFolder = (space: string): string | null => listPlaced()[space]?.folder ?? null;

/**
 * Publishes what `paths` name, as `publish` describes; the caller holds the repository. With `references`, the
 * reference check runs (`references.ts`).
 */
async function commitPaths(message: string, paths: readonly string[], references: boolean): Promise<string | undefined> {
	if (paths.length === 0) throw new PublishError("Name the files or folders you changed in `paths`.");
	mkdirSync(CHECKS, { recursive: true });
	const index = join(CHECKS, `index-${process.pid}-${++scratch}`);
	/** The copy the change was checked in, which becomes the published one. */
	let checked: string | undefined;
	try {
		await gitWithIndex(index, "read-tree", "HEAD");
		await gitWithIndex(index, "add", "-A", "--", ...paths).catch((error: { stderr?: string; message: string }) => {
			throw new PublishError(`These paths could not be taken: ${(error.stderr ?? error.message).trim()}`);
		});
		const tree = await gitWithIndex(index, "write-tree");
		// An update the agent merged by hand and resolved is published with its second parent, or the next start would
		// merge it again. Only when all of it is in: a part published now leaves the merge open for the rest.
		const merging = await git("rev-parse", "--verify", "--quiet", "MERGE_HEAD").catch(() => "");
		const brings = merging === "" ? [] : (await git("diff", "--name-only", "--no-renames", `HEAD...${merging}`)).split("\n");
		const left = merging === "" ? [] : (await git("diff", "--name-only", "--no-renames", tree)).split("\n");
		const whole = merging !== "" && !left.some((path) => path !== "" && brings.includes(path));
		if (tree === (await git("rev-parse", "HEAD^{tree}"))) {
			if (!whole) return undefined;
			// Every conflict was settled for the app as it is: nothing to draw anew, but the update is taken in.
			await git("update-ref", "HEAD", await git("commit-tree", tree, "-p", "HEAD", "-p", merging, "-m", message, "-m", `${BY}: ${caller()}`));
			await git("reset", "--quiet");
			return await head();
		}
		const changed = (await git("diff-tree", "-r", "--name-only", "--no-renames", "HEAD", tree)).split("\n").filter(Boolean);
		checked = await check(tree, changed, references, references ? await added(tree) : new Map(), { keep: true });
		const commit = await git("commit-tree", tree, "-p", "HEAD", ...(whole ? ["-p", merging] : []), "-m", message, "-m", `${BY}: ${caller()}`);
		await git("update-ref", "HEAD", commit);
		// The shared index follows the commit, so `git status` shows what is changed and not yet published. With the rest
		// of a merge still open only these paths do: a whole reset would end the merge and forget its conflicts.
		await (merging !== "" && !whole ? git("reset", "--quiet", "HEAD", "--", ...paths) : git("reset", "--quiet"));
		return await goLive(checked);
	} finally {
		rmSync(index, { force: true });
		// Still there only when something failed after the check.
		if (checked !== undefined) rmSync(checked, { recursive: true, force: true });
	}
}

/**
 * Checks a tree in a scratch copy: loads and renders the views the change reaches, loads the changed updaters, and
 * checks where every space works. Throws a `PublishError` that says what failed.
 */
/**
 * The lines `tree` adds to each file against the published copy, by their line numbers: a check of what a publish
 * writes looks only at these, so a mistake made before (an icon the app does not have) does not hold up a rename.
 */
async function added(tree: string): Promise<Map<string, Set<number>>> {
	const diff = await git("diff", "--unified=0", "--no-renames", "--no-color", "HEAD", tree);
	const lines = new Map<string, Set<number>>();
	let file: string | undefined;
	for (const line of diff.split("\n")) {
		if (line.startsWith("+++ ")) file = line === "+++ /dev/null" ? undefined : line.slice(6);
		const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
		if (hunk === null || file === undefined) continue;
		const start = Number(hunk[1]);
		const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
		const set = lines.get(file) ?? new Set<number>();
		for (let at = start; at < start + count; at++) set.add(at);
		lines.set(file, set);
	}
	return lines;
}

/**
 * Checks a tree in a scratch copy of its files, and throws a `PublishError` with what failed. With `keep`, a copy
 * that passed is left in place and its directory returned, for `goLive` to publish as it is.
 */
async function check(
	tree: string, changed: readonly string[], references: boolean, fresh: ReadonlyMap<string, ReadonlySet<number>>,
	{ keep, allViews, reviewed }: { keep?: boolean; allViews?: boolean; reviewed?: (directory: string) => void } = {},
): Promise<string | undefined> {
	const directory = join(CHECKS, `${process.pid}-${++scratch}`);
	let passed = false;
	try {
		await exportTree(tree, directory);
		if (!existsSync(join(directory, MANIFEST)) || !existsSync(join(directory, ENTRY)))
			throw new PublishError(`${MANIFEST} and ${ENTRY} must exist at the root of the app.`);
		try {
			JSON.parse(readFileSync(join(directory, MANIFEST), "utf8"));
		} catch (error) {
			throw new PublishError(`${MANIFEST} is not valid JSON: ${String(error)}`);
		}
		const entries = allViews ? viewModules(directory) : viewsReached(directory, changed);
		if (reviewed) {
			reviewed(directory);
			for (const path of changed) if (!entries.includes(path)) entries.push(path);
		}
		const failures = await checkViews(directory, entries);
		// Where a space works must exist, and what it is within must be a space, without a loop.
		// One the published app has too (a project's folder moved, a drive not connected) is not this change's to answer for.
		const had = new Set(hintProblems(LIVE, listSpaces()));
		failures.push(...hintProblems(directory, spacesIn(directory)).filter((one) => !had.has(one)));
		// What a space's buttons run must be declared in a shape that can run.
		failures.push(...commandProblems(directory, spacesIn(directory)));
		// What the window cannot draw safely (`hazards.ts`).
		failures.push(...hazardProblems(directory, changed));
		// The app's own rules (`checks.json`), on what the agent's publish adds.
		if (references) failures.push(...ruleProblems(directory, fresh));
		// The agent's publish: a deleted space leaves nothing pointing at it, a changed file links only to spaces that
		// exist and draws only icons the app has, and a space has the name and icon the sidebar lists it by
		// (`icons.ts`). A deletion from the sidebar and the merge of a new original are not held up by them.
		if (references) {
			failures.push(...iconProblems(directory, changed, fresh));
			const now = spacesIn(directory);
			failures.push(...referenceProblems(directory, now, spacesIn(LIVE).filter((space) => !now.includes(space)), changed));
		}
		// A changed addition to the brain is loaded in a process of its own, and must say what it adds as the brain names it.
		for (const path of changed) {
			if (!path.startsWith(`${ADDITIONS}/`) || !path.endsWith(".mjs") || path.slice(ADDITIONS.length + 1).includes("/")) continue;
			if (!existsSync(join(directory, path))) continue;
			const problem = await checkAddition(join(directory, path));
			if (problem !== undefined) failures.push(`${path}:\n${problem}`);
		}
		// A changed updater is loaded too, and must say when it runs. What it fetches is only known once it runs.
		for (const space of spacesIn(directory)) {
			const updater = join(directory, "spaces", space, UPDATER);
			if (!changed.includes(`spaces/${space}/${UPDATER}`) || !existsSync(updater)) continue;
			await describe(updater).catch((error) =>
				failures.push(`spaces/${space}/${UPDATER}:\n${error instanceof Error ? error.message : String(error)}`),
			);
		}
		if (failures.length > 0) throw new PublishError(failures.join("\n\n"));
		passed = true;
		if (!keep) return undefined;
		// The check's runtime wrote its declarations beside the scripts (gpui-kit.d.ts, jsconfig.json): what is not
		// of the tree is taken out again, so the published copy holds the commit's files and nothing else.
		const tracked = new Set((await git("ls-tree", "-r", "--name-only", "-z", tree)).split("\0"));
		for (const name of readdirSync(directory, { recursive: true, encoding: "utf8" })) {
			const file = name.split("\\").join("/");
			if (/(^|\/)(gpui-kit\.d\.ts|jsconfig\.json)$/.test(file) && !tracked.has(file)) rmSync(join(directory, name), { force: true });
		}
		return directory;
	} finally {
		if (!(keep && passed)) rmSync(directory, { recursive: true, force: true });
	}
}

/**
 * Node's permission model for the check of an addition (`additions-check.ts`): it reads the brain's code, its packages
 * and the file's own folder, and nothing else; writes nothing; starts nothing.
 */
export function checkFence(file: string): string[] {
	const real = (path: string) => {
		try {
			return realpathSync(path);
		} catch {
			return path;
		}
	};
	const brain = real(join(import.meta.dirname, ".."));
	const reads = [`${brain}/`, `${real(join(brain, "node_modules"))}/`, `${real(dirname(file))}/`];
	return ["--permission", "--disable-warning=SecurityWarning", ...reads.map((path) => `--allow-fs-read=${path}`)];
}

/** The environment of the check: where the home is, and nothing secret the brain's own holds. */
export function checkEnv(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const name of ["PATH", "HOME", "TMPDIR", "TZ", "LANG", "SPACES_HOME"]) if (process.env[name] !== undefined) env[name] = process.env[name];
	return env;
}

/** Loads an addition to the brain in a process of its own (`additions-check.ts`). Returns why it cannot be loaded. */
export async function checkAddition(file: string): Promise<string | undefined> {
	const checker = join(import.meta.dirname, "additions-check.ts");
	try {
		// Its real path: the fence allows paths as they are, and a folder through a link (/var) would be refused.
		const real = existsSync(file) ? realpathSync(file) : file;
		await run(process.execPath, [...checkFence(real), checker, real], { timeout: 15_000, maxBuffer: 1024 * 1024, env: checkEnv() });
		return undefined;
	} catch (error) {
		const failed = error as { stderr?: string; killed?: boolean; message: string };
		if (failed.killed) return "it did not finish loading within 15 seconds";
		return (failed.stderr ?? "").trim() || failed.message;
	}
}

/** Who is told when the published copy changes, with its commit: the additions to the brain load anew. */
const onLive: ((commit: string) => void)[] = [];
export const whenLive = (listener: (commit: string) => void): void => void onLive.push(listener);

/** The branch that holds the original app as each version of this program shipped it. */
const ORIGINAL = "original";
/** Why the newest original app is not part of this one, when it is not. The agent is told. */
let behind: string | undefined;
export const behindOriginal = (): string | undefined => behind;

/**
 * Brings what changed in the original app into this one, at start.
 *
 * The brain and the app ship together: a new brain can offer something only a new app file draws, such as the card
 * for a question the agent asks. But the app in a home was copied once and has been the person's and the agent's to
 * change since. So the original is kept on a branch of its own, each new version a commit on it, and merged like
 * any other line of work. Form the candidate off to the side: even a failed check or an interrupted start must
 * not leave an unchecked commit, conflict markers or a merge in progress in the person's working tree.
 */
async function takeInOriginal(): Promise<boolean> {
	behind = undefined;
	const original = await recordOriginal();
	if (await contains(original)) return false;
	// Generated, untracked files are fine. The final fast-forward refuses to overwrite one, even if ignored.
	if ((await git("status", "--porcelain", "--untracked-files=no")) !== "") {
		behind = "there were unpublished edits in the working tree when the app started";
		return false;
	}
	const before = await git("rev-parse", "HEAD");
	try {
		const { tree, repaired } = await mergeOriginal(before, original);
		const changed = (await git("diff-tree", "-r", "--name-only", "--no-renames", before, tree)).split("\n").filter(Boolean);
		await check(tree, changed, false, new Map(), { allViews: repaired });
		const commit = await git("commit-tree", tree, "-p", before, "-p", original, "-m", "Take in what changed in the original app");
		await git("merge", "--quiet", "--ff-only", "--no-overwrite-ignore", "--no-autostash", commit);
	} catch (error) {
		// This sentence is shown in Settings. A failed checkout must not put a git command there.
		behind = error instanceof PublishError ? error.message.slice(0, 600) : "the app's files could not be updated safely";
		if (!(error instanceof PublishError)) console.error(error);
		return false;
	}
	return true;
}

/** Git supplies the clean parts. Only ordinary three-sided script conflicts are eligible for a finer merge. */
async function mergeOriginal(before: string, original: string): Promise<{ tree: string; repaired: boolean }> {
	let stages: string[];
	try {
		const output = await git("merge-tree", "--write-tree", "-z", "--no-messages", before, original);
		return { tree: output.split("\0")[0], repaired: false };
	} catch (error) {
		const failure = error as { code?: number; stdout?: string };
		if (failure.code !== 1 || !failure.stdout) throw error;
		stages = failure.stdout.split("\0").filter(Boolean);
	}
	const partial = stages.shift();
	if (!partial || !stages.length || stages.length % 3 !== 0) throw new PublishError("a file was added, removed or moved on both sides");
	// Only load the parser and diff engine on a conflict, never on a normal start.
	const { mergeScript } = await import("./merge-script.ts");
	const blob = async (id: string) => {
		const { stdout } = await run("git", ["cat-file", "blob", id], { cwd: APP, encoding: "buffer", maxBuffer: 2 * 1024 * 1024 });
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout);
	};
	mkdirSync(CHECKS, { recursive: true });
	const index = join(CHECKS, `merge-${process.pid}-${++scratch}`);
	const file = `${index}.js`;
	try {
		await gitWithIndex(index, "read-tree", partial);
		for (let i = 0; i < stages.length; i += 3) {
			const group = stages.slice(i, i + 3).map((line) => /^100644 ([0-9a-f]+) ([123])\t([^\t\n]+\.js)$/.exec(line));
			const path = group[0]?.[3];
			if (!path || !group.every((entry, n) => entry?.[3] === path && Number(entry[2]) === n + 1))
				throw new PublishError("the same file was changed in two different ways");
			const [base, mine, next] = await Promise.all(group.map((stage) => blob(stage![1])));
			let script: string;
			try {
				script = mergeScript(path, base, mine, next);
			} catch {
				throw new PublishError(`incompatible edits to ${path}`);
			}
			writeFileSync(file, script);
			const merged = await git("hash-object", "-w", "--no-filters", file);
			await gitWithIndex(index, "update-index", "--cacheinfo", "100644", merged, path);
		}
		return { tree: await gitWithIndex(index, "write-tree"), repaired: true };
	} finally {
		rmSync(file, { force: true });
		rmSync(index, { force: true });
	}
}

/** Whether the app's history already holds this commit. */
const contains = (commit: string): Promise<boolean> =>
	git("merge-base", "--is-ancestor", commit, "HEAD").then(
		() => true,
		() => false,
	);

/**
 * Puts the original app as it ships now on its branch, as a new commit when it changed, and returns the branch's
 * commit. Everything that brings the original into the app goes through it, so the next new version is merged from
 * where the app last took one in.
 */
async function recordOriginal(): Promise<string> {
	// The seed as a tree, built in an index of its own so the working tree and its index are left alone.
	const env = { ...process.env, GIT_DIR: join(APP, ".git"), GIT_WORK_TREE: SEED, GIT_INDEX_FILE: join(APP, ".git", "original-index") };
	const seed = async (...args: string[]) => (await run("git", [...IDENTITY, ...args], { cwd: SEED, env })).stdout.trim();
	rmSync(env.GIT_INDEX_FILE, { force: true });
	await seed("add", "-A");
	const tree = await seed("write-tree");
	rmSync(env.GIT_INDEX_FILE, { force: true });

	// A new home, or one from before the branch existed, started from the original of its day: its first commit.
	// The branch is made there, so the merge below and every later check have a branch to name.
	const branch = await git("rev-parse", "--verify", "--quiet", `refs/heads/${ORIGINAL}`).catch(() => undefined);
	const tip = branch ?? (await git("rev-list", "--max-parents=0", "HEAD")).split("\n")[0];
	if (branch === undefined) await git("update-ref", `refs/heads/${ORIGINAL}`, tip);
	if (tree === (await git("rev-parse", `${tip}^{tree}`))) return tip;
	// A build older than the app (an older bundle opened again) ships an original this app already went past: taken
	// in, it would merge the newer original's changes back out. It is known by its tree among the earlier originals.
	// A newer version may also put files back as an earlier one had them: its number says which of the two it is.
	const version = process.env.SPACES_VERSION;
	const shipped = (await git("log", "-1", `--format=%(trailers:key=${VERSION},valueonly)`, tip)).trim();
	// A build that wrote no version is from before they were written, so older than this one.
	const later = version !== undefined && (shipped === "" || newer(version, shipped));
	const older = version !== undefined && shipped !== "" && newer(shipped, version);
	const earlier = (await git("log", "--format=%T", tip)).split("\n");
	// Also one this home never had: a version it skipped, opened after a newer one.
	if (older || (earlier.includes(tree) && !later)) {
		console.error("this build is older than the app: its original is not taken in");
		return tip;
	}
	const next = await git("commit-tree", tree, "-p", tip, "-m", "The original app, as it ships now", ...(version === undefined ? [] : ["-m", `${VERSION}: ${version}`]));
	await git("update-ref", `refs/heads/${ORIGINAL}`, next);
	return next;
}

/**
 * Who made a commit, as a trailer of its message (`Spaces-By: agent:12`): the request's `caller()` (rpc.ts) when it was
 * committed by a publish. Commits from before this, and those of undo, reset and the original, have none.
 */
const BY = "Spaces-By";
/** The version of Spaces an original came with, as a trailer of its commit on `original`. */
const VERSION = "Spaces-Version";

export type Change = { id: string; short: string; message: string; files: string[]; at: number; by: string | null };

/**
 * The app's commits, newest first: what each publish (or undo, rename, delete, reset) changed, with its message, the
 * files it touched, when, and who when known. `limit` (1 to 500, 50 by default), `before` a commit to list the ones
 * before it (the `id` of the last one of a page), `since` a time in milliseconds.
 */
export async function history(options: { limit?: number; before?: string; since?: number } = {}): Promise<Change[]> {
	const limit = Math.max(1, Math.min(500, Math.floor(options.limit ?? 50)));
	if (options.before !== undefined && !/^[0-9a-f]{4,40}$/.test(options.before)) throw new Error(`"${options.before}" is not a commit`);
	const from = options.before === undefined ? "HEAD" : `${options.before}^`;
	if (options.before !== undefined && (await git("rev-parse", "--verify", "--quiet", from).catch(() => "")) === "") return [];
	const since = options.since === undefined ? [] : [`--since=${Math.floor(options.since / 1000)}`];
	const out = await git(
		"log", `-n${limit}`, ...since, "--no-renames", "--name-only", "-m", "--first-parent",
		`--format=%x1e%H%x1f%h%x1f%s%x1f%at%x1f%(trailers:key=${BY},valueonly,separator=%x2c)%x1f`, from,
	);
	return out
		.split("\x1e")
		.filter((record) => record.trim() !== "")
		.map((record) => {
			const [id = "", short = "", message = "", at = "0", by = "", rest = ""] = record.split("\x1f");
			return { id, short, message, at: Number(at) * 1000, by: by.trim() === "" ? null : by.trim(), files: rest.split("\n").filter(Boolean) };
		});
}

/**
 * Takes back one published change, any of them: its commit reverted on top of the app as it is now, checked like a
 * publish and committed as one (Undo takes the revert back). Refused when a later change touched the same lines, or
 * when the agent is changing one of its files now. Returns the new commit.
 */
export const revert = (commit: string): Promise<string> =>
	exclusive(async () => {
		if (!/^[0-9a-f]{4,40}$/.test(commit)) throw new Error(`"${commit}" is not a commit`);
		const id = await git("rev-parse", "--verify", "--quiet", `${commit}^{commit}`).catch(() => "");
		if (id === "" || !(await contains(id))) throw new Error(`${commit} is not a change of this app.`);
		if ((await git("rev-list", "--count", id)) === "1") throw new Error("The app's first commit cannot be taken back.");
		const subject = await git("log", "-1", "--format=%s", id);
		await notAnUpdate(id);
		// The commit's change undone over HEAD: a merge of HEAD and the commit's parent, from the commit.
		let tree: string;
		try {
			// Git 2.38+ can infer the base: make the inverse a child of id with its parent's tree.
			const inverse = await git("commit-tree", `${id}^1^{tree}`, "-p", id, "-m", "Inverse for merge preview");
			tree = (await git("merge-tree", "--write-tree", "HEAD", inverse)).split("\n")[0] ?? "";
		} catch {
			throw new PublishError(`"${subject}" cannot be taken back by itself: a later change touched the same lines.`);
		}
		if (tree === (await git("rev-parse", "HEAD^{tree}"))) throw new PublishError(`"${subject}" is already taken back.`);
		const changed = (await git("diff-tree", "-r", "--name-only", "--no-renames", "HEAD", tree)).split("\n").filter(Boolean);
		if ((await git("status", "--porcelain", "--", ...changed)) !== "")
			throw new Error("The agent is changing files this would take back. Try again when it is done.");
		const checked = await check(tree, changed, true, await added(tree), { keep: true });
		try {
			const next = await git("commit-tree", tree, "-p", "HEAD", "-m", `Take back "${subject}"`, "-m", `${BY}: ${caller()}`);
			await git("update-ref", "HEAD", next);
			// The working tree follows for the files it took back, and only those: other work in progress stays.
			for (const path of changed)
				if ((await git("ls-tree", "--name-only", "HEAD", "--", path)) !== "") await git("checkout", "HEAD", "--", path);
				else rmSync(join(APP, path), { force: true });
			await git("reset", "--quiet");
			return await goLive(checked);
		} finally {
			if (checked !== undefined) rmSync(checked, { recursive: true, force: true });
		}
	});

/** The message of a Start over's commit. */
const RESET = "Reset to the original app";

/**
 * Refuses to take back a commit that brought in the original app (Spaces' update at start, a Start over made while
 * one was waiting). Reverted, its files went while the merge stayed in the history, so the app counted as up to date
 * and no later version brought them back: the app stayed out of step with the brain it ships with.
 */
async function notAnUpdate(commit: string): Promise<void> {
	// A Start over is the person's own act, and its dialog promises that Undo takes it back.
	if ((await git("log", "-1", "--format=%s", commit)) === RESET) return;
	const second = await git("rev-parse", "--verify", "--quiet", `${commit}^2`).catch(() => "");
	if (second === "") return;
	const branch = await git("rev-parse", "--verify", "--quiet", `refs/heads/${ORIGINAL}`).catch(() => "");
	if (branch === "") return;
	const fromOriginal = await git("merge-base", "--is-ancestor", second, ORIGINAL).then(
		() => true,
		() => false,
	);
	if (fromOriginal)
		throw new PublishError(
			"This change is Spaces' own update of the app's files, and cannot be taken back: the app would be out of step with Spaces. Ask the agent to change back what you miss.",
		);
}

/** Takes back the last published change by reverting its commit. Undoing twice restores it. */
export const undo = (): Promise<string> =>
	exclusive(async () => {
		if ((await git("rev-list", "--count", "HEAD")) === "1") throw new Error("There is nothing to undo.");
		// Tracked files only: an untracked one (a space's generated thumbnail, a file never published) is not touched by
		// the revert, and held Undo back for as long as it was there. A revert that would overwrite one is refused by git.
		if ((await git("status", "--porcelain", "--untracked-files=no")) !== "")
			throw new Error("The agent has unpublished edits in progress. Stop it or let it finish, then undo.");
		await notAnUpdate("HEAD");
		// A merge of the person's own work (none is made by the app now) is taken back to the app it was merged into.
		const merge = (await git("rev-list", "--parents", "-n", "1", "HEAD")).split(" ").length > 2;
		await git("revert", "--no-edit", ...(merge ? ["-m", "1"] : []), "HEAD");
		return goLive();
	});

/**
 * Puts the original app's files back, keeping the spaces. The commit joins the original's branch, so the app counts
 * as having taken this version in: a copy put back without it would meet the next version as changed by hand, line
 * for line, and could not merge it.
 *
 * Every file the original ships is put back as it ships; a file it does not ship is the person's (a space's picture
 * in `assets/`, an addition in `brain/` a space calls, a skill) and stays. The views the change reaches are checked
 * first, as a publish's are: a space that imports what the original no longer has keeps the app as it was, and says
 * so. Before, the folders were replaced whole and went live unchecked, so spaces lost their pictures and methods.
 */
export const reset = (): Promise<string> =>
	exclusive(async () => {
		const original = await recordOriginal();
		mkdirSync(CHECKS, { recursive: true });
		const index = join(CHECKS, `index-${process.pid}-${++scratch}`);
		let checked: string | undefined;
		try {
			// HEAD with every file of the original but its spaces laid over it, in an index of its own.
			await gitWithIndex(index, "read-tree", "HEAD");
			const shipped = (await git("ls-tree", "-r", "-z", original))
				.split("\0")
				.filter((line) => line !== "" && !line.split("\t")[1]?.startsWith("spaces/"));
			await new Promise<void>((resolve, reject) => {
				const child = execFile("git", ["update-index", "-z", "--index-info"], { cwd: APP, env: { ...process.env, GIT_INDEX_FILE: index } }, (error) =>
					error === null ? resolve() : reject(error),
				);
				child.stdin?.end(`${shipped.join("\0")}\0`);
			});
			const tree = await gitWithIndex(index, "write-tree");
			const joined = await contains(original);
			const changed = (await git("diff-tree", "-r", "--name-only", "--no-renames", "HEAD", tree)).split("\n").filter(Boolean);
			if (!joined || changed.length > 0) {
				checked = await checkReset(tree, changed);
				const parents = joined ? ["-p", "HEAD"] : ["-p", "HEAD", "-p", original];
				await git("update-ref", "HEAD", await git("commit-tree", tree, ...parents, "-m", RESET));
				// The working tree follows for the files put back, and only those.
				if (changed.length > 0) await git("checkout", "HEAD", "--", ...changed);
				await git("reset", "--quiet");
			}
			behind = undefined;
			return await goLive(checked);
		} finally {
			rmSync(index, { force: true });
			if (checked !== undefined && existsSync(checked)) rmSync(checked, { recursive: true, force: true });
		}
	});

/**
 * Loads and draws the views a Start over reaches, in a copy of its tree, and returns that copy to go live. Only the
 * views: what else a publish checks is about the spaces, which a Start over does not change, and refusing it for one
 * of those (a space's folder moved since) would take away the way back from a broken app.
 */
async function checkReset(tree: string, changed: readonly string[]): Promise<string> {
	const directory = join(CHECKS, `${process.pid}-${++scratch}`);
	await exportTree(tree, directory);
	const failures = await checkViews(directory, viewsReached(directory, changed));
	if (failures.length > 0) {
		rmSync(directory, { recursive: true, force: true });
		throw new PublishError(`Nothing was changed: with the app's files as they ship, these would no longer load. Ask the agent to fix them first, or Undo the change that broke the app.\n\n${failures.join("\n\n")}`);
	}
	return directory;
}

/** The guide for writing scripts, from the runtime that will run them. */
export async function runtimeGuide(): Promise<string> {
	if (HOST_EXE === undefined) return "";
	try {
		return (await run(HOST_EXE, ["agents"], { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })).stdout;
	} catch (error) {
		console.error(`could not read the runtime guide: ${String(error)}`);
		return "";
	}
}

// What the window reports back: which commit it runs, and what its scripts logged as errors.
type Reported = { readonly at: number; readonly text: string };
const errors: Reported[] = [];
let loaded: { commit: string; error?: string; quietly?: boolean } | undefined;
let onLoaded: (() => void) | undefined;

export function reportErrors(lines: readonly string[]): void {
	for (const text of lines) errors.push({ at: Date.now(), text });
	errors.splice(0, Math.max(0, errors.length - 200));
}

/** @param quietly A change the window need not load: it runs it as it is, with nothing to report. */
export function reportLoaded(commit: string, error: string | undefined, quietly = false): void {
	// A window that says it loaded an older copy than the one it runs (a late word) changes nothing.
	if (!quietly && loaded !== undefined && error === undefined && (order.get(commit) ?? 0) < (order.get(loaded.commit) ?? 0)) return;
	loaded = { commit, error, quietly };
	onLoaded?.();
}

export const errorsSince = (at: number): string[] => errors.filter((error) => error.at >= at).map((error) => error.text);

/**
 * What happened when the window loaded a commit: its load error, and the errors its scripts logged in the first
 * moments. Resolves with undefined when no window reported in time.
 */
export async function afterLoad(commit: string, since: number): Promise<{ error?: string; errors: string[] } | undefined> {
	const deadline = Date.now() + 5_000 + BURST;
	while (!runs(commit)) {
		const left = deadline - Date.now();
		if (left <= 0) return undefined;
		await new Promise<void>((resolve) => {
			const timer = setTimeout(resolve, left);
			onLoaded = () => {
				clearTimeout(timer);
				resolve();
			};
		});
	}
	// What the window need not load is there as it was: nothing to wait for (gate-7).
	if (loaded?.quietly === true && loaded.commit === commit) return { errors: [] };
	// Scripts start their work after the first render; give it a moment to fail.
	await new Promise((resolve) => setTimeout(resolve, 800));
	return { error: loaded?.commit === commit ? loaded.error : undefined, errors: errorsSince(since) };
}
