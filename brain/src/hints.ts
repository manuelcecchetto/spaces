// Where a space works, and what the agent keeps to there: `spaces/<id>/SPACE.md`, written like a skill.
//
//   ---
//   description: The iOS app we're building at work
//   folder: ~/Code/acme/ios
//   within: work
//   model: claude-code-work
//   order: 1
//   thinking: low
//   tools: read, bash, data_get, data_set
//   ---
//   Build and test with `xcodebuild test -scheme App`. Betas go out with `fastlane beta`.
//
// A space is within another one when it names it, or when its folder is inside the other's. It works in its own
// folder, or else in the folder of the space it is within. Work started from it keeps to the notes of every space it
// is within, the most general first, then to its own, then to the AGENTS.md files of its folder and of the folders
// above it: the more specific wins. Every conversation is told each space's one line and folder, so a request made
// anywhere reaches the right place.
//
// Only the published copy counts: a folder is where an agent with a shell is pointed on purpose, so it is set by a
// publish the person can take back, and checked by it.
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";

/** The file of a space that says where it works and what to keep to there. */
export const HINT = "SPACE.md";

export type Hint = {
	readonly description?: string;
	/** Absolute, with `~` expanded. */
	readonly folder?: string;
	readonly within?: string;
	/** The model work started from it runs on: `provider/model`, or a provider alone for its model of that name. */
	readonly model?: string;
	/** Where it stands among the spaces beside it in the sidebar (and ⌘1–⌘9): lower first; without one, by id after those with one. */
	readonly order?: number;
	/** How long work started from it thinks: one of `THINKING`. */
	readonly thinking?: string;
	/**
	 * The tools work started from it has, by the engine's names: exactly these (`tools: read, data_get`), or every tool
	 * but these (`tools: -bash, -write`). As written; `toolFilter` reads it.
	 */
	readonly tools?: string;
	readonly notes: string;
};

/** The levels of thinking a model can be asked for, least first. */
export const THINKING = ["off", "minimal", "low", "medium", "high", "xhigh"] as const;
export type Thinking = (typeof THINKING)[number];

/** A filter of tools by name: exactly these, in order, or every tool but `remove`. */
export type ToolFilter = readonly string[] | { readonly remove: readonly string[] };
const TOOL_NAME = /^[A-Za-z0-9_.-]+$/;

/**
 * The tools a `tools:` line names, or why it cannot be read: names split by commas or spaces, either all plain (exactly
 * these) or all starting with "-" (every tool but these).
 */
export function toolFilter(line: string): ToolFilter | string {
	const names = line.split(/[\s,]+/).filter((name) => name !== "");
	if (names.length === 0) return "it names no tool";
	const removed = names.filter((name) => name.startsWith("-"));
	if (removed.length > 0 && removed.length < names.length) return "it mixes tools to keep with tools to leave out (\"-name\"); use one or the other";
	const bare = names.map((name) => name.replace(/^-/, ""));
	const wrong = bare.find((name) => !TOOL_NAME.test(name));
	if (wrong !== undefined) return `"${wrong}" is not a tool's name`;
	return removed.length > 0 ? { remove: bare } : bare;
}

/** What the window is told about each space: what it is within, for the sidebar. */
export type Placed = {
	readonly within: string | null;
	readonly folder: string | null;
	readonly description: string | null;
	/** Its own `model:`, not one it takes from a space it is within. */
	readonly model: string | null;
	/** Its `order:`, a number, or null. */
	readonly order: number | null;
};

const HOME = homedir();
/** The most of one file of notes the agent is given, in characters. */
/**
 * The most of one file of notes the agent is given. A project's AGENTS.md runs to tens of thousands of characters (one
 * of 21,000 was cut in half at the 12,000 there were before); one longer still ends with where to read the rest.
 */
const MOST = 48_000;

/** A file's notes, whole, or cut at `MOST` with a line saying where the rest is. */
export function noted(path: string, text: string): string {
	const trimmed = text.trim();
	return trimmed.length <= MOST ? trimmed : `${trimmed.slice(0, MOST)}\n\n[Cut here: ${trimmed.length - MOST} more characters in ${tilde(path)}. Read the rest when it matters.]`;
}

/** A path with `~` for the home folder expanded. */
export const expand = (path: string): string => (path === "~" ? HOME : path.startsWith("~/") || path.startsWith(`~${sep}`) ? join(HOME, path.slice(2)) : path);
/** A path as the person writes it, with `~` for the home folder. */
export const tilde = (path: string): string => (path === HOME ? "~" : path.startsWith(HOME + sep) ? `~${path.slice(HOME.length)}` : path);
/** Whether `inner` is a folder strictly inside `outer`. */
const inside = (inner: string, outer: string): boolean => {
	const way = relative(outer, inner);
	return way !== "" && !way.startsWith("..") && !isAbsolute(way);
};

