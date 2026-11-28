// What the brain asks of the system it runs on, said once for a Mac, for Windows and for Linux: where the app keeps its state
// and its logs, how a file or a page is opened or shown in the file manager, and the shell a command runs in. The
// window's program follows the same rules for the same folders (`src/paths.rs`).
import { execFile, spawn } from "node:child_process";
import { onlyHere } from "./device.ts";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

export const WINDOWS = process.platform === "win32";
/** Linux (any Unix but a Mac): XDG folders, `xdg-open`, the file manager over D-Bus. */
export const LINUX = !WINDOWS && process.platform !== "darwin";

/** An XDG base directory: the variable when it holds an absolute path, else its default under the home. */
const xdg = (variable: string, fallback: string) => {
	const value = process.env[variable];
	return value !== undefined && value.startsWith("/") ? value : join(homedir(), fallback);
};

/** `%LOCALAPPDATA%` on Windows, where an app keeps what is this person's and this computer's. */
const localAppData = () => process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");

/** The folder a home named `name` ("Spaces", "Spaces-dev") lives in. */
export function supportDir(name: string): string {
	if (WINDOWS) return join(localAppData(), name);
	if (LINUX) return join(xdg("XDG_DATA_HOME", ".local/share"), name);
	return join(homedir(), "Library", "Application Support", name);
}

/** The installed app's logs: the brain's, the commands', the updates'. */
export const LOGS_DIR = WINDOWS
	? join(localAppData(), "Spaces", "Logs")
	: LINUX
		? join(xdg("XDG_STATE_HOME", ".local/state"), "Spaces", "logs")
		: join(homedir(), "Library", "Logs", "Spaces");

const said = (what: string) => (error: Error | null) => error && console.error(`could not ${what}: ${error.message}`);

/**
 * Opens a file, a folder or a web address in what the system opens it with, as a double-click would. `text` opens a
 * file in the text editor instead (a Mac's `open -t`; Notepad on Windows; on Linux what opens plain text). The callback hears how it went. On this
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
	if (LINUX) {
		// xdg-open waits for some openers, so it is let go of; a file to read as text opens in what opens plain text.
		if (options.text) {
			execFile("xdg-mime", ["query", "default", "text/plain"], { timeout: 5_000 }, (error, stdout) => {
				const editor = error ? "" : stdout.trim();
				if (editor === "") return detach("xdg-open", [target], done);
				detach("gtk-launch", [editor.replace(/\.desktop$/, ""), target], (failed) => (failed ? detach("xdg-open", [target], done) : done(null)));
			});
		} else detach("xdg-open", [target], done);
		return;
	}
	execFile("/usr/bin/open", options.text ? ["-t", target] : [target], { timeout: 20_000 }, done);
}

/** Starts a program that may keep running (an opener, a file manager) without waiting for it, and says whether it started. */
function detach(file: string, args: string[], done: (error: Error | null) => void): void {
	const child = spawn(file, args, { detached: true, stdio: "ignore" });
	child.once("error", (error) => done(error));
	child.once("spawn", () => {
		child.unref();
		done(null);
	});
}

/** Shows a file in the file manager, selected: Finder or Explorer. */
export function reveal(file: string, done: (error: Error | null) => void = said(`show ${file}`)): void {
	onlyHere("Showing a file in the file manager");
	if (WINDOWS) execFile("explorer.exe", [`/select,${file}`], { windowsHide: true }, () => done(null));
	else if (LINUX) {
		// The file manager's own "show this item" (Dolphin, Nautilus and the others answer it), else its folder opened.
		const uri = pathToFileURL(file).href;
		const args = ["call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1"];
		execFile("gdbus", [...args, "--method", "org.freedesktop.FileManager1.ShowItems", `['${uri.replaceAll("'", "%27")}']`, ""], { timeout: 10_000 }, (error) =>
			error ? detach("xdg-open", [dirname(file)], done) : done(null),
		);
	} else execFile("/usr/bin/open", ["-R", file], { timeout: 20_000 }, done);
}

/** The shell a person's command runs in, and its arguments to run `command` as a login shell would. */
export function shellFor(command: string): { shell: string; args: string[] } {
	if (WINDOWS) {
		// Git for Windows' bash, which every command written for a Mac (`&&`, `$VAR`, quoting) expects; PowerShell else.
		const bash = gitBash();
		if (bash !== undefined) return { shell: bash, args: ["-lc", command] };
		return { shell: "powershell.exe", args: ["-NoProfile", "-Command", command] };
	}
	return { shell: process.env.SHELL ?? (LINUX ? "/bin/bash" : "/bin/zsh"), args: ["-lc", command] };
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
