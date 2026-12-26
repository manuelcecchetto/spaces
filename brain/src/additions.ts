// What the app adds to the brain: modules in the published app's `brain/` folder, one file each, that give the brain
// methods the window can call, topics it can follow, tools and instructions for the agent, and work on a timer. So
// what the brain knows and does is part of the app the person changes, like its views, and not only what this
// program ships.
//
// A file `<app>/brain/<name>.mjs` default-exports a function that is handed `brain` (the `Addition` below) and says
// what it adds. Everything it adds is named after the file (`<name>.<method>`, `<name>/<topic>`, `<name>_<tool>`), so
// files never take each other's names or the brain's own. The brain loads them at start and again whenever the
// published copy changes (a publish, an undo, a start over): each file's last additions are taken away first, its
// timers stopped. A file that fails to load is left out and said so (`brain-additions` topic, Settings › Agent, the
// agent's prompt); the rest load. `publish` loads a changed file in a process of its own first
// (`additions-check.ts`), so one that throws or names something wrongly is not published.
//
// The code runs in the brain's process with its rights, as the agent's shell commands do; it is published, checked
// and undone like the rest of the app.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { brainCrashed } from "./crash-reports.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { compactCodex, replay } from "./codex-compaction.ts";
import type { Api, Model, AssistantMessage, Message, SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { Context } from "@earendil-works/chord/context";
import type { Models, ProviderResponse } from "@earendil-works/pi-ai";
import { AgentDoc, type AgentChange, AssistantEntry, CompactionEntry, CompactionTask, configure, type ConversationId, defineExtension, defineTask, defineTool, type Extension, GenerationTask, type Harness, hook, hookTask, type JsonObject, type PromptSection, ProviderDoc, type Registry, section, SubmissionSettled, type TaskId, type ToolExecutionApi, type ToolExecutionResult, type ToolPark, type ToolRegistration, ToolTask, type Wrap } from "@earendil-works/pi-durable";
import type { BashExecution } from "@earendil-works/pi-durable/tools";
import * as schema from "@earendil-works/pi-schema";
import { compactedSize, cut, FROM_APP, NOTE_CODE } from "./chat.ts";
import { ADDITIONS, HOME, LIVE } from "./home.ts";
import { asThisComputer, device, onlyHere } from "./device.ts";
import { getSecret } from "./secrets.ts";
import { as, caller, invoke, isHandled, handle, type Json, unhandle } from "./rpc.ts";
import { current, follow, publish, seed } from "./topics.ts";
import { Wake } from "./calls.ts";

/** The folder of the app that holds them. */
export const FOLDER = ADDITIONS;
/** A file's name, which everything it adds is named after. */
export const NAME = /^[a-z][a-z0-9-]*$/;
/** What follows that name: a method's (`usage.today`), a topic's (`usage/today`), a tool's (`usage_today`). */
const PART = /^[a-z][a-zA-Z0-9-]*$/;
const TOOL_PART = /^[a-z][a-z0-9_]*$/;
/** How long a file's function may take to say what it adds. */
const SETUP = 5_000;
/** The shortest interval of `every`. */
const SHORTEST = 1_000;

/**
 * What a tool returns: words, anything JSON (the agent is shown it as JSON, a script gets the value), a full result
 * made with `call.result(…)`, or a park made with `call.park(…)`.
 */
type ToolResult = string | Json | Made;
/** A result or a park an addition's tool made with `call.result` or `call.park`, told apart from JSON by its tag. */
type Made = { readonly [MADE]: "result"; readonly result: ResultSpec } | { readonly [MADE]: "park"; readonly park: ParkSpec };
const MADE: unique symbol = Symbol("made");
/** A tool's result in full (`call.result`): every field optional. */
export type ResultSpec = {
	/** What the model reads; default the JSON of `structured`, else the call's running `output`. */
	readonly text?: string;
	/** Pictures for the model, as base64 with their type. */
	readonly images?: readonly { readonly data: string; readonly mimeType: string }[];
	/** The value scripts and `call.tool` get (with `structuredOutput` declared, checked against it). */
	readonly structured?: Json;
	readonly failed?: boolean;
	/** The JSON value the step carries for a view that draws it its own way. */
	readonly details?: Json;
	/** End the run after this round, without another request, when every call of the round says so. */
	readonly terminate?: boolean;
	/** Start a new context carrying these words, and go on there (the last handoff of a round wins). */
	readonly handoff?: string;
	/** Offer these tools (by name) to the model from the next request: deferred ones are loaded. */
	readonly addTools?: readonly string[];
};
/**
 * A call that waits (`call.park`): until a value comes for one of `keys` (`calls.signal`, which names them
 * `<file>:<key>`), a run started with `call.run({ wait: false })` ends (`runs`, its chats), or the time `until`.
 * `checkpoint` is what `call.checkpoint` holds when it runs again.
 */
export type ParkSpec = { readonly keys?: readonly string[]; readonly runs?: readonly number[]; readonly until?: number; readonly checkpoint?: Json };
export type ToolSpec = {
	readonly name: string;
	readonly description: string;
	/** Built with `brain.schema` (`obj`, `str`, `num`, `bool`, `arr`, `opt`, …). */
	readonly parameters: schema.Schema;
	/** Not offered to the model until loaded (by `tool_search`, or `addTools` of a result); scripts may call it any time. */
	readonly deferred?: boolean;
	/** Who may call it: the model, other tools and scripts (`"tools"`), or both (the default). */
	readonly callers?: readonly ("model" | "tools")[];
	/** How much of its output is kept: bytes, lines, and which end. */
	readonly outputLimits?: { readonly maxBytes?: number; readonly maxLines?: number; readonly retain?: "head" | "tail" };
	/** `"safe"`: a call a restart cut off runs again; default `"unsafe"`, it ends interrupted. */
	readonly replay?: "safe" | "unsafe";
	/** `"sequential"` makes its whole round run one call after another. */
	readonly executionMode?: "parallel" | "sequential";
	/** Repairs arguments a model commonly gets wrong, before they are checked; pure, and must not change `args`. */
	readonly prepareArguments?: (args: Record<string, Json>) => Record<string, Json>;
	/** The schema (built with `brain.schema`) of the value scripts get: the JSON it returns, or `structured`. */
	readonly structuredOutput?: schema.Schema;
	/**
	 * Runs the call. `call` says which conversation made it and lets the tool show its work while it runs: `output`
	 * appends to what the step shows, `details` replaces a JSON value the window gets with the step, and `signal` is
	 * aborted when the call is stopped (the person's Stop, the conversation's end).
	 */
	readonly execute: (args: Record<string, Json>, call: ToolCallNow) => Promise<ToolResult> | ToolResult;
};

/** The call a tool is running, handed to its `execute`. */
export type ToolCallNow = {
	/** The conversation that made it, and its space or null. */
	readonly chat: number;
	readonly space: string | null;
	/** The call's id, unique in the conversation. */
	readonly id: string;
	/** Aborted when the call is stopped: pass it on to what the tool waits for. */
	readonly signal: AbortSignal;
	/** Appends to the output the step shows while it runs; what the tool returns is its result. */
	output(text: string): void;
	/** Replaces the JSON value the step carries as `details`, for a view that draws the call its own way. */
	details(value: Json): Promise<void>;
	/**
	 * Runs another tool of the conversation as part of this call (the engine's nested call: `beforeTool` sees it, and so
	 * does its step), and gives what it returned: `output` is its text (or its JSON, for a tool that returns some).
	 * After a wake, give each call a `key` of its own, so a call that ran before is found again instead of run twice.
	 */
	tool(name: string, args: Record<string, Json>, options?: { readonly key?: string }): Promise<{ readonly ok: boolean; readonly output: Json; readonly error: string | null }>;
	/** A value kept with this call, first writer wins: `memo(name)` reads it, `memo(name, value)` keeps it unless one is there. */
	memo(name: string, value?: Json): Promise<Json | undefined>;
	/** Why it runs again after a park: `{ reason: "signal", key }`, `"time"`, `"expired"`, `"tasks"`; null on a fresh call. */
	readonly wake: { readonly reason: string; readonly key?: string } | null;
	/** The `checkpoint` of the park it woke from, or null. */
	readonly checkpoint: Json | null;
	/** What came for a key it parked on: `{ value }`, `{ expired: true }` when its deadline came first, or null for nothing yet. */
	woken(key: string): Promise<{ readonly value: Json } | { readonly expired: true } | null>;
	/** A result in full, to return: text, pictures, a value for scripts, failed, details, and what the run does next. */
	result(spec: ResultSpec): Made;
	/** A park, to return: the call holds no process and outlives a restart; it runs again with the same arguments when woken. */
	park(spec: ParkSpec): Made;
	/**
	 * A conversation of the app's agent owned by this call: the person's Stop of the call stops it too. With no `wait` it
	 * answers `{ chat, text }` when it ends; with `wait: false` it gives `{ chat }` at once, and the call parks with
	 * `call.park({ runs: [chat] })` and reads the end with `call.ran(chat)` when it wakes. A `key` names it, so the call
	 * running again finds the same one. Options as `agent.run`'s: `space`, `model`, `thinkingLevel`, `tools`,
	 * `modelTools`, `instructions`, `maxTurns`, `cwd`.
	 */
	run(ask: ChildRun & { readonly wait?: false | true }): Promise<{ readonly chat: number; readonly text?: string }>;
	/** How a run this call started with `wait: false` ended: `{ text }`, `{ error }`, or null while it goes on. */
	ran(chat: number): Promise<{ readonly text: string } | { readonly error: string } | null>;
};

/** What `call.run` starts: the words, and what its agent runs with, as `agent.run` takes them. */
export type ChildRun = {
	readonly prompt: string;
	readonly key?: string;
	readonly space?: string;
	readonly model?: string;
	readonly thinkingLevel?: string;
	readonly tools?: ToolNames;
	readonly modelTools?: ToolNames;
	readonly instructions?: string;
	readonly maxTurns?: number;
	readonly cwd?: string;
};

/** A tool as `brain.wrapTool` is shown it. */
export type ToolShown = { readonly name: string; readonly description: string; readonly parameters: Json };
/**
 * What a `brain.wrapTool` changes of a tool, each field optional: its `description`, its output limits, and how it runs.
 * `execute` gets the call and `base`, which runs the tool as it was and gives its text.
 */
export type ToolChange = {
	readonly description?: string;
	readonly outputLimits?: { readonly maxBytes?: number; readonly maxLines?: number; readonly retain?: "head" | "tail" };
	readonly execute?: (args: Record<string, Json>, call: ToolCallNow, base: (args: Record<string, Json>) => Promise<string>) => Promise<ToolResult> | ToolResult;
};
/** A section of the agent's prompt as `brain.wrapSection` is shown it, with who it is rendered for. */
export type SectionShown = { readonly key: string; readonly text: string | null; readonly chat: number; readonly space: string | null; readonly model: string | null };
/** The text the section shows instead; null or "" leaves it out; undefined keeps it. */
export type SectionChange = (section: SectionShown) => string | null | undefined | Promise<string | null | undefined>;

/** A shell command about to run (`bash`), for `brain.shell`. */
export type ShellCall = { readonly chat: number; readonly space: string | null; readonly command: string; readonly cwd: string };
/** Lines run before the command (`prefix`), and variables added to its environment (`env`). */
export type Shell = (call: ShellCall) => { readonly prefix?: string; readonly env?: Record<string, string> } | null | undefined | Promise<{ readonly prefix?: string; readonly env?: Record<string, string> } | null | undefined>;

/** A tool call about to run, for `brain.beforeTool`. */
export type ToolCallAsked = {
	readonly chat: number;
	readonly space: string | null;
	readonly tool: string;
	/** What it is called with, after any file before this one changed them. */
	readonly args: Record<string, Json>;
	/** It is made by a running tool (a script of code mode), not by the model. */
	readonly nested: boolean;
	/** The model the conversation runs on, `provider/id`, or null when none is set. */
	readonly model: string | null;
	/** The call's id, as its step and the `calls` topic name it. */
	readonly call: string;
	/** What came for a key this file's gate held the call on: `{ value }`, `{ expired: true }`, or null for nothing yet. */
	readonly woken: (key: string) => Promise<{ readonly value: Json } | { readonly expired: true } | null>;
	/** A value kept with the call, first writer wins (a deadline the gate set once): `memo(name)` reads, `memo(name, value)` keeps. */
	readonly memo: (name: string, value?: Json) => Promise<Json | undefined>;
};
/** What a gate holds a call for: a value for one of `keys` (`calls.signal`), the time `until`, or both. */
export type Hold = { readonly keys?: readonly string[]; readonly until?: number };
/**
 * Nothing lets the call run; `{ block: "why" }` refuses it, and the agent reads why; `{ args }` runs it with those
 * instead; `{ sleep: { keys, until } }` holds it before it runs, holding no process and through a restart, until a
 * value comes for a key or the time comes. Then every gate is asked again, and this one reads what came with `woken`.
 */
export type BeforeTool = (
	call: ToolCallAsked,
) => { readonly block?: string; readonly args?: Record<string, Json>; readonly sleep?: Hold } | null | undefined | Promise<{ readonly block?: string; readonly args?: Record<string, Json>; readonly sleep?: Hold } | null | undefined>;

/** What a conversation is about to run on, for `brain.model`. */
export type Turn = {
	/** The space it was started from, or null for the app's own chats. */
	readonly space: string | null;
	/** The conversation, or null for one about to be made. */
	readonly chat: number | null;
	/** The model it runs on otherwise, `provider/model`: the space's `model:`, else the person's choice. */
	readonly model: string | null;
	/** What config.json's `model` names, whether or not it can be used now: when it differs from `model`, it could not. */
	readonly configured: string | null;
};
/** A filter of tools by name: exactly these, in order, or every tool but `remove`. */
export type ToolNames = readonly string[] | { readonly remove: readonly string[] };
/** What a chooser may set besides the model: the level of thinking, the tools it has, and the tools offered to the model. */
export type Choice = {
	readonly model?: string;
	readonly thinkingLevel?: string;
	readonly tools?: ToolNames;
	readonly modelTools?: ToolNames;
};
/** Chooses a conversation's model (`provider/model`), or a `Choice`; nothing for what it runs with otherwise. */
export type Chooser = (turn: Turn) => string | Choice | null | undefined | Promise<string | Choice | null | undefined>;

/** A tool call that just ended, for `brain.afterTool`. */
export type ToolCallDone = {
	readonly chat: number;
	/** The space the conversation belongs to, or null. */
	readonly space: string | null;
	readonly tool: string;
	/** What it was called with. */
	readonly args: Record<string, Json>;
	readonly failed: boolean;
	/** The folder the conversation works in, and its own instructions (a space's notes and project files), or null. */
	readonly cwd: string;
	readonly instructions: string | null;
	/**
	 * How full the model's context was after its last reply, as the window's `context` says it: `used` tokens of
	 * `window` (null when the model is not known), and the `model` as `provider/id`. Null before the first reply.
	 */
	readonly context: { readonly used: number; readonly window: number | null; readonly model: string } | null;
};
/**
 * Words added to the end of the call's result for the agent to read, and kept out of the transcript; nothing to add
 * none. `{ output }` replaces what the agent reads of the result (the step in the window keeps showing the real one),
 * `{ note }` is the same as words.
 */
export type AfterTool = (
	call: ToolCallDone,
) => string | AfterToolChange | null | undefined | Promise<string | AfterToolChange | null | undefined>;
/** `failed` marks the result failed (true) or not (false), `details` replaces the JSON the step carries. */
type AfterToolChange = { readonly output?: string; readonly note?: string; readonly failed?: boolean; readonly details?: Json };

/** What the hooks of a conversation's run are told, besides what each is about. */
type Where = { readonly chat: number; readonly space: string | null };
/** A reply of the model, for `brain.afterResponse`: a good one or a failed one. */
export type Reply = Where & {
	/**
	 * The last HTTP answer of the provider to this request, as pi-ai reports it (`onResponse`): its status and headers,
	 * such as `retry-after` on a 429. Null when the provider reported none or it could not be told apart.
	 */
	readonly response: { readonly status: number; readonly headers: Record<string, string> } | null;
	/** `provider/id`. */
	readonly model: string;
	readonly failed: boolean;
	/** Why it failed, as the provider said it. */
	readonly error: string | null;
	readonly stopReason: string;
	readonly usage: { readonly input: number; readonly output: number; readonly cacheRead: number; readonly cacheWrite: number; readonly cost: number };
	readonly text: string;
};
/** `{ model: "provider/id" }` after a failed reply moves the conversation to that model and goes on there. */
export type AfterResponse = (reply: Reply) => { readonly model?: string } | null | undefined | void | Promise<{ readonly model?: string } | null | undefined | void>;
/** The messages about to be sent to the model; `{ messages }` sends those instead. */
export type BeforeRequest = (request: Where & { readonly messages: readonly Message[] }) => Changed<{ readonly messages: readonly Message[] }>;
/** The provider's own request body about to be sent; `{ payload }` sends that instead. */
export type BeforeProviderRequest = (request: Where & { readonly model: string; readonly payload: Json }) => Changed<{ readonly payload: Json }>;
/**
 * Work a hook hands on, done without the hooks' two seconds: one of the file's own methods (`brain.method`), called
 * with `params` and `{ chat, space, text }` in a durable task of the conversation's run, which keeps the run (and the
 * conversation busy) until it returns, survives a restart (it is called again then) and is stopped by Stop.
 */
export type Work = { readonly method: string; readonly params?: Record<string, Json> };
/**
 * The model answered and is about to stop: words to go on with, as a message from the app, or nothing to stop. Or
 * `{ work }`: the answer waits for it, and the method's `{ continue: "words" }` sends the agent back to work.
 */
export type OnYield = (answer: Where & { readonly text: string }) => string | { readonly work: Work | readonly Work[] } | null | undefined | Promise<string | { readonly work: Work | readonly Work[] } | null | undefined>;
/** A run answered (and the answer stands): `{ work }` keeps it going until done; the method's `{ followUp: "words" }` starts a run with them. */
export type AfterAnswer = (run: Where & { readonly text: string }) => Changed<{ readonly work: Work | readonly Work[] }>;
/** A round of tool calls ended: `{ work }` runs before the next request; the method's `{ terminate: true }` ends the run, `{ steer: "words" }` tells the agent. */
export type AfterTools = (round: Where & { readonly tools: readonly { readonly tool: string; readonly failed: boolean }[] }) => Changed<{ readonly work: Work | readonly Work[] }>;
/** A run of a conversation ended: its answer, why it failed, or that the person stopped it. */
export type AfterRun = (run: Where & { readonly answer: string | null; readonly error: string | null; readonly stopped: boolean }) => unknown;
/** The context is about to be compacted: `{ decline: true }` leaves it as it is, `{ summary }` is the summary to use. */
export type BeforeCompact = (
	compaction: Where & { readonly model: string; readonly reason: string; readonly instructions: string | null; readonly messages: readonly Message[] },
) => Changed<{ readonly decline: true } | { readonly summary: string } | { readonly native: true }>;
type Changed<T> = T | null | undefined | void | Promise<T | null | undefined | void>;

/** Where the person is, as the window that sent a message last said (`whereIs` in ui.ts). */
export type Here = { readonly space: string | null; readonly chat: number | null; readonly trail: readonly Record<string, string | boolean>[] };
/** A message about to be sent to a conversation, for `brain.beforeSend`. */
export type Sending = {
	/** The conversation, made already when it is new. */
	readonly chat: number;
	readonly space: string | null;
	/** What the model is to be told: the sender's words, as the files before this one left them. */
	readonly text: string;
	/** The files attached to it, with where each is kept on this computer. */
	readonly files: readonly { readonly src: string; readonly name: string; readonly path: string; readonly image: boolean }[];
	/** Where the person who sent it is (their window's place), and who they are ("host" or a device's id). */
	readonly here: Here;
	readonly by: string;
};
/** `{ text }` tells the model that instead; the transcript shows what the person wrote. */
export type BeforeSend = (message: Sending) => Changed<{ readonly text: string }>;
/** A conversation about to be named, for `brain.title`. */
export type Naming = {
	readonly chat: number;
	readonly space: string | null;
	/** What the person wrote (or what the conversation shows as their words), and the names of what they attached. */
	readonly text: string;
	readonly files: readonly string[];
	/** For a fork, the conversation it was forked from and its title, and the title asked for, if any. */
	readonly fork: { readonly of: number; readonly title: string; readonly asked: string | null } | null;
};
/** The title, or nothing for the next file's (and "New chat" when none gives one). */
export type Title = (naming: Naming) => string | null | undefined | Promise<string | null | undefined>;
/** A message sent to a space with no conversation named, for `brain.conversation`. */
export type Choosing = {
	readonly space: string;
	/** The conversation the space would use otherwise: the one last started or picked there, else its latest; null for a new one. */
	readonly using: number | null;
	/** The space's conversations, newest first. */
	readonly chats: readonly { readonly id: number; readonly title: string; readonly createdAt: number; readonly updatedAt: number }[];
	readonly text: string;
	readonly here: Here;
	readonly by: string;
};
/** A conversation of that space by its id, `"new"` for a new one, or nothing for the one it would use otherwise. */
export type ConversationChooser = (choosing: Choosing) => number | "new" | null | undefined | Promise<number | "new" | null | undefined>;

/** The hooks a file can give, one of each. */
type Hooks = {
	beforeSend?: BeforeSend;
	title?: Title;
	conversation?: ConversationChooser;
	model?: Chooser;
	afterTool?: AfterTool;
	beforeTool?: BeforeTool;
	afterResponse?: AfterResponse;
	beforeRequest?: BeforeRequest;
	beforeProviderRequest?: BeforeProviderRequest;
	onYield?: OnYield;
	afterRun?: AfterRun;
	afterAnswer?: AfterAnswer;
	afterTools?: AfterTools;
	beforeCompact?: BeforeCompact;
	shell?: Shell;
};
type HookName = keyof Hooks;
const HOOKS: readonly HookName[] = ["model", "afterTool", "beforeTool", "afterResponse", "beforeRequest", "beforeProviderRequest", "onYield", "afterRun", "afterAnswer", "afterTools", "beforeCompact", "beforeSend", "title", "conversation", "shell"];
/**
 * How many times in a row `onYield` may keep one run going without the agent calling a tool in between, and how many
 * times `afterResponse` may move one conversation to another model without a good reply.
 */
const IN_A_ROW = 5;
const SWITCHES = 3;

/** How long a file's `brain.model` may take to choose. */
const CHOOSING = 2_000;

/** What a file is handed. */
export type Addition = {
	/** The file's name, without `.mjs`. */
	readonly name: string;
	/** Where the app keeps everything, and the published app. */
	readonly home: string;
	readonly app: string;
	/**
	 * A method the window (`call` from "brain") and other additions can call, named `<name>.<method>`. With
	 * `{ hostOnly: true }` a paired device is refused it (`rpc.ts`), as the brain's own pairing and secrets are.
	 */
	method(
		name: string,
		handler: (params: Record<string, Json>) => Promise<Json | undefined> | Json | undefined,
		about?: string,
		options?: { hostOnly?: boolean },
	): void;
	/** A topic the window can follow (`follow(cx, "<name>/<topic>", …)`): its value, set again whenever it changes. */
	topic(name: string, initial?: Json): { set(value: Json): void; get(): Json };
	/** A tool the agent can use in every conversation, named `<name>_<tool>`. */
	tool(spec: ToolSpec): void;
	/** Instructions put before the agent in every conversation, kept up to date when given as a function. */
	instructions(text: string | (() => string | undefined)): void;
	/**
	 * The paired device (its id, as the devices topic lists it) whose press set off the work under way, or null for this
	 * computer's own window and work. A method that would act on this computer (open a file in its app, show a folder,
	 * run a program a person sees) checks it first: for a device it returns the bytes for that window to open itself,
	 * or calls `onlyHere`. The brain's own `files.open`, `space.reveal` and the like already refuse a device.
	 */
	device(): string | null;
	/** Throws, with a sentence the agent can act on, when a paired device asked: `what` would happen on this computer. */
	onlyHere(what: string): void;
	/**
	 * The value of a stored secret (Settings › Spaces › Keys, `ask_question` with `secret`), for a request the file makes itself,
	 * such as a web search through another service in a `brain.wrapTool("web_search", …)`; undefined when there is none.
	 * Never give it to the agent or write it anywhere.
	 */
	secret(name: string): string | undefined;
	/** Calls any method of the brain, as the window does: `brain.call("data.get", { key })`. */
	call(method: string, params?: Record<string, Json>, source?: { visitor?: string }): Promise<Json>;
	/** Calls `onValue` with a topic's value now and after every change, until the file is loaded anew. */
	follow(topic: string, onValue: (value: Json) => void): void;
	/**
	 * Chooses the model a conversation runs on, asked before each message: return `provider/model` (one of the
	 * `models` of the `settings` topic, `brain.call("watch", { topic: "settings" })`), or nothing to leave it. A choice that throws, takes longer than two seconds or
	 * names a model that cannot be used leaves it too. With several files, the first in alphabetical order that
	 * chooses wins. One per file.
	 */
	model(choose: Chooser): void;
	/**
	 * Asked after every tool call of every conversation, with the call (its arguments, the folder the conversation works
	 * in and its instructions) and how full the context is: words it returns
	 * are added at the end of the result, for the agent to read on its next step, and left out of the transcript. A
	 * hook that throws or takes longer than two seconds adds nothing. One per file.
	 */
	afterTool(after: AfterTool): void;
	/**
	 * Asked before every tool call of every conversation, calls that scripts make included: return `{ block: "why" }` to
	 * refuse it (the agent reads why), `{ args }` to run it with other arguments, or nothing to let it run. Files are
	 * asked one after another in alphabetical order, and the first block wins. A hook that throws or takes longer than
	 * two seconds lets the call run: a broken file never stops the agent. One per file.
	 */
	beforeTool(before: BeforeTool): void;
	/**
	 * Asked after every reply of the model, failed ones too, with its model, usage and text or error. After a failed
	 * reply, `{ model: "provider/id" }` moves the conversation to that model (as if the person picked it) and goes on
	 * there: a retry runs on it, and a run that ended on the failure is continued. At most three moves in a row without
	 * a good reply. One per file; the first file that names a model wins.
	 */
	afterResponse(after: AfterResponse): void;
	/** Asked before each request to the model with its messages: `{ messages }` sends those instead. Files in order, each sees the last's. */
	beforeRequest(before: BeforeRequest): void;
	/** Asked before each request with the provider's own body: `{ payload }` sends that instead. Files in order. */
	beforeProviderRequest(before: BeforeProviderRequest): void;
	/**
	 * Asked when the model gives its final answer: words it returns go to the model as a message from the app and the
	 * run goes on. At most five times in a row without a tool call between them. The first file with words wins.
	 */
	onYield(yielded: OnYield): void;
	/** Told when a run of a conversation ends, with its answer, its error, or that the person stopped it. */
	afterRun(after: AfterRun): void;
	/**
	 * Asked when a run answered, before it ends, with the answer's text: `{ work: { method, params } }` keeps the run going
	 * (the conversation busy, Stop stopping it) while one of this file's methods does it, without the two seconds;
	 * its `{ followUp: "words" }` then starts a run with them. Only while a file gives it are runs held for it. One per file.
	 */
	afterAnswer(after: AfterAnswer): void;
	/**
	 * Asked when a round of tool calls ended: `{ work }` runs one of this file's methods before the next request; its
	 * `{ terminate: true }` ends the run, its `{ steer: "words" }` tells the agent. One per file.
	 */
	afterTools(after: AfterTools): void;
	/**
	 * Asked before the context is compacted (by the engine near the limit, `compact_context`, or `chat.compact`):
	 * `{ decline: true }` leaves it, `{ summary }` uses that summary instead of asking the model. `{ native: true }` asks the provider when supported. The first answer wins.
	 */
	beforeCompact(before: BeforeCompact): void;
	/**
	 * Asked before each message is sent to a conversation, with its words, its files and where the sender is: `{ text }`
	 * is what the model is told instead (the transcript keeps showing what the person wrote). Files in alphabetical order,
	 * each sees the text the one before left. With no file, the model is told the words as they are. The app's default,
	 * `brain/frame.mjs`, says where a message from a space comes from and where its files are.
	 */
	beforeSend(before: BeforeSend): void;
	/**
	 * Names a conversation when it is made (its first message, or a fork): return the title, or nothing for the next
	 * file's. The first file with a title wins; with none it is "New chat". `chat.rename` renames it later, such as
	 * from `afterRun`. The app's default is `brain/titles.mjs`.
	 */
	title(name: Title): void;
	/**
	 * Chooses which conversation a message sent to a space (with no conversation named: a button's `agent.here`, the
	 * notch of a space with none open) goes to: a conversation of that space by its id, `"new"` for a new one, or
	 * nothing for the one the space uses (the one last started or picked there, else its latest). The first file that
	 * chooses wins; a choice that is not one of the space's conversations is passed over.
	 */
	conversation(choose: ConversationChooser): void;
	/**
	 * Asked before each shell command (`bash`) of every conversation: `{ prefix }` is run before it, `{ env }` added to its
	 * environment. Files in order, each sees the command as the one before left it. One per file.
	 */
	shell(prepare: Shell): void;
	/**
	 * Changes a tool of the agent, the brain's own (`web_search`, `look`, `bash`…) or any other, by its name: `change`
	 * is shown its name, description and parameters, and returns what differs (`ToolChange`). It must not throw: a
	 * wrapper that does leaves the tool out. Once per tool per file.
	 */
	wrapTool(name: string, change: (tool: ToolShown) => ToolChange): void;
	/**
	 * Changes a section of the agent's prompt by its key (`role`, `app`, `design`, `runtime_guide`, `published_spaces`,
	 * `skills`, `personal`, …), each time it is rendered, knowing the chat, space and model: return its new text, "" or
	 * null to leave it out, nothing to keep it. Once per section per file.
	 */
	wrapSection(key: string, change: SectionChange): void;
	/** Runs `work` every `ms` milliseconds (at least a second), until the file is loaded anew. */
	every(ms: number, work: () => unknown): void;
	/** Runs `work` when the file is loaded anew or the brain stops: to close what it opened. */
	onStop(work: () => unknown): void;
	/** The builders of a tool's parameters. */
	readonly schema: typeof schema;
};

/** What a file added, or why it could not be loaded or stopped working (`error`), as the `brain-additions` topic says it. */
export type Report = {
	readonly file: string;
	readonly methods: readonly string[];
	readonly topics: readonly string[];
	readonly tools: readonly string[];
	readonly instructions: boolean;
	/** It chooses conversations' models (`brain.model`). */
	readonly model: boolean;
	/** It adds notes after tool calls (`brain.afterTool`). */
	readonly afterTool: boolean;
	/** It is asked before tool calls (`brain.beforeTool`). */
	readonly beforeTool: boolean;
	/** The other hooks it gives (`afterResponse`, `beforeRequest`, …). */
	readonly hooks: readonly string[];
	/** The tools and prompt sections it changes (`brain.wrapTool`, `brain.wrapSection`), as `tool:<name>`, `section:<key>`. */
	readonly wraps?: readonly string[];
	readonly error: string | null;
};

/** A tool or a section a file changes. */
type Wrapped =
	| { readonly kind: "tool"; readonly target: string; readonly change: (tool: ToolShown) => ToolChange }
	| { readonly kind: "section"; readonly target: string; readonly change: SectionChange };

/** What one file holds while it is loaded: what it added, and how to take that away. */
type Loaded = {
	report: Report;
	stops: (() => unknown)[];
	extension?: Extension;
	hooks: Hooks;
	/** What the file held when it was loaded: one that holds the same is left running by the next load. */
	sum?: string;
	/** It failed while running, so its guards were in force and stay so (`GUARDS`). */
	guarding?: boolean;
};

const text = (value: string) => ({ output: [{ type: "text" as const, text: value }] });

/** The key of a value an addition's call waits on: named after its file, so files never wake each other's calls. */
const keyOf = (file: string, key: string) => `${file.replace(/\.mjs$/, "")}:${key}`;
/** The key a run started with `call.run({ wait: false })` tells its end under. */
const ranKey = (chat: number) => `ran-${chat}`;
/** Runs of `call.run` that work for a space, which `spaceOf` does not know otherwise. */
const childSpaces = new Map<number, string>();
/** How an addition's child run's agent is made, as `agent.run`'s: set by `startAdditions`. */
let childAgent: ((ask: ChildRun) => Promise<AgentChange>) | undefined;
let agentDevice: ((chat: number) => Promise<string | null | undefined>) | undefined;
/** What a child run that started is recorded as (the `runs` topic); none: it is not recorded. */
type ChildStarted = { chat: number; parent: number; via?: string | null; space: string | null; title: string; model: string | null; submission: number };
let childStarted: ((run: ChildStarted) => void) | undefined;

/** The text of an assistant entry's answer, for what a child run said. */
async function answerText(api: ToolExecutionApi, chat: number, answer: unknown, context: Context): Promise<string> {
	const handle = await api.conversation(chat as ConversationId, context);
	if (handle === undefined) return "";
	const entry = await api.commit((tx) => tx.entry(AssistantEntry, answer as never), context);
	const message = entry?.model?.[0];
	return message?.role === "assistant" ? textOf(message) : "";
}

/** The call a tool runs, as an addition's `execute` is handed it. */
function callNow(api: ToolExecutionApi, context: Context, file = ""): ToolCallNow {
	const chat = Number(api.conversationId);
	const wake = api.wake === undefined ? null : api.wake.reason === "signal" ? { reason: "signal", key: api.wake.key.startsWith(keyOf(file, "")) ? api.wake.key.slice(keyOf(file, "").length) : api.wake.key } : { reason: api.wake.reason };
	return {
		chat,
		space: spaceOf(chat) ?? null,
		id: api.callId,
		signal: context.abortSignal ?? new AbortController().signal,
		output: (chunk) => api.output(String(chunk)),
		details: (value) => api.details(value as never, context),
		tool: async (name, args, options) => {
			const result = await api.executeTool(name, args as JsonObject, context, options?.key === undefined ? undefined : { key: options.key });
			const error = result.isError ? (result.diagnostics.find((one) => one.severity === "error")?.message ?? (typeof result.structuredOutput === "string" ? result.structuredOutput : "the tool failed")) : null;
			return { ok: !result.isError, output: (result.structuredOutput ?? null) as Json, error };
		},
		memo: async (name, value) => {
			const key = `addition.${file}.${String(name)}`;
			return ((value === undefined ? await api.memo(key, context) : await api.memo(key, value as never, context)) ?? undefined) as Json | undefined;
		},
		wake,
		checkpoint: (api.checkpoint ?? null) as Json,
		woken: async (key) => {
			const state = await api.readSignal(Wake, keyOf(file, String(key)), context);
			return state === undefined ? null : state.kind === "expired" ? { expired: true } : { value: (state.value ?? null) as Json };
		},
		result: (spec) => ({ [MADE]: "result", result: spec }),
		park: (spec) => ({ [MADE]: "park", park: spec }),
		run: async (ask) => {
			if (childAgent === undefined) throw new Error("runs cannot be started here");
			if (typeof ask?.prompt !== "string" || ask.prompt.trim() === "") throw new Error("call.run needs a prompt");
			const memo = `addition.${file}.run.${ask.key ?? api.callId}`;
			let id = (await api.memo<number>(memo, context)) ?? undefined;
			if (id === undefined) {
				const via = await agentDevice?.(chat);
				const change = await childAgent(ask);
				const made = await api.commit(async (tx) => {
					const record = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
					await configure(tx, record.id, change);
					return Number(record.id);
				}, context);
				id = await api.memo<number>(memo, made, context);
				if (typeof ask.space === "string") childSpaces.set(id, ask.space);
				const handle = await api.conversation(id as ConversationId, context);
				if (handle === undefined) throw new Error(`the run ${id} is gone`);
				const submission = await handle.submit({ type: "input", content: ask.prompt, notify: { taskId: api.taskId, key: ranKey(id) } }, context);
				const model = (change as { model?: { provider: string; modelId: string } }).model;
				childStarted?.({
					chat: id,
					parent: chat,
					...(via === undefined ? {} : { via }),
					space: typeof ask.space === "string" ? ask.space : null,
					title: cut(ask.prompt.trim().split("\n")[0] ?? "", 80),
					model: model === undefined ? null : `${model.provider}/${model.modelId}`,
					submission: submission.id as unknown as number,
				});
				if (ask.wait === false) return { chat: id };
				const settled = await submission.wait(context);
				if (settled.status === "done" && "answer" in settled && settled.answer !== undefined) return { chat: id, text: await answerText(api, id, settled.answer, context) };
				throw new Error(`the run ended without an answer: ${"reason" in settled ? String(settled.reason) : "it stopped"}`);
			}
			if (ask.wait === false) return { chat: id };
			// The call runs again (it woke, or a replay-safe call after a restart): the run it started is found by its key.
			const handle = await api.conversation(id as ConversationId, context);
			if (handle === undefined) throw new Error(`the run ${id} is gone`);
			await handle.waitForIdle(context);
			const ended = await api.readSignal(SubmissionSettled, ranKey(id), context);
			const settled = ended?.kind === "value" ? ended.value : undefined;
			if (settled?.status === "done" && "answer" in settled && settled.answer !== undefined) return { chat: id, text: await answerText(api, id, settled.answer, context) };
			throw new Error(`the run ended without an answer: ${settled !== undefined && "reason" in settled ? String(settled.reason) : "it stopped"}`);
		},
		ran: async (id) => {
			const ended = await api.readSignal(SubmissionSettled, ranKey(Number(id)), context);
			if (ended === undefined || ended.kind !== "value") return null;
			const settled = ended.value;
			if (settled.status === "done" && "answer" in settled && settled.answer !== undefined) return { text: await answerText(api, Number(id), settled.answer, context) };
			return { error: "reason" in settled && typeof settled.reason === "string" ? settled.reason : "it ended without an answer" };
		},
	};
}

/** What the engine is given for what an addition's tool returned: words, JSON, a full result or a park. */
function returned(value: ToolResult, file: string, structured: boolean): ToolExecutionResult | ToolPark {
	if (value !== null && typeof value === "object" && MADE in value) {
		const made = value as Made;
		if (made[MADE] === "park") {
			const park = made.park;
			const signals = [...(park.keys ?? []).map((key) => Wake.key(keyOf(file, String(key)))), ...(park.runs ?? []).map((chat) => SubmissionSettled.key(ranKey(Number(chat))))];
			return {
				kind: "sleep",
				...(signals.length > 0 ? { signals } : {}),
				...(typeof park.until === "number" ? { until: park.until } : {}),
				...(park.checkpoint === undefined ? {} : { checkpoint: park.checkpoint as never }),
			};
		}
		const spec = made.result;
		const words = spec.text ?? (spec.structured === undefined ? undefined : JSON.stringify(spec.structured, null, 2));
		const content = [...(words === undefined ? [] : [{ type: "text" as const, text: words }]), ...(spec.images ?? []).map((one) => ({ type: "image" as const, data: one.data, mimeType: one.mimeType }))];
		const control = {
			...(spec.terminate === true ? { terminate: true } : {}),
			...(typeof spec.handoff === "string" && spec.handoff.trim() !== "" ? { handoff: spec.handoff } : {}),
			...(Array.isArray(spec.addTools) && spec.addTools.length > 0 ? { addTools: spec.addTools.map(String) } : {}),
		};
		return {
			...(content.length > 0 ? { output: content } : {}),
			...(structured && spec.structured !== undefined ? { structuredOutput: spec.structured as never } : {}),
			...(spec.failed === true ? { isError: true } : {}),
			...(spec.details === undefined ? {} : { details: spec.details as never }),
			...(Object.keys(control).length > 0 ? { control } : {}),
		};
	}
	const words = typeof value === "string" ? value : JSON.stringify(value, null, 2);
	// A tool that declares what scripts get hands them the JSON itself; words alone stay words, as before.
	return { ...text(words), ...(structured && typeof value !== "string" ? { structuredOutput: value as never } : {}) };
}

/** The text of a tool's output, for a wrapper's `base`. */
const textOfOutput = (result: { readonly output?: readonly { type: string; text?: string }[] }): string =>
	(result.output ?? []).flatMap((part) => (part.type === "text" && typeof part.text === "string" ? [part.text] : [])).join("\n");

/**
 * A file's change to a tool, as the engine applies it where the file's extension is selected (every conversation):
 * a new description or output limits, or an `execute` that may call the tool as it was. The change is asked once per
 * composition, synchronously: a wrapper that throws leaves the tool out, as the engine does.
 */
function toolWrap(file: string, target: string, change: (tool: ToolShown) => ToolChange): Wrap {
	return {
		kind: "tool",
		tool: target,
		wrap: (tool: ToolRegistration) => {
			const said = change({ name: tool.name, description: tool.description, parameters: JSON.parse(JSON.stringify(tool.parameters ?? {})) as Json });
			if (!isObject(said)) return tool;
			const execute = said.execute;
			return {
				...tool,
				...(typeof said.description === "string" && said.description.trim() !== "" ? { description: said.description } : {}),
				...(isObject(said.outputLimits) ? { outputLimits: { ...tool.outputLimits, ...said.outputLimits } } : {}),
				...(typeof execute === "function"
					? {
							execute: async (args: unknown, api: ToolExecutionApi, context: Context) => {
								const base = async (given: Record<string, Json>) => {
									const result = await tool.execute(given as never, api, context);
									if ("kind" in result && result.kind !== undefined) throw new Error(`${target} cannot be called from brain/${file}'s wrapper: it waits`);
									if (result.isError) throw new Error(textOfOutput(result as never) || `${target} failed`);
									return textOfOutput(result as never);
								};
								const result = await execute(args as Record<string, Json>, callNow(api, context, file), base);
								if (result !== null && typeof result === "object" && MADE in result && (result as Made)[MADE] === "park") throw new Error(`brain/${file}\'s wrapper of ${target} cannot park: a wrapper never waits`);
								return returned(result, file, false) as ToolExecutionResult;
							},
						}
					: {}),
			} as ToolRegistration;
		},
	};
}

/** A file's change to a section of the prompt, asked each time it is rendered; one that throws or hangs keeps the text. */
function sectionWrap(file: string, key: string, change: SectionChange): Wrap {
	return {
		kind: "section",
		section: key,
		wrap: (given: PromptSection) => ({
			...given,
			render: async (input, context) => {
				const before = await given.render(input, context);
				const one = loaded.find((entry) => entry.report.file === file);
				if (one === undefined || one.report.error !== null) return before;
				const chat = Number(input.conversationId);
				const model = input.agent.model === undefined ? null : `${input.agent.model.provider}/${input.agent.model.modelId}`;
				let timer: NodeJS.Timeout | undefined;
				try {
					const said = await Promise.race([
						Promise.resolve().then(() => change({ key, text: before ?? null, chat, space: spaceOf(chat) ?? null, model })),
						new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`it took longer than ${CHOOSING / 1000} seconds`)), CHOOSING))),
					]);
					if (said === undefined) return before;
					if (said === null || said === "") return undefined;
					return typeof said === "string" ? said : before;
				} catch (error) {
					console.error(`${file}, changing the section ${key}: ${error instanceof Error ? error.message : String(error)}`);
					return before;
				} finally {
					clearTimeout(timer);
				}
			},
		}),
	};
}

