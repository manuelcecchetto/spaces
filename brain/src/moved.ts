// A home that came over from the app's old name.
//
// The app was called pigna-spaces until 2026-11-16. At its first start under the new name the kernel copies the old
// home and leaves `moved-from.json` in the copy (`src/moved.rs`). The person's spaces name the old folders in what
// they run and read (`"$HOME/Library/Application Support/pigna-spaces/app/spaces/mail/mail.js"`, a log they follow),
// and those would keep reading the copy left behind. So the paths are brought along once, as a change of the app
// like any other: committed, so undo shows it. The old folder itself is never touched.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { APP, HOME } from "./home.ts";

const NOTE = join(HOME, "moved-from.json");
/** The folders the app keeps things in, by their old and their new name. A space names them in many ways (`~`, `$HOME`, `homedir()`), all ending like this. */
const RENAMED = [
	["Library/Application Support/pigna-spaces", "Library/Application Support/Spaces"],
	["Library/Logs/pigna-spaces", "Library/Logs/Spaces"],
] as const;

type Note = { from: string; logs: string; rewritten?: string[] };

function note(): Note | undefined {
	if (!existsSync(NOTE)) return undefined;
	try {
		return JSON.parse(readFileSync(NOTE, "utf8")) as Note;
	} catch {
		return undefined;
	}
}

/**
 * Brings the paths in the app's files along, once. `files` lists the app's files (`git ls-files`) and `commit` records
 * the change; both are the app's own (`app.ts`). Returns whether a file changed.
 */
export async function followRename(files: () => Promise<string[]>, commit: (message: string) => Promise<void>): Promise<boolean> {
	const moved = note();
	if (moved === undefined || moved.rewritten !== undefined) return false;
	const changed: string[] = [];
	for (const name of await files()) {
		const path = join(APP, name);
		const bytes = readFileSync(path);
		if (bytes.includes(0)) continue; // not text
		const before = bytes.toString("utf8");
		let after = before;
		for (const [old, now] of RENAMED) after = after.replaceAll(old, now);
		if (after === before) continue;
		writeFileSync(path, after);
		changed.push(name);
	}
	if (changed.length > 0) await commit("Paths follow the app's new name, Spaces");
	writeFileSync(NOTE, `${JSON.stringify({ ...moved, rewritten: changed }, null, 2)}\n`);
	return changed.length > 0;
}

/** What the agent is told in a home that came over: its conversations from before name folders that are now a backup. */
export function movedNote(): string | undefined {
	const moved = note();
	if (moved === undefined) return undefined;
	return (
		`This app was called pigna-spaces before, and its home was ${moved.from} (logs in ${moved.logs}). Those folders are ` +
		`an old copy that nothing reads any more. Earlier conversations name paths in them: use the same path under ${HOME} ` +
		`(logs under ${moved.logs.replace(/pigna-spaces$/, "Spaces")}) instead, and never read or write the old folders unless the person asks for something from the backup.`
	);
}
