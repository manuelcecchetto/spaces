// Where the app keeps its state, and the two settings a person may edit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { supportDir, WINDOWS } from "./system.ts";

/**
 * Everything the app owns lives here: the durable storage, the app's source and its published copy. The kernel
 * always names it; without it, as for `bin/call.ts` run from the repository, it is the home of a run from the
 * repository, not the installed app's (`home()` in `src/kernel.rs`).
 */
export const HOME =
	process.env.SPACES_HOME ?? supportDir("Spaces-dev");
/** The app's source: a git repository the agent works in. Everything the window draws is written here. */
export const APP = join(HOME, "app");
/** The published copy of the app, which is the one the window runs. Replaced as a whole by a publish. */
export const LIVE = join(HOME, "live");
/** Scratch copies a publish checks before anything is committed. */
export const CHECKS = join(HOME, "checks");
export const STORAGE = join(HOME, "brain.sqlite");
/**
 * Where local clients other than the host reach the brain: a socket file in the home on a Mac, a named pipe on
 * Windows, named after the home so two homes have two.
 */
export const SOCKET = WINDOWS ? `\\\\.\\pipe\\spaces-${createHash("sha256").update(HOME.toLowerCase()).digest("hex").slice(0, 16)}` : join(HOME, "brain.sock");
/** The person's settings: Settings writes it, and an edit by hand applies as soon as it is saved. */
export const CONFIG = join(HOME, "config.json");

/** The host executable, which also checks a space and prints the guide for writing one. */
export const HOST_EXE = process.env.SPACES_HOST_EXE;
/** A brain started with no window (`SPACES_HEADLESS=1`): a service, a server, a computer nobody is logged in to. */
export const HEADLESS = process.env.SPACES_HEADLESS === "1";

export type Config = {
	/** `provider/modelId` of a model pi is logged in to. */
	readonly model?: string;
	readonly thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
	/** Spaces that update themselves may show notifications of the system. On unless turned off. */
	readonly notifications?: boolean;
	/** The agent tells when its work ends or needs an answer, while the person looks elsewhere. On unless turned off. */
	readonly agentNotifications?: boolean;
	/** Spaces whose notifications are off (Settings › Spaces), by id. */
	readonly quietSpaces?: readonly string[];
	/** Light or dark, or the system's (the default). The host sets it on the app (`src/appearance.rs`). */
	readonly appearance?: "system" | "light" | "dark";
	/**
	 * The person has been through the introduction (`seed/onboarding.js`), or left it. Without it, a home that already
	 * holds conversations or spaces counts as through it: it is from before there was one.
	 */
	readonly onboarded?: boolean;
	/**
	 * The person's own instructions for all their work, files read into every conversation as they are then
	 * (`"~/.pi/agent/AGENTS.md"`). Only this copy's config names them; the app ships with none.
	 */
	readonly instructions?: readonly string[];
	/** Folders of the person's own skills, `<folder>/<name>/SKILL.md` each (`"~/.pi/agent/skills"`), listed like the app's. */
	readonly skills?: readonly string[];
	/** The agent's web search and page reading (`web.ts`), through Exa. On unless `false`. */
	readonly webSearch?: boolean;
	/** The agent's use of the person's other apps through Cua Driver (`mcp.ts`). On once it is installed, unless `false`. */
	readonly computerUse?: boolean;
	/** The agent's `codemode` tool, a script that calls its other tools (`codemode.ts`). On unless `false`. */
	readonly codeMode?: boolean;
	/**
	 * Code mode's limits (`codemode.ts`): `inlineBudget`, tokens of tool declarations listed to scripts (3000);
	 * `timeout`, seconds a script may run when it names none (no limit); `memory`, megabytes of a script's VM (256).
	 */
	readonly codeModeLimits?: { readonly inlineBudget?: number; readonly timeout?: number; readonly memory?: number };
	/**
	 * MCP servers whose tools the agent may use, in the shape Claude Code, Codex and Cursor share: `{ name: { command,
	 * args, env, cwd } }` or `{ name: { url, headers } }`, each with `enabled`, `description` and `timeout` (seconds).
	 * `${NAME}` in a value is the stored secret of that name, else the environment's.
	 */
	readonly mcpServers?: Readonly<Record<string, unknown>>;
	/**
	 * More logins to a provider, each used beside the others under an id of its own: Claude Code's keep their login in
	 * a folder of their own (`CLAUDE_CONFIG_DIR`), `{ provider: "claude-code", id: "claude-code-2", name, folder }`;
	 * ChatGPT's in pi's auth.json under their id, `{ provider: "openai-codex", id: "openai-codex-2", name }`. A space
	 * chooses one with `model:` in its SPACE.md.
	 */
	readonly accounts?: readonly Account[];
	/**
	 * The models tried, in order, when `model` names none or one that cannot be used now (`provider/model`); the
	 * brain's own list when absent (`PREFERRED` in brain.ts). `brain.model` of an addition is asked after it.
	 */
	readonly fallbackModels?: readonly string[];
	/**
	 * The conversation engine's run policy, as Pi Durable's `HarnessSettings` names it: `retry` ({ enabled, maxRetries,
	 * baseDelayMs, maxAgentDelayMs }), `compaction` ({ enabled, reserveTokens, keepRecentTokens, backgroundTokens,
	 * modelOverrides }), `restartLimit`, `afterFailedRun` ("keep" | "continue" | "withdraw"), `steeringMode` and
	 * `followUpMode` ("all" | "one-at-a-time"), `toolExecution` ("sequential" by default or "parallel").
	 */
	readonly engine?: Readonly<Record<string, unknown>>;
	/**
	 * Whether crash reports, made with nothing of the person in them, are sent (`crash-reports.ts`): absent until the
	 * person is asked, which the window does once, when the first report waits.
	 */
	readonly crashReports?: boolean;
};

/** One more login to a provider (`Config.accounts`). */
export type Account = {
	readonly provider: "claude-code" | "openai-codex";
	/** The provider id its models are chosen by, `<provider>-<n>`: `<id>/<model>`. */
	readonly id: string;
	readonly name: string;
	/** Claude Code's only: where the login is kept, with `~` for the home folder. */
	readonly folder?: string;
};

/** What the `settings` topic last held, so the next start shows it at once (`main.ts`). It holds no secret. */
export const SETTINGS_KEPT = join(HOME, "settings-kept.json");
/** The list of conversations and the one each space uses, as the last run left them, for the same reason: the window
 * is shown once it has its spaces and its conversations, and the real list comes only once pi and the storage are
 * loaded, about half a second later (`main.ts`, `chats.ts`). It holds titles, not what was said. */
export const CHATS_KEPT = join(HOME, "chats-kept.json");

/** The folder of the app that holds what it adds to the brain (`additions.ts`). Here so that `app.ts`, which the
 * brain's start loads, does not load pi with it. */
export const ADDITIONS = "brain";

export function ensureHome(): void {
	mkdirSync(HOME, { recursive: true });
}

export function writeConfig(change: Partial<Config>): void {
	writeFileSync(CONFIG, `${JSON.stringify({ ...readConfig(), ...change }, null, 2)}\n`);
}

/** Read on every use, so an edit applies to the next run without a restart. */
export function readConfig(): Config {
	if (!existsSync(CONFIG)) return {};
	try {
		return JSON.parse(readFileSync(CONFIG, "utf8")) as Config;
	} catch (error) {
		console.error(`config.json is not valid JSON and is ignored: ${String(error)}`);
		return {};
	}
}