/**
 * Says what a file adds by calling its function with a `brain` that records it. `live` makes the records real: with
 * it the methods are handled, the topics published and the timers running; without it (the publish's check) nothing
 * runs and only the names are checked.
 */
export function addition(
	name: string,
	live: boolean,
): {
	brain: Addition;
	methods: string[];
	topics: string[];
	tools: ToolSpec[];
	sections: (() => string | undefined)[];
	stops: (() => unknown)[];
	hooks: Hooks;
	wraps: Wrapped[];
} {
	const methods: string[] = [];
	const topics: string[] = [];
	const tools: ToolSpec[] = [];
	const sections: (() => string | undefined)[] = [];
	const stops: (() => unknown)[] = [];
	const wraps: Wrapped[] = [];
	let stopped = false;
	const hooks: Hooks = {};
	const wrapping = (kind: "tool" | "section", target: string, change: unknown) => {
		if (typeof target !== "string" || target === "") throw new Error(`brain.wrap${kind === "tool" ? "Tool" : "Section"} of ${name}.mjs needs a name`);
		if (typeof change !== "function") throw new Error(`brain.wrap${kind === "tool" ? "Tool" : "Section"}("${target}") of ${name}.mjs needs a function`);
		if (wraps.some((one) => one.kind === kind && one.target === target)) throw new Error(`${name}.mjs wraps the ${kind} ${target} twice`);
		wraps.push({ kind, target, change } as Wrapped);
	};
	const give = (kind: HookName, given: unknown) => {
		if (typeof given !== "function") throw new Error(`brain.${kind} of ${name}.mjs needs a function`);
		if (hooks[kind] !== undefined) throw new Error(`${name}.mjs calls brain.${kind} twice`);
		(hooks as Record<string, unknown>)[kind] = given;
	};
	stops.push(() => (stopped = true));
	const named = (part: string, kind: string, pattern = PART) => {
		if (typeof part !== "string" || !pattern.test(part)) throw new Error(`${kind} "${part}" of ${name}.mjs: a name is lowercase letters, digits and "-", starting with a letter`);
	};
	// Async descendants keep their context even after a method returns. Expire the
	// window name on return, without ever relaxing the device's access checks.
	const relay = new AsyncLocalStorage<{ window: string | undefined }>();
	const brain: Addition = {
		name,
		home: HOME,
		app: LIVE,
		schema,
		device,
		onlyHere,
		secret: (secretName) => (live && typeof secretName === "string" ? getSecret(secretName) : undefined),
		method(part, handler, about, options) {
			named(part, "the method");
			const full = `${name}.${part}`;
			if (methods.includes(full)) throw new Error(`${name}.mjs adds the method ${full} twice`);
			if (typeof handler !== "function") throw new Error(`the method ${full} needs a function`);
			methods.push(full);
			if (!live) return;
			if (isHandled(full)) throw new Error(`the method ${full} is the brain's own`);
			handle(full, (params) => {
				const by = caller();
				if (by !== (device() ?? "host")) return relay.exit(() => handler(params));
				const call = { window: by as string | undefined };
				return relay.run(call, async () => {
					try {
						const result = handler(params);
						return result instanceof Promise ? await result : result;
					} finally {
						call.window = undefined;
					}
				});
			}, about, { hostOnly: options?.hostOnly === true });
			stops.push(() => unhandle(full));
		},
		topic(part, initial = null) {
			named(part, "the topic");
			const full = `${name}/${part}`;
			if (topics.includes(full)) throw new Error(`${name}.mjs adds the topic ${full} twice`);
			topics.push(full);
			if (live) {
				seed(full, initial);
				// A topic that was there before keeps its last value until the file sets it again.
			}
			return {
				set: (value: Json) => void (live && !stopped && publish(full, value)),
				get: () => (live ? current(full).value : initial),
			};
		},
		tool(spec) {
			named(spec?.name, "the tool", TOOL_PART);
			if (typeof spec.description !== "string" || spec.description.trim() === "") throw new Error(`the tool ${spec.name} of ${name}.mjs needs a description`);
			if (spec.parameters === null || typeof spec.parameters !== "object") throw new Error(`the tool ${spec.name} of ${name}.mjs needs parameters, built with brain.schema`);
			if (typeof spec.execute !== "function") throw new Error(`the tool ${spec.name} of ${name}.mjs needs an execute function`);
			if (tools.some((one) => one.name === spec.name)) throw new Error(`${name}.mjs adds the tool ${spec.name} twice`);
			tools.push(spec);
		},
		instructions(given) {
			sections.push(typeof given === "function" ? given : () => given);
		},
		// While a publish checks the file nothing runs: a call is never answered, so work started at setup waits.
		call(method, params = {}, source) {
			const visitor = source?.visitor;
			if (!live) return new Promise<Json>(() => undefined);
			// A visitor can only subdivide this file’s own identity, never name a device or another writer.
			if (visitor !== undefined && (typeof visitor !== "string" || !/^[\w-]{1,100}$/.test(visitor)))
				return Promise.reject(Error("Invalid visitor id"));
			const window = method.startsWith("multiplayer.") && relay.getStore()?.window;
			const by = visitor === undefined ? window || `addition:${name}` : `addition:${name}:visitor:${visitor}`;
			return as(by, () => invoke(method, params));
		},
		follow(topic, onValue) {
			if (!live) return;
			void (async () => {
				let rev = 0;
				while (!stopped) {
					// Like a window, load stored topics before waiting: a bare wait creates a null first value.
					const next = await follow(topic, rev);
					if (stopped) return;
					rev = next.rev;
					try {
						relay.exit(() => onValue(next.value));
					} catch (error) {
						console.error(`${name}.mjs, following ${topic}: ${String(error)}`);
					}
				}
			})().catch((error) => {
				if (!stopped) console.error(`${name}.mjs, following ${topic}: ${String(error)}`);
			});
		},
		every(ms, work) {
			if (!live) return;
			const timer = setInterval(() => {
				Promise.resolve()
					.then(() => relay.exit(work))
					.catch((error) => console.error(`${name}.mjs, on its timer: ${String(error)}`));
			}, Math.max(SHORTEST, ms));
			stops.push(() => clearInterval(timer));
		},
		onStop(work) {
			if (live) stops.push(work);
		},
		model: (given) => give("model", given),
		afterTool: (given) => give("afterTool", given),
		beforeTool: (given) => give("beforeTool", given),
		afterResponse: (given) => give("afterResponse", given),
		beforeRequest: (given) => give("beforeRequest", given),
		beforeProviderRequest: (given) => give("beforeProviderRequest", given),
		onYield: (given) => give("onYield", given),
		afterRun: (given) => give("afterRun", given),
		afterAnswer: (given) => give("afterAnswer", given),
		afterTools: (given) => give("afterTools", given),
		beforeCompact: (given) => give("beforeCompact", given),
		beforeSend: (given) => give("beforeSend", given),
		title: (given) => give("title", given),
		conversation: (given) => give("conversation", given),
		shell: (given) => give("shell", given),
		wrapTool: (target, change) => wrapping("tool", target, change),
		wrapSection: (target, change) => wrapping("section", target, change),
	};
	return { brain, methods, topics, tools, sections, stops, hooks, wraps };
}

