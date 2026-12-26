// Which of this computer's spaces it shows to which paired device: a primitive, nothing shown until asked.
//
// A space lives on one computer. Its owner shows it on another device (`spaces.showOn`), and that device's window
// follows `shown/<its id>`: the space's id, name and icon as published here, which it draws however its own app says
// (`host.shown()` in the kernel). How it looks there, where it sits and what it is called are the viewer's app files.
//
// Default (2026-12-20): nothing until shared. A paired device sees only the spaces shared with it
// (`{ "only": [...] }`), or, once the person shares everything, every space less the ones hidden (`{ "hidden": [...] }`),
// those made later too. Kept in HOME/shown.json by device id. Only this computer changes it.
// What is not shared is refused here, at the source (`gate` below, through `setGate` in rpc.ts), not hidden by the viewer:
// a device with only some spaces shared reaches their files, their data and their topics, the app's own code they
// import, the uploads their data or files name, and nothing else (no conversations, agent, settings, the brain's own
// files, other uploads, or pictures only other spaces use). A device with everything shared
// reaches what a paired device always did, less the spaces taken back.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { listPlaced, listSpaces, whenLive } from "./app.ts";
import { startDrafts } from "./drafts.ts";
import { HOME, LIVE } from "./home.ts";
import { where } from "./open.ts";
import { onDevices } from "./remote.ts";
import { as, caller, handle, invoke, type Json, setGate } from "./rpc.ts";
import { asThisComputer, device as asking } from "./device.ts";
import { current, nudge, publish, seed } from "./topics.ts";

const STORE = join(HOME, "shown.json");
const UPLOADS = join(HOME, "uploads");

/** What one device sees: every space less `hidden`, or with `only` just those. */
type Rule = { through?: true; drafts?: true; hidden?: string[]; only?: string[]; places?: Record<string, string | null> };
type Shown = Record<string, Rule>;
const permitted = (rule: Rule, space: string) => rule.only ? rule.only.includes(space) : !(rule.hidden ?? []).includes(space);

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);

/** The paired devices (`remote.json`), each of which sees what its rule says. */
function paired(): string[] {
	try {
		const store = JSON.parse(readFileSync(join(HOME, "remote.json"), "utf8")) as { devices?: { id?: unknown }[] };
		return (store.devices ?? []).map((one) => one.id).filter((id): id is string => typeof id === "string");
	} catch {
		return [];
	}
}

/** Read once and kept: the gate asks on every request a device sends. `save` replaces it. */
let cached: Shown | undefined;
const load = (): Shown => (cached ??= read());

/** A file that cannot be read shares nothing: every device falls back to `{ only: [] }`. */
function read(): Shown {
	try {
		const value = JSON.parse(readFileSync(STORE, "utf8")) as unknown;
		if (value === null || typeof value !== "object" || Array.isArray(value)) return {};
		return Object.fromEntries(
			Object.entries(value as Record<string, unknown>).map(([device, rule]) => {
				// An earlier shape, a plain list, was "only these".
				if (Array.isArray(rule)) return [device, { only: strings(rule) }];
				const one = (rule ?? {}) as Record<string, unknown>;
				// An entry that says neither shares nothing.
				const access: Rule = Array.isArray(one.hidden) && !("only" in one) ? { hidden: strings(one.hidden) } : { only: strings(one.only) };
				if (one.through === true && access.hidden?.length === 0) access.through = true;
				if (one.drafts === true && access.hidden?.length === 0) access.drafts = true;
				if (one.places && typeof one.places === "object")
					access.places = Object.fromEntries(Object.entries(one.places).filter(([, id]) => id === null || typeof id === "string"));
				return [device, access];
			}),
		);
	} catch {
		return {};
	}
}

/** A space's name and icon as its main.js exports them, read as text: the brain does not run views. */
function describe(space: string): { space: string; name: string; icon: string | null; fill?: boolean } {
	let text = "";
	try {
		text = readFileSync(join(LIVE, "spaces", space, "main.js"), "utf8");
	} catch {}
	const value = (name: string) => new RegExp(`^export const ${name}\\s*=\\s*(["'\`])(.*?)\\1`, "m").exec(text)?.[2];
	const fill = /^export const fill\s*=\s*true\s*(?:;|$)/m.test(text);
	return { space, name: value("name") ?? space, icon: value("icon") ?? null, ...(fill ? { fill } : {}) };
}

