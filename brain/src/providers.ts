// The services models run on, and signing in to them.
//
// These are pi's own: its auth.json and models.json. A provider connected here is connected for pi in the terminal
// too, and one signed out here is signed out there. Some providers ship with the app as pi packages; they are
// loaded the way pi loads an extension and registered beside pi's built-in ones.
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, sep } from "node:path";
import type { AuthEvent, AuthInteraction, AuthPrompt, AuthType } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createJiti } from "jiti";
import { LOCAL, onDevice } from "./on-device.ts";
import { cwdOf } from "./claude-cwd.ts";
import { cut, providerMessage } from "./chat.ts";
import { expand, tilde } from "./hints.ts";
import { type Account, HOME, readConfig, writeConfig } from "./home.ts";
import type { Json } from "./rpc.ts";
import { device } from "./device.ts";
import { openWith } from "./system.ts";
import { reloadLoginEnv } from "./shell.ts";
import { publish, seed } from "./topics.ts";

/**
 * Pi packages whose provider comes with the app: the package, and the function of its extension that makes the
 * provider. Claude Code routes Claude models through the `claude` command and the subscription it is logged in to.
 */
const PACKAGES = [{ name: "@earendil-works/pi-claude-code", make: "createClaudeCodeProvider", provider: "claude-code" }];

type Provider = Parameters<ModelRuntime["registerNativeProvider"]>[0];
/** The provider of a login: its own id and name, and for Claude Code the folder it is kept in. */
type Make = (account: { id: string; name: string; configDir?: string; cwdOf?: typeof cwdOf }) => Provider;
/** What makes the providers that can have more than one login (`Config.accounts`), by the provider's id. */
const makers = new Map<string, Make>();
/** Each account registered now, by id, as it was in config.json then: one that changed is registered anew. */
const registered = new Map<string, string>();