/** Calls a file's function, giving up after `SETUP`. */
export async function setUp(module: { default?: unknown }, brain: Addition): Promise<void> {
	if (typeof module.default !== "function") throw new Error(`${brain.name}.mjs must default-export a function that takes \`brain\``);
	let timer: NodeJS.Timeout | undefined;
	try {
		await Promise.race([
			Promise.resolve(module.default(brain)),
			new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`it took longer than ${SETUP / 1000} seconds to start`)), SETUP))),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/** The files of a copy of the app, by name. */
export const additionFiles = (directory: string): string[] =>
	existsSync(join(directory, FOLDER))
		? readdirSync(join(directory, FOLDER))
				.filter((file) => file.endsWith(".mjs"))
				.sort()
		: [];

/** What a hook handed on (`Work`), as its durable task holds it. */
type WorkInput = { file: string; method: string; params: Record<string, Json>; chat: number; space: string | null; text: string; kind: "yield" | "answer" | "tools" };
/** A method of the file that handed it on is called, as the file's own work; its answer decides what the run does next. */
const WorkTask = defineTask<WorkInput, { phase: "run" }, Json, object>({
	name: "app.addition-work",
	version: 1,
	initial: () => ({ phase: "run" }),
	phases: {
		run: async (task, runtime, context) => {
			const { file, method, params, chat, space, text: said, kind } = task.input;
			let answer: unknown = null;
			try {
				if (!loaded.some((one) => one.report.file === file && one.report.error === null && one.report.methods.includes(method))) throw new Error(`${method} is not a method of brain/${file} now`);
				const stopped = new Promise<never>((_, reject) => runtime.signal.addEventListener("abort", () => reject(new Error("stopped")), { once: true }));
				answer = await Promise.race([as(`addition:${file.replace(/\.mjs$/, "")}`, () => invoke(method, { ...params, chat, space, text: said })), stopped]);
			} catch (error) {
				if (runtime.signal.aborted) throw error;
				console.error(`${file}, the work ${method}: ${error instanceof Error ? error.message : String(error)}`);
			}
			const words = (field: string) => (isObject(answer) && typeof answer[field] === "string" && (answer[field] as string).trim() !== "" ? `${FROM_APP} ${(answer[field] as string).trim()} (brain/${file})` : undefined);
			const go = kind === "yield" ? words("continue") : undefined;
			const tell = kind === "tools" ? words("steer") : kind === "answer" ? words("followUp") : undefined;
			const result: Json = kind === "yield" ? (go === undefined ? null : { continue: go }) : kind === "tools" && isObject(answer) && answer.terminate === true ? { terminate: true } : null;
			const handle = tell === undefined ? undefined : await runtime.conversation(runtime.conversationId, context);
			await runtime.commit(async (tx) => {
				if (handle !== undefined && tell !== undefined) await handle.admit(tx, { type: "input", content: tell, whenBusy: kind === "tools" ? "steer" : "followUp" }).catch((error: unknown) => console.error(`${file}, telling the agent: ${String(error)}`));
				return { status: "terminal", outcome: { status: "completed", result } };
			}, context);
		},
	},
	abort: async (_task, runtime, context) => {
		await runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted", reason: "stopped" } }), context);
	},
});