/** The suggested sidebar tree for just one device. Each edge stays inside its visible list. */
function hierarchy(rule: Rule, tree = listPlaced()) {
	const live = Object.keys(tree).filter((space) => space !== "explore" && space !== "shared");
	const seen = live.filter((space) => permitted(rule, space));
	// Resolve nesting (including folder-based parents) before filtering. The only hint
	// that leaves here is another row in this same device's list, never a path or a hidden id.
	const visible = new Set(seen);
	const parents = new Map<string, string | null>();
	for (const space of seen) {
		let within = tree[space]?.within;
		const visited = new Set([space]);
		while (within && !visible.has(within) && !visited.has(within)) {
			visited.add(within);
			within = tree[within]?.within;
		}
		parents.set(space, within && within !== space && visible.has(within) ? within : null);
	}
	// A later source move or hide can invalidate a previously valid suggestion.
	for (const [space, target] of Object.entries(rule.places ?? {})) {
		if (!visible.has(space) || (target !== null && !visible.has(target))) continue;
		const path = new Set<string>();
		for (let at = target; at && !path.has(at); at = parents.get(at) ?? null) path.add(at);
		if (!path.has(space)) parents.set(space, target);
	}
	return parents;
}

function listFor(shown: Shown, device: string, tree = listPlaced()): Json {
	return [...hierarchy(shown[device] ?? { only: [] }, tree)].map(([space, within]) => {
		const row = describe(space);
		return within ? { ...row, within } : row;
	});
}

const listeners = new Set<() => void>();
export function onSharing(changed: () => void) {
	listeners.add(changed);
	return () => listeners.delete(changed);
}

/** Passing on another computer's spaces is a separate choice, never implied by sharing all of ours. */
export const passingOn = () => paired().filter(id => load()[id]?.through === true);

/** Check again at commit and delivery, not only when the request arrived. */
export function sharedWith(device: string, space: string): boolean {
	if (!listSpaces().includes(space)) return false;
	if (device === "host") return true;
	const rule = load()[device] ?? { only: [] };
	return paired().includes(device) && permitted(rule, space);
}

function tell(shown: Shown): void {
	for (const changed of listeners) changed();
	const devices = new Set([...paired(), ...Object.keys(shown)]);
	if (!devices.size) return;
	const tree = listPlaced();
	for (const device of devices) {
		seed(`through/${device}`, []);
		publish(`shown/${device}`, listFor(shown, device, tree));
		const ids = visible(shown[device] ?? { only: [] });
		if (JSON.stringify(current(`spaces/${device}`).value) !== JSON.stringify(ids)) publish(`spaces/${device}`, ids);
	}
}

/** The ids of the spaces a device may see: its own answer to the `spaces` topic, which names every space here. */
const visible = (rule: Rule): string[] => listSpaces().filter((space) => permitted(rule, space));

/**
 * Revisions of a topic answered by a device's own are counted from here, so a cursor of one never matches the other's:
 * when sharing changes, the next watch is answered at once, for a client that sends no epoch too (the kernel's).
 */
const SCOPED = 2 ** 40;
/** Points a device's watch at `to`, with the revisions of the answer in their own range. */
function instead(params: Record<string, Json>, to: string): (result: Json) => Json {
	params.topic = to;
	params.rev = typeof params.rev === "number" && params.rev >= SCOPED ? params.rev - SCOPED : 0;
	return (result) => {
		const next = result as { value: Json; rev: number };
		return { ...next, rev: SCOPED + next.rev };
	};
}

function store(shown: Shown): void {
	writeFileSync(STORE, `${JSON.stringify(shown, null, "\t")}\n`, { mode: 0o600 });
	cached = shown;
}

function draftsFor(by: string): boolean {
	const rule = load()[by];
	return by === "host" || (rule?.drafts === true && rule.hidden?.length === 0 && paired().includes(by));
}