/** Registers the providers that ship with the app. One that cannot be loaded is left out, and said so in the log. */
export async function loadProviders(models: ModelRuntime): Promise<void> {
	const require = createRequire(import.meta.url);
	// Pi packages are TypeScript source, which Node does not strip under node_modules; jiti, which pi uses, does.
	const jiti = createJiti(import.meta.url, { moduleCache: false });
	for (const { name, make, provider } of PACKAGES) {
		try {
			const manifest = require.resolve(`${name}/package.json`);
			const extensions = (JSON.parse(readFileSync(manifest, "utf8")) as { pi?: { extensions?: string[] } }).pi?.extensions;
			if (extensions?.[0] === undefined) throw new Error("its package.json names no extension");
			const module = await jiti.import<Record<string, unknown>>(join(dirname(manifest), extensions[0]));
			const create = module[make];
			if (typeof create !== "function") throw new Error(`it exports no ${make}`);
			// Claude Code is started in the folder of the conversation it answers (`claude-cwd.ts`).
			const made = create as (account: Partial<Parameters<Make>[0]>) => Provider;
			models.registerNativeProvider(made({ cwdOf }));
			makers.set(provider, (account) => made({ ...account, cwdOf }));
		} catch (error) {
			console.error(`could not load the provider of ${name}: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	// Run the time-limited probe apart from jiti's cold, synchronous compilation of providers.
	const apple = await onDevice();
	if (apple) {
		models.registerNativeProvider(apple);
		// Ambient providers are configured asynchronously. Don't let a first settings snapshot miss this one.
		await models.refresh({ providers: [LOCAL], allowNetwork: false });
	}
	// ChatGPT is pi's own provider; more accounts are copies of it under ids of their own, so pi keeps each one's login
	// apart in its auth.json (one credential per provider id). Its stream takes the account from the login's token.
	const codex = models.getProvider("openai-codex");
	if (codex !== undefined) makers.set("openai-codex", ({ id, name }) => copyProvider(codex, id, name));
}

/** A provider as another of the same kind under its own id, its models tagged with that id. */
function copyProvider(base: Provider, id: string, name: string): Provider {
	const tag = <M extends { provider: string }>(model: M): M => ({ ...model, provider: id });
	return {
		...base,
		id,
		name,
		getModels: () => base.getModels().map(tag),
		...(base.getAllModels === undefined ? {} : { getAllModels: () => (base.getAllModels?.() ?? []).map(tag) }),
	} as Provider;
}

/** Which provider an id is a login of: the provider itself, or one of its accounts in config.json. */
function kindOf(id: string): Account["provider"] | undefined {
	if (id === "claude-code" || id === "openai-codex") return id;
	return (readConfig().accounts ?? []).find((one) => one.id === id)?.provider;
}

/** The id an account may have: its provider's, a dash, and its own name in lowercase letters, digits and dashes. */
const ACCOUNT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The accounts of config.json that can be used: each with a provider that came with the app, and an id of its own. */
function accounts(models: ModelRuntime, say = false): Account[] {
	const listed = readConfig().accounts;
	if (!Array.isArray(listed)) return [];
	const seen = new Set<string>();
	return listed.filter((account) => {
		const fine =
			account !== null &&
			typeof account === "object" &&
			makers.has(account.provider) &&
			typeof account.id === "string" &&
			ACCOUNT_ID.test(account.id) &&
			account.id.startsWith(`${account.provider}-`) &&
			!seen.has(account.id) &&
			// Settings for its models in models.json (`modelOverrides`) make the runtime list the id without any model:
			// that is this account's own, not another provider.
			(registered.has(account.id) || models.getProviders().every((provider) => provider.id !== account.id) || models.getModels(account.id).length === 0) &&
			typeof account.name === "string" &&
			(account.provider !== "claude-code" || (typeof account.folder === "string" && account.folder.trim() !== ""));
		if (!fine && say)
			console.error(
				`config.json: the account ${JSON.stringify(account)} is left out: it needs a provider that can have more (claude-code, openai-codex), an id "<provider>-<name>" no other provider has, a name, and for claude-code a folder`,
			);
		else seen.add(account.id);
		return fine;
	});
}

/**
 * Registers the accounts of config.json as providers of their own, takes away those no longer there, and registers
 * anew one that changed. Says whether anything changed.
 */
export async function syncAccounts(models: ModelRuntime): Promise<boolean> {
	const wanted = new Map(accounts(models, true).map((account) => [account.id, account]));
	const changed: string[] = [];
	for (const id of [...registered.keys()])
		if (!wanted.has(id)) {
			models.unregisterProvider(id);
			registered.delete(id);
			changed.push(id);
		}
	for (const account of wanted.values()) {
		const key = JSON.stringify(account);
		if (registered.get(account.id) === key) continue;
		if (registered.has(account.id)) models.unregisterProvider(account.id);
		const make = makers.get(account.provider);
		if (make === undefined) continue;
		const label = `${NAMES[account.provider] ?? account.provider} · ${account.name}`;
		models.registerNativeProvider(make({ id: account.id, name: label, ...(account.folder === undefined ? {} : { configDir: expand(account.folder) }) }));
		registered.set(account.id, key);
		changed.push(account.id);
	}
	const added = changed.filter((id) => registered.has(id));
	if (added.length > 0) await models.refresh({ providers: added }).catch((error: unknown) => console.error(`could not check the accounts ${added.join(", ")}: ${String(error)}`));
	return changed.length > 0;
}

/** Whether a provider is Claude Code's: the one that ships with the app, or one more account of it. */
const isClaudeCode = (id: string): boolean => kindOf(id) === "claude-code";

/**
 * The environment Claude Code signs a provider in and out with: the account's folder for one more account, else the
 * folder the default one uses (`PI_CLAUDE_CODE_CONFIG_DIR`, `CLAUDE_CONFIG_DIR`, or Claude Code's own).
 */
function claudeEnv(id: string): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = { ...process.env };
	delete env.ANTHROPIC_API_KEY;
	const account = (readConfig().accounts ?? []).find((one) => one.id === id && one.provider === "claude-code");
	// Only the default provider may use the default login: an account whose entry is gone must never sign in or out
	// there.
	if (account === undefined && id !== "claude-code") throw new Error(`There is no Claude Code account "${id}".`);
	if (account !== undefined && account.folder === undefined) throw new Error(`The Claude Code account "${id}" names no folder.`);
	const folder = account?.folder === undefined ? env.PI_CLAUDE_CODE_CONFIG_DIR : expand(account.folder);
	if (folder) env.CLAUDE_CONFIG_DIR = folder;
	delete env.PI_CLAUDE_CODE_CONFIG_DIR;
	return env;
}

const claudeCommand = (env: NodeJS.ProcessEnv): string => env.PI_CLAUDE_CODE_COMMAND || "claude";
const lastLine = (text: string): string => text.trim().split("\n").at(-1)?.trim() ?? "";
const NO_CLAUDE = "Claude Code is not installed. Install it from claude.com/product/claude-code, then sign in here.";
/** Anthropic's own installer for Claude Code on a Mac or Linux: no admin rights, no Node, into `~/.local/bin`. */
const CLAUDE_INSTALLER = "https://claude.ai/install.sh";
const CLAUDE_BIN = join(homedir(), ".local", "bin");

/** Whether `claude` can be started with this environment: on its PATH, or the command it names exists. */
function claudeFound(env: NodeJS.ProcessEnv): boolean {
	const command = claudeCommand(env);
	if (command.includes("/")) return existsSync(command);
	return (env.PATH ?? "").split(":").some((dir) => dir !== "" && existsSync(join(dir, command)));
}

/**
 * Installs Claude Code with Anthropic's installer, the way its docs say to in a terminal, when the person asked for it
 * from a sign-in. Its folder goes on the brain's PATH, so the sign-in that follows and every conversation find it.
 */
function installClaude(show: (step: Step) => void, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		show({ kind: "progress", message: "Installing Claude Code from Anthropic… this takes about a minute." });
		const child = spawn("/bin/bash", ["-c", `set -o pipefail; /usr/bin/curl -fsSL ${CLAUDE_INSTALLER} | /bin/bash`], {
			env: { ...process.env, PATH: `${CLAUDE_BIN}:/usr/bin:/bin:/usr/sbin:/sbin:${process.env.PATH ?? ""}` },
			stdio: ["ignore", "pipe", "pipe"],
		});
		const kill = () => child.kill();
		signal.addEventListener("abort", kill, { once: true });
		let said = "";
		const keep = (chunk: Buffer) => (said = (said + chunk.toString()).slice(-2000));
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
		child.on("error", (error) => (signal.removeEventListener("abort", kill), reject(error)));
		child.on("close", (code) => {
			signal.removeEventListener("abort", kill);
			if (signal.aborted) return reject(new Error("cancelled"));
			const dirs = (process.env.PATH ?? "").split(":");
			if (!dirs.includes(CLAUDE_BIN)) process.env.PATH = [...dirs.filter((one) => one !== ""), CLAUDE_BIN].join(":");
			if (code === 0 && claudeFound(process.env)) return resolve();
			const plain = said.replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
			reject(new Error(`Claude Code could not be installed${lastLine(plain) ? `: ${lastLine(plain)}` : ""}. Check the internet connection and try again, or install it from claude.com/product/claude-code.`));
		});
	});
}

/**
 * `claude auth login`, as in a terminal but without one: Claude Code opens its sign-in page itself, which calls back
 * to a port of its own and finishes by itself. It also prints a link whose page shows a code instead, which the
 * person may paste here. As pi-gna does it (`claudeAuthLogin` in its `resources/pi-auth.mts`).
 */
async function claudeLogin(id: string, interaction: AuthInteraction, show: (step: Step) => void, signal: AbortSignal): Promise<void> {
	// Most people paying for Claude have never opened a terminal: offer to install it, on their yes, instead of ending
	// on an address to type. Windows has no such installer here; it keeps the sentence.
	if (process.platform !== "win32" && !claudeFound(claudeEnv(id))) {
		const yes = await interaction.prompt({
			type: "select",
			message: "Signing in with your Claude plan needs Claude Code, Anthropic's free app, and it is not on this Mac yet. Spaces can install it for you from claude.ai.",
			options: [{ id: "install", label: "Install Claude Code" }],
			signal,
		});
		if (yes !== "install") throw new Error(NO_CLAUDE);
		await installClaude(show, signal);
	}
	return claudeSignIn(id, interaction, show, signal);
}

/** How long Claude Code may take to answer a pasted code before the sign-in ends and says so. */
const CODE_MS = 60_000;

/**
 * One run of `claude auth login`. A code it finds incomplete it refuses on stderr and waits for another, without
 * ending: that refusal is shown and the code asked for again. Exported for the tests.
 */
export function claudeSignIn(id: string, interaction: AuthInteraction, show: (step: Step) => void, signal: AbortSignal, wait = CODE_MS): Promise<void> {
	return new Promise((resolve, reject) => {
		const env = claudeEnv(id);
		const child = spawn(claudeCommand(env), ["auth", "login", "--claudeai"], { env, stdio: ["pipe", "pipe", "pipe"] });
		const exited = new AbortController();
		const kill = () => child.kill();
		signal.addEventListener("abort", kill, { once: true });
		let stdout = "";
		let stderr = "";
		let page: string | undefined;
		/** Set while a code sent to Claude Code has no answer yet. */
		let sent: NodeJS.Timeout | undefined;
		const ask = (message: string) => {
			// Claude Code opened its own page already: the link is only the way back to it.
			show({ kind: "open", url: page!, instructions: null });
			interaction.prompt({ type: "manual_code", message, placeholder: "Code from the page", signal: exited.signal }).then(
				(code) => {
					if (exited.signal.aborted) return;
					show({ kind: "progress", message: "Signing in…" });
					sent = setTimeout(() => {
						finish(new Error("Claude did not answer that code. Check the connection and sign in again."));
						kill();
					}, wait);
					// A code copied over two lines would be read as two codes.
					child.stdin.write(`${code.replace(/\s+/g, "")}\n`);
				},
				() => undefined,
			);
		};
		child.stdout.on("data", (chunk: Buffer) => {
			stdout += chunk.toString();
			// The link may be wrapped in an OSC 8 hyperlink, and coloured.
			const plain = stdout.replace(/\x1b\]8;[^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[\d;?]*[A-Za-z]/g, "");
			const url = /visit:\s*(https:\/\/\S+)/.exec(plain)?.[1];
			if (url === undefined || page !== undefined) return;
			page = url;
			ask("Finish in your browser; this updates by itself. If the page shows a code instead, paste it here.");
		});
		child.stderr.on("data", (chunk: Buffer) => {
			stderr = (stderr + chunk.toString()).slice(-2000);
			if (sent === undefined) return;
			// One that ends the sign-in is told by its exit, which comes right after; one that does not asks again.
			clearTimeout(sent);
			sent = setTimeout(() => {
				sent = undefined;
				if (!done) ask(lastLine(stderr));
			}, 700);
		});
		child.stdin.on("error", () => undefined);
		let done = false;
		const finish = (error?: Error) => {
			if (done) return;
			done = true;
			clearTimeout(sent);
			signal.removeEventListener("abort", kill);
			exited.abort();
			if (error === undefined) resolve();
			else reject(error);
		};
		child.on("error", (error: NodeJS.ErrnoException) => finish(error.code === "ENOENT" ? new Error(NO_CLAUDE) : error));
		child.on("close", (code) =>
			finish(code === 0 ? undefined : new Error(lastLine(stderr).replace(/^Login failed:\s*/, "") || `Claude Code's sign-in stopped (${code === null ? "cancelled" : `exit code ${code}`})`)),
		);
	});
}