/** The tasks of what the files' hooks of `kind` hand on: each `{ work }` of one file, its methods named after it. */
function works(one: Loaded, said: unknown, input: Omit<WorkInput, "file" | "method" | "params">): ReturnType<typeof hookTask>[] {
	if (!isObject(said) || said.work === undefined) return [];
	const list = (Array.isArray(said.work) ? said.work : [said.work]) as unknown[];
	const base = one.report.file.replace(/\.mjs$/, "");
	return list.flatMap((work) => {
		if (!isObject(work) || typeof work.method !== "string") return [];
		const method = work.method.startsWith(`${base}.`) ? work.method : `${base}.${work.method}`;
		if (!one.report.methods.includes(method)) {
			console.error(`${one.report.file} handed on ${method}, which is not one of its methods; it is passed over`);
			return [];
		}
		return [hookTask(WorkTask, { ...input, file: one.report.file, method, params: (isObject(work.params) ? work.params : {}) as Record<string, Json> } as never)];
	});
}

let registry: Registry | undefined;
/** The space of a conversation, for what a tool and a hook are told; set by `startAdditions`. */
let spaceOf: (chat: number) => string | undefined = () => undefined;
let loaded: Loaded[] = [];
/** Loads run one after the other: a publish during a load waits for it. */
let queue: Promise<void> = Promise.resolve();