function save(shown: Shown, device: string): void {
	if (shown[device]?.hidden?.length !== 0) delete shown[device]?.drafts;
	store(shown);
	publish("drafts", null);
	tell(shown);
	// What was refused may be allowed now, and what it waits on may not be: it is answered, checked by the new rule
	// (`gate`), and asks again. Its own topics stay as they are: theirs are acts, which would happen twice.
	publish(`refused/${device}`, null);
	const limited = shown[device]?.only !== undefined;
	nudge(device, (topic) => {
		if (topic === "spaces") return true;
		if (/^(data|multiplayer)\//.test(topic) && !permitted(shown[device], topic.split("/")[1])) return true;
		return limited && topic !== "app" && !/^(ui|look|stage|shown|spaces|refused)\//.test(topic);
	});
	// The devices' copies of the app are made again (`remote.files`, now with a space more or less): a space taken
	// back leaves the device's disk too, not only its sidebar. Quietly: the windows here do not reload for it.
	const app = current("app").value;
	if (app !== null && typeof app === "object") publish("app", { ...(app as object), window: false, web: [] } as Json);
}

const named = (params: Record<string, Json>, key: string): string => {
	const value = params[key];
	if (typeof value !== "string" || value === "") throw new Error(`"${key}" must be a string`);
	return value;
};

export function startShown(hasChat?: (id: number) => boolean): void {
	// Devices paired before sharing existed keep what they had, everything; one paired from now on starts with nothing.
	if (!existsSync(STORE)) writeFileSync(STORE, `${JSON.stringify(Object.fromEntries(paired().map((one) => [one, { hidden: [] }])), null, "\t")}\n`, { mode: 0o600 });
	setGate(gate);
	const pruneDrafts = startDrafts(draftsFor, paired, hasChat);
	handle("drafts.allow", (params) => {
		const device = named(params, "device");
		const rule = load()[device];
		if (caller() !== "host" || !paired().includes(device) || rule?.hidden?.length !== 0) throw new Error("Choose your own device with everything shared.");
		const next = { ...rule };
		if (params.on === true) next.drafts = true;
		else delete next.drafts;
		save({ ...load(), [device]: next }, device);
		return null;
	}, "Share unsent prompts with your own fully shared device { device, on }. Off by default.", { hostOnly: true });
	tell(load());
	// A new space, a rename or a new icon reaches the devices it is shown on.
	whenLive(() => tell(load()));
	onDevices(() => {
		tell(load());
		try { pruneDrafts(); } catch { console.error("Could not clean up draft receipts"); }
	});
	handle(
		"spaces.sharing",
		() => {
			const shown = load();
			return paired().map((device) => {
				const rule = shown[device] ?? { only: [] };
				// Their names as published, so a window can say what is shared in words.
				const names = Object.fromEntries([...(rule.only ?? []), ...(rule.hidden ?? [])].map((space) => [space, describe(space).name]));
				return { device, ...rule, through: rule.through === true, names };
			}) as unknown as Json;
		},
		"What each paired device sees: [{ device, only }] (just those spaces; nothing until shared) or [{ device, hidden }] (everything shared, less those). through says whether other computers’ spaces are passed on too.",
		{ hostOnly: true },
	);
	handle(
		"spaces.passOn",
		(params) => {
			const device = named(params, "device");
			const shown = load();
			const rule = shown[device];
			if (!paired().includes(device) || rule?.hidden?.length !== 0) throw Error("Share everything with this device first.");
			if (typeof params.on !== "boolean") throw Error("Choose whether to pass on spaces.");
			const next = { ...rule };
			if (params.on) next.through = true;
			else delete next.through;
			store({ ...shown, [device]: next });
			for (const changed of listeners) changed();
			return null;
		},
		"Also show what other paired computers share here: { device, on }. Off until explicitly granted on this computer.",
		{ hostOnly: true },
	);
	handle(
		"spaces.shareAll",
		(params) => {
			const device = named(params, "device");
			const shown = load();
			shown[device] = params.all === true ? { hidden: [], places: shown[device]?.places ?? {}, through: shown[device]?.through, drafts: shown[device]?.drafts } : { only: [] };
			save(shown, device);
			return null;
		},
		"Shares every space with a paired device, those made later too ({ device, all: true }), or takes everything back to nothing ({ device, all: false }).",
		{ hostOnly: true },
	);
	handle(
		"spaces.showOn",
		(params) => {
			const space = named(params, "space");
			const device = named(params, "device");
			if (!listSpaces().includes(space)) throw new Error(`There is no space "${space}".`);
			const shown = load();
			const rule = shown[device] ?? { only: [] };
			shown[device] = rule.only !== undefined ? { ...rule, only: [...new Set([...rule.only, space])] } : { ...rule, hidden: (rule.hidden ?? []).filter((one) => one !== space) };
			save(shown, device);
			return null;
		},
		"Shares one of this computer's spaces with a paired device: { space, device } (a device id of remote.devices). A device sees nothing until shared; its window follows shown/<device>.",
		{ hostOnly: true },
	);
	handle(
		"spaces.hideFrom",
		(params) => {
			const space = named(params, "space");
			const device = named(params, "device");
			const shown = load();
			const rule = shown[device] ?? { only: [] };
			shown[device] = rule.only !== undefined ? { ...rule, only: rule.only.filter((one) => one !== space) } : { ...rule, hidden: [...new Set([...(rule.hidden ?? []), space])] };
			delete shown[device].through;
			save(shown, device);
			return null;
		},
		"Stops sharing a space with a paired device: { space, device }. It no longer appears there, and the device is told at once.",
		{ hostOnly: true },
	);
	handle(
		"spaces.placeOn",
		(params) => {
			const device = named(params, "device");
			const space = named(params, "space");
			const shown = load();
			const rule = shown[device];
			const tree = listPlaced();
			if (!paired().includes(device) || !rule) throw new Error("Choose a paired device.");
			const places = { ...rule.places };
			delete places[space];
			if (params.reset !== true) places[space] = params.within === null ? null : named(params, "within");
			const next = { ...shown, [device]: { ...rule, places } };
			const within = hierarchy({ ...rule, places }, tree).get(space);
			if (within === undefined) throw new Error("Choose a space already shared with that device.");
			if (params.reset !== true && within !== places[space])
				throw new Error("Choose a parent shared with that device, outside this branch.");
			// Only a hint changed. Don't touch grants, notify sharing listeners or remirror files.
			store(next);
			publish(`shown/${device}`, listFor(next, device, tree));
			return { within };
		},
		"Suggest a parent on one paired desktop: { space, device, within: sharedSpaceId | null } or { space, device, reset: true }. Never shares or overrides a viewer's local choice.",
		{ hostOnly: true },
	);
	handle(
		"spaces.shown",
		(params) => {
			const by = caller();
			const shown = load();
			if (by !== "host") return listFor(shown, by);
			// This computer sees every device's list, to draw Show on… however its app likes.
			const device = params.device;
			return typeof device === "string" ? listFor(shown, device) : Object.fromEntries(Object.keys(shown).map((one) => [one, listFor(shown, one)]));
		},
		"The spaces shown: a paired device gets its own list [{ space, name, icon, fill?, within? }]; this computer every device's, or { device }'s.",
	);
}

/** The space a path of the published app or a data key belongs to, or null for the app's own files. */
const spaceOfFile = (path: string): string | null => /^spaces\/([^/]+)\//.exec(path.replaceAll("\\", "/"))?.[1] ?? null;
const spaceOfKey = (key: string): string => key.split("/")[0] ?? "";

/**
 * Whether `path` is written the one way its file is: a rule reads the path as text, and the file system takes others for
 * the same file (`lib/../spaces/diet/main.js`, and on a Mac or Windows `Spaces/diet/main.js`). What does not exist passes:
 * there is nothing to give.
 */
function asWritten(root: string, path: string): boolean {
	const parts = path.split("/");
	// All of them first: `gone/../spaces/diet/main.js` starts with a folder that is not there.
	if (parts.some((part) => part === "" || part === "." || part === ".." || part.includes("\\") || part.includes("\0"))) return false;
	let at = root;
	for (const part of parts) {
		const next = join(at, part);
		const entry = lstatSync(next, { throwIfNoEntry: false });
		if (entry === undefined) return true;
		// An attached folder is a link in the uploads to the person's own: what is inside it was not handed over.
		if (entry.isSymbolicLink() && (root === LIVE || part !== parts.at(-1) || at !== root)) return false;
		if (!readdirSync(at).includes(part)) return false;
		at = next;
	}
	return true;
}

/** The path in the published app of a file named by its full path, however it is reached; null for any other file. */
function opened(path: Json | undefined): string | null {
	try {
		const inside = relative(realpathSync.native(LIVE), realpathSync.native(where(path)));
		return inside.startsWith("..") || isAbsolute(inside) ? null : inside.split(sep).join("/");
	} catch {
		return null;
	}
}

/** The text files under `folder`, or none when it is not there. */
function texts(folder: string, deep = true): string[] {
	const found: string[] = [];
	for (const entry of existsSync(folder) ? readdirSync(folder, { withFileTypes: true }) : []) {
		const path = join(folder, entry.name);
		if (entry.isDirectory()) {
			if (deep && entry.name !== "node_modules") found.push(...texts(path));
		} else if (/\.(js|mjs|html|css|json|md)$/.test(entry.name)) found.push(readFileSync(path, "utf8"));
	}
	return found;
}

/**
 * The app's own files a device with only some spaces is not given: the brain's and the agent's own, and the pictures only
 * spaces not shared use (in `assets/<their id>/`, or named by their files and by nothing the device has).
 */
function foreign(sees: (space: string) => boolean): (path: string) => boolean {
	const spaces = listSpaces();
	// A device asks for each file by itself: what the files name is read once for each published copy.
	const key = JSON.stringify([(current("app").value as { commit?: string } | null)?.commit ?? null, spaces.filter(sees)]);
	if (judged?.key === key) return judged.of;
	const of = judging(spaces, sees);
	judged = { key, of };
	return of;
}
let judged: { key: string; of: (path: string) => boolean } | undefined;

function judging(spaces: string[], sees: (space: string) => boolean): (path: string) => boolean {
	let theirs: string[] | undefined;
	let its: string[] = [];
	return (path) => {
		// What runs in the brain here, and what this computer's agent is told: a window reads none of it.
		if (/^(?:brain|prompts|skills|guide)\//.test(path) || /^[^/]+\.md$/.test(path)) return true;
		if (!path.startsWith("assets/")) return false;
		const owner = path.split("/")[1] ?? "";
		if (spaces.includes(owner)) return !sees(owner);
		if (theirs === undefined) {
			theirs = spaces.filter((space) => !sees(space)).flatMap((space) => texts(join(LIVE, "spaces", space)));
			its = [...spaces.filter(sees).flatMap((space) => texts(join(LIVE, "spaces", space))), ...texts(LIVE, false), ...["lib", "settings"].flatMap((folder) => texts(join(LIVE, folder)))];
		}
		// A view may build the name (`assets/logos/${id}.svg`): naming a folder is naming what is in it.
		const parts = path.split("/");
		const names = parts.slice(2).map((_, at) => `${parts.slice(0, at + 2).join("/")}/`).concat(path);
		const named = (all: string[]) => all.some((text) => names.some((name) => text.includes(name)));
		return named(theirs) && !named(its);
	};
}

/** The uploads each set of shared spaces names, kept a moment: a device asks for its pictures one by one. */
const keptNames = new Map<string, { at: number; files: Promise<ReadonlySet<string>> }>();
const NAMED = 5000;

/** The uploads (`<id>-<name>`) that the data and files of `spaces` name. */
function uploadsOf(spaces: string[], anew: boolean): Promise<ReadonlySet<string>> {
	const key = spaces.join(" ");
	const kept = keptNames.get(key);
	if (!anew && kept !== undefined && Date.now() - kept.at < NAMED) return kept.files;
	const files = asThisComputer(() =>
		as("host", async () => {
			const held = ((await invoke("data.keys", {})) as { key: string }[]).filter((one) => spaces.includes(spaceOfKey(one.key)));
			const found = new Set<string>();
			// A name may hold an apostrophe, and in code one ends it: both readings.
			const read = (text: string, code: boolean) => {
				for (const [, name = ""] of text.matchAll(/uploads\/(?:tile\/)?([^"\\/?#\n]+)/g)) {
					// A device may write the data of a space shared with it. A name there counts only when it could not be made
					// up: the random id or the hash an upload is kept under, not a map tile's place.
					if (!code) {
						if (/^(?:shown-)?[0-9a-f]{8}[^*]*$/.test(name)) found.add(name);
						continue;
					}
					const quoted = name.split(/['`]/)[0] ?? "";
					// A name the code builds (`uploads/map-${x}.jpg`): what it starts with, as `map-*`.
					found.add(name).add(quoted.includes("${") ? `${quoted.slice(0, quoted.indexOf("${"))}*` : quoted);
				}
			};
			for (const one of held) read(JSON.stringify(await invoke("data.get", { key: one.key })) ?? "", false);
			for (const space of spaces) for (const text of texts(join(LIVE, "spaces", space))) read(text, true);
			return found;
		}),
	);
	if (keptNames.size > 8) keptNames.clear();
	keptNames.set(key, { at: Date.now(), files });
	return files;
}
/** Whether `path` (in the uploads) is one of `files`, or the small tile of one. */
function isOf(files: ReadonlySet<string>, path: string): boolean {
	if (path.startsWith("tile/")) return isOf(files, path.slice(5).replace(/\.jpg$/, ""));
	if (files.has(path)) return true;
	// A start of one or two letters says nothing of whose picture it is.
	for (const name of files) if (name.endsWith("*") && name.length > 4 && path.startsWith(name.slice(0, -1))) return true;
	return false;
}

/** What a scoped device may still call: the window's own reports and its identity, which hold nothing of the spaces. */
const HARMLESS = new Set(["host.active", "host.loaded", "host.errors", "host.looked", "host.window", "remote.me", "remote.profile", "remote.name", "push.register", "ready"]);
export const DATA = new Set(["data.get", "data.set", "data.add", "data.edit", "data.insert", "data.deliver", "data.about", "data.delete"]);

/** Refuses or narrows what a paired device asks, by what is shared with it. Nothing for this computer's own callers. */
function gate(method: string, params: Record<string, Json>): (((result: Json) => Json | Promise<Json>) & { decides?: boolean }) | undefined {
	const device = asking();
	if (device === null) return undefined;
	if (method === "drafts.read") return result => draftsFor(device) ? result : null;
	const rule = load()[device] ?? { only: [] };
	const everything = rule.only === undefined;
	const live = new Set(listSpaces());
	const sees = (space: string) => live.has(space) && permitted(rule, space);
	// A space taken back is refused even to a device that has everything else.
	// One that is not there counts too: its files or its data may have stayed behind when it was deleted.
	const space = (name: string | null) => name === null || permitted(rule, name);
	const no = (what: string): never => {
		throw new Error(`${what} is not shared with this device.`);
	};
	const onDelivery = (key: string) => {
		const owner = spaceOfKey(key);
		if (!live.has(owner)) return undefined;
		return (result: Json) => listSpaces().includes(owner) && permitted(load()[device] ?? { only: [] }, owner) ? result : no("That space");
	};
	// Page transport carries no extra grants. The page server checks each file,
	// bridge call and subscription as this device. Global changes name other spaces.
	if (method === "pages.root" || method === "pages.request")
		return everything || rule.only?.some(sees) ? undefined : no("Pages");
	if (method === "pages.changes") return everything && !rule.hidden?.length ? undefined : no("All changes");
	if (method === "desktop.act" || method === "pages.stamp") {
		if (typeof params.space !== "string" || !sees(params.space)) no("That space");
		return onDelivery(String(params.space));
	}
	if (["multiplayer.read", "multiplayer.edit", "multiplayer.presence", "multiplayer.message", "multiplayer.agent", "multiplayer.agentGestures"].includes(method)) {
		if (typeof params.key !== "string" || !sees(spaceOfKey(params.key))) no("That space");
		return undefined;
	}
	// Whatever is asked of a space, a hidden one is not there for it.
	if (everything && typeof params.space === "string" && !space(params.space)) no("That space");
	if (everything && rule.hidden?.length && method === "files.read") {
		const file = opened(params.path);
		if (file !== null && !space(spaceOfFile(file))) no("That file");
	}
	// Every key it names, also one it only compares: a refusal or a conflict would tell what that key holds.
	if (method === "data.commit") {
		const named = [params.expect ?? [], params.writes ?? []].flat() as ({ key?: unknown } | null)[];
		const may = () => {
			const now = load()[device] ?? { only: [] };
			const shared = new Set(listSpaces());
			for (const one of named) {
				const owner = typeof one?.key === "string" ? spaceOfKey(one.key) : "";
				if (!permitted(now, owner) || (now.only !== undefined && !shared.has(owner))) no(`"${String(one?.key)}"`);
			}
		};
		may();
		// Nothing was written when there is a conflict, so what is there now can still be kept back.
		return (result) => ((result as { ok?: boolean } | null)?.ok === false && may(), result);
	}
	if (DATA.has(method)) {
		const key = typeof params.key === "string" ? params.key : "";
		if (!everything ? !sees(spaceOfKey(key)) : !space(spaceOfKey(key))) no(`"${key}"`);
		return method === "data.get" ? onDelivery(key) : undefined;
	}
	// The keys of the spaces shared with it, for the agent of the computer it is (`paired.ts` there).
	if (method === "data.keys")
		return (result) => (Array.isArray(result) ? result.filter((one) => space(spaceOfKey(String((one as { key?: unknown })?.key ?? ""))) && (everything || sees(spaceOfKey(String((one as { key?: unknown })?.key ?? ""))))) : []) as Json;
	if (method === "watch") {
		let topic = typeof params.topic === "string" ? params.topic : "";
		// A look this brain asked the device for (`look.ts`): its stage reads `stage` and is given the device's own.
		if (topic === "stage") params.topic = topic = `stage/${device}`;
		if ([`ui/${device}`, `look/${device}`, `stage/${device}`].includes(topic)) return undefined;
		if (topic.startsWith("through/")) {
			if (topic !== `through/${device}`) return instead(params, `refused/${device}`);
			return result => load()[device]?.through ? result : { ...(result as object), value: [] };
		}
		if (topic === "drafts" && !draftsFor(device)) return instead(params, `refused/${device}`);
		if (topic.startsWith("shown/") && topic !== `shown/${device}`) return instead(params, `refused/${device}`);
		// The list names spaces that are not shared: a device that has not everything follows its own.
		if (topic === "spaces" && (!everything || rule.hidden?.length)) return instead(params, `spaces/${device}`);
		if (topic.startsWith("multiplayer/")) {
			// Only wakeups. The read checks the space again.
			return sees(topic.split("/")[1]) ? undefined : instead(params, `refused/${device}`);
		}
		const key = topic.startsWith("data/") ? topic.slice(5) : null;
		if (key !== null ? (!everything ? !sees(spaceOfKey(key)) : !space(spaceOfKey(key))) : !everything && !["app", `shown/${device}`].includes(topic))
			// A topic not shared stays empty instead of failing: a window follows topics in a loop and would retry at once.
			return instead(params, `refused/${device}`);
		if (key !== null) return onDelivery(key);
		if (!everything) return undefined;
		if (topic === "app" || topic === `shown/${device}`) return undefined;
		// A wait can outlast the sharing it began under: what is delivered is checked again.
		return (result) => {
			const now = load()[device] ?? { only: [] };
			if (topic === "spaces" && (now.only !== undefined || now.hidden?.length)) return { ...(result as object), value: visible(now), rev: SCOPED };
			return now.only !== undefined ? { ...(result as object), value: null, rev: SCOPED } : result;
		};
	}
	if (method === "remote.files" || method === "remote.file") {
		const file = typeof params.path === "string" ? params.path : "";
		if (method === "remote.file" && !asWritten(params.root === "uploads" ? UPLOADS : LIVE, file)) no(file);
		if (params.root === "uploads") {
			if (everything && !rule.hidden?.length) return undefined;
			const shared = listSpaces().filter(sees);
			/** With some spaces only, what those name; with some hidden, all but what only the hidden ones name. */
			const given = async (anew: boolean): Promise<(path: string) => boolean> => {
				const its = await uploadsOf(shared, anew);
				if (!everything) return (path) => isOf(its, path);
				const theirs = await uploadsOf([...(rule.hidden ?? [])].sort(), anew);
				return (path) => isOf(its, path) || !isOf(theirs, path);
			};
			/** What is shared may have changed while the spaces were read. */
			const still = () => (load()[device] ?? rule) === rule || no("That file");
			const path = typeof params.path === "string" ? params.path : "";
			const trim = async (result: Json): Promise<Json> => {
				const may = await given(method === "remote.files");
				still();
				if (method === "remote.files")
					return { files: ((result as { files?: [string, number, number][] })?.files ?? []).filter(([name]) => may(name)) } as unknown as Json;
				// One added a moment ago is not in what was kept.
				if (!may(path) && !(await given(true))(path)) no("That file");
				still();
				return result;
			};
			return Object.assign(trim, { decides: true });
		}
		// With everything shared less some, only what the hidden spaces alone use is kept back.
		const theirs = everything && !rule.hidden?.length ? () => false : foreign(sees);
		const hidden = everything ? (path: string) => path.startsWith("assets/") && theirs(path) : theirs;
		if (method === "remote.file") {
			const path = typeof params.path === "string" ? params.path : "";
			if (!space(spaceOfFile(path)) || hidden(path)) no(path);
			return undefined;
		}
		return (result) => {
			const files = (result as { files?: [string, number, number][] })?.files ?? [];
			return { files: files.filter(([path]) => space(spaceOfFile(path)) && !hidden(path)) } as unknown as Json;
		};
	}
	if (everything || HARMLESS.has(method) || method === "spaces.shown") return undefined;
	return no(method);
}
