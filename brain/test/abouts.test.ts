// Every method a space, a page or a file of the app's brain/ may call says what it does: `brain.describe` lists each
// with its `about` (the third argument of `handle`), and the agent reads that list to know what it can build on. Only
// the host's and development's own methods (`host.*`, `dev.*`) may go without. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const SRC = new URL("../src/", import.meta.url);

/** The arguments of each `handle(` call of a source, as their text, read with strings and brackets matched. */
function handles(source: string): { name: string; args: string[] }[] {
	const found: { name: string; args: string[] }[] = [];
	for (const match of source.matchAll(/\bhandle\(\s*(["`])([^"`]+)\1/g)) {
		let p = (match.index ?? 0) + "handle(".length;
		let depth = 0;
		let quote: string | null = null;
		let start = p;
		const args: string[] = [];
		for (; p < source.length; p++) {
			const c = source[p];
			if (quote !== null) {
				if (c === "\\") p++;
				else if (c === quote) quote = null;
			} else if (c === '"' || c === "'" || c === "`") quote = c;
			else if (c === "/" && source[p + 1] === "/") {
				const end = source.indexOf("\n", p);
				p = end < 0 ? source.length : end;
			}
			else if (c === "/" && /[(,=:&|!?>{;]\s*$/.test(source.slice(Math.max(0, p - 3), p))) {
				// A regular expression: to its closing slash, past escapes and classes.
				let inClass = false;
				for (p++; p < source.length && (source[p] !== "/" || inClass); p++) {
					if (source[p] === "\\") p++;
					else if (source[p] === "[") inClass = true;
					else if (source[p] === "]") inClass = false;
				}
			}
			else if ("([{".includes(c)) depth++;
			else if (")]}".includes(c)) {
				if (depth === 0) {
					args.push(source.slice(start, p).trim());
					break;
				}
				depth--;
			} else if (c === "," && depth === 0) {
				args.push(source.slice(start, p).trim());
				start = p + 1;
			}
		}
		found.push({ name: match[2], args: args.filter((arg) => arg !== "") });
	}
	return found;
}

test("every method the app may call has an about", () => {
	const missing: string[] = [];
	let seen = 0;
	for (const file of readdirSync(SRC).filter((name) => name.endsWith(".ts"))) {
		for (const { name, args } of handles(readFileSync(new URL(file, SRC), "utf8"))) {
			if (name.startsWith("host.") || name.startsWith("dev.") || name.includes("${")) continue;
			seen++;
			const about = args[2];
			if (about === undefined || about === "undefined" || about === '""') missing.push(`${file}: ${name}`);
		}
	}
	assert.ok(seen > 80, `the scan found the brain's methods (${seen})`);
	assert.deepEqual(missing, [], "give each its about, the third argument of handle()");
});

test("the scan finds a method without an about", () => {
	const [one, two, three] = handles(
		`handle("a.b", (params) => go(params, "x"));\nhandle("c.d", () => 1, "Says.", { hostOnly: true });\nhandle("e.f", (p) => /^https?:\\/\\//i.test(p) && f("(") , "Opens.");`,
	);
	assert.deepEqual(one.args.length, 2);
	assert.equal(two.args[2], '"Says."');
	assert.equal(three.args[2], '"Opens."', "a regular expression with a bracket in it does not end the call");
});