/** Where the agent's tools and instructions go. Call it once, before the first load. */
export function startAdditions(
	into: Registry,
	about: {
		spaceOf: (chat: number) => string | undefined;
		windowOf: (model: string) => number | undefined;
		/** Where a conversation works and what it was told to keep to there. */
		workOf: (chat: number) => { cwd: string; instructions: string | null };
		agentDevice?: typeof agentDevice;
		/** The agent a tool's child run (`call.run`) is made with, as `agent.run` makes one; none: tools cannot start runs. */
		childAgent?: (ask: ChildRun) => Promise<AgentChange>;
		/** Told of each child run once it is submitted, to record it. */
		childStarted?: (run: ChildStarted) => void;
	} & Acts,
): void {
	registry = into;
	spaceOf = (chat) => about.spaceOf(chat) ?? childSpaces.get(chat);
	agentDevice = about.agentDevice;
	childAgent = about.childAgent;
	childStarted = about.childStarted;
	acts = { move: about.move, goOn: about.goOn };
	const where = (conversation: unknown): Where => {
		const chat = Number(conversation);
		return { chat, space: about.spaceOf(chat) ?? null };
	};
	seed("brain-additions", []);
	// One hook for every file's `brain.afterTool`, so loading a file anew does not touch the registry for it.
	into.install(
		defineExtension({
			name: "additions-after-tool",
			tasks: [WorkTask],
			hooks: [
				hook(ToolTask, {
					beforeTool: async (call, api, context) => {
						await ready();
						if (giving("beforeTool").length === 0) return undefined;
						const chat = Number(api.conversationId);
						// The model the conversation runs on, so a file can decide by it (`seed/brain/context-gc.mjs`).
						const agent = await Promise.resolve()
							.then(() => api.snapshot(AgentDoc, api.conversationId as ConversationId, context))
							.catch(() => undefined);
						const asked: Omit<ToolCallAsked, "woken" | "memo"> = {
							chat,
							space: about.spaceOf(chat) ?? null,
							tool: call.name,
							args: (call.arguments ?? {}) as Record<string, Json>,
							nested: call.parent !== undefined,
							model: agent?.model === undefined ? null : `${agent.model.provider}/${agent.model.modelId}`,
							call: call.id,
						};
						const decision = await beforeTool(asked, (file) => ({
							woken: async (key) => {
								const state = await api.readSignal(Wake, keyOf(file, String(key)), context);
								return state === undefined ? null : state.kind === "expired" ? { expired: true } : { value: (state.value ?? null) as Json };
							},
							memo: async (name, value) => {
								const key = `addition.${file}.gate.${String(name)}`;
								return ((value === undefined ? await api.memo(key, context) : await api.memo(key, value as never, context)) ?? undefined) as Json | undefined;
							},
						}));
						if (decision === undefined) return undefined;
						if ("sleep" in decision) {
							const signals = (decision.sleep.keys ?? []).map((key) => Wake.key(keyOf(decision.file, String(key))));
							return { sleep: { ...(signals.length > 0 ? { signals } : {}), ...(decision.sleep.until === undefined ? {} : { until: decision.sleep.until }) } };
						}
						return "block" in decision ? { block: decision.block } : { arguments: decision.args as JsonObject };
					},
					afterTool: async (call, result, api, context) => {
						// A call a running tool made (code mode) is part of that call, not a step of its own.
						if (call.parent !== undefined) return undefined;
						const chat = Number(api.conversationId);
						// The agent did something since it last answered: a run kept going by `onYield` is not looping.
						runOf(chat).yields = 0;
						if (giving("afterTool").length === 0) return undefined;
						let use: ToolCallDone["context"] = null;
						try {
							const page = await api.entries({ order: "descending" }, 40, undefined, context);
							// The newest reply with usage, unless a compaction came after it: then the context is the
							// summary and what it kept, estimated as the window's meter does (`compactedSize` in chat.ts).
							const at = page.items.findIndex((entry) => entry.model?.[0]?.role === "assistant" && ((entry.model[0] as AssistantMessage).usage?.totalTokens ?? 0) > 0);
							const reply = at < 0 ? undefined : (page.items[at]?.model?.[0] as AssistantMessage);
							if (reply !== undefined) {
								const model = `${reply.provider}/${reply.model}`;
								const usage = reply.usage;
								use = { used: usage.input + usage.cacheRead + usage.cacheWrite + usage.output, window: about.windowOf(model) ?? null, model };
								const compaction = page.items.slice(0, at).find((entry) => CompactionEntry.is(entry));
								if (compaction !== undefined) {
									const kept = compaction.head === undefined ? [] : (await api.entries({ minEntryId: compaction.head, maxEntryId: compaction.id, order: "ascending" }, 400, undefined, context)).items;
									use = { ...use, used: compactedSize([...kept, compaction], compaction) };
								}
							}
						} catch (error) {
							console.error(`additions, reading the context of chat ${chat}: ${String(error)}`);
						}
						const work = about.workOf(chat);
						const done: ToolCallDone = {
							chat,
							space: about.spaceOf(chat) ?? null,
							tool: call.name,
							args: (call.arguments ?? {}) as Record<string, Json>,
							failed: result.isError === true,
							cwd: work.cwd,
							instructions: work.instructions,
							context: use,
						};
						const { notes, output, failed, details } = await afterTool(done);
						if (notes.length === 0 && output === undefined && failed === undefined && details === undefined) return undefined;
						return {
							...result,
							...(output === undefined ? {} : { output: [{ type: "text" as const, text: output }] }),
							...(failed === undefined ? {} : { isError: failed }),
							...(details === undefined ? {} : { details: details as never }),
							diagnostics: [...(result.diagnostics ?? []), ...notes.map((message) => ({ severity: "info" as const, code: NOTE_CODE, message }))],
						};
					},
				}),
				hook(GenerationTask, {
					beforeRequest: async (request, api) => {
						const messages = await chain("beforeRequest", "messages", { ...where(api.conversationId), messages: request.messages });
						return messages === undefined ? undefined : { messages: messages as Message[] };
					},
					beforeProviderRequest: async (request, api) => {
						const payload = await chain("beforeProviderRequest", "payload", {
							...where(api.conversationId),
							model: `${request.model.provider}/${request.model.id}`,
							payload: request.payload as Json,
						});
						return payload === undefined ? undefined : { payload };
					},
					afterResponse: async (message, api, context) => {
						const files = giving("afterResponse");
						if (files.length === 0) return;
						const at = where(api.conversationId);
						const failed = message.stopReason === "error";
						let response: Reply["response"] = null;
						try {
							const session = (await api.snapshot(ProviderDoc, api.conversationId, context))?.sessionId;
							response = session === undefined ? null : (heard.get(session) ?? null);
						} catch (error) {
							console.error(`additions, reading the provider's answer of chat ${at.chat}: ${String(error)}`);
						}
						const reply: Reply = {
							...at,
							response,
							model: `${message.provider}/${message.model}`,
							failed,
							error: failed ? (message.errorMessage ?? "the model failed") : null,
							stopReason: message.stopReason,
							usage: { input: message.usage.input, output: message.usage.output, cacheRead: message.usage.cacheRead, cacheWrite: message.usage.cacheWrite, cost: message.usage.cost.total },
							text: textOf(message),
						};
						const run = runOf(at.chat);
						if (!failed) run.moves = 0;
						for (const one of files) {
							const said = await ask(one, "afterResponse", "after a reply", reply);
							if (message.provider === "spaces-borrowed" || !failed || !isObject(said) || typeof said.model !== "string" || said.model === reply.model) continue;
							if (run.moves >= SWITCHES) {
								console.error(`${one.report.file} asked to move chat ${at.chat} to ${said.model}, but it moved ${SWITCHES} times in a row without a good reply; it stays`);
								return;
							}
							try {
								await acts?.move(at.chat, said.model);
								run.moves += 1;
								run.moved = true;
								console.error(`${one.report.file} moved chat ${at.chat} from ${reply.model} to ${said.model} after: ${reply.error}`);
							} catch (error) {
								console.error(`${one.report.file} asked to move chat ${at.chat} to ${said.model}: ${String(error)}`);
							}
							return;
						}
					},
					afterTools: async (_assistant, results, api, context) => {
						const files = giving("afterTools");
						if (files.length === 0) return undefined;
						const at = where(api.conversationId);
						const tools: { tool: string; failed: boolean }[] = [];
						for (const id of results) {
							const message = (await api.entry(id, context).catch(() => undefined))?.model?.[0];
							if (message?.role === "toolResult") tools.push({ tool: message.toolName, failed: message.isError });
						}
						const tasks = (await Promise.all(files.map(async (one) => works(one, await ask(one, "afterTools", "after a round of tools", { ...at, tools }), { ...at, text: "", kind: "tools" })))).flat();
						return tasks.length === 0 ? undefined : { tasks };
					},
					onYield: async (answer, api) => {
						const files = giving("onYield");
						if (files.length === 0) return undefined;
						const at = where(api.conversationId);
						const run = runOf(at.chat);
						if (run.yields >= IN_A_ROW) return undefined;
						for (const one of files) {
							const said = await ask(one, "onYield", "when the model stopped", { ...at, text: textOf(answer) });
							const tasks = works(one, said, { ...at, text: textOf(answer), kind: "yield" });
							if (tasks.length > 0) {
								run.yields += 1;
								return { kind: "tasks" as const, tasks };
							}
							if (typeof said !== "string" || said.trim() === "") continue;
							run.yields += 1;
							return { kind: "continue" as const, continue: `${FROM_APP} ${said.trim()} (brain/${one.report.file})` };
						}
						return undefined;
					},
				}),
				hook(CompactionTask, {
					beforeCompact: async (compaction, api) => {
						const files = giving("beforeCompact");
						if (files.length === 0) return undefined;
						const asked = { ...where(api.conversationId), model: compaction.model ? `${compaction.model.provider}/${compaction.model.id}` : "", reason: String(compaction.reason), instructions: compaction.instructions ?? null, messages: compaction.messages };
						for (const one of files) {
							const said = await ask(one, "beforeCompact", "before a compaction", asked, 30_000);
							if (!isObject(said)) continue;
							if (said.decline === true) return { kind: "decline" as const };
							if (typeof said.summary === "string" && said.summary.trim() !== "") return { kind: "summary" as const, summary: said.summary };
							if (said.native === true && compaction.model) return compactCodex(compaction, api.models);
						}
						return undefined;
					},
				}),
			],
		}),
	);
	// A promise an addition left failing, or an error thrown from its own timer, would end the brain, and with it every
	// conversation and the window's data. One whose stack runs through an addition's file is put on that file instead;
	// anything else ends the brain as before.
	const folder = `${pathToFileURL(join(LIVE, FOLDER)).href}/`;
	const blame = (reason: unknown): boolean => {
		const stack = reason instanceof Error ? (reason.stack ?? "") : "";
		const at = stack.indexOf(folder);
		if (at < 0) return false;
		const file = /^[^?:\s)]+/.exec(stack.slice(at + folder.length))?.[0] ?? "";
		const message = reason instanceof Error ? reason.message : String(reason);
		console.error(`${file}: ${message}`);
		const one = loaded.find((entry) => entry.report.file === file);
		if (one !== undefined) {
			one.report = { ...one.report, error: `Failed while running: ${message}` };
			one.guarding = true;
			publish("brain-additions", loaded.map((entry) => entry.report) as unknown as Json);
		}
		return true;
	};
	process.on("unhandledRejection", (reason) => {
		if (!blame(reason)) throw reason;
	});
	process.on("uncaughtException", (error) => {
		if (blame(error)) return;
		console.error(error);
		brainCrashed(error);
		process.exit(1);
	});
}