/** `claude auth logout` for the folder of the provider: the default one signs Claude Code in the terminal out too. */
function claudeLogout(id: string): Promise<void> {
	return new Promise((resolve, reject) => {
		const env = claudeEnv(id);
		execFile(claudeCommand(env), ["auth", "logout"], { env, timeout: 15_000 }, (error, _stdout, stderr) => {
			if (error === null) resolve();
			else reject(new Error((error as NodeJS.ErrnoException).code === "ENOENT" ? NO_CLAUDE : lastLine(stderr) || error.message));
		});
	});
}

/**
 * Adds a login to a provider that can have more than one, and signs it in at once: the provider's page opens in the
 * browser (Claude Code's, or ChatGPT's asking which account), and the account is named after the email signed in
 * with. One whose sign-in does not end signed in, or ends signed in as the account the provider already uses, is
 * taken away again. `name` and `folder` are for adding one by hand; a Claude Code folder already signed in to
 * (`~/.claude-personal`) is used as it is.
 */
export async function addAccount(host: LoginHost, provider: string, name?: string, folder?: string): Promise<Json> {
	if (!makers.has(provider)) throw new Error(`${provider} cannot have more than one login.`);
	const taken = new Set([...host.models.getProviders().map((one) => one.id), ...(readConfig().accounts ?? []).map((one) => one.id)]);
	let n = 2;
	while (taken.has(`${provider}-${n}`)) n++;
	const id = `${provider}-${n}`;
	const named = name?.trim() || "New account";
	const forget = async () => {
		writeConfig({ accounts: (readConfig().accounts ?? []).filter((one) => one.id !== id) });
		await syncAccounts(host.models);
	};

	if (provider === "openai-codex") {
		writeConfig({ accounts: [...(readConfig().accounts ?? []), { provider: "openai-codex", id, name: named }] });
		await syncAccounts(host.models);
		await host.changed();
		startLogin(host, id, "oauth", device() === null, {
			adding: provider,
			ok: async () => undefined,
			// One that does not end signed in goes again; why stays under the provider's line.
			failed: async () => {
				await host.models.logout(id).catch(() => undefined);
				await forget();
			},
		});
		return { id };
	}

	const given = folder !== undefined && folder.trim() !== "";
	// A folder of its own that no login was ever kept in, so nothing from before signs it in.
	const where = given ? expand(folder.trim()) : join(HOME, "accounts", `claude-${Date.now().toString(36)}`);
	if (!isAbsolute(where)) throw new Error("The folder must be a full path or start with ~/.");
	mkdirSync(where, { recursive: true });
	writeConfig({ accounts: [...(readConfig().accounts ?? []), { provider: "claude-code", id, name: named, folder: tilde(where) }] });
	await syncAccounts(host.models);
	await host.changed();
	if (host.models.getProviderAuthStatus(id).configured) {
		await nameAfterEmail(id, name);
		await syncAccounts(host.models);
		await host.changed();
		return { id };
	}
	startLogin(host, id, "oauth", device() === null, {
		adding: provider,
		ok: async () => undefined,
		// One that does not end signed in goes again, with its folder; why stays under the provider's line.
		failed: async () => {
			if (!given) await claudeLogout(id).catch(() => undefined);
			await forget();
			if (!given) rmSync(where, { recursive: true, force: true });
		},
	});
	return { id };
}

