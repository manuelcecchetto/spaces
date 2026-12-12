// The person's MCP servers (`mcp.ts`) against a made-up http server that wants an OAuth sign-in: the 401 shows as
// "needs sign-in", `mcp.signIn` signs in (the browser played here), the tokens go to secrets.json, and then its tools
// (in a namespace of their own, with typed results and live progress), its resources, its own instructions in the
// prompt and its `tools/list_changed`. And the client advertises neither sampling nor elicitation.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "mcp-test-"));
process.env.SPACES_HOME = home;
after(() => rmSync(home, { recursive: true, force: true }));

type Rpc = { jsonrpc: "2.0"; id?: number | string; method?: string; params?: Record<string, unknown> };
/** What the server was told at `initialize`. */
let initialized: Record<string, unknown> | undefined;
let tools = [
	{
		name: "search",
		description: "Search the docs",
		inputSchema: { type: "object", properties: { q: { type: "string" } } },
		outputSchema: { type: "object", properties: { count: { type: "number" } }, required: ["count"] },
		annotations: { readOnlyHint: true },
	},
];
let stream: ServerResponse | undefined;
const TOKEN = "made-up-access";

const server = createServer(async (request, response) => {
	const url = new URL(request.url ?? "/", origin());
	const body = await read(request);
	if (url.pathname === "/.well-known/oauth-protected-resource/mcp" || url.pathname === "/.well-known/oauth-protected-resource")
		return json(response, { resource: `${origin()}/mcp`, authorization_servers: [origin()] });
	if (url.pathname === "/.well-known/oauth-authorization-server")
		return json(response, {
			issuer: origin(),
			authorization_endpoint: `${origin()}/authorize`,
			token_endpoint: `${origin()}/token`,
			registration_endpoint: `${origin()}/register`,
			response_types_supported: ["code"],
			code_challenge_methods_supported: ["S256"],
			grant_types_supported: ["authorization_code", "refresh_token"],
			token_endpoint_auth_methods_supported: ["none"],
		});
	if (url.pathname === "/register") {
		const asked = JSON.parse(body) as { redirect_uris: string[] };
		return json(response, { client_id: "made-up-client", redirect_uris: asked.redirect_uris, token_endpoint_auth_method: "none" }, 201);
	}
	if (url.pathname === "/authorize") {
		const back = new URL(url.searchParams.get("redirect_uri") ?? "");
		back.searchParams.set("code", "made-up-code");
		back.searchParams.set("state", url.searchParams.get("state") ?? "");
		response.writeHead(302, { location: back.href });
		return response.end();
	}
	if (url.pathname === "/token") return json(response, { access_token: TOKEN, token_type: "Bearer", expires_in: 3600, refresh_token: "made-up-refresh" });
	if (url.pathname !== "/mcp") return void response.writeHead(404).end();
	if (request.headers.authorization !== `Bearer ${TOKEN}`) {
		response.writeHead(401, { "www-authenticate": `Bearer resource_metadata="${origin()}/.well-known/oauth-protected-resource/mcp"` });
		return response.end();
	}
	if (request.method === "GET") {
		response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
		response.write(": open\n\n");
		stream = response;
		return;
	}
	if (request.method === "DELETE") return void response.writeHead(200).end();
	const message = JSON.parse(body) as Rpc;
	if (message.id === undefined) return void response.writeHead(202).end();
	const reply = (result: unknown) => json(response, { jsonrpc: "2.0", id: message.id, result }, 200, { "mcp-session-id": "made-up-session" });
	switch (message.method) {
		case "initialize":
			initialized = message.params;
			return reply({
				protocolVersion: (message.params?.protocolVersion as string) ?? "2025-06-18",
				capabilities: { tools: { listChanged: true }, resources: {} },
				serverInfo: { name: "made-up", version: "1" },
				instructions: "Made-up docs: search and read the handbook.\nMore lines the prompt does not need.",
			});
		case "tools/list":
			return reply({ tools });
		case "tools/call": {
			const token = (message.params?._meta as { progressToken?: number } | undefined)?.progressToken;
			response.writeHead(200, { "content-type": "text/event-stream", "mcp-session-id": "made-up-session" });
			if (token !== undefined) send(response, { jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: 1, total: 2, message: "Half way" } });
			send(response, {
				jsonrpc: "2.0",
				id: message.id,
				result: {
					content: [
						{ type: "text", text: "2 hits" },
						{ type: "resource_link", uri: "made-up://handbook.txt", name: "handbook" },
					],
					structuredContent: { count: 2 },
				},
			});
			return response.end();
		}
		case "resources/list":
			return reply({
				resources: [
					{ uri: "made-up://handbook.txt", name: "handbook", mimeType: "text/plain" },
					{ uri: "made-up://logo.bin", name: "logo", mimeType: "application/octet-stream" },
				],
			});
		case "resources/templates/list":
			return json(response, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
		case "resources/read": {
			const uri = message.params?.uri;
			return reply({
				contents:
					uri === "made-up://logo.bin"
						? [{ uri, mimeType: "application/octet-stream", blob: Buffer.from([0, 1, 2, 3]).toString("base64") }]
						: [{ uri, mimeType: "text/plain", text: "Chapter one." }],
			});
		}
		default:
			return json(response, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
	}
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => {
	stream?.end();
	server.closeAllConnections();
	server.close();
});
function origin(): string {
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
function read(request: IncomingMessage): Promise<string> {
	return new Promise((resolve) => {
		let text = "";
		request.on("data", (chunk: Buffer) => (text += chunk.toString("utf8")));
		request.on("end", () => resolve(text));
	});
}
function json(response: ServerResponse, value: unknown, status = 200, headers: Record<string, string> = {}): void {
	response.writeHead(status, { "content-type": "application/json", ...headers });
	response.end(JSON.stringify(value));
}
function send(response: ServerResponse, value: unknown): void {
	response.write(`event: message\ndata: ${JSON.stringify(value)}\n\n`);
}

writeFileSync(join(home, "config.json"), JSON.stringify({ computerUse: false, mcpServers: { docs: { url: `${origin()}/mcp` } } }));

const { startMcp, oauthSecret } = await import("../src/mcp.ts");
const { invoke } = await import("../src/rpc.ts");
const { current } = await import("../src/topics.ts");
const { getSecret } = await import("../src/secrets.ts");
const { namespacesOf } = await import("@earendil-works/pi-durable/codemode");

type Tool = { name: string; structuredOutputSchema?: Record<string, unknown>; execute: (args: unknown, api: unknown, context: unknown) => Promise<Record<string, unknown>> };
type Extension = { name: string; namespace?: { name: string; description: string; instructions?: string }; tools?: Tool[]; sections?: { key: string; render: (...args: never[]) => unknown }[] };
const installed = new Map<string, Extension>();
const registry = {
	install: (extension: Extension) => void installed.set(extension.name, extension),
	uninstall: (extension: { name: string }) => void installed.delete(extension.name),
};
const mcp = startMcp(registry as never, () => undefined);
after(() => mcp.closeAll());

async function until<T>(what: string, check: () => T | undefined | false, ms = 10_000): Promise<T> {
	const end = Date.now() + ms;
	for (;;) {
		const value = check();
		if (value) return value;
		if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}
const docs = () => mcp.servers().find((one) => one.name === "docs");
const tool = (name: string) => [...installed.values()].flatMap((one) => one.tools ?? []).find((one) => one.name === name);
const api = (said: string[]) => ({ callId: "ordinary", output: (chunk: string) => void said.push(String(chunk)) });
const context = { abortSignal: new AbortController().signal };
const text = (result: Record<string, unknown>) => (result.output as { type: string; text?: string }[]).map((part) => part.text ?? "").join("\n");

test("a server that answers 401 needs sign-in, and the client asks for neither sampling nor elicitation", async () => {
	const state = await until("the 401", () => docs()?.signIn === "needed" && docs());
	assert.equal(state.tools, null);
	assert.match(state.problem ?? "", /needs sign-in/);
	assert.equal(initialized, undefined, "nothing reached the server without a token");
	const report = installed.get("mcp")?.sections?.[0]?.render() as string;
	assert.match(report, /docs .*needs sign-in/);
});

test("mcp.signIn signs in through the browser, keeps the tokens as a secret, and the tools come", async () => {
	const started = (await invoke("mcp.signIn", { server: "docs" })) as { url: string };
	assert.match(started.url, /\/authorize\?/);
	assert.equal(docs()?.signingIn, started.url);
	// The browser: the server's page sends it back to the loopback page this computer listens on.
	const page = await fetch(started.url, { redirect: "manual" });
	const back = page.headers.get("location") ?? "";
	assert.match(back, /^http:\/\/127\.0\.0\.1:\d+\/callback\?/);
	assert.equal((await fetch(back)).status, 200);
	await until("the tools", () => docs()?.tools === 1);
	assert.equal(docs()?.signIn, "signed-in");
	assert.equal(docs()?.problem, null);
	assert.equal(docs()?.signingIn, null);
	assert.match(getSecret(oauthSecret("docs")) ?? "", new RegExp(TOKEN));
	assert.doesNotMatch(readFileSync(join(home, "config.json"), "utf8"), new RegExp(TOKEN));

	// Kept: no sampling, no elicitation offered to a server.
	const capabilities = (initialized?.capabilities ?? {}) as Record<string, unknown>;
	assert.equal(capabilities.sampling, undefined);
	assert.equal(capabilities.elicitation, undefined);
});

test("a server's tools are a code mode namespace with its own words, and its summary is in the prompt", () => {
	const extension = installed.get("mcp-docs");
	assert.equal(extension?.namespace?.name, "mcp__docs");
	assert.equal(extension?.namespace?.description, "Made-up docs: search and read the handbook.");
	assert.match(extension?.namespace?.instructions ?? "", /More lines/);
	assert.equal(namespacesOf([extension as never]).get("mcp__docs__search")?.name, "mcp__docs");
	const report = installed.get("mcp")?.sections?.[0]?.render() as string;
	assert.match(report, /- docs: Made-up docs: search and read the handbook\. \(1 tools, resources\)/);
	assert.match(report, /list_mcp_resources/);
});

test("a call shows the server's progress live, gives scripts the typed result, and a resource link says how to read it", async () => {
	const search = tool("mcp__docs__search");
	assert.ok(search);
	const properties = search.structuredOutputSchema?.properties as Record<string, Record<string, unknown>>;
	assert.deepEqual((properties.structuredContent as { properties?: unknown }).properties, { count: { type: "number" } });
	const said: string[] = [];
	const result = await search.execute({ q: "x" }, api(said), context);
	assert.deepEqual(said, ["Half way\n"]);
	assert.deepEqual((result.structuredOutput as { structuredContent: unknown }).structuredContent, { count: 2 });
	assert.match(text(result), /2 hits/);
	assert.match(text(result), /Read it with read_mcp_resource \(server "docs"\)/);
	assert.match(text(result), /Structured result: \{"count":2\}/);
});

test("resources are listed and read, as tools and as brain methods; a binary one is saved for the agent", async () => {
	const listed = (await invoke("mcp.resources", {})) as { resources: { server: string; uri: string }[] };
	assert.deepEqual(listed.resources.map((one) => `${one.server} ${one.uri}`), ["docs made-up://handbook.txt", "docs made-up://logo.bin"]);
	assert.deepEqual(await invoke("mcp.templates", { server: "docs" }), { server: "docs", resourceTemplates: [] });
	const read = (await invoke("mcp.read", { server: "docs", uri: "made-up://handbook.txt" })) as { contents: { text: string }[] };
	assert.equal(read.contents[0]?.text, "Chapter one.");
	const tooled = await tool("read_mcp_resource")?.execute({ server: "docs", uri: "made-up://logo.bin" }, api([]), context);
	assert.match(text(tooled ?? {}), /Binary resource made-up:\/\/logo\.bin \(application\/octet-stream, 4B\) saved to .*mcp-output/);
	const all = await tool("list_mcp_resources")?.execute({}, api([]), context);
	assert.equal(((all?.structuredOutput as { resources: unknown[] }).resources).length, 2);
	await assert.rejects(invoke("mcp.read", { server: "nope", uri: "x" }), /no MCP server "nope"/);
});

test("tools/list_changed lists the server's tools again, and every notification is on the mcp-notifications topic", async () => {
	await until("the server's stream", () => stream);
	tools = [...tools, { name: "later", description: "Came later", inputSchema: { type: "object", properties: {} } } as never];
	send(stream as ServerResponse, { jsonrpc: "2.0", method: "notifications/tools/list_changed" });
	await until("the new tool", () => tool("mcp__docs__later"));
	assert.equal(docs()?.tools, 2);
	const heard = current("mcp-notifications").value as { n: number; recent: { server: string; method: string }[] };
	assert.deepEqual(heard.recent.map((one) => `${one.server} ${one.method}`), ["docs notifications/tools/list_changed"]);
});

test("a reassigned normalized MCP name does not inherit the original action binding", async () => {
	const bump = async (label:string) => {
		const before = tool("mcp__docs__a_b");
		send(stream as ServerResponse, { jsonrpc: "2.0", method: "notifications/tools/list_changed" });
		await until(label, () => tool("mcp__docs__a_b") !== before);
		return mcp.bindings().get("mcp__docs__a_b");
	};
	const base = tools[0];
	tools = [{...base,name:"a-b"},{...base,name:"a_b"}];
	const first = await bump("collision");
	assert(first);
	assert.equal(await bump("same raw target"), first);
	tools.reverse();
	assert.notEqual(await bump("reassigned name"), first);
});

test("mcp.signOut forgets the tokens", async () => {
	await invoke("mcp.signOut", { server: "docs" });
	assert.equal(getSecret(oauthSecret("docs")), undefined);
	assert.equal(docs()?.signIn, "none");
});
