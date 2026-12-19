// What still points at a space that is gone: a check of every publish. A space deleted by the agent takes what refers
// to it along in the same publish (a card or a link that opens it, its settings section, a read of its data, an
// import from its folder), so nothing is left that opens nothing or shows nothing. And a file a publish changes may not
// link to a space that does not exist.
//
// A note that names the deleted space counts too: it is stale. A link in a comment or in a Markdown file is an example
// and is not checked for a space that does not exist.
//
// The references are found by their shape in the source, the ways the app's own code names a space:
//   space: "<id>"                    a place: `go`, `opens`, `show`, `{ space, page }`
//   emit("open", "<id>")             a new trail at the space
//   "space:<id>"                     its section of Settings
//   "<id>/<key>"                     a key of its data
//   spaces/<id>/, ../<id>/           a file of its folder, an import from it
import { readdirSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";

/** The files a space's code or notes live in. */
const SOURCE = new Set([".js", ".mjs", ".json", ".md", ".html"]);
/** The most references one failure lists. */
const MOST = 30;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const quote = `["'\`]`;

/** The places a link names: `space: "<id>"`, and the space of `emit("open", "<id>")`. */
const LINK = new RegExp(`(?:\\bspace\\s*:\\s*${quote}([a-z0-9][a-z0-9-]*)${quote})|(?:\\bemit\\s*\\(\\s*${quote}open${quote}\\s*,\\s*${quote}([a-z0-9][a-z0-9-]*)${quote})`, "g");

function files(directory: string, under = ""): string[] {
	return readdirSync(join(directory, under), { withFileTypes: true }).flatMap((entry) => {
		const path = under === "" ? entry.name : `${under}/${entry.name}`;
		if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
		if (entry.isDirectory()) return files(directory, path);
		return SOURCE.has(extname(entry.name)) && !entry.name.endsWith(".d.ts") ? [path] : [];
	});
}

/** Every way a file can refer to the space `id`. */
function patterns(id: string): RegExp {
	const name = escape(id);
	return new RegExp(
		[
			`\\bspace\\s*:\\s*${quote}${name}${quote}`,
			`\\bemit\\s*\\(\\s*${quote}open${quote}\\s*,\\s*${quote}${name}${quote}`,
			`${quote}space:${name}${quote}`,
			`${quote}${name}/[^"'\`\\s]*${quote}`,
			`\\bspaces/${name}/`,
			`\\.\\./${name}/`,
		].join("|"),
	);
}

/**
 * What the app in `directory` still refers to of the spaces `gone`, and the links to spaces that do not exist in the
 * files `changed` (paths from the app's root). `spaces` are the spaces it has. Each problem is a message for the agent.
 */
export function referenceProblems(directory: string, spaces: readonly string[], gone: readonly string[], changed: readonly string[]): string[] {
	const found: string[] = [];
	const all = files(directory);
	if (gone.length > 0) {
		const each = gone.map((id) => ({ id, pattern: patterns(id) }));
		const hits = new Map<string, string[]>();
		for (const file of all) {
			if (gone.some((id) => file.startsWith(`spaces/${id}/`))) continue;
			const lines = readFileSync(join(directory, file), "utf8").split("\n");
			lines.forEach((line, at) => {
				for (const { id, pattern } of each) if (pattern.test(line)) hits.set(id, [...(hits.get(id) ?? []), `  ${file}:${at + 1}: ${line.trim().slice(0, 160)}`]);
			});
		}
		for (const [id, lines] of hits)
			found.push(
				`The space ${id} is deleted, but the app still refers to it. Remove these references in the same publish (a card or link that opens it, a read of its data, its settings), or keep the space:\n${lines.slice(0, MOST).join("\n")}${lines.length > MOST ? `\n  and ${lines.length - MOST} more` : ""}`,
			);
	}
	const known = new Set(spaces);
	const dangling: string[] = [];
	for (const file of changed) {
		// Prose (the agent's guide, a skill, a space's notes) shows links as examples: only code opens a space.
		if (!all.includes(file) || extname(file) === ".md") continue;
		const lines = readFileSync(join(directory, file), "utf8").split("\n");
		lines.forEach((line, at) => {
			// A comment's example link (`go({ space: "calendar" })`) opens nothing and is no link.
			if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
			for (const match of line.matchAll(LINK)) {
				const id = match[1] ?? match[2];
				if (id !== undefined && !known.has(id) && !gone.includes(id)) dangling.push(`  ${file}:${at + 1}: "${id}" (${line.trim().slice(0, 120)})`);
			}
		});
	}
	if (dangling.length > 0)
		found.push(
			`These links open spaces that do not exist, so they do nothing. Point them at a space that exists, build the space, or remove them:\n${dangling.slice(0, MOST).join("\n")}`,
		);
	return found;
}