/**
 * The ChatGPT account a login's access token is for, and its email, read from the token's claims; nothing when it
 * is not such a token. Read only to tell two logins apart and to name one.
 */
function chatgptAccount(token: unknown): { account: string; email?: string } | undefined {
	if (typeof token !== "string") return undefined;
	try {
		const claims = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, Record<string, unknown> | undefined>;
		const account = claims["https://api.openai.com/auth"]?.chatgpt_account_id;
		const email = claims["https://api.openai.com/profile"]?.email;
		return typeof account === "string" ? { account, ...(typeof email === "string" ? { email } : {}) } : undefined;
	} catch {
		return undefined;
	}
}

/** `claude auth status --json` for a Claude Code provider's folder; nothing when it cannot be read. */
function claudeStatus(id: string): Promise<{ loggedIn?: boolean; email?: string } | undefined> {
	return new Promise((resolve) => {
		let env: NodeJS.ProcessEnv;
		try {
			env = claudeEnv(id);
		} catch {
			return resolve(undefined);
		}
		execFile(claudeCommand(env), ["auth", "status", "--json"], { env, timeout: 15_000 }, (_error, stdout) => {
			try {
				resolve(JSON.parse(stdout) as { loggedIn?: boolean; email?: string });
			} catch {
				resolve(undefined);
			}
		});
	});
}

