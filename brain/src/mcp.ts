// The agent's MCP servers: Cua Driver, which lets it use the person's other apps ("computer"), and the servers the
// person names in config.json's `mcpServers`, in the shape Claude Code, Codex and Cursor share. web.ts reaches Exa
// through the same client.
//
// Every tool of a server is registered deferred: it costs the model nothing until it is loaded, by `tool_search` or,
// for the computer, by `use_computer`. The tools come from the server's `tools/list`, kept in `mcp-tools.json` so that
// they are registered at start without starting the server, and a tool a conversation loaded keeps its name after a
// restart. A server starts on the first call of one of its tools, a configured one whose tools are not known yet at
// start. The computer starts only when the agent calls `use_computer`: starting Cua Driver launches its daemon.
//
// Cua Driver (github.com/trycua/cua, MIT) drives Mac apps in the background through the accessibility tree and
// per-window capture, with a cursor of its own, without moving the person's pointer or taking their keyboard. macOS's
// Accessibility and Screen Recording permissions belong to its own app, CuaDriver.app, not to Spaces. It is on
// once it is installed, unless config.json has `computerUse: false`.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { defineExtension, defineTool, type Registry, section, type ToolRegistration } from "@earendil-works/pi-durable";
import { createToolSearchTool } from "@earendil-works/pi-durable/tool-search";
import {
	type CallToolResult,
	createMcpResultSchema,
	createMcpToolName,
	isJsonRpcNotification,
	JSON_RPC_ERROR_CODES,
	limitMcpContent,
	type LlmContent,
	McpAuthRequiredError,
	McpClient,
	McpError,
	mcpNamespace,
	type McpOAuthConfig,
	mcpServerSummary,
	McpSessionExpiredError,
	type McpTransport,
	normalizeMcpInputSchema,
	type ReadResourceResult,
	type Resource,
	type ResourceTemplate,
	StdioTransport,
	StreamableHttpTransport,
	type Tool,
	toMcpModelContent,
	validateMcpServerConfig,
} from "@earendil-works/pi-mcp";
import {
	completeMcpSignIn,
	createMcpAuthProvider,
	type McpAuthProvider,
	McpOAuthAuthorizationRequiredError,
	type McpOAuthServerStore,
	type McpOAuthSettings,
	type McpOAuthState,
	listenForLoopbackSignIn,
	startMcpSignIn,
	waitForLoopbackSignIn,
} from "@earendil-works/pi-mcp/oauth";
import { compile, obj, opt, str } from "@earendil-works/pi-schema";
import { formats } from "@earendil-works/pi-schema/formats";
import { oauthErrorHtml, oauthSuccessHtml } from "@earendil-works/pi-ai/utils/oauth-page";
import { device } from "./device.ts";
import { borrowedMcp } from "./borrowed-agent.ts";
import { HOME, readConfig } from "./home.ts";
import { openWith } from "./system.ts";
import { handle, type Json } from "./rpc.ts";
import { publish, seed } from "./topics.ts";
import { getSecret, removeSecret, setSecret } from "./secrets.ts";

const CLIENT = { name: "spaces", version: "0.1" };
const CONNECT_TIMEOUT = 30_000;
const CALL_TIMEOUT = 120_000;
const CACHE = join(HOME, "mcp-tools.json");
/** The server name of Cua Driver: its tools are `mcp__computer__<tool>`. */
export const COMPUTER = "computer";
/** The client's name a server registers it under when signing in (dynamic client registration). */
const CLIENT_NAME = "Spaces";
/** The tools that list and read the servers' resources, offered once a server has any (`resources` capability). */
export const READ_RESOURCE = "read_mcp_resource";
const LIST_RESOURCES = "list_mcp_resources";
const LIST_TEMPLATES = "list_mcp_resource_templates";
/** How many of the servers' notifications the `mcp-notifications` topic keeps, newest last. */
const NOTIFICATIONS_KEPT = 50;
/** Characters of a server's one-line summary in the prompt. */
const SUMMARY = 200;
/**
 * The computer tools `use_computer` loads: Cua Driver's loop (find the window, read it, act in batches, verify) and its
 * guide. The others (single actions, browser pages, menus, clipboard, window frames, recording) are found with
 * `tool_search`.
 */
const COMPUTER_CORE = [
	"list_apps", "list_windows", "launch_app", "get_window_state", "run_steps", "run_script", "verify_state",
	"get_browser_state", "zoom", "get_desktop_state", "get_guide", "check_permissions",
];

type Spec =
	| { kind: "stdio"; command: string; args: readonly string[]; env: Record<string, string>; cwd?: string }
	| { kind: "http"; url: string; headers: () => Record<string, string>; oauth?: OAuth };

/**
 * How an http server signs in with OAuth (pi-mcp's flow): its client settings and where its state is kept. A server
 * gets one when its entry sends no `Authorization` header of its own, as pi's coding agent decides: until someone
 * signs in it sends no token, so a server that needs none works as before, and one that answers 401 needs a sign-in.
 */
type OAuth = { store: McpOAuthServerStore; settings: () => McpOAuthSettings; provider: McpAuthProvider };

/**
 * The OAuth state of a server (client registration, tokens, a pending PKCE verifier), kept as one secret
 * `mcp-oauth-<server>` in secrets.json: never in config.json or a conversation, and removed with the other keys.
 * One brain process refreshes, so the refresh lock is a queue in memory.
 */
export const oauthSecret = (server: string): string => `mcp-oauth-${server.toLowerCase()}`;

function oauthStore(server: string, url: string): McpOAuthServerStore {
	let queue: Promise<unknown> = Promise.resolve();
	return {
		load: () => {
			const raw = getSecret(oauthSecret(server));
			if (raw === undefined) return undefined;
			try {
				const state = JSON.parse(raw) as McpOAuthState;
				// Another address keeps nothing of this one's sign-in.
				return state.serverUrl === url ? state : undefined;
			} catch {
				return undefined;
			}
		},
		save: (state) => setSecret(oauthSecret(server), JSON.stringify(state)),
		withRefreshLock: <T>(fn: () => Promise<T>): Promise<T> => {
			const run = queue.then(fn, fn);
			queue = run.catch(() => undefined);
			return run;
		},
	};
}

