// What the brain asks of the system it runs on, said once for a Mac and for Windows: where the app keeps its state
// and its logs, how a file or a page is opened or shown in the file manager, and the shell a command runs in. The
// window's program follows the same rules for the same folders (`src/paths.rs`).
import { execFile } from "node:child_process";
import { onlyHere } from "./device.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const WINDOWS = process.platform === "win32";

/** `%LOCALAPPDATA%` on Windows, where an app keeps what is this person's and this computer's. */
const localAppData = () => process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");

/** The folder a home named `name` ("Spaces", "Spaces-dev") lives in. */
export function supportDir(name: string): string {
	return WINDOWS ? join(localAppData(), name) : join(homedir(), "Library", "Application Support", name);
}

/** The installed app's logs: the brain's, the commands', the updates'. */
export const LOGS_DIR = WINDOWS ? join(localAppData(), "Spaces", "Logs") : join(homedir(), "Library", "Logs", "Spaces");

const said = (what: string) => (error: Error | null) => error && console.error(`could not ${what}: ${error.message}`);

/**
 * Opens a file, a folder or a web address in what the system opens it with, as a double-click would. `text` opens a
 * file in the text editor instead (a Mac's `open -t`; Notepad on Windows). The callback hears how it went. On this
 * computer, so never for a paired device (`device.ts`): it throws.
 */
export function openWith(target: string, options: { text?: boolean } = {}, done: (error: Error | null) => void = said(`open ${target}`)): void {
	onlyHere("Opening something in its app");
	if (WINDOWS) {
		// `start` through cmd hands it to the shell's file associations; the empty first argument is its window title.
		if (options.text) execFile("notepad.exe", [target], { windowsHide: true }, done);
		else execFile("cmd.exe", ["/d", "/c", "start", '""', target], { windowsHide: true }, done);
		return;
	}
	execFile("/usr/bin/open", options.text ? ["-t", target] : [target], { timeout: 20_000 }, done);
}

/** Shows a file in the file manager, selected: Finder or Explorer. */
export function reveal(file: string, done: (error: Error | null) => void = said(`show ${file}`)): void {
	onlyHere("Showing a file in the file manager");
	if (WINDOWS) execFile("explorer.exe", [`/select,${file}`], { windowsHide: true }, () => done(null));
	else execFile("/usr/bin/open", ["-R", file], { timeout: 20_000 }, done);
}

/** The shell a person's command runs in, and its arguments to run `command` as a login shell would. */
export function shellFor(command: string): { shell: string; args: string[] } {
	if (WINDOWS) {
		// Git for Windows' bash, which every command written for a Mac (`&&`, `$VAR`, quoting) expects; PowerShell else.
		const bash = gitBash();
		if (bash !== undefined) return { shell: bash, args: ["-lc", command] };
		return { shell: "powershell.exe", args: ["-NoProfile", "-Command", command] };
	}
	return { shell: process.env.SHELL ?? "/bin/zsh", args: ["-lc", command] };
}

/** Git for Windows' bash, where its installer puts it, for everyone or (winget --scope user) for this person. */
export function gitBash(): string | undefined {
	const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], join(localAppData(), "Programs")];
	for (const root of roots) {
		if (root === undefined) continue;
		const bash = join(root, "Git", "bin", "bash.exe");
		if (existsSync(bash)) return bash;
	}
	return undefined;
}