/** Names an account after the email it is signed in with, unless it was given a name. */
async function nameAfterEmail(id: string, name: string | undefined, email?: string): Promise<void> {
	if (name?.trim()) return;
	const found = email ?? (await claudeStatus(id))?.email;
	if (found === undefined) return;
	writeConfig({ accounts: (readConfig().accounts ?? []).map((one) => (one.id === id ? { ...one, name: found } : one)) });
}

/** Gives an account another name, the one it is listed and chosen by; its id stays, so spaces on it stay on it. */
export async function renameAccount(host: LoginHost, id: string, name: string): Promise<void> {
	const words = name.trim();
	if (words === "") throw new Error("An account needs a name.");
	const listed = readConfig().accounts ?? [];
	if (!listed.some((one) => one.id === id)) throw new Error(`There is no account "${id}".`);
	writeConfig({ accounts: listed.map((one) => (one.id === id ? { ...one, name: words } : one)) });
	await syncAccounts(host.models);
	await host.changed();
}

/**
 * Takes an account away. One the app made a folder for is signed out (its Keychain entry goes) and its folder
 * deleted; a folder named by hand, such as `~/.claude-personal`, stays as it is, signed in or not.
 */
export async function removeAccount(host: LoginHost, id: string): Promise<void> {
	const listed = readConfig().accounts ?? [];
	const account = listed.find((one) => one.id === id);
	if (account === undefined) throw new Error(`There is no account "${id}".`);
	if (account.provider === "openai-codex") await host.models.logout(id).catch((error: unknown) => console.error(`signing ${id} out: ${String(error)}`));
	const folder = account.folder === undefined ? undefined : expand(account.folder);
	if (account.provider === "claude-code" && folder?.startsWith(join(HOME, "accounts") + sep)) {
		await claudeLogout(id).catch((error: unknown) => console.error(`signing ${id} out: ${String(error)}`));
		rmSync(folder, { recursive: true, force: true });
	}
	writeConfig({ accounts: listed.filter((one) => one.id !== id) });
	await syncAccounts(host.models);
	await host.changed();
}

/**
 * What the person calls a provider, where it is not what pi calls it: by what they pay for, without "(Experimental)"
 * and the like.
 */
const NAMES: Record<string, string> = {
	// One Claude: the plan, through Claude Code. pi's own Anthropic provider is for an API key.
	"claude-code": "Claude",
	"openai-codex": "ChatGPT",
	anthropic: "Anthropic API",
	"github-copilot": "GitHub Copilot",
	google: "Gemini",
	xai: "Grok",
};

/** The name a provider is shown by, as the `providers` topic lists it. */
export const providerName = (models: ModelRuntime, id: string): string =>
	NAMES[id] ?? models.getProviders().find((provider) => provider.id === id)?.name ?? id;

/** A plan as Claude Code names it ("max", "pro"), as a person says it. */
const plan = (word: string): string => `${word.charAt(0).toUpperCase()}${word.slice(1)} plan`;