/** Whether a method is one a loaded addition added (`<file>.<part>`), so an updater may call it (`updates.ts`). */
export const addedMethod = (method: string): boolean => loaded.some((one) => one.report.methods.includes(method));

/**
 * Settles once the files are loaded, and again after each reload. A gate asked meanwhile waits for it: the engine runs
 * the gates again when it reopens and when the registry changes (as a reload does), and a call held by a file's gate
 * must not run because that file was not loaded yet.
 */
let firstLoaded: () => void = () => undefined;
const first = new Promise<void>((resolve) => (firstLoaded = resolve));
async function ready(): Promise<void> {
	await first;
	for (let loading = queue; ; loading = queue) {
		await loading.catch(() => undefined);
		if (loading === queue) return;
	}
}

/** Loads the published copy's files anew. `stamp` names the copy, so a changed file is read again. */
export const loadAdditions = (stamp: string): Promise<void> => {
	// A publish asked from a phone loads files whose timers and follows then run on for days: they are this computer's.
	const anew = () => asThisComputer(() => as("host", () => load(stamp)));
	queue = queue.then(anew, anew);
	void queue.finally(firstLoaded);
	return queue;
};

/**
 * Loads what changed since the last load: a file that holds what it held keeps running, with what it keeps in memory
 * (a question held, a timer under way); a changed one stops and loads anew; a gone one stops (gate-4 of the publish
 * sweep). The order stays the files' alphabetical order, which hooks are asked in.
 */
