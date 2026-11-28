// Code mode: the agent may write one JavaScript script that calls its other tools (`await tools.read({ path })`,
// `tools.data_get`, `tools.web_fetch`, the MCP servers' tools), instead of one model step per call. Only what the script
// prints or returns reaches the model, so a script can read twenty files at once, or filter a long result, for the
// price of one step. It is pi-durable's `codemode` tool: the script runs in a QuickJS VM in a worker thread, with no
// file system, network or timers of its own, only the tools; each call it makes is a nested tool call, checked and
// limited like one the model made, and a script cut off by a restart resumes from its journal.
//
// On unless config.json has `codeMode: false` (Settings › Agent). The other tools stay offered to the model as they
// are: code mode is one more way to call them.
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import { CODEMODE_OPTIONS_PREFIX } from "@earendil-works/pi-codemode/source";
import { createCodemodeExtension } from "@earendil-works/pi-durable/codemode";
import type { Extension, Registry, ToolRegistration } from "@earendil-works/pi-durable";
import { readConfig } from "./home.ts";

export const codeModeOn = (): boolean => readConfig().codeMode !== false;

/** The memory one script's VM may use, unless config.json's `codeModeLimits.memory` (MB) says otherwise. */
const MEMORY = 256 * 1024 * 1024;

/**
 * What config.json's `codeModeLimits` asks: `inlineBudget`, the tokens of tool declarations the `codemode` section may
 * list (pi's default, 3000); `timeout`, the seconds a script may run when it names no `timeout_ms` of its own (none by
 * default); `memory`, the megabytes of one script's VM (256). A value that is not a positive number is left out.
 */
export function codeModeLimits(): { inlineBudget?: number; timeoutMs?: number; memoryBytes: number } {
	const raw = readConfig().codeModeLimits ?? {};
	const positive = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);
	const inlineBudget = positive(raw.inlineBudget);
	const timeout = positive(raw.timeout);
	const memory = positive(raw.memory);
	return {
		...(inlineBudget === undefined ? {} : { inlineBudget: Math.round(inlineBudget) }),
		...(timeout === undefined ? {} : { timeoutMs: Math.min(Math.round(timeout * 1000), 2_147_483_647) }),
		memoryBytes: memory === undefined ? MEMORY : Math.round(memory * 1024 * 1024),
	};
}

/**
 * A script's source with the configured deadline, when it names none: the deadline lives in the script's own options
 * line, the only one pi-durable reads (`timeout_ms`), so it is added there.
 */
export function withDeadline(code: string, timeoutMs: number | undefined): string {
	if (timeoutMs === undefined) return code;
	const newline = code.indexOf("\n");
	const first = (newline < 0 ? code : code.slice(0, newline)).trim();
	if (!first.startsWith(CODEMODE_OPTIONS_PREFIX)) return `${CODEMODE_OPTIONS_PREFIX} ${JSON.stringify({ timeout_ms: timeoutMs })}\n${code}`;
	let options: unknown;
	try {
		options = JSON.parse(first.slice(CODEMODE_OPTIONS_PREFIX.length));
	} catch {
		return code; // pi-codemode says what is wrong with it.
	}
	if (typeof options !== "object" || options === null || Array.isArray(options) || "timeout_ms" in options) return code;
	const line = `${CODEMODE_OPTIONS_PREFIX} ${JSON.stringify({ ...options, timeout_ms: timeoutMs })}`;
	return newline < 0 ? line : `${line}${code.slice(newline)}`;
}

/** The `codemode` tool, its scripts given `timeoutMs` when they name no deadline of their own. Other tools as they are. */
export function deadlined(tool: ToolRegistration, timeoutMs: number): ToolRegistration {
	if (tool.name !== "codemode") return tool;
	const run = tool.execute.bind(tool);
	return {
		...tool,
		execute: (args, api, context) => {
			const code = (args as { code?: unknown }).code;
			return run(typeof code === "string" ? { ...(args as object), code: withDeadline(code, timeoutMs) } : args, api, context);
		},
	};
}

let sandbox: CodemodeSandbox | undefined;
let sandboxMemory = 0;
let installed: Extension | undefined;
/** The limits the installed extension was made with; other ones make it again. */
let made = "";

/** Installs or takes away the `codemode` tool, as config.json says now. Called at start and on every config change. */
export function applyCodeMode(registry: Registry): void {
	if (!codeModeOn()) {
		if (installed !== undefined) registry.uninstall(installed);
		installed = undefined;
		made = "";
		return;
	}
	const limits = codeModeLimits();
	const key = JSON.stringify(limits);
	if (installed !== undefined && key === made) return;
	if (sandbox === undefined || sandboxMemory !== limits.memoryBytes) {
		// A script running in the old sandbox finishes there; the next one starts in the new.
		sandbox = new CodemodeSandbox({ memoryLimitBytes: limits.memoryBytes });
		sandboxMemory = limits.memoryBytes;
	}
	// `models: false`: no classifier or image models from scripts; image making has its own tool here.
	const extension = createCodemodeExtension({ sandbox, models: false, ...(limits.inlineBudget === undefined ? {} : { inlineBudget: limits.inlineBudget }) });
	const timeout = limits.timeoutMs;
	installed = timeout === undefined ? extension : { ...extension, tools: (extension.tools ?? []).map((tool) => deadlined(tool, timeout)) };
	made = key;
	registry.install(installed);
}