function oauthFor(server: string, url: string, config: McpOAuthConfig | undefined): OAuth {
	const store = oauthStore(server, url);
	const settings = (): McpOAuthSettings => ({
		...(config?.clientId === undefined ? {} : { clientId: config.clientId }),
		...(config?.clientSecret === undefined ? {} : { clientSecret: fill(config.clientSecret) }),
		...(config?.callbackPort === undefined ? {} : { callbackPort: config.callbackPort }),
		...(config?.callbackUrl === undefined ? {} : { callbackUrl: config.callbackUrl }),
		...(config?.scope === undefined ? {} : { scope: config.scope }),
		...(config?.clientName === undefined ? {} : { clientName: config.clientName }),
		// No Client ID Metadata Document is published for Spaces, so `auto` registers a client (and `cimd` is refused).
		...(config?.clientRegistration === undefined ? {} : { clientRegistration: config.clientRegistration }),
		...(config?.authServerMetadataUrl === undefined ? {} : { authServerMetadataUrl: new URL(config.authServerMetadataUrl) }),
	});
	const provider = createMcpAuthProvider({ serverUrl: url, store, clientName: CLIENT_NAME, settings, onChallenge: () => undefined });
	return { store, settings, provider };
}

/** One MCP server: a connection opened on first use, opened again after it closed. */
export class McpServer {
	private client: McpClient | undefined;
	private opening: Promise<McpClient> | undefined;
	private transport: McpTransport | undefined;
	/** The headers the open HTTP connection was made with; new ones (a key added later) open it again. */
	private openedWith = "";
	/** Listeners of every notification the server sends, attached again to each connection (`onNotification`). */
	private readonly listeners = new Set<(method: string, params: unknown) => void>();
	/** The server answered that someone has to sign in (a 401 its OAuth could not refresh away). */
	signInNeeded = false;

	readonly name: string;
	private readonly spec: Spec;
	private readonly timeout: number;
	private readonly openGetStream: boolean;

	constructor(name: string, spec: Spec, timeout = CALL_TIMEOUT, openGetStream = true) {
		this.name = name;
		this.spec = spec;
		this.timeout = timeout;
		this.openGetStream = openGetStream;
	}

	/** The server's own instructions, from its `initialize` answer, once it is connected. */
	get instructions(): string | undefined {
		return this.client?.instructions;
	}

	/** Whether the connected server offers resources. */
	get hasResources(): boolean {
		return this.client?.serverCapabilities?.resources !== undefined;
	}

	/** How this server signs in, when it is an http server that may. */
	get oauth(): OAuth | undefined {
		return this.spec.kind === "http" ? this.spec.oauth : undefined;
	}

	get url(): string | undefined {
		return this.spec.kind === "http" ? this.spec.url : undefined;
	}

