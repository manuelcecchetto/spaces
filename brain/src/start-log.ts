// The steps of a start, for measuring it: with SPACES_START_LOG=<file> (the window passes its own on), a line
// "<unix ms> brain: <what>" per step, in the same file as the window's (`src/log.rs`, `scripts/cold-start.sh`).
import { appendFileSync } from "node:fs";

const FILE = process.env.SPACES_START_LOG;

export function mark(what: string): void {
	if (FILE === undefined) return;
	try {
		appendFileSync(FILE, `${Date.now()} brain: ${what}\n`);
	} catch {
		// Measuring never stops a start.
	}
}