/** How a connected provider is connected, in words. */
function how(models: ModelRuntime, id: string): string | null {
	const status = models.getProviderAuthStatus(id);
	if (!status.configured) return null;
	switch (status.source) {
		case "stored":
			if (!models.isUsingOAuth(id)) return "API key";
			return models.isUsingSubscription(id) ? "Signed in with your subscription" : "Signed in";
		case "runtime":
			return "API key, until the app quits";
		case "environment":
			// An environment variable is named as such; anything else is the provider's own words ("Claude Code max").
			if (status.label === undefined) return "From the environment";
			if (/^[A-Z0-9_]+$/.test(status.label)) return `From ${status.label}`;
			// Claude Code's own words: "Claude Code max" is the plan, "Claude Code CLI" a login without one.
			if (/^Claude Code \w+$/.test(status.label) && status.label !== "Claude Code CLI") return plan(status.label.slice("Claude Code ".length));
			return status.label === "Claude Code CLI" ? "Signed in" : status.label;
		case "models_json_key":
		case "models_json_command":
			return "Set up outside Spaces";
		default:
			return "Connected";
	}
}

/** Every provider pi knows, the connected ones first, for the `providers` topic. */
export async function listProviders(models: ModelRuntime): Promise<Json> {
	const available = await models.getAvailable();
	const extra = new Map((readConfig().accounts ?? []).map((account) => [account.id, account]));
	const listed = models.getProviders().map((provider) => {
		const status = models.getProviderAuthStatus(provider.id);
		const account = registered.has(provider.id) ? extra.get(provider.id) : undefined;
		return {
			id: provider.id,
			name: providerName(models, provider.id),
			connected: status.configured,
			how: how(models, provider.id),
			models: available.filter((model) => model.provider === provider.id).length,
			canSignIn: provider.auth.oauth?.login !== undefined,
			canAddKey: provider.auth.apiKey?.login !== undefined,
			// Only what was stored by signing in can be taken back here. A key from the environment or models.json is
			// removed where it was set, and Claude Code signs out with `claude auth logout`.
			// Claude Code signs out with its own `claude auth logout`, in the provider's folder.
			canSignOut: status.configured && (status.source === "stored" || isClaudeCode(provider.id)),
			// A provider that can have more logins, and one of those logins: the folder it is kept in.
			canAddAccount: makers.has(provider.id),
			account: account === undefined ? null : { name: account.name, folder: account.folder ?? null },
		};
	});
	return listed.sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name));
}

/** What a step of signing in asks for or says, as the window draws it. */
type Step =
	| {
			kind: "prompt";
			type: AuthPrompt["type"];
			message: string;
			placeholder: string | null;
			options: { id: string; label: string }[];
			/** The page the person was sent to before this, which they may need again. */
			url: string | null;
	  }
	| { kind: "open"; url: string; instructions: string | null }
	| { kind: "code"; code: string; url: string }
	| { kind: "progress"; message: string }
	| { kind: "info"; message: string };

type Login = {
	readonly n: number;
	readonly provider: string;
	readonly type: AuthType;
	/** The provider an account is being added to (`addAccount`), whose line shows this sign-in; null otherwise. */
	readonly adding: string | null;
	readonly controller: AbortController;
	step: Step | null;
	/** What was said before a prompt came, shown again when the prompt is withdrawn. */
	said: Step | null;
	error: string | null;
	done: boolean;
	answer?: (text: string) => void;
};

let login: Login | undefined;
let logins = 0;

function announce(): void {
	publish(
		"login",
		login === undefined
			? null
			: { n: login.n, provider: login.provider, adding: login.adding, type: login.type, step: login.step, error: login.error, done: login.done },
	);
}

