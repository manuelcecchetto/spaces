// The person's environment, for an app opened from Finder or the Dock.
//
// Such an app inherits launchd's bare environment instead of the person's shell's, so their tools (git from
// Homebrew, `claude`, whatever they installed with nvm), the keys they export for providers and pi's own folders would
// all be missing, for the brain and for every command the agent runs. Like VS Code and pi-gna, the brain reads the
// environment of an interactive login shell once at start. The kernel asks for it with SPACES_LOGIN_ENV when it runs
// from a bundle; run from a terminal, the brain already has the terminal's. The values are never written anywhere.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { provideGit } from "./git.ts";

const MARK = "__SPACES_ENV__";
/** Shell-local or per-process values that must not leak into ours. */
const SKIP = new Set(["_", "PWD", "OLDPWD", "SHLVL", "TERM_SESSION_ID"]);
/** The kernel's own values (the home, the binary) stay as the kernel set them. Named one by one: a person's shell may export other `SPACES_…` values, such as the keys of a storage service of that name. */
const OURS = new Set(["SPACES_HOME", "SPACES_HOST_EXE", "SPACES_LOGIN_ENV", "SPACES_GIT", "SPACES_BIN"]);

let reading: Promise<void> | undefined;

/**
 * Where installers put commands, added after the PATH when they are missing from it: Claude Code's own installer
 * (`~/.local/bin`), Homebrew on Apple silicon and Intel, and npm's global folder of the Node most people installed.
 * Without them, a shell that could not be read (tcsh, a profile slower than the timeout, one that fails) left launchd's
 * `/usr/bin:/bin:/usr/sbin:/sbin`, and the app said Claude Code was not installed while it was.
 */
export function addKnownPaths(env: NodeJS.ProcessEnv = process.env, home = homedir()): void {
	if (process.platform === "win32") return;
	const dirs = (env.PATH ?? "").split(delimiter).filter((one) => one !== "");
	const known = [join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", join(home, ".npm-global", "bin"), join(home, ".bun", "bin")];
	const added = known.filter((dir) => !dirs.includes(dir) && existsSync(dir));
	if (added.length > 0) env.PATH = [...dirs, ...added].join(delimiter);
}

/**
 * How to have a shell print its environment: `-ilc` for the shells that take it (zsh, bash, sh, dash, ksh, fish). tcsh and csh refuse `-ilc` ("Unknown option") and take no `-l` with
 * `-c`: their login files are read only with a lone `-l`, so they are asked as an interactive shell (`-ic`), which
 * reads `.tcshrc`/`.cshrc`, where such people keep their PATH.
 */
export function shellArgs(shell: string, command: string): string[] {
	const name = basename(shell);
	if (name === "tcsh" || name === "csh") return ["-ic", command];
	return ["-ilc", command];
}

/** The login shell's environment, read once: the first call starts it, and every call resolves when it is in. */
export const loginEnv = (): Promise<void> => (reading ??= loadLoginEnv());

/**
 * Reads the login shell's environment again, after something was installed since the start that the person's profile
 * now puts on the PATH (Claude Code's installer adds `~/.local/bin`): without it, Spaces would not find the program
 * until it restarted. A read under way is waited for, not started twice.
 */
export async function reloadLoginEnv(): Promise<void> {
	const before = reading;
	await before;
	if (reading === before) reading = loadLoginEnv();
	await reading;
}

/** Reads the login shell's environment into `process.env`. Resolves once it is in, or once the shell failed. */
export async function loadLoginEnv(shell = process.env.SHELL || "/bin/zsh"): Promise<void> {
	// Windows starts every program with the person's own environment, as a Mac's terminal does.
	if (process.env.SPACES_LOGIN_ENV !== "1" || process.platform === "win32") return;
	const started = Date.now();
	try {
		const stdout = await new Promise<string>((resolve, reject) => {
			const child = execFile(
				shell,
				shellArgs(shell, `printf '${MARK}'; /usr/bin/env -0; printf '${MARK}'`),
				// DISABLE_AUTO_UPDATE keeps oh-my-zsh from prompting; the timeout covers profiles that never return.
				{ timeout: 10_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, DISABLE_AUTO_UPDATE: "true" } },
				(error, out) => (error ? reject(error) : resolve(out)),
			);
			child.stdin?.end();
		});
		const body = stdout.split(MARK)[1];
		if (body === undefined) throw new Error("no environment in the shell's output");
		let count = 0;
		for (const entry of body.split("\0")) {
			const at = entry.indexOf("=");
			const key = entry.slice(0, at);
			if (at <= 0 || SKIP.has(key) || OURS.has(key)) continue;
			process.env[key] = entry.slice(at + 1);
			count += 1;
		}
		console.error(`read ${count} variables from ${shell} in ${Date.now() - started} ms`);
	} catch (error) {
		console.error(`could not read the ${shell} login environment (${(error as Error).message.split("\n")[0]}); the usual folders are added instead`);
	}
	addKnownPaths();
	// The shell's PATH replaced ours: the git chosen at start is chosen again, in the same turn.
	provideGit();
}
