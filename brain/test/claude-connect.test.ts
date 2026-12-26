// Our patch of pi-claude-code: a connection that never opens ends the request instead of holding the turn for three
// minutes, and one that opened is left alone however long the answer takes. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { test } from "node:test";
import { createJiti } from "jiti";
import { connectionLoss } from "../src/connection-loss.ts";

const { failSlowConnect, TurnRelay } = (await createJiti(import.meta.url).import("@earendil-works/pi-claude-code/src/turn-relay.ts")) as {
	failSlowConnect: (request: http.ClientRequest, ms: number) => void;
	TurnRelay: new (upstream: string) => { connectMs: number; upstreamFailed: boolean; failure?: string; start(): Promise<string>; close(): Promise<void> };
};
const outcome = (request: http.ClientRequest) =>
	new Promise<string>((resolve) => {
		request.once("response", (response) => (response.resume(), resolve(`status ${response.statusCode}`)));
		request.once("error", (error) => resolve(String((error as { code?: string }).code)));
		request.end();
	});

test("a network that drops packets is a lost connection in time", { timeout: 10_000 }, async () => {
	const request = https.request({ hostname: "192.0.2.1", method: "POST" });
	failSlowConnect(request, 300);
	assert.match(await outcome(request), /ETIMEDOUT|EHOSTUNREACH|ENETUNREACH/);
});

test("a connection that opens but never finishes its handshake is lost too", { timeout: 10_000 }, async () => {
	const held = new Set<net.Socket>();
	const server = net.createServer((socket) => void held.add(socket)).listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	const request = https.request({ hostname: "127.0.0.1", port: (server.address() as { port: number }).port, method: "POST" });
	failSlowConnect(request, 300);
	assert.equal(await outcome(request), "ETIMEDOUT");
	for (const socket of held) socket.destroy();
	server.close();
});

test("a slow answer on an open connection is waited for", { timeout: 10_000 }, async () => {
	const server = http.createServer((_request, response) => void setTimeout(() => response.end("ok"), 900)).listen(0, "127.0.0.1");
	await new Promise((resolve) => server.once("listening", resolve));
	const request = http.request({ hostname: "127.0.0.1", port: (server.address() as { port: number }).port, method: "POST" });
	failSlowConnect(request, 300);
	assert.equal(await outcome(request), "status 200");
	server.close();
});

test("the relay says so in words the wait knows", { timeout: 10_000 }, async () => {
	const relay = new TurnRelay("https://192.0.2.1");
	relay.connectMs = 300;
	const response = await fetch(`${await relay.start()}/v1/messages`, { method: "POST", body: "{}" });
	assert.equal(response.status, 502);
	assert.equal(relay.upstreamFailed, true);
	assert.notEqual(connectionLoss(`Claude Code upstream connection lost before a response (status unknown, capture incomplete, relay failure ${relay.failure})`), undefined);
	await relay.close();
});
