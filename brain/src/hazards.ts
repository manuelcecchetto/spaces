// Patterns in a view that the window cannot draw safely, refused at publish with what to write instead.
//
// A style for a state the pointer or the keyboard is in (`hover`, `group_hover`, `active`, `group_active`, `focus`,
// `focus_visible`, `in_focus`) that changes `display` (`hidden()`, `flex()`, `block()`, `grid()`) is laid out with the
// state of the frame before and painted with the state of this one. Where the two differ, the window painted an element
// it never laid out and quit (2026-11-16: a mail list's row actions, `hidden()` with a `group_hover` to `flex()`). The
// window no longer quits on it (`vendor/gpui-fast/PATCH.md`), but what such a style shows still does not show reliably.
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob } from "node:path";

const STATE = String.raw`\.(group_hover|hover|active|group_active|focus|focus_visible|in_focus)\(`;
/**
 * A state style whose closure sets a display on the style it is given: `(s) => s.….hidden()`, the chain of calls on
 * the closure's own parameter (arguments one level of parentheses deep), so a `.flex()` later in the element's chain
 * is not taken for one.
 */
const DISPLAY_IN_STATE = new RegExp(
	STATE +
		String.raw`[^()]*?,?\s*\(?\s*(\w+)\s*\)?\s*=>\s*\2(?:\s*\.\w+\((?:[^()]|\([^()]*\))*\))*?\s*\.(hidden|flex|block|grid)\(\)`,
	"g",
);

/**
 * The app's own rules for a publish, in `checks.json` at its root, which the person changes by asking: rules of their
 * own, and the brain's rules here they want off. With no file, the brain's rules hold and there are no others.
 *
 *   { "off": ["display-in-state"],
 *     "rules": [{ "name": "colours", "files": "**\/*.js", "except": ["theme.js"], "pattern": "#[0-9a-fA-F]{6}\\b",
 *                 "flags": "i", "message": "Colours come from theme.js." }] }
 *
 * A rule is a regular expression matched against each line a publish adds to a file that `files` (a glob, every file
 * when left out) names and `except` does not. Only the rules named here can be turned off: the gate's own checks
 * (the views load and draw, where a space works, its commands, the additions, the updaters) are not rules and stay.
 */
export const CHECKS_FILE = "checks.json";
/** The brain's rules here, by the name `off` turns them off with. */
export const RULES = ["display-in-state"] as const;

type Rule = { name: string; files?: string; except: string[]; pattern: RegExp; message: string };
type Checks = { off: string[]; rules: Rule[]; problems: string[] };

/** The app's `checks.json`, and what is wrong with it. */
export function readChecks(directory: string): Checks {
	const file = join(directory, CHECKS_FILE);
	if (!existsSync(file)) return { off: [], rules: [], problems: [] };
	const problems: string[] = [];
	let given: { off?: unknown; rules?: unknown };
	try {
		given = JSON.parse(readFileSync(file, "utf8")) as typeof given;
		if (given === null || typeof given !== "object" || Array.isArray(given)) throw new Error("it must be an object");
	} catch (error) {
		return { off: [], rules: [], problems: [`${CHECKS_FILE}: ${error instanceof Error ? error.message : String(error)}`] };
	}
	const off = Array.isArray(given.off) ? given.off.filter((name): name is string => typeof name === "string") : [];
	for (const name of off)
		if (!(RULES as readonly string[]).includes(name))
			problems.push(`${CHECKS_FILE}: "${name}" is not a rule that can be turned off; those are ${RULES.join(", ")}. The gate's own checks always run.`);
	const rules: Rule[] = [];
	for (const [at, rule] of (Array.isArray(given.rules) ? given.rules : []).entries()) {
		const where = `${CHECKS_FILE}: rule ${at + 1}`;
		if (rule === null || typeof rule !== "object" || typeof rule.pattern !== "string" || typeof rule.message !== "string") {
			problems.push(`${where} needs a "pattern" and a "message"`);
			continue;
		}
		try {
			const flags = typeof rule.flags === "string" ? rule.flags.replace(/[gy]/g, "") : "";
			rules.push({
				name: typeof rule.name === "string" ? rule.name : `rule ${at + 1}`,
				files: typeof rule.files === "string" ? rule.files : undefined,
				except: Array.isArray(rule.except) ? rule.except.filter((glob: unknown): glob is string => typeof glob === "string") : [],
				pattern: new RegExp(rule.pattern, flags),
				message: rule.message,
			});
		} catch (error) {
			problems.push(`${where}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return { off, rules, problems };
}

/**
 * What the app's own rules find in the lines a publish adds (`fresh`, by file and line number), and what is wrong with
 * its `checks.json`. A line written before is not held against a later change.
 */
export function ruleProblems(directory: string, fresh: ReadonlyMap<string, ReadonlySet<number>>, checks = readChecks(directory)): string[] {
	const problems = [...checks.problems];
	for (const [path, lines] of fresh) {
		const rules = checks.rules.filter(
			(rule) => (rule.files === undefined || matchesGlob(path, rule.files)) && !rule.except.some((glob) => matchesGlob(path, glob)),
		);
		const file = join(directory, path);
		if (rules.length === 0 || !existsSync(file)) continue;
		const text = readFileSync(file, "utf8").split("\n");
		for (const line of [...lines].sort((a, b) => a - b))
			for (const rule of rules)
				if (rule.pattern.test(text[line - 1] ?? "")) problems.push(`${path}:${line}: ${rule.message} (${rule.name}, ${CHECKS_FILE})`);
	}
	return problems;
}

/** Where the changed files set a display in a state style, unless the app's `checks.json` turned that rule off. */
export function hazardProblems(directory: string, changed: readonly string[]): string[] {
	const problems: string[] = [];
	if (readChecks(directory).off.includes("display-in-state")) return problems;
	for (const path of changed) {
		if (!path.endsWith(".js") || path.includes("/web/")) continue;
		const file = join(directory, path);
		if (!existsSync(file)) continue;
		const text = readFileSync(file, "utf8");
		for (const match of text.matchAll(DISPLAY_IN_STATE)) {
			const line = text.slice(0, match.index).split("\n").length;
			const display = match[3];
			problems.push(
				`${path}:${line}: \`.${match[1]}(…)\` sets \`.${display}()\`. A style for hover, press or focus must not change ` +
					"display: the window lays out with the state of the frame before, so what it shows does not show reliably. " +
					"Keep the element in the layout and change its opacity instead (`.opacity(0)` and a `.group_hover(…, (s) => s.opacity(1))`), " +
					"as the sidebar's row actions do.",
			);
		}
	}
	return problems;
}