async function load(stamp: string): Promise<void> {
	const files = additionFiles(LIVE);
	const sums = new Map(files.map((file) => [file, sumOf(join(LIVE, FOLDER, file))]));
	const before = new Map(loaded.map((one) => [one.report.file, one]));
	for (const one of loaded) if (one.sum === undefined || one.sum !== sums.get(one.report.file) || one.report.error !== null) await stop(one);
	const next: Loaded[] = [];
	for (const file of files) {
		const kept = before.get(file);
		const sum = sums.get(file);
		if (kept !== undefined && kept.sum !== undefined && kept.sum === sum && kept.report.error === null) next.push(kept);
		else next.push({ ...(await loadOne(join(LIVE, FOLDER, file), stamp)), sum });
	}
	loaded = next;
	holdAnswers();
	publish("brain-additions", loaded.map((one) => one.report) as unknown as Json);
}

/**
 * The engine's `afterRun` holds every run that answered for the hooks it asks, so it is installed only while a file
 * gives `brain.afterAnswer`: with none, a run ends at its answer exactly as before.
 */
const AFTER_ANSWER = "additions-after-answer";
let holding = false;
function holdAnswers(): void {
	const wanted = giving("afterAnswer").length > 0;
	if (registry === undefined || wanted === holding) return;
	holding = wanted;
	if (!wanted) return registry.uninstall({ name: AFTER_ANSWER } as Extension);
	registry.install(
		defineExtension({
			name: AFTER_ANSWER,
			hooks: [
				hook(GenerationTask, {
					afterRun: async (run, api, context) => {
						const chat = Number(api.conversationId);
						const at = { chat, space: spaceOf(chat) ?? null };
						const message = (await api.entry(run.answer, context).catch(() => undefined))?.model?.[0];
						const said = message?.role === "assistant" ? textOf(message) : "";
						const tasks = (await Promise.all(giving("afterAnswer").map(async (one) => works(one, await ask(one, "afterAnswer", "after an answer", { ...at, text: said }), { ...at, text: said, kind: "answer" })))).flat();
						return tasks.length === 0 ? undefined : { tasks };
					},
				}),
			],
		}),
	);
}

/** What a file holds, as a short hash; undefined when it cannot be read, so it is loaded anew. */
function sumOf(path: string): string | undefined {
	try {
		return createHash("sha1").update(readFileSync(path)).digest("hex");
	} catch {
		return undefined;
	}
}

async function loadOne(path: string, stamp: string): Promise<Loaded> {
	const file = basename(path);
	const name = file.slice(0, -".mjs".length);
	const empty = { file, methods: [], topics: [], tools: [], instructions: false, model: false, afterTool: false, beforeTool: false, hooks: [] };
	if (!NAME.test(name)) return { report: { ...empty, error: `Not loaded: the name of ${file} must be lowercase letters, digits and "-"` }, stops: [], hooks: {} };
	const made = addition(name, true);
	try {
		// The copy's name in the address makes a file that changed be read again; one that did not is read again too,
		// which costs a little memory per publish until the brain restarts.
		const module = (await import(`${pathToFileURL(path).href}?v=${encodeURIComponent(stamp)}`)) as { default?: unknown };
		await setUp(module, made.brain);
	} catch (error) {
		for (const work of made.stops.reverse()) await Promise.resolve().then(work).catch(() => undefined);
		const message = error instanceof Error ? error.message : String(error);
		console.error(`${file} was not loaded: ${message}`);
		return { report: { ...empty, error: `Not loaded: ${message}` }, stops: [], hooks: {} };
	}
	const loadedOne: Loaded = {
		report: {
			file,
			methods: made.methods,
			topics: made.topics,
			tools: made.tools.map((one) => `${name}_${one.name}`),
			instructions: made.sections.length > 0,
			model: made.hooks.model !== undefined,
			afterTool: made.hooks.afterTool !== undefined,
			beforeTool: made.hooks.beforeTool !== undefined,
			hooks: HOOKS.filter((kind) => !["model", "afterTool", "beforeTool"].includes(kind) && made.hooks[kind] !== undefined),
			wraps: made.wraps.map((one) => `${one.kind}:${one.target}`),
			error: null,
		},
		stops: made.stops,
		hooks: made.hooks,
	};
	if (registry !== undefined && (made.tools.length > 0 || made.sections.length > 0 || made.wraps.length > 0)) {
		loadedOne.extension = defineExtension({
			name: `addition-${name}`,
			// Code mode groups the file's tools under its name (`describeNamespace("<name>")` in a script).
			...(made.tools.length > 0 ? { namespace: { name, description: `Tools added by ${file}` } } : {}),
			tools: made.tools.map((spec) =>
				defineTool({
					name: `${name}_${spec.name}`,
					description: spec.description,
					parameters: spec.parameters as schema.Schema<Record<string, Json>>,
					...toolOptions(spec, file),
					execute: async (args, api, context) => returned(await spec.execute(args as Record<string, Json>, callNow(api, context, file)), file, spec.structuredOutput !== undefined) as never,
				}),
			),
			wraps: made.wraps.map((one) => (one.kind === "tool" ? toolWrap(file, one.target, one.change) : sectionWrap(file, one.target, one.change))),
			sections: made.sections.map((render, index) =>
				section(`addition_${name.replaceAll("-", "_")}${index === 0 ? "" : `_${index + 1}`}`, () => {
					try {
						return render() || undefined;
					} catch (error) {
						return `(${file} could not say its instructions: ${String(error)})`;
					}
				}),
			),
		});
		registry.install(loadedOne.extension);
	}
	return loadedOne;
}

/** The engine's options of a tool, from what an addition's tool says of itself; what it leaves out stays the default. */
function toolOptions(spec: ToolSpec, file: string): Partial<ToolRegistration> {
	const prepare = spec.prepareArguments;
	return {
		...(spec.deferred === true ? { deferred: true as const } : {}),
		...(Array.isArray(spec.callers) && spec.callers.length > 0 ? { callers: spec.callers.filter((one) => one === "model" || one === "tools") } : {}),
		...(isObject(spec.outputLimits) ? { outputLimits: spec.outputLimits } : {}),
		...(spec.replay === "safe" || spec.replay === "unsafe" ? { replay: spec.replay } : {}),
		...(spec.executionMode === "parallel" || spec.executionMode === "sequential" ? { executionMode: spec.executionMode } : {}),
		...(spec.structuredOutput !== undefined ? { structuredOutputSchema: spec.structuredOutput as object } : {}),
		...(typeof prepare === "function"
			? {
					// One that throws or answers something that is not an object leaves the arguments as the model sent them.
					prepareArguments: (args: unknown) => {
						try {
							const fixed = prepare(structuredClone(args) as Record<string, Json>);
							return (isObject(fixed) ? fixed : args) as never;
						} catch (error) {
							console.error(`${file}, preparing the arguments of ${spec.name}: ${error instanceof Error ? error.message : String(error)}`);
							return args as never;
						}
					},
				}
			: {}),
	};
}

async function stop(one: Loaded): Promise<void> {
	if (one.extension !== undefined) registry?.uninstall(one.extension);
	for (const work of one.stops.reverse()) await Promise.resolve().then(work).catch((error) => console.error(`${one.report.file}, stopping: ${String(error)}`));
}

/**
 * Asks one file's hook, giving up after `limit` milliseconds. A hook that throws or takes too long answers nothing,
 * and the log says which file and why.
 */
async function ask<K extends HookName>(one: Loaded, kind: K, what: string, args: Parameters<NonNullable<Hooks[K]>>[0], limit = CHOOSING): Promise<unknown> {
	const given = one.hooks[kind] as ((value: typeof args) => unknown) | undefined;
	if (given === undefined || !answers(one, kind)) return undefined;
	let timer: NodeJS.Timeout | undefined;
	try {
		return await Promise.race([
			Promise.resolve().then(() => given(args)),
			new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`it took longer than ${limit / 1000} seconds`)), limit))),
		]);
	} catch (error) {
		console.error(`${one.report.file}, ${what}: ${error instanceof Error ? error.message : String(error)}`);
		return undefined;
	} finally {
		clearTimeout(timer);
	}
}
/**
 * What a file decides about what may run and what is sent. These stay in force when the same file fails while running:
 * one rejected promise in its background work must not switch off a guard on tools.
 */
const GUARDS: ReadonlySet<HookName> = new Set(["beforeTool", "model", "shell", "beforeRequest", "beforeProviderRequest"]);
const answers = (one: Loaded, kind: HookName) => one.report.error === null || (one.guarding === true && GUARDS.has(kind));
const giving = (kind: HookName) => loaded.filter((one) => one.hooks[kind] !== undefined && answers(one, kind));
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The model the additions choose for a conversation, with the file that chose it; nothing when none does. `usable`
 * says whether a model can be used: a file that names one that cannot is passed over, and said so in the log.
 */
export async function chooseModel(turn: Turn, usable: (model: string) => boolean): Promise<(Choice & { file: string }) | undefined> {
	for (const one of giving("model")) {
		const chosen = await ask(one, "model", "choosing a model", turn);
		if (chosen === undefined || chosen === null || chosen === "") continue;
		if (typeof chosen === "string" && usable(chosen)) return { model: chosen, file: one.report.file };
		if (isObject(chosen)) {
			const choice = choiceOf(chosen);
			if (choice.model !== undefined && !usable(choice.model)) {
				console.error(`${one.report.file} chose the model ${JSON.stringify(choice.model)}, which cannot be used; it is passed over`);
				continue;
			}
			if (Object.keys(choice).length > 0) return { ...choice, file: one.report.file };
		}
		console.error(`${one.report.file} chose ${JSON.stringify(chosen)}, which is no model it can run on; it is passed over`);
	}
	return undefined;
}

