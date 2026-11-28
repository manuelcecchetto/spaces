// Which git the brain and everything it runs use. The app's history is a git repository (`app.ts`), and the agent
// runs git in its shell. A Mac without Apple's Command Line Tools has only the stub /usr/bin/git, which offers to
// install them and fails, so the brain would stop at its first `git init`. The bundle carries a git of its own
// (`scripts/git.sh`, given as SPACES_GIT by the kernel); it is put first on the PATH only when the Mac has no working
// git, so a person who has one keeps theirs, with their setup (credential helper, version). It finds its own commands
// and templates only when told where they are. The bundle's bin/ (SPACES_BIN: ripgrep, which the agent's guide
// searches with) goes last on the PATH, so a tool of the person's own comes first.
import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { gitBash } from "./system.ts";

/** The git the bundle carries, if this brain runs from one. */
const BUNDLED = process.env.SPACES_GIT;
/** The bundle's other tools, if this brain runs from one. */
const TOOLS = process.env.SPACES_BIN;
/** Where the Command Line Tools are, when they are: asked once, since asking is a process. */
let tools: boolean | undefined;

/** Whether the Command Line Tools (or Xcode) are installed, without the prompt that running the stub brings up. */
function developerTools(): boolean {
	if (tools === undefined) {
		try {
			const path = execFileSync("/usr/bin/xcode-select", ["-p"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
			tools = path !== "" && existsSync(path);
		} catch {
			tools = false;
		}
	}
	return tools;
}

const executable = (path: string): boolean => {
	try {
		accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
};

/** Whether the first git on `dirs` works: any git but Apple's stub, or the stub with the tools behind it. */
function ownGit(dirs: readonly string[]): boolean {
	for (const dir of dirs) {
		if (process.platform === "win32") {
			if (existsSync(join(dir, "git.exe"))) return true;
			continue;
		}
		if (!executable(join(dir, "git"))) continue;
		// Only a Mac's /usr/bin/git is a stub that may have no tools behind it.
		return dir !== "/usr/bin" || process.platform !== "darwin" || developerTools();
	}
	return false;
}

/** The git chosen, for the log: "own" or "bundled". */
let chosen = "";

/**
 * Sets the PATH (and git's own variables) so `git` is a git that works. Call it at start and whenever the PATH was
 * replaced, as reading the login shell's environment does (`shell.ts`). Safe to call again.
 */
export function provideGit(): void {
	// On Windows the agent's shell is Git Bash, which pi finds in Program Files or on the PATH; a Git installed for one
	// person is in neither, so its bin/ goes last on the PATH.
	const bash = process.platform === "win32" ? gitBash() : undefined;
	if (bash !== undefined) {
		const dir = dirname(bash);
		const dirs = (process.env.PATH ?? "").split(delimiter).filter((one) => one !== "");
		if (!dirs.some((one) => one.toLowerCase() === dir.toLowerCase())) process.env.PATH = [...dirs, dir].join(delimiter);
	}
	if (TOOLS !== undefined && existsSync(TOOLS)) {
		const dirs = (process.env.PATH ?? "").split(delimiter).filter((dir) => dir !== "" && dir !== TOOLS);
		process.env.PATH = [...dirs, TOOLS].join(delimiter);
	}
	if (BUNDLED === undefined || !existsSync(join(BUNDLED, "bin", process.platform === "win32" ? "git.exe" : "git"))) return;
	const bin = join(BUNDLED, "bin");
	const dirs = (process.env.PATH ?? "").split(delimiter).filter((dir) => dir !== "" && dir !== bin);
	const mine = { GIT_EXEC_PATH: join(BUNDLED, "libexec", "git-core"), GIT_TEMPLATE_DIR: join(BUNDLED, "share", "git-core", "templates") };
	let next: string;
	if (ownGit(dirs)) {
		process.env.PATH = dirs.join(delimiter);
		// The person's git must not look for its commands in ours.
		for (const [key, value] of Object.entries(mine)) if (process.env[key] === value) delete process.env[key];
		next = "own";
	} else {
		process.env.PATH = [bin, ...dirs].join(delimiter);
		Object.assign(process.env, mine);
		next = "bundled";
	}
	if (next !== chosen) console.error(`git: ${next === "own" ? "the Mac's own" : `the app's own, ${bin}`}`);
	chosen = next;
}
