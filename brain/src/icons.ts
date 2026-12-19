// The icons a view can draw, and the names a publish refuses: an icon the app does not have draws nothing, and a
// view looks finished with a hole where its icon should be. The agent wrote `message-circle-question` in 14 spaces
// of the owner's copy (2026-11-20); only `message-circle-question-mark` exists, so every "Needs you" chip had no
// icon and no check said so. Also: a space without `name` or `icon` is listed by its folder name with a grid.
//
// The names are the Lucide set the kernel carries (`gpui-kit-assets`, `icons/<name>.svg`), copied into `icons.txt`
// beside this file; `brain/test/icons.test.ts` fails when the crate's set and the copy differ.
import { parse } from "acorn";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every icon name the window can draw. */
export const ICONS: ReadonlySet<string> = new Set(
	readFileSync(new URL("./icons.txt", import.meta.url), "utf8")
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean),
);

const quote = `["'\`]`;
/** A literal icon name: `icon("x")`, `glyph: "x"`, `icon: "x"`, `export const icon = "x"`, `icons/x.svg`. */
const NAMED = new RegExp(
	[
		String.raw`\bicon\(\s*${quote}([a-z0-9-]+)${quote}`,
		String.raw`\b(?:glyph|icon)\s*:\s*${quote}([a-z0-9-]+)${quote}`,
		String.raw`\bexport\s+const\s+icon\s*=\s*${quote}([a-z0-9-]+)${quote}`,
		String.raw`${quote}icons/([a-z0-9-]+)\.svg${quote}`,
	].join("|"),
	"g",
);

/** The names nearest to `name` in the set, for the message: the same words, or the same start. */
function near(name: string): string[] {
	const words = name.split("-");
	return [...ICONS]
		.map((icon) => ({ icon, score: icon.startsWith(name) ? 10 : words.filter((word) => icon.split("-").includes(word)).length }))
		.filter((one) => one.score > 0)
		.sort((a, b) => b.score - a.score || a.icon.length - b.icon.length)
		.slice(0, 3)
		.map((one) => one.icon);
}

/**
 * What the changed files name that the window cannot draw, and the spaces whose `main.js` changed without the `name`
 * and `icon` the sidebar lists them by. Each problem is a message for the agent. With `fresh`, the lines each file
 * adds, only those are checked: what was there before does not hold up a rename or a move. A space without a name is
 * refused only when its main.js is new.
 */
export function iconProblems(directory: string, changed: readonly string[], fresh?: ReadonlyMap<string, ReadonlySet<number>>): string[] {
	const problems: string[] = [];
	for (const path of changed) {
		if (!path.endsWith(".js") || path.includes("/web/") || path.endsWith(".d.ts")) continue;
		const file = join(directory, path);
		if (!existsSync(file)) continue;
		const text = readFileSync(file, "utf8");
		// The runtime can report a downstream call site instead of a duplicate binding.
		if (/\bimport\b/.test(text)) {
			try {
				parse(text, { ecmaVersion: "latest", sourceType: "module" });
			} catch (error) {
				if (error instanceof SyntaxError && /has already been declared/.test(error.message))
					problems.push(`${path}: ${error.message}. Give the imported binding a different local name.`);
			}
		}
		text.split("\n").forEach((line, at) => {
			// A comment's example is not drawn.
			if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
			if (fresh !== undefined && !fresh.get(path)?.has(at + 1)) return;
			for (const match of line.matchAll(NAMED)) {
				const name = match[1] ?? match[2] ?? match[3] ?? match[4];
				if (name === undefined || ICONS.has(name)) continue;
				const like = near(name);
				problems.push(
					`${path}:${at + 1}: there is no icon "${name}", so nothing is drawn there.${like.length > 0 ? ` Did you mean ${like.map((one) => `"${one}"`).join(", ")}?` : ""}`,
				);
			}
		});
		// A drawing of the space's own (`export const icon = "./icon.svg"`) must be there, or the row has no icon.
		const own = /(?:^|;)\s*export\s+const\s+icon\s*=\s*["'`]([^"'`]+\.svg)(?:#original)?["'`]/m.exec(text)?.[1];
		const folder = /^spaces\/([a-z0-9][a-z0-9-]*)\/main\.js$/.exec(path)?.[1];
		if (own !== undefined && folder !== undefined) {
			const where = own.startsWith("./") ? join(directory, "spaces", folder, own.slice(2)) : join(directory, own);
			if (!existsSync(where)) problems.push(`${path}: its icon "${own}" is not there (${own.startsWith("./") ? `spaces/${folder}/${own.slice(2)}` : own}): add the drawing, or name a Lucide icon.`);
		}
		// A space made before this check is not refused for what it always lacked: only a new main.js, whose lines are all added.
		const made = fresh === undefined || fresh.get(path)?.has(1) === true && fresh.get(path)?.size === text.replace(/\n$/, "").split("\n").length;
		if (made && /^spaces\/[a-z0-9][a-z0-9-]*\/main\.js$/.test(path)) {
			const missing = ["name", "icon"].filter((what) => !new RegExp(String.raw`(?:^|;)\s*export\s+const\s+${what}\s*=`, "m").test(text));
			if (missing.length > 0)
				problems.push(
					`${path}: export ${missing.map((what) => `\`${what}\``).join(" and ")} (\`export const name = "Groceries"; export const icon = "shopping-cart";\`): the sidebar lists a space by them, and without them by its folder's name and a blank grid.`,
				);
		}
	}
	return problems;
}
