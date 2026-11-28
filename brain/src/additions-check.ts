// Loads one of the app's additions to the brain (`additions.ts`) in a process of its own, as `publish` checks it: the
// file must import, default-export a function, and name what it adds as the brain names things. Nothing it adds runs.
// Prints what it adds as JSON, or why it cannot be loaded, and exits 1 then.
//
// Loading the file runs its top level and its function, before the person has seen anything, so `checkAddition` in
// app.ts starts this under Node's permission model: it reads only the brain's own code and the file's folder, writes
// nothing, starts nothing, has an environment without secrets and, through `fence.ts`, no network and no socket.
// Once published the file runs in the brain itself, with every right the brain has: only the check is fenced.
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { fence } from "./fence.ts";

if ((process as { permission?: unknown }).permission !== undefined) fence({ network: false });
const { addition, NAME, setUp } = await import("./additions.ts");

const path = process.argv[2] ?? "";
const name = basename(path).replace(/\.mjs$/, "");
try {
	if (!NAME.test(name)) throw new Error(`the name of ${basename(path)} must be lowercase letters, digits and "-"`);
	const made = addition(name, false);
	await setUp((await import(pathToFileURL(path).href)) as { default?: unknown }, made.brain);
	process.stdout.write(`${JSON.stringify({ methods: made.methods, topics: made.topics, tools: made.tools.map((one) => one.name), instructions: made.sections.length, hooks: Object.keys(made.hooks), wraps: made.wraps.map((one) => `${one.kind}:${one.target}`) })}\n`);
	process.exit(0);
} catch (error) {
	const code = (error as { code?: string })?.code;
	const fenced = code === "ERR_ACCESS_DENIED" || code === "ERR_SPACES_FENCED";
	const resource = (error as { resource?: string })?.resource;
	const message = `${error instanceof Error ? error.message : String(error)}${resource === undefined ? "" : ` ${resource}`}`;
	process.stderr.write(
		fenced
			? `while it was loaded to be checked it reached outside its folder (${message}). A publish loads it with no files, network or programs: do that in a method, a tool, a hook or brain.every, which run once it is published.\n`
			: `${message}\n`,
	);
	process.exit(1);
}