/** A filter of tools as a caller gives it: a list of names, or `{ remove: [names] }`; undefined for anything else. */
export function toolNames(value: unknown): ToolNames | undefined {
	const names = (list: unknown) => (Array.isArray(list) && list.every((name) => typeof name === "string" && name !== "") ? (list as string[]) : undefined);
	if (Array.isArray(value)) return names(value);
	if (isObject(value) && Object.keys(value).length === 1) {
		const remove = names(value.remove);
		return remove === undefined ? undefined : { remove };
	}
	return undefined;
}

/** The fields of a chooser's answer that can be used; the rest is left out. */
function choiceOf(given: Record<string, unknown>): Choice {
	const tools = toolNames(given.tools);
	const modelTools = toolNames(given.modelTools);
	return {
		...(typeof given.model === "string" && given.model !== "" ? { model: given.model } : {}),
		...(typeof given.thinkingLevel === "string" && given.thinkingLevel !== "" ? { thinkingLevel: given.thinkingLevel } : {}),
		...(tools === undefined ? {} : { tools }),
		...(modelTools === undefined ? {} : { modelTools }),
	};
}

/**
 * What the files add to a shell command before it runs: their prefixes, one after another, and their variables,
 * a later file's winning. A file that throws or takes longer than two seconds adds nothing.
 */
export async function shellPrepare(execution: BashExecution, chat: number): Promise<void> {
	for (const one of giving("shell")) {
		const said = await ask(one, "shell", "before a shell command", { chat, space: spaceOf(chat) ?? null, command: execution.command, cwd: execution.cwd });
		if (!isObject(said)) continue;
		if (typeof said.prefix === "string" && said.prefix.trim() !== "") execution.command = `${said.prefix}\n${execution.command}`;
		if (isObject(said.env))
			for (const [name, value] of Object.entries(said.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && typeof value === "string") execution.env[name] = value;
	}
}

/**
 * What the files say after a tool call: the notes, in the order of the files, and the output the agent reads instead
 * of the result's, the last file's that gives one. They are asked together, each for two seconds at most; one that
 * fails adds nothing.
 */
export async function afterTool(call: ToolCallDone): Promise<{ notes: string[]; output?: string; failed?: boolean; details?: Json }> {
	const said = await Promise.all(giving("afterTool").map((one) => ask(one, "afterTool", "after a tool call", call)));
	const notes: string[] = [];
	let output: string | undefined;
	let failed: boolean | undefined;
	let details: Json | undefined;
	for (const one of said) {
		const note = typeof one === "string" ? one : isObject(one) && typeof one.note === "string" ? one.note : undefined;
		if (note !== undefined && note.trim() !== "") notes.push(note.trim());
		if (isObject(one) && typeof one.output === "string") output = one.output;
		// The last file that says wins, as for the output.
		if (isObject(one) && typeof one.failed === "boolean") failed = one.failed;
		if (isObject(one) && one.details !== undefined) details = one.details as Json;
	}
	return { notes, ...(output === undefined ? {} : { output }), ...(failed === undefined ? {} : { failed }), ...(details === undefined ? {} : { details }) };
}

/**
 * What the files say before a tool call: a block (the first wins), else the arguments as the files changed them, one
 * after another in alphabetical order; nothing when none had anything to say. A file that throws, takes longer than
 * two seconds or answers something else is passed over, so the call runs: a broken file never stops the agent.
 */
export async function beforeTool(
	call: Omit<ToolCallAsked, "woken" | "memo">,
	reads: (file: string) => Pick<ToolCallAsked, "woken" | "memo"> = () => ({ woken: async () => null, memo: async () => undefined }),
): Promise<{ block: string } | { args: Record<string, Json> } | { sleep: Hold; file: string } | undefined> {
	let args = call.args;
	let changed = false;
	for (const one of giving("beforeTool")) {
		const decision = await ask(one, "beforeTool", "before a tool call", { ...call, ...reads(one.report.file), args });
		if (decision === undefined || decision === null) continue;
		if (!isObject(decision)) {
			console.error(`${one.report.file}, before a tool call: it answered ${JSON.stringify(decision)}, not { block } or { args }; the call runs`);
			continue;
		}
		if (typeof decision.block === "string" && decision.block.trim() !== "") return { block: `${decision.block.trim()} (brain/${one.report.file})` };
		if (isObject(decision.sleep)) {
			const keys = Array.isArray(decision.sleep.keys) ? decision.sleep.keys.filter((key): key is string => typeof key === "string" && key !== "") : [];
			const until = typeof decision.sleep.until === "number" && Number.isFinite(decision.sleep.until) ? decision.sleep.until : undefined;
			if (keys.length > 0 || until !== undefined) return { sleep: { keys, ...(until === undefined ? {} : { until }) }, file: one.report.file };
			console.error(`${one.report.file}, before a tool call: a sleep needs keys or until; the call runs`);
		}
		if (isObject(decision.args)) {
			args = decision.args as Record<string, Json>;
			changed = true;
		}
	}
	return changed ? { args } : undefined;
}

/** What the model is told of a message: the text as the files left it, one after another; nothing when none changed it. */
export async function beforeSend(message: Sending): Promise<string | undefined> {
	let text = message.text;
	let changed = false;
	for (const one of giving("beforeSend")) {
		const said = await ask(one, "beforeSend", "before a message", { ...message, text });
		if (isObject(said) && typeof said.text === "string") {
			text = said.text;
			changed = true;
		}
	}
	return changed ? text : undefined;
}

/** The title the files give a new conversation, the first that gives one; nothing when none does. */
export async function titleFor(naming: Naming): Promise<string | undefined> {
	for (const one of giving("title")) {
		const said = await ask(one, "title", "naming a conversation", naming);
		if (typeof said === "string" && said.trim() !== "") return said.trim();
	}
	return undefined;
}

/** The conversation the files choose for a message to a space: an id, "new", or nothing for the space's own choice. */
export async function chooseConversation(choosing: Choosing): Promise<number | "new" | undefined> {
	for (const one of giving("conversation")) {
		const said = await ask(one, "conversation", "choosing a conversation", choosing);
		if (said === undefined || said === null) continue;
		if (said === "new" || (typeof said === "number" && choosing.chats.some((chat) => chat.id === said))) return said;
		console.error(`${one.report.file} chose the conversation ${JSON.stringify(said)}, which is not one of the space ${choosing.space}'s; it is passed over`);
	}
	return undefined;
}

/** Each file in order changes what the one before left: the messages of a request, or its payload. */
async function chain<K extends "beforeRequest" | "beforeProviderRequest", F extends "messages" | "payload">(kind: K, field: F, start: Parameters<NonNullable<Hooks[K]>>[0]): Promise<unknown> {
	let value = (start as Record<string, unknown>)[field];
	let changed = false;
	for (const one of giving(kind)) {
		const said = await ask(one, kind, kind === "beforeRequest" ? "before a request" : "before a provider request", { ...start, [field]: value } as typeof start);
		if (isObject(said) && field in said && said[field] !== undefined && (field === "payload" || Array.isArray(said[field]))) {
			value = said[field];
			changed = true;
		}
	}
	return changed ? value : undefined;
}

/** Tells the files that a run ended; what they do then is theirs, and nothing waits for it. */
function toldRunEnded(run: Parameters<AfterRun>[0]): void {
	for (const one of giving("afterRun")) void ask(one, "afterRun", "after a run", run, 60_000);
}

/** What a conversation's run is, for the hooks that keep count: how often it was kept going, and moved. */
const runs = new Map<number, { yields: number; moves: number; moved: boolean }>();
const runOf = (chat: number) => {
	let run = runs.get(chat);
	if (run === undefined) runs.set(chat, (run = { yields: 0, moves: 0, moved: false }));
	return run;
};

/**
 * The last HTTP answer of a provider to each conversation's requests, by the provider session id the engine sends
 * with them (`pi.provider`): the engine passes no `onResponse` of pi-ai's on, so `heardModels` adds one to every
 * request. The newest `HEARD` are kept.
 */
const heard = new Map<string, { status: number; headers: Record<string, string> }>();
const HEARD = 256;
function hear(session: unknown, response: ProviderResponse): void {
	if (typeof session !== "string") return;
	heard.delete(session);
	heard.set(session, { status: response.status, headers: { ...response.headers } });
	if (heard.size > HEARD) heard.delete(heard.keys().next().value as string);
}

/**
 * The models the harness streams with, each request also telling `hear` its provider's status and headers (and
 * still any `onResponse` the request had). Everything else is the models' own.
 */
export function heardModels<M extends Models>(models: M): M {
	const listen = (options?: SimpleStreamOptions): SimpleStreamOptions => {
		const own = options?.onResponse;
		return {
			...options,
			onResponse: async (response, model) => {
				hear(options?.sessionId, response);
				await own?.(response, model);
			},
		};
	};
	return new Proxy(models, {
		get(target, name) {
			const value = Reflect.get(target, name, target) as unknown;
			if (typeof value !== "function") return value;
			if (name === "streamSimple" || name === "stream" || name === "completeSimple" || name === "complete")
				return (model: Model<Api>, context: unknown, options?: SimpleStreamOptions) =>
					(value as (...args: unknown[]) => unknown).call(target, model, context, replay(model, listen(options)));
			return (value as (...args: unknown[]) => unknown).bind(target);
		},
	});
}

/** What the brain does for the hooks: move a conversation to another model, go on with one that stopped. */
type Acts = { move: (chat: number, model: string) => Promise<void>; goOn: (chat: number) => Promise<void> };
let acts: Acts | undefined;

/**
 * A run of a conversation ended (the brain's view of it, `chats.ts`): the files are told, and a run that ended on a
 * failure after a file moved it to another model is continued there.
 */
export function runEnded(chat: number, run: { answer: string | null; error: string | null; stopped: boolean }): void {
	const counted = runs.get(chat);
	const yields = counted === undefined ? undefined : { ...counted };
	if (counted !== undefined) {
		counted.yields = 0;
		counted.moved = false;
		if (run.error === null || run.stopped) counted.moves = 0;
	}
	toldRunEnded({ chat, space: spaceOf(chat) ?? null, ...run });
	if (yields?.moved && run.error !== null && !run.stopped && acts !== undefined)
		void acts.goOn(chat).catch((error) => console.error(`additions, going on with chat ${chat} on its new model: ${String(error)}`));
}

const textOf = (message: AssistantMessage): string => message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");

/** What the agent is told about the additions: what each adds, and which did not load and why. */
export function additionsReport(): string {
	if (loaded.length === 0) return "";
	return loaded
		.map(({ report }) =>
			report.error !== null
				? `- brain/${report.file}: ${report.error}`
				: `- brain/${report.file}: ${[...report.methods.map((one) => `method ${one}`), ...report.topics.map((one) => `topic ${one}`), ...report.tools.map((one) => `tool ${one}`), report.instructions ? "instructions" : "", report.model ? "chooses the model" : "", report.afterTool ? "notes after tool calls" : "", report.beforeTool ? "asked before tool calls" : "", ...(report.hooks ?? []).map((one) => `hook ${one}`)].filter(Boolean).join(", ") || "nothing"}`,
		)
		.join("\n");
}