/** Reads a `SPACE.md`: its frontmatter, and the notes after it. */
export function parseHint(text: string): Hint {
	const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
	const head = match?.[1] ?? "";
	const field = (name: string) => {
		const value = new RegExp(`^${name}:[ \\t]*(.+)$`, "m").exec(head)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");
		return value === undefined || value === "" ? undefined : value;
	};
	const folder = field("folder");
	const order = Number(field("order"));
	return {
		description: field("description"),
		folder: folder === undefined ? undefined : expand(folder),
		within: field("within"),
		model: field("model"),
		...(Number.isFinite(order) && field("order") !== undefined ? { order } : {}),
		thinking: field("thinking"),
		tools: field("tools"),
		notes: (match === null ? text : text.slice(match[0].length)).trim(),
	};
}

/** The hints of the spaces of an app copy (`root`), by space. */
export function readHints(root: string, spaces: readonly string[]): Map<string, Hint> {
	const hints = new Map<string, Hint>();
	for (const space of spaces) {
		const file = join(root, "spaces", space, HINT);
		if (existsSync(file)) hints.set(space, parseHint(readFileSync(file, "utf8")));
	}
	return hints;
}

/**
 * The space each one is within: the one it names, or else the space whose own folder holds its folder most
 * closely. A space named that does not exist is no parent.
 */
export function parentsOf(hints: ReadonlyMap<string, Hint>, spaces: readonly string[]): Map<string, string> {
	const parents = new Map<string, string>();
	for (const space of spaces) {
		const hint = hints.get(space);
		if (hint?.within !== undefined) {
			if (hint.within !== space && spaces.includes(hint.within)) parents.set(space, hint.within);
			continue;
		}
		if (hint?.folder === undefined) continue;
		let best: string | undefined;
		for (const [other, theirs] of hints) {
			if (other === space || theirs.folder === undefined || !spaces.includes(other) || !inside(hint.folder, theirs.folder)) continue;
			if (best === undefined || (hints.get(best)?.folder?.length ?? 0) < theirs.folder.length) best = other;
		}
		if (best !== undefined) parents.set(space, best);
	}
	return parents;
}

/** A space and the spaces it is within, the most general first. Stops at a loop, which a publish refuses. */
function lineage(space: string, parents: ReadonlyMap<string, string>): string[] {
	const line = [space];
	for (let at = parents.get(space); at !== undefined && !line.includes(at); at = parents.get(at)) line.unshift(at);
	return line;
}

/**
 * The model a space asks for: its own `model:`, or else that of the closest space it is within. A model is named in
 * the space it is for, so spaces within one run on it too unless they name another.
 */
export function modelOf(space: string, root: string, spaces: readonly string[]): string | undefined {
	return inherited(space, root, spaces, "model");
}

/** A field of a space's hints, or of the closest space it is within that has it, as `model:` is taken. */
function inherited(space: string, root: string, spaces: readonly string[], name: "model" | "thinking" | "tools"): string | undefined {
	const hints = readHints(root, spaces);
	return lineage(space, parentsOf(hints, spaces))
		.reverse()
		.map((one) => hints.get(one)?.[name])
		.find((value) => value !== undefined);
}

/** The level of thinking a space asks for (`thinking:`), its own or that of the closest space it is within. */
export function thinkingOf(space: string, root: string, spaces: readonly string[]): Thinking | undefined {
	const level = inherited(space, root, spaces, "thinking");
	return THINKING.find((one) => one === level);
}

/** The tools a space gives its work (`tools:`), its own or those of the closest space it is within. */
export function toolsOf(space: string, root: string, spaces: readonly string[]): ToolFilter | undefined {
	const line = inherited(space, root, spaces, "tools");
	if (line === undefined) return undefined;
	const filter = toolFilter(line);
	return typeof filter === "string" ? undefined : filter;
}