	/** Hears every notification the server sends (not progress, which goes to its call). Returns how to stop. */
	onNotification(listener: (method: string, params: unknown) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	async connect(): Promise<McpClient> {
		const headers = this.spec.kind === "http" ? JSON.stringify(this.spec.headers()) : "";
		if (this.client !== undefined && this.client.connectionState === "connected" && headers === this.openedWith) return this.client;
		if (this.client !== undefined) await this.close();
		this.opening ??= this.open(headers).finally(() => (this.opening = undefined));
		return this.opening;
	}

	private async open(headers: string): Promise<McpClient> {
		const spec = this.spec;
		const transport =
			spec.kind === "stdio"
				? new StdioTransport({ command: spec.command, args: spec.args, env: spec.env, cwd: spec.cwd, stderr: "pipe" })
				: new StreamableHttpTransport({
						url: spec.url,
						headers: JSON.parse(headers) as Record<string, string>,
						openGetStream: this.openGetStream,
						...(spec.oauth === undefined ? {} : { authProvider: spec.oauth.provider }),
					});
		// No capabilities: sampling (a server spending the person's model) and elicitation (a server asking the person
		// as if it were the agent) stay unadvertised, so a server never sends either (brain/test/mcp.test.ts).
		const client = new McpClient({ ...CLIENT, requestTimeoutMs: this.timeout });
		transport.onMessage((incoming) => {
			if (!isJsonRpcNotification(incoming) || incoming.method === "notifications/progress" || incoming.method === "notifications/cancelled") return;
			for (const listener of this.listeners) {
				try {
					listener(incoming.method, incoming.params);
				} catch (error) {
					console.error(`MCP server ${this.name}, a notification's listener: ${message(error)}`);
				}
			}
		});
		try {
			await client.connect(transport);
		} catch (error) {
			await client.close().catch(() => undefined);
			this.noteSignIn(error);
			const stderr = transport instanceof StdioTransport ? transport.stderr.trim().slice(-500) : "";
			throw new Error(`${this.name} ${this.signInNeeded ? "needs sign-in" : "could not start"}: ${message(error)}${stderr === "" ? "" : `\n${stderr}`}`);
		}
		this.signInNeeded = false;
		client.onClose(() => {
			if (this.client === client) this.client = undefined;
		});
		this.client = client;
		this.transport = transport;
		this.openedWith = headers;
		return client;
	}

	async listTools(): Promise<Tool[]> {
		const client = await withTimeout(this.connect(), CONNECT_TIMEOUT, `${this.name} did not answer in ${CONNECT_TIMEOUT / 1000}s`);
		return client.listTools();
	}

	/** Calls a tool. A session the server forgot is opened again once: the server refused the call, so it did nothing. */
	call(tool: string, args: Record<string, unknown>, signal?: AbortSignal, onProgress?: (progress: { progress: number; total?: number; message?: string }) => void,
		guard?: {authorize:()=>Promise<void>; valid:()=>void}): Promise<CallToolResult> {
		return this.withClient(async client => {
			if (guard) {
				await guard.authorize();
				guard.valid();
				signal?.throwIfAborted();
			}
			return client.callTool(tool, args, { signal, ...(onProgress === undefined ? {} : { onProgress }) });
		});
	}

	/** One page of the server's resources. */
	listResources(cursor?: string, signal?: AbortSignal): Promise<{ resources: Resource[]; nextCursor?: string }> {
		return this.withClient((client) => client.listResourcesPage(cursor, { signal }));
	}

	/** One page of the server's resource templates; none from a server that has no templates method. */
	listResourceTemplates(cursor?: string, signal?: AbortSignal): Promise<{ resourceTemplates: ResourceTemplate[]; nextCursor?: string }> {
		return this.withClient((client) =>
			client.listResourceTemplatesPage(cursor, { signal }).catch((error: unknown) => {
				if (error instanceof McpError && error.code === JSON_RPC_ERROR_CODES.methodNotFound) return { resourceTemplates: [] };
				throw error;
			}),
		);
	}

	readResource(uri: string, signal?: AbortSignal): Promise<ReadResourceResult> {
		return this.withClient((client) => client.readResource(uri, { signal }));
	}

	private async withClient<T>(run: (client: McpClient) => Promise<T>): Promise<T> {
		const client = await withTimeout(this.connect(), CONNECT_TIMEOUT, `${this.name} did not answer in ${CONNECT_TIMEOUT / 1000}s`);
		try {
			return await run(client);
		} catch (error) {
			this.noteSignIn(error);
			if (!(error instanceof McpSessionExpiredError)) throw error;
			await this.close();
			return run(await this.connect());
		}
	}

	/** A refusal that a sign-in would lift: a 401 the server's OAuth could not refresh away. */
	private noteSignIn(error: unknown): void {
		if (this.oauth === undefined) return;
		if (error instanceof McpOAuthAuthorizationRequiredError || error instanceof McpAuthRequiredError) this.signInNeeded = true;
	}

	async close(): Promise<void> {
		const client = this.client;
		this.client = undefined;
		await client?.close().catch(() => undefined);
	}

	/** Ends a stdio server's process at once, for the brain's exit, when there is no time to close it. */
	kill(): void {
		const pid = this.transport instanceof StdioTransport ? this.transport.pid : undefined;
		if (pid === undefined) return;
		try {
			process.kill(-pid, "SIGTERM");
		} catch {
			try {
				process.kill(pid, "SIGTERM");
			} catch {
				// Already gone.
			}
		}
	}
}

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function withTimeout<T>(promise: Promise<T>, ms: number, why: string): Promise<T> {
	let timer: NodeJS.Timeout | undefined;
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error(why)), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** `${NAME}` in a configured value: a stored secret of that name, else a variable of the environment. */
const fill = (value: string) => value.replace(/\$\{(\w+)\}/g, (_, name: string) => getSecret(name) ?? process.env[name] ?? "");
const tilde = (path: string) => (path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);

/**
 * Where Cua Driver's command is: on the PATH, or where its installer puts it. On a Mac that is its app and
 * ~/.local/bin; on Windows `install.ps1` puts `cua-driver.exe` in %LOCALAPPDATA%\Programs\Cua\cua-driver\bin (a
 * junction to the release in ~/.cua-driver/packages/current), and adds that folder to the person's PATH, which a
 * brain started before the install does not have yet.
 */
export function findDriver(): string | undefined {
	const windows = process.platform === "win32";
	const local = process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local");
	const dirs = [
		...(process.env.PATH ?? "").split(delimiter).filter((dir) => dir !== ""),
		...(windows
			? [
					join(local, "Programs", "Cua", "cua-driver", "bin"),
					join(homedir(), ".cua-driver", "packages", "current"),
					// Before 0.2.14 its folders were named after the Rust port.
					join(local, "Programs", "trycua", "cua-driver-rs", "bin"),
				]
			: [
					join(homedir(), ".local", "bin"),
					"/Applications/CuaDriver.app/Contents/MacOS",
					join(homedir(), "Applications", "CuaDriver.app", "Contents", "MacOS"),
				]),
	];
	const name = windows ? "cua-driver.exe" : "cua-driver";
	return dirs.map((dir) => join(dir, name)).find((path) => existsSync(path));
}

const computerOn = () => readConfig().computerUse !== false;

/**
 * The servers config.json names: each with its server, or `off` when the person turned it off, or what was wrong
 * with its entry. `key` is the entry as written, so a reload keeps the servers whose entry did not change.
 */
type Entry = { name: string; key: string; description?: string; server?: McpServer; problem?: string; off?: true };

function configured(): Entry[] {
	return Object.entries(readConfig().mcpServers ?? {}).flatMap(([name, entry]): Entry[] => {
		const key = JSON.stringify(entry);
		const checked = validateMcpServerConfig(name, entry);
		if (checked.kind === "invalid") return [{ name, key, problem: checked.error }];
		const config = checked.config;
		const description = typeof config.description === "string" ? config.description : undefined;
		if (config.enabled === false) return [{ name, key, description, off: true }];
		if (name === COMPUTER) return [{ name, key, problem: `"${COMPUTER}" is the name of Cua Driver; give this server another` }];
		const timeout = typeof config.timeout === "number" ? config.timeout * 1000 : CALL_TIMEOUT;
		if (checked.kind === "stdio") {
			const stdio = checked.config;
			const env = Object.fromEntries(Object.entries(stdio.env ?? {}).map(([key, value]) => [key, fill(value)]));
			const cwd = stdio.cwd === undefined ? undefined : tilde(stdio.cwd);
			if (cwd !== undefined && !isAbsolute(cwd)) return [{ name, key, problem: "its cwd must be an absolute path or start with ~/" }];
			const spec: Spec = { kind: "stdio", command: tilde(stdio.command), args: (stdio.args ?? []).map(fill), env, cwd };
			return [{ name, key, description, server: new McpServer(name, spec, timeout) }];
		}
		const http = checked.config;
		const headers = () => Object.fromEntries(Object.entries(http.headers ?? {}).map(([name, value]) => [name, fill(value)]));
		// A server whose entry brings its own Authorization header (a token in a secret) signs in that way; any other
		// may sign in with OAuth. Until it does it sends no token, as before.
		const own = Object.keys(http.headers ?? {}).some((header) => header.toLowerCase() === "authorization");
		const oauth = own ? undefined : oauthFor(name, http.url, http.oauth);
		return [{ name, key, description, server: new McpServer(name, { kind: "http", url: http.url, headers, ...(oauth === undefined ? {} : { oauth }) }, timeout) }];
	});
}

type Cached = Record<string, { tools: Tool[]; instructions?: string; resources?: boolean }>;

function readCache(): Cached {
	try {
		return existsSync(CACHE) ? (JSON.parse(readFileSync(CACHE, "utf8")) as Cached) : {};
	} catch {
		return {};
	}
}

/** A configured server as Settings shows it. */
export type ServerState = {
	name: string;
	description: string | null;
	enabled: boolean;
	/** The tools it lists, once it listed them. */
	tools: number | null;
	problem: string | null;
	/**
	 * Its OAuth sign-in, for an http server that may sign in: "needed" when it refused for want of one, "signed-in"
	 * when tokens are kept, "none" when it never asked; null for a server that signs in otherwise or not at all.
	 */
	signIn: "needed" | "signed-in" | "none" | null;
	/** The page of a sign-in under way, while it waits for the browser. */
	signingIn: string | null;
};

export type Mcp = {
	/** Reads config.json again: starts what was added or changed, stops what was removed or turned off. */
	reload: () => void;
	servers: () => ServerState[];
	/** Why Cua Driver did not start, the last time it was asked to. */
	computerProblem: () => string | null;
	prepareComputer: () => Promise<void>;
	bindings: () => Map<string,object>;
	closeAll: () => void;
};

/**
 * The agent's side of every server: its tools, `use_computer` and `tool_search`, installed into `registry`.
 * `changed` is called when what Settings shows of them changed.
 */
export function startMcp(registry: Registry, changed: () => void): Mcp {
	const servers = new Map<string, McpServer>();
	type Binding = { server:McpServer; raw:string };
	let bindings = new Map<string,Binding>();
	/** The entry each running server was made from. */
	const keys = new Map<string, string>();
	/** Why a server could not start or list its tools. */
	const problems = new Map<string, string>();
	let entries: Entry[] = [];
	const cache = readCache();

	/** The servers' notifications, newest last, for an addition to follow (`brain.follow("mcp-notifications")`). */
	const heard: Json[] = [];
	let heardCount = 0;
	seed("mcp-notifications", { n: 0, recent: [] });
	/** A sign-in under way per server: its page, and how to end it. */
	const signing = new Map<string, { url: string | null; stop: AbortController; paste?: (url: string) => void }>();

	/** Lists a server's tools, keeps them, and installs them. */
	async function refresh(server: McpServer): Promise<Tool[]> {
		const tools = await server.listTools();
		cache[server.name] = {
			tools,
			...(server.instructions === undefined ? {} : { instructions: server.instructions }),
			...(server.hasResources ? { resources: true } : {}),
		};
		writeFileSync(CACHE, `${JSON.stringify(cache)}\n`);
		problems.delete(server.name);
		install();
		return tools;
	}

	/**
	 * A server joins: what it says unasked is passed on. `notifications/tools/list_changed` lists its tools again, so new
	 * ones are there without a restart; every notification goes to the `mcp-notifications` topic.
	 */
	function adopt(server: McpServer): void {
		server.onNotification((method, params) => {
			if (method === "notifications/tools/list_changed" && servers.get(server.name) === server) {
				refresh(server).then(changed, (error: unknown) => console.error(`MCP server ${server.name}, listing its tools again: ${message(error)}`));
			}
			const json = JSON.stringify(params ?? null);
			heard.push({ server: server.name, method, at: Date.now(), ...(json.length <= 4_000 ? { params: JSON.parse(json) as Json } : { size: json.length }) });
			if (heard.length > NOTIFICATIONS_KEPT) heard.splice(0, heard.length - NOTIFICATIONS_KEPT);
			publish("mcp-notifications", { n: ++heardCount, recent: [...heard] });
		});
	}

	function wrap(server: McpServer, tool: Tool, taken: Set<string>, previous:Map<string,Binding>): ToolRegistration {
		const name = createMcpToolName(server.name, tool.name, (candidate) => taken.has(candidate));
		taken.add(name);
		// A normalized name can move to another raw tool after tools/list_changed.
		const last = previous.get(name);
		const binding = last?.server === server && last.raw === tool.name ? last : {server,raw:tool.name};
		bindings.set(name,binding);
		return {
			name,
			description: `${tool.description ?? tool.title ?? tool.name} (${server.name === COMPUTER ? "Cua Driver" : `MCP server ${server.name}`})`,
			parameters: normalizeMcpInputSchema(tool.inputSchema),
			// What a script gets: the whole result, with the tool's own output schema as `structuredContent`.
			structuredOutputSchema: resultSchema(tool),
			deferred: true,
			// A call that only reads may run again after a restart; anything else may have acted, so it is not repeated.
			replay: tool.annotations?.readOnlyHint === true ? "safe" : "unsafe",
			execute: async (args, api, context) => {
				try {
					// The server's progress shows in the call's step while it runs.
					const progress = (update: { progress: number; total?: number; message?: string }) =>
						api.output(`${update.message ?? `Progress ${update.progress}${update.total === undefined ? "" : `/${update.total}`}`}\n`);
					const guard = borrowedMcp(api.callId,name,args,binding,context.abortSignal);
					const result = await server.call(tool.name, (args ?? {}) as Record<string, unknown>, guard?.signal ?? context.abortSignal, progress,
						guard && {authorize:guard.authorize, valid:() => {
							guard.valid();
							if (servers.get(server.name) !== server || bindings.get(name) !== binding) throw Error('Tool provider changed');
						}});
					const { content } = await limitMcpContent(await forModel(server.name, result, readable()), save);
					const { _meta: _dropped, ...forScripts } = result;
					return { output: content, structuredOutput: forScripts as unknown as Json, ...(result.isError === true ? { isError: true } : {}) };
				} catch (error) {
					return { output: [{ type: "text" as const, text: message(error) }], isError: true };
				}
			},
		};
	}

	/** The servers whose resources can be read, as far as known: connected ones that offer them, or did last time. */
	const withResources = () => [...servers.values()].filter((server) => server.hasResources || cache[server.name]?.resources === true);
	const readable = () => (withResources().length > 0 ? READ_RESOURCE : undefined);

	function named(server: unknown): McpServer {
		const found = typeof server === "string" ? servers.get(server) : undefined;
		if (found === undefined) throw new Error(`There is no MCP server ${JSON.stringify(server)}; the servers are ${[...servers.keys()].join(", ") || "none"}.`);
		return found;
	}

	/** Every server's resources, or one server's page from `cursor`, with what could not be listed. */
	async function listing<T>(kind: "resources" | "resourceTemplates", server: string | undefined, cursor: string | undefined, signal?: AbortSignal): Promise<Json> {
		const page = (one: McpServer, at?: string) =>
			kind === "resources"
				? one.listResources(at, signal).then((got) => ({ items: got.resources as unknown[], next: got.nextCursor }))
				: one.listResourceTemplates(at, signal).then((got) => ({ items: got.resourceTemplates as unknown[], next: got.nextCursor }));
		if (server !== undefined) {
			const got = await page(named(server), cursor);
			return { server, [kind]: got.items.map((item) => ({ server, ...(item as object) })) as Json, ...(got.next === undefined ? {} : { nextCursor: got.next }) } as Json;
		}
		const items: unknown[] = [];
		const failed: Json[] = [];
		for (const one of withResources()) {
			try {
				let at: string | undefined;
				do {
					const got = await page(one, at);
					items.push(...got.items.map((item) => ({ server: one.name, ...(item as object) })));
					at = got.next;
				} while (at !== undefined);
			} catch (error) {
				failed.push({ server: one.name, error: message(error) });
			}
		}
		return { [kind]: items as Json, ...(failed.length === 0 ? {} : { failed }) } as Json;
	}

	async function reading(server: string, uri: string, signal?: AbortSignal): Promise<{ result: ReadResourceResult; content: LlmContent[] }> {
		const one = named(server);
		const result = await one.readResource(uri, signal);
		const blocks = result.contents.flatMap((contents) => [
			...(result.contents.length > 1 ? [{ type: "text" as const, text: `${contents.uri}:` }] : []),
			{ type: "resource" as const, resource: contents },
		]);
		const converted = await toMcpModelContent(one.name, { content: blocks }, { saveOutput: save });
		const { content } = await limitMcpContent(converted.length > 0 ? converted : [{ type: "text", text: `Resource ${uri} is empty.` }], save);
		return { result, content };
	}

	const anyObject = { type: "object", additionalProperties: true };
	const resourceTools: ToolRegistration[] = [
		defineTool({
			name: LIST_RESOURCES,
			description:
				"List the resources the person's MCP servers offer (files, documents, records), by server and address. Leave out `server` for every server's.",
			parameters: obj({
				server: opt(str({ description: "One server's name, as configured" })),
				cursor: opt(str({ description: "The nextCursor of the page before, with server" })),
			}),
			structuredOutputSchema: anyObject,
			replay: "safe",
			execute: async (args, _api, context) => {
				const value = await listing("resources", args.server ?? undefined, args.cursor ?? undefined, context.abortSignal);
				return { output: [{ type: "text" as const, text: JSON.stringify(value) }], structuredOutput: value };
			},
		}),
		defineTool({
			name: LIST_TEMPLATES,
			description: "List the resource templates of the person's MCP servers: addresses with parameters (RFC 6570) a resource is read at.",
			parameters: obj({
				server: opt(str({ description: "One server's name, as configured" })),
				cursor: opt(str({ description: "The nextCursor of the page before, with server" })),
			}),
			structuredOutputSchema: anyObject,
			replay: "safe",
			execute: async (args, _api, context) => {
				const value = await listing("resourceTemplates", args.server ?? undefined, args.cursor ?? undefined, context.abortSignal);
				return { output: [{ type: "text" as const, text: JSON.stringify(value) }], structuredOutput: value };
			},
		}),
		defineTool({
			name: READ_RESOURCE,
			description: "Read one resource of an MCP server, by the server's name and the resource's address (from list_mcp_resources or a resource link in a result).",
			parameters: obj({ server: str({ description: "The server's name, as configured" }), uri: str({ description: "The resource's address" }) }),
			structuredOutputSchema: anyObject,
			replay: "safe",
			execute: async (args, _api, context) => {
				const { result, content } = await reading(args.server, args.uri, context.abortSignal);
				return { output: content, structuredOutput: { server: args.server, uri: args.uri, contents: result.contents.map(({ _meta: _dropped, ...rest }) => rest) } as unknown as Json };
			},
		}),
	];

	const useComputer = defineTool({
		name: "use_computer",
		description:
			`Use the person's other apps on this ${process.platform === "win32" ? "computer" : "Mac"}: see their windows, click, type, scroll, choose menus, and read ` +
			"and fill pages in their browser, through Cua Driver, in the background with a cursor of its own, without " +
			"taking their mouse or keyboard. Call it before working in an app outside Spaces (Calculator, Mail, " +
			"Finder, Safari, a design tool), or for anything the person could do with the mouse that has no command, " +
			"file or web_fetch route. It loads the computer tools and says how to use them. Never use it on Spaces " +
			"itself: you change the app by publishing.",
		parameters: obj({}),
		replay: "safe",
		execute: async () => {
			if (!computerOn()) return { output: [{ type: "text" as const, text: "The person turned computer use off (`computerUse: false` in config.json)." }], isError: true };
			let server = servers.get(COMPUTER);
			if (server === undefined) {
				const found = findDriver();
				if (found === undefined) return { output: [{ type: "text" as const, text: process.platform === "win32" ? NOT_INSTALLED_WINDOWS : NOT_INSTALLED_MAC }] };
				server = new McpServer(COMPUTER, { kind: "stdio", command: found, args: ["mcp"], env: {} });
				servers.set(COMPUTER, server);
				keys.set(COMPUTER, found);
				adopt(server);
			}
			let tools: Tool[];
			try {
				tools = await refresh(server);
				changed();
			} catch (error) {
				problems.set(COMPUTER, message(error));
				changed();
				return { output: [{ type: "text" as const, text: `Cua Driver did not start: ${message(error)}\nRun \`cua-driver doctor\` and read its whole report.` }], isError: true };
			}
			const names = new Set(tools.map((tool) => tool.name));
			const load = COMPUTER_CORE.filter((name) => names.has(name)).map((name) => createMcpToolName(COMPUTER, name));
			const permissions = process.platform === "win32" ? "Windows asks for no permission: Cua Driver can see and use the person's windows." : await grants(server);
			const said = [
				`The computer tools are loaded: ${load.join(", ")}. More of Cua Driver's tools (single clicks and keys, browser pages, menus, the clipboard, window frames, drag and drop, recording) are found with tool_search.`,
				permissions,
				`Cua Driver's own instructions follow. Its tool names there are without the \`mcp__computer__\` prefix.\n\n${server.instructions ?? ""}`,
			];
			return { output: [{ type: "text" as const, text: said.join("\n\n") }], control: { addTools: load } };
		},
	});

	/** The extensions of the servers' tools installed now, one per server, by name. */
	let installed = new Set<string>();

	/**
	 * The tools: one extension per server, `mcp-<server>`, whose code mode namespace (`mcp__<server>`) carries the
	 * server's summary and instructions, so a script's `describeNamespace` and `searchTools` group them; and the `mcp`
	 * extension with use_computer, tool_search, the resource tools and the prompt section.
	 */
	function install(): void {
		const previous = bindings;
		bindings = new Map();
		const taken = new Set<string>();
		const next = new Set<string>();
		let count = 0;
		for (const server of servers.values()) {
			const tools = (cache[server.name]?.tools ?? []).map((tool) => wrap(server, tool, taken, previous));
			if (tools.length === 0) continue;
			count += tools.length;
			const name = `mcp-${server.name}`;
			next.add(name);
			const instructions = server.instructions ?? cache[server.name]?.instructions;
			const description = server.name === COMPUTER ? "Cua Driver: the person's other apps, in the background" : summaryOf(server.name);
			registry.install(
				defineExtension({
					name,
					namespace: { name: mcpNamespace(server.name), description: description || `MCP server ${server.name}`, ...(instructions ? { instructions } : {}) },
					tools,
				}),
			);
		}
		for (const name of installed) if (!next.has(name)) registry.uninstall({ name });
		installed = next;
		registry.install(
			defineExtension({
				name: "mcp",
				tools: [
					...(computerOn() ? [useComputer] : []),
					...(withResources().length > 0 ? resourceTools : []),
					...(count === 0 ? [] : [createToolSearchTool()]),
				],
				sections: [section("mcp_servers", () => serversReport())],
			}),
		);
	}

	/** A server's line: its configured description, else the first line of its own instructions. */
	function summaryOf(name: string): string {
		const entry = entries.find((one) => one.name === name);
		const line = mcpServerSummary(entry?.description, servers.get(name)?.instructions ?? cache[name]?.instructions);
		return line.length > SUMMARY ? `${line.slice(0, SUMMARY - 1)}…` : line;
	}

	/** Where a server's sign-in stands, for Settings and the prompt. */
	function signInOf(name: string): ServerState["signIn"] {
		const server = servers.get(name);
		const oauth = server?.oauth;
		if (server === undefined || oauth === undefined) return null;
		if (server.signInNeeded) return "needed";
		const state = oauth.store.load() as McpOAuthState | undefined;
		return state?.tokens?.access_token === undefined ? "none" : "signed-in";
	}

	/**
	 * Signs a server in with OAuth (pi-mcp's flow): a loopback page on this computer waits for the browser, or for the
	 * address it ended on, pasted with `pasted` (a browser on another device cannot reach this computer's loopback).
	 * Resolves with the page to open, or `{ signedIn: true }` when stored tokens could be refreshed instead.
	 */
	async function signIn(name: string, opened: (url: string) => void): Promise<Json> {
		const server = named(name);
		const oauth = server.oauth;
		const url = server.url;
		if (oauth === undefined || url === undefined)
			throw new Error(`${name} does not sign in with OAuth: only an http server without an Authorization header of its own does.`);
		signing.get(name)?.stop.abort();
		const stop = new AbortController();
		const one: { url: string | null; stop: AbortController; paste?: (url: string) => void } = { url: null, stop };
		signing.set(name, one);
		const settings = oauth.settings();
		const { callback, redirectUrl } = await listenForLoopbackSignIn({ serverUrl: url, store: oauth.store, settings, renderPage: page });
		const options = { serverUrl: url, store: oauth.store, settings, redirectUrl, clientName: CLIENT_NAME, signal: stop.signal };
		const done = async () => {
			server.signInNeeded = false;
			problems.delete(name);
			await server.close();
			start(server);
		};
		let authorization: Awaited<ReturnType<typeof startMcpSignIn>>;
		try {
			authorization = await startMcpSignIn(options);
		} catch (error) {
			await callback.close();
			if (signing.get(name) === one) signing.delete(name);
			throw error;
		}
		if (authorization.kind === "authorized") {
			await callback.close();
			if (signing.get(name) === one) signing.delete(name);
			await done();
			return { signedIn: true };
		}
		const redirect = authorization;
		one.url = redirect.authorizationUrl;
		changed();
		opened(redirect.authorizationUrl);
		void waitForLoopbackSignIn({
			callback,
			authorization: redirect,
			promptForRedirectUrl: (signal) =>
				new Promise<string | undefined>((resolve) => {
					one.paste = resolve;
					signal.addEventListener("abort", () => resolve(undefined), { once: true });
				}),
			signal: stop.signal,
		})
			.then((response) => completeMcpSignIn({ ...options, authorization: redirect, response }))
			.then(done, (error: unknown) => {
				if (!stop.signal.aborted) problems.set(name, `sign-in failed: ${message(error)}`);
			})
			.finally(async () => {
				await callback.close();
				if (signing.get(name) === one) signing.delete(name);
				changed();
			});
		return { url: redirect.authorizationUrl };
	}

	function serversReport(): string | undefined {
		const lines = entries
			.filter((entry) => entry.off !== true)
			.map((entry) => {
				const problem = entry.problem ?? problems.get(entry.name);
				const count = cache[entry.name]?.tools.length;
				const state =
					signInOf(entry.name) === "needed"
						? "needs sign-in: the person signs in from Settings › Agent"
						: problem !== undefined
							? `not working: ${problem}`
							: count === undefined
								? "starting"
								: `${count} tools${cache[entry.name]?.resources === true ? ", resources" : ""}`;
				const summary = summaryOf(entry.name);
				return `- ${entry.name}${summary === "" ? "" : `: ${summary}`} (${state})`;
			});
		const resources = withResources().length > 0 ? ` Resources are listed with ${LIST_RESOURCES} and read with ${READ_RESOURCE}.` : "";
		return lines.length === 0
			? undefined
			: `The person's MCP servers, from config.json's \`mcpServers\`. Their tools are \`mcp__<server>__<tool>\`, found and loaded with tool_search.${resources}\n${lines.join("\n")}`;
	}

	function start(server: McpServer): void {
		refresh(server).then(changed, (error: unknown) => {
			problems.set(server.name, message(error));
			console.error(`MCP server ${server.name}: ${message(error)}`);
			changed();
		});
	}

	function reload(): void {
		const wanted = new Map<string, { key: string; server: McpServer }>();
		const driver = computerOn() ? findDriver() : undefined;
		if (driver !== undefined) wanted.set(COMPUTER, { key: driver, server: new McpServer(COMPUTER, { kind: "stdio", command: driver, args: ["mcp"], env: {} }) });
		entries = configured();
		for (const entry of entries) if (entry.server !== undefined) wanted.set(entry.name, { key: entry.key, server: entry.server });
		for (const [name, server] of servers) {
			const next = wanted.get(name);
			if (next !== undefined && next.key === keys.get(name)) continue;
			void server.close();
			servers.delete(name);
			keys.delete(name);
			problems.delete(name);
			// Another command or address may offer other tools.
			if (name !== COMPUTER) delete cache[name];
		}
		for (const [name, next] of wanted) {
			if (servers.has(name)) continue;
			servers.set(name, next.server);
			keys.set(name, next.key);
			adopt(next.server);
		}
		install();
		// A configured server whose tools are not known yet starts now, so they are there to be found.
		for (const server of servers.values()) if (server.name !== COMPUTER && cache[server.name] === undefined && !problems.has(server.name)) start(server);
		changed();
	}

	handle(
		"mcp.resources",
		(params) => listing("resources", typeof params.server === "string" ? params.server : undefined, typeof params.cursor === "string" ? params.cursor : undefined),
		"The MCP servers' resources: { server?, cursor? } gives { resources: [{ server, uri, name, title?, mimeType? }], nextCursor?, failed? }.",
	);
	handle(
		"mcp.templates",
		(params) => listing("resourceTemplates", typeof params.server === "string" ? params.server : undefined, typeof params.cursor === "string" ? params.cursor : undefined),
		"The MCP servers' resource templates: { server?, cursor? } gives { resourceTemplates: [{ server, uriTemplate, name }], nextCursor? }.",
	);
	handle(
		"mcp.read",
		async (params) => {
			if (typeof params.uri !== "string") throw new Error("mcp.read needs { server, uri }");
			const { result } = await reading(String(params.server), params.uri);
			return { contents: result.contents.map(({ _meta: _dropped, ...rest }) => rest) } as unknown as Json;
		},
		"Reads a resource of an MCP server: { server, uri } gives { contents: [{ uri, mimeType?, text | blob }] } (blob in base64).",
	);
	handle(
		"mcp.signIn",
		(params) =>
			signIn(String(params.server), (url) => {
				// The page opens on the device that pressed: here only for this computer's own window, asked to.
				if (params.open === true && device() === null && /^https?:\/\//i.test(url)) openWith(url);
			}),
		"Signs an http MCP server in with OAuth: { server, open? } gives { url } (the page to open; open: true opens it on this computer when its own window asked) or { signedIn: true }. The server's row in settings.servers says signIn and signingIn.",
	);
	handle(
		"mcp.finishSignIn",
		(params) => {
			const one = signing.get(String(params.server));
			if (one?.paste === undefined) throw new Error(`No sign-in of ${String(params.server)} is waiting.`);
			one.paste(String(params.url ?? ""));
			return null;
		},
		"Finishes a sign-in with the address the browser ended on, for a browser that could not reach this computer: { server, url }.",
	);
	handle(
		"mcp.signOut",
		async (params) => {
			const name = String(params.server);
			signing.get(name)?.stop.abort();
			removeSecret(oauthSecret(name));
			await servers.get(name)?.close();
			changed();
			return null;
		},
		"Forgets an MCP server's OAuth sign-in (its tokens and client): { server }.",
	);

	reload();
	return {
		reload,
		servers: () =>
			entries.map((entry) => ({
				name: entry.name,
				description: entry.description ?? null,
				enabled: entry.off !== true,
				tools: entry.off === true ? null : (cache[entry.name]?.tools.length ?? null),
				problem: entry.problem ?? problems.get(entry.name) ?? null,
				signIn: entry.off === true ? null : signInOf(entry.name),
				signingIn: signing.get(entry.name)?.url ?? null,
			})),
		computerProblem: () => problems.get(COMPUTER) ?? null,
		bindings: () => new Map(bindings),
		prepareComputer: async () => {
			const server = servers.get(COMPUTER);
			if (!computerOn() || !server) throw Error('Computer use is unavailable');
			await refresh(server);
			if (server !== servers.get(COMPUTER) || !computerOn()) throw Error('Computer access changed');
		},
		closeAll: () => servers.forEach((server) => server.kill()),
	};
}

type ComputerStatus = Awaited<ReturnType<typeof computerStatus>>;
let known: ComputerStatus | undefined;
let asking: Promise<void> | undefined;

/**
 * What Settings shows of Cua Driver, without waiting for it: what was last found (before the first answer, only
 * whether it is installed), while its command is asked again; `changed` is called when the answer differs. Asking
 * takes half a second, and the settings are read at every start and every change of them.
 */
export function computerKnown(changed: () => void): ComputerStatus {
	void askComputer(changed);
	return known ?? { installed: findDriver() !== undefined, version: null, accessibility: null, screenRecording: null };
}

/** Asks Cua Driver's command now, unless it was just asked; resolves once `computerKnown` has the answer. */
export function askComputer(changed: () => void): Promise<void> {
	asking ??= computerStatus()
		.then((found) => {
			const differs = JSON.stringify(found) !== JSON.stringify(known);
			known = found;
			// Kept for a moment: `changed` reads the settings again, which asks again, and that answer is the same.
			setTimeout(() => (asking = undefined), 2_000).unref();
			if (differs) changed();
		})
		.catch(() => void (asking = undefined));
	return asking;
}

/** What Settings shows of Cua Driver, from its command alone: it never starts the driver's daemon. */
export async function computerStatus(): Promise<{ installed: boolean; version: string | null; accessibility: boolean | null; screenRecording: boolean | null }> {
	const driver = findDriver();
	if (driver === undefined) return { installed: false, version: null, accessibility: null, screenRecording: null };
	const run = (args: string[]) => promisify(execFile)(driver, args, { timeout: 5_000, windowsHide: true }).then(({ stdout }) => stdout, () => "");
	// Windows asks for no permission: a program of the person's session may see and use its windows.
	if (process.platform === "win32") {
		const version = await run(["--version"]);
		return { installed: true, version: version.trim().replace(/^cua-driver\s*/, "") || null, accessibility: true, screenRecording: true };
	}
	const [version, permissions] = await Promise.all([run(["--version"]), run(["permissions", "status", "--json"])]);
	let state: { accessibility?: unknown; screen_recording?: unknown } = {};
	try {
		state = JSON.parse(permissions) as typeof state;
	} catch {
		// An older driver, or one that could not answer: the grants are not known.
	}
	return {
		installed: true,
		version: version.trim().replace(/^cua-driver\s*/, "") || null,
		// Without its daemon running the driver cannot read its own grants, and says neither.
		accessibility: typeof state.accessibility === "boolean" ? state.accessibility : null,
		screenRecording: typeof state.screen_recording === "boolean" ? state.screen_recording : null,
	};
}

/** Opens Cua Driver's own window that walks the person through its two macOS permissions. */
export function grantComputer(done: () => void): void {
	const driver = findDriver();
	if (driver === undefined) throw new Error("Cua Driver is not installed");
	execFile(driver, ["permissions", "grant"], { timeout: 10 * 60_000 }, () => done());
}

/** Structured results up to this size are shown after the text; larger ones are saved for the agent to read. */
const STRUCTURED_INLINE = 6_000;
const OUTPUT = join(HOME, "mcp-output");
const DAY = 24 * 60 * 60 * 1000;

/**
 * A result as the model gets it: its text and images, then its structured result. A server's text is often a summary
 * and the structured result the data (Cua Driver's clipboard text, an action's `effect` and `escalation`), so both are
 * given; long strings the text already holds (a window's tree) are left out of the structured part.
 */
async function forModel(server: string, result: CallToolResult, readResourceTool?: string): Promise<LlmContent[]> {
	// Binary resources are saved for the agent to read, and a resource link names the tool that reads it.
	const content = await toMcpModelContent(server, result, { saveOutput: save, ...(readResourceTool === undefined ? {} : { readResourceTool }) });
	const structured = result.structuredContent;
	if (structured === undefined || structured === null || result.content.length === 0) return content;
	const said = content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
	const rest = Object.fromEntries(
		Object.entries(structured).filter(([, value]) => !(typeof value === "string" && value.length > 200 && said.includes(value))),
	);
	const json = JSON.stringify(rest);
	if (json === "{}") return content;
	const text =
		json.length <= STRUCTURED_INLINE
			? `Structured result: ${json}`
			: `Its structured result (${Math.round(json.length / 1000)} KB) is in ${await save(json, ".json")}; read it when the text above is not enough.`;
	return [...content, { type: "text", text }];
}

/**
 * What a script gets from an MCP tool: the whole result, with the tool's output schema as its `structuredContent`. A
 * schema that does not compile (an outside `$ref`) makes it any JSON, so the tool still works.
 */
function resultSchema(tool: Tool): object {
	const own = tool.outputSchema as Record<string, unknown> | undefined;
	const schema = createMcpResultSchema(own);
	if (own === undefined) return schema;
	try {
		compile(schema as never, { formats, unresolvedRefs: "reject" });
		return schema;
	} catch {
		return createMcpResultSchema(undefined);
	}
}

/** The page the browser shows after a sign-in's redirect. */
function page(outcome: { ok: true } | { ok: false; message: string; details?: string }): string {
	return outcome.ok ? oauthSuccessHtml("Signed in to the MCP server. You can close this page and go back to Spaces.") : oauthErrorHtml(outcome.message, outcome.details);
}

/** Keeps output the model cannot be given whole, for it to read, for a day. */
async function save(data: string | Uint8Array, extension: string): Promise<string> {
	mkdirSync(OUTPUT, { recursive: true });
	for (const name of readdirSync(OUTPUT)) {
		const old = join(OUTPUT, name);
		if (Date.now() - statSync(old).mtimeMs > DAY) rmSync(old, { force: true });
	}
	const path = join(OUTPUT, `${Date.now()}-${randomUUID().slice(0, 8)}${extension}`);
	writeFileSync(path, data);
	return path;
}

/** What Cua Driver may do on this Mac, from the driver itself: macOS gives the permissions to its app. */
async function grants(server: McpServer): Promise<string> {
	try {
		const result = await server.call("check_permissions", { prompt: false });
		const state = result.structuredContent as { accessibility?: boolean; screen_recording?: boolean } | undefined;
		if (state?.accessibility === true && state.screen_recording === true) return "Cua Driver has the Accessibility and Screen Recording permissions it needs.";
		const missing = [state?.accessibility === true ? undefined : "Accessibility", state?.screen_recording === true ? undefined : "Screen Recording"].filter((name) => name !== undefined);
		return (
			`Cua Driver is missing macOS's ${missing.join(" and ")} permission${missing.length === 1 ? "" : "s"}, so it cannot ${missing.length === 2 ? "see or use" : missing[0] === "Accessibility" ? "use" : "see"} the person's apps yet. ` +
			"Tell the person, then run `cua-driver permissions grant` with bash: a small Cua Driver window walks them through switching on both in System Settings (macOS may offer to quit and reopen Cua Driver; they accept). " +
			"Never switch them on or click macOS's prompts yourself. Then call use_computer again."
		);
	} catch (error) {
		return `Cua Driver's permissions could not be read: ${message(error)}`;
	}
}

const NOT_INSTALLED_WINDOWS =
	"Cua Driver is not installed. It is what lets you use the person's other apps: free and open source (MIT, " +
	"github.com/trycua/cua), from Cua. Ask the person with ask_question whether to install it, saying what it is. " +
	"If they agree, run in PowerShell `irm https://cua.ai/driver/install.ps1 | iex` (from bash: `powershell.exe " +
	"-NoProfile -ExecutionPolicy Bypass -Command \"irm https://cua.ai/driver/install.ps1 | iex\"`): it needs no " +
	"administrator, puts `cua-driver.exe` in %LOCALAPPDATA%\\Programs\\Cua\\cua-driver\\bin, and registers a task " +
	"that starts its daemon at logon. Its installer also connects it to the person's other agents it finds (Claude " +
	"Code, Codex, Cursor), and Cua Driver sends anonymous usage counts unless `cua-driver telemetry disable` turns " +
	"that off; tell them both. Windows needs no permission for it. Then call use_computer again.";

const NOT_INSTALLED_MAC =
	"Cua Driver is not installed. It is what lets you use the person's other apps: free and open source (MIT, " +
	"github.com/trycua/cua), from Cua. Ask the person with ask_question whether to install it, saying what it is. " +
	"If they agree, run with bash `/bin/bash -c \"$(curl -fsSL https://cua.ai/driver/install.sh)\"`: it needs no " +
	"administrator password and installs CuaDriver.app in /Applications and the `cua-driver` command in ~/.local/bin. " +
	"Its installer also connects it to the person's other agents it finds (Claude Code, Codex, Cursor), and Cua Driver " +
	"sends anonymous usage counts unless `cua-driver telemetry disable` turns that off; tell them both. Then run " +
	"`cua-driver permissions grant`: a small Cua Driver window walks them through switching on Accessibility and " +
	"Screen Recording in System Settings. Never switch them on yourself. Then call use_computer again.";