/** Opens a page of the provider in the browser. Only web addresses: anything else is not handed to the system. */
function browse(url: string): void {
	if (!/^https?:\/\//i.test(url)) return;
	openWith(url);
}

export type LoginHost = {
	readonly models: ModelRuntime;
	/** The providers and the models that can be chosen changed. */
	readonly changed: () => Promise<void>;
};

/**
 * Starts signing in to a provider, with its account (`oauth`) or a key (`api_key`). Each step the provider takes is
 * the `login` topic's value; a question it asks waits for `answerLogin`. With `browse`, a page the provider sends
 * the person to opens in the browser, as when they pressed the button that started it.
 */
export function startLogin(
	host: LoginHost,
	provider: string,
	type: AuthType,
	open: boolean,
	/** What follows: `ok` once signed in (throwing makes it a failure), `failed` when it ends any other way. */
	after?: { adding: string; ok: (credential: unknown) => Promise<void>; failed: (cancelled: boolean) => Promise<void> },
): void {
	login?.controller.abort();
	const current: Login = { n: ++logins, provider, adding: after?.adding ?? null, type, controller: new AbortController(), step: null, said: null, error: null, done: false };
	login = current;
	const show = (step: Step | null) => {
		if (login !== current) return;
		current.step = step;
		announce();
	};
	const interaction: AuthInteraction = {
		signal: current.controller.signal,
		prompt: (prompt) => {
			// ChatGPT asks first how to sign in, in pi's words; the browser is the way here, so it is not asked.
			if (kindOf(provider) === "openai-codex" && prompt.type === "select" && prompt.options.some((one) => one.id === "browser"))
				return Promise.resolve("browser");
			return new Promise<string>((resolve, reject) => {
				current.said = current.step;
				current.answer = (text) => {
					current.answer = undefined;
					show(current.said);
					resolve(text);
				};
				// A prompt raced against a page in the browser is taken back when the page wins.
				prompt.signal?.addEventListener("abort", () => {
					current.answer = undefined;
					show(current.said);
					reject(new Error("withdrawn"));
				});
				show({
					kind: "prompt",
					type: prompt.type,
					// pi's words for ChatGPT's fallback ("paste the authorization code / redirect URL"), said plainly.
					message:
						kindOf(provider) === "openai-codex" && prompt.type === "manual_code"
							? "Finish signing in in your browser; this updates by itself. If the page ends without going on, paste its address here."
							: prompt.message,
					placeholder: "placeholder" in prompt ? (prompt.placeholder ?? null) : null,
					options: prompt.type === "select" ? prompt.options.map(({ id, label }) => ({ id, label })) : [],
					url: current.said?.kind === "open" || current.said?.kind === "code" ? current.said.url : null,
				});
			});
		},
		notify: (event: AuthEvent) => {
			if (event.type === "auth_url") {
				// One more ChatGPT account: the page asks who signs in, instead of taking the account the browser has.
				const url = kindOf(provider) === "openai-codex" && provider !== "openai-codex" ? withLoginPrompt(event.url) : event.url;
				show({ kind: "open", url, instructions: event.instructions ?? null });
				if (open) browse(url);
			} else if (event.type === "device_code") {
				show({ kind: "code", code: event.userCode, url: event.verificationUri });
				if (open) browse(event.verificationUri);
			} else if (event.type === "progress") show({ kind: "progress", message: event.message });
			else show({ kind: "info", message: event.message });
		},
	};
	announce();
	// Claude Code keeps its own login, which it signs in to itself; nothing of it is stored in pi's auth.json.
	const run = isClaudeCode(provider)
		? claudeLogin(provider, interaction, show, current.controller.signal)
				// Not found: it may have been installed since Spaces started, onto a PATH only the login shell has now.
				.catch(async (error: unknown) => {
					if (!(error instanceof Error) || error.message !== NO_CLAUDE) throw error;
					await reloadLoginEnv();
					return claudeLogin(provider, interaction, show, current.controller.signal);
				})
				.then(() => host.models.refresh({ providers: [provider] }))
		: host.models.login(provider, type, interaction);
	let succeeded = false;
	run.then(async (credential) => {
		if (type === "api_key") await tryKey(host, provider);
		await checkAccount(host, provider, credential);
		await after?.ok(credential);
		succeeded = true;
	}).then(
		() => {
			if (login !== current) return;
			current.done = true;
			current.step = null;
		},
		(error: unknown) => {
			if (login !== current || current.controller.signal.aborted) return;
			current.error = (error instanceof Error ? error.message : String(error)).split("\n")[0];
			current.step = null;
		},
	).finally(async () => {
		if (!succeeded) await after?.failed(current.controller.signal.aborted).catch((error: unknown) => console.error(`after a sign-in that did not end signed in: ${String(error)}`));
		await host.changed().catch(() => undefined);
		if (login === current) announce();
	});
}

/** Words of a provider's answer that say the key itself was refused, not that the request failed on the way. */
const REFUSED = /\b(401|403)\b|unauthori[sz]ed|invalid.{0,20}(api[ _-]?key|x-api-key|key|token|credential)|incorrect api key|authenticat|permission denied|api key not valid/i;

/**
 * A key that was pasted is tried with the smallest request its provider takes (one token from its cheapest model),
 * so a wrong or cut key is refused here, with what to do, and not by the first conversation. Only a refusal of the key
 * signs it out again: a request that fails for another reason (offline, a model busy) leaves the key, as before.
 * Exported for the tests.
 */
export async function tryKey(host: Pick<LoginHost, "models">, provider: string): Promise<void> {
	await host.models.refresh({ providers: [provider] }).catch(() => undefined);
	const models = await host.models.getAvailable(provider).catch(() => []);
	const model = [...models].sort((a, b) => (a.cost?.input ?? 0) + (a.cost?.output ?? 0) - ((b.cost?.input ?? 0) + (b.cost?.output ?? 0)))[0];
	if (model === undefined) return;
	let reply: { stopReason?: string; errorMessage?: string };
	try {
		reply = await host.models.completeSimple(model, { messages: [{ role: "user", content: "Say ok.", timestamp: Date.now() }] }, { maxTokens: 16, signal: AbortSignal.timeout(20_000) });
	} catch (error) {
		reply = { stopReason: "error", errorMessage: error instanceof Error ? error.message : String(error) };
	}
	if (reply.stopReason !== "error" || !REFUSED.test(reply.errorMessage ?? "")) return;
	await host.models.logout(provider).catch(() => undefined);
	// The provider's own words, out of its JSON: Gemini's first line alone was fifteen lines of escaped JSON.
	const said = providerMessage(reply.errorMessage ?? "").split("\n")[0];
	throw new Error(`The key was refused (${cut(said, 200)}). Copy it again from the provider's site, whole, and add it again.`);
}

/**
 * After one more account of a provider signed in: refuses it, signed out again, when it is an account the provider or
 * another of its accounts already uses, and names it after its email while it has no name of its own yet. Nothing
 * for the provider itself, or a provider that is not one of these.
 */
async function checkAccount(host: LoginHost, id: string, credential: unknown): Promise<void> {
	const account = (readConfig().accounts ?? []).find((one) => one.id === id);
	if (account === undefined) return;
	const others = [account.provider, ...(readConfig().accounts ?? []).filter((one) => one.provider === account.provider && one.id !== id).map((one) => one.id)];
	let who: { key: string; email?: string } | undefined;
	let keys: { id: string; key: string | undefined }[];
	if (account.provider === "openai-codex") {
		const signed = chatgptAccount((credential as { access?: unknown } | undefined)?.access);
		who = signed === undefined ? undefined : { key: signed.account, ...(signed.email === undefined ? {} : { email: signed.email }) };
		keys = await Promise.all(
			others.map(async (one) => ({ id: one, key: chatgptAccount((await host.models.getAuth(one).catch(() => undefined))?.auth?.apiKey)?.account })),
		);
	} else {
		const status = await claudeStatus(id);
		who = status?.email === undefined ? undefined : { key: status.email, email: status.email };
		keys = await Promise.all(others.map(async (one) => ({ id: one, key: (await claudeStatus(one))?.email })));
	}
	if (who === undefined) return;
	const same = keys.find((one) => one.key === who.key);
	if (same !== undefined) {
		await (account.provider === "claude-code" ? claudeLogout(id) : host.models.logout(id)).catch(() => undefined);
		const brand = account.provider === "claude-code" ? "Claude" : "ChatGPT";
		const site = account.provider === "claude-code" ? "claude.ai" : "chatgpt.com";
		const where = same.id === account.provider ? `the account ${brand} already uses` : "an account you already added";
		throw new Error(
			`That was ${who.email ?? "an account already connected"}, ${where}: your browser is signed in to ${site} with it. Switch account there, or open the link in a private window, then sign in with the other one.`,
		);
	}
	if (account.name === "New account" && who.email !== undefined) {
		writeConfig({ accounts: (readConfig().accounts ?? []).map((one) => (one.id === id ? { ...one, name: who.email ?? one.name } : one)) });
		await syncAccounts(host.models);
	}
}

/** A sign-in page that asks for the account every time (OpenID's `prompt=login`). */
function withLoginPrompt(url: string): string {
	try {
		const page = new URL(url);
		page.searchParams.set("prompt", "login");
		return page.toString();
	} catch {
		return url;
	}
}

/** The person's answer to what signing in asked. */
export function answerLogin(n: number, text: string): void {
	if (login?.n !== n || login.answer === undefined) throw new Error("Nothing is waiting for that answer.");
	login.answer(text);
}

/** Stops signing in, or puts away how the last one ended. */
export function cancelLogin(): void {
	login?.controller.abort();
	login = undefined;
	announce();
}

/**
 * Looks again whether a provider can be used: for one that signs in outside the app, such as Claude Code with
 * `claude auth login` in a terminal.
 */
export async function check(host: LoginHost, provider: string): Promise<void> {
	// Claude Code may have been installed since the start, onto a PATH only the login shell has now.
	if (isClaudeCode(provider)) await reloadLoginEnv();
	await host.models.refresh({ providers: [provider] });
	await host.changed();
}

export async function logout(host: LoginHost, provider: string): Promise<void> {
	if (isClaudeCode(provider)) {
		await claudeLogout(provider);
		await host.models.refresh({ providers: [provider] });
	} else await host.models.logout(provider);
	await host.changed();
}

export function seedLogin(): void {
	seed("login", null);
}