/** What is wrong with the hints of an app copy, for the publish gate: one sentence each. */
export function hintProblems(root: string, spaces: readonly string[]): string[] {
	const hints = readHints(root, spaces);
	const problems: string[] = [];
	for (const [space, hint] of hints) {
		const file = `spaces/${space}/${HINT}`;
		if (hint.within !== undefined && !spaces.includes(hint.within))
			problems.push(`${file}: it is within "${hint.within}", which is not a space.`);
		if (hint.within === space) problems.push(`${file}: a space cannot be within itself.`);
		if (hint.thinking !== undefined && !THINKING.some((level) => level === hint.thinking))
			problems.push(`${file}: thinking is one of ${THINKING.join(", ")}, not "${hint.thinking}".`);
		if (hint.tools !== undefined) {
			const filter = toolFilter(hint.tools);
			if (typeof filter === "string") problems.push(`${file}: the tools cannot be read: ${filter}.`);
		}
		if (hint.folder !== undefined) {
			if (!isAbsolute(hint.folder)) problems.push(`${file}: the folder must be a full path or start with ~/, not "${hint.folder}".`);
			else if (!existsSync(hint.folder) || !statSync(hint.folder).isDirectory())
				problems.push(`${file}: the folder ${tilde(hint.folder)} does not exist.`);
		}
	}
	const parents = parentsOf(hints, spaces);
	for (const space of spaces) {
		const seen = [space];
		for (let at = parents.get(space); at !== undefined; at = parents.get(at)) {
			if (seen.includes(at)) {
				problems.push(`spaces/${space}/${HINT}: the spaces it is within lead back to it (${[...seen, at].join(" → ")}).`);
				break;
			}
			seen.push(at);
		}
	}
	return problems;
}

/** Each space of an app copy with what it is within and its folder, for the window and for the agent. */
export function placed(root: string, spaces: readonly string[]): Record<string, Placed> {
	const hints = readHints(root, spaces);
	const parents = parentsOf(hints, spaces);
	return Object.fromEntries(
		spaces.map((space) => [
			space,
			{
				within: parents.get(space) ?? null,
				folder: hints.get(space)?.folder ?? null,
				description: hints.get(space)?.description ?? null,
				model: hints.get(space)?.model ?? null,
				order: hints.get(space)?.order ?? null,
			},
		]),
	);
}

/** The AGENTS.md (or CLAUDE.md) of a folder and of each folder above it inside the home folder, the outermost first. */
export function projectNotes(folder: string): { path: string; text: string }[] {
	const found: { path: string; text: string }[] = [];
	for (let at = folder; inside(at, HOME); at = dirname(at)) {
		const file = ["AGENTS.md", "CLAUDE.md"].map((name) => join(at, name)).find((path) => existsSync(path));
		if (file !== undefined) found.unshift({ path: file, text: noted(file, readFileSync(file, "utf8")) });
	}
	return found;
}

/** Where work started from a space runs, and what it keeps to there. */
export type Work = { readonly folder?: string; /** The folder it names, when that is not there. */ readonly gone?: string; readonly instructions?: string };

/**
 * Where work started from a space runs, and the instructions it is given: the space's place among the others, its
 * folder, and the notes from the most general to the most specific. Nothing for a space with no hints anywhere
 * above it. `app` is the app's repository, named for a conversation that works in another folder.
 */
export function workOf(space: string, root: string, spaces: readonly string[], app: string): Work {
	const hints = readHints(root, spaces);
	const parents = parentsOf(hints, spaces);
	const line = lineage(space, parents);
	const own = [...line].reverse().find((one) => hints.get(one)?.folder !== undefined);
	const wanted = own === undefined ? undefined : hints.get(own)?.folder;
	const folder = wanted !== undefined && existsSync(wanted) ? wanted : undefined;
	const notes = line.flatMap((one) => {
		const text = hints.get(one)?.notes ?? "";
		return text === "" ? [] : [`<notes from="spaces/${one}/${HINT}">\n${noted(`spaces/${one}/${HINT}`, text)}\n</notes>`];
	});
	const files = folder === undefined ? [] : projectNotes(folder);
	for (const file of files) notes.push(`<notes from="${tilde(file.path)}">\n${file.text}\n</notes>`);
	if (folder === undefined && wanted === undefined && notes.length === 0 && line.length === 1) return {};

	const said = (one: string) => {
		const description = hints.get(one)?.description;
		return description === undefined ? `"${one}"` : `"${one}" (${description})`;
	};
	const lines = [
		`This conversation works for the space ${said(space)}${line.length > 1 ? `, within ${line.slice(0, -1).reverse().map(said).join(", within ")}` : ""}.`,
	];
	if (folder !== undefined)
		lines.push(
			`Its folder is ${tilde(folder)}, and it is your working directory: commands and relative paths run there. ` +
				`What you change there is plain files, with git as the way back; \`publish\` and Undo cover only the app. ` +
				`The app itself, this space's views among them, is the repository ${app}: use full paths there, and ` +
				`\`publish\` as always when you change it.`,
		);
	else if (wanted !== undefined) lines.push(`Its folder ${tilde(wanted)} is gone. Say so before working anywhere else.`);
	if (notes.length > 0)
		lines.push(
			`Keep to these notes, the most general first; where they disagree, the more specific wins. When the person ` +
				`teaches you something about working here, add it to spaces/${space}/${HINT} and publish.\n\n${notes.join("\n\n")}`,
		);
	return { ...(folder === undefined ? (wanted === undefined ? {} : { gone: wanted }) : { folder }), instructions: lines.join("\n\n") };
}
