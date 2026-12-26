// The brain's socket (`rpc.ts`): a client that goes away mid-answer, and requests that hold U+2028.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";

import { handle, line, listen, readLines } from "../src/rpc.ts";

const BIG = "x".repeat(200_000);
handle("test.big", async () => {
	await new Promise((resolve) => setTimeout(resolve, Math.random() * 10));
	return BIG;
});
handle("test.echo", (params) => params.text ?? null);

function socket(): { path: string; stop: () => void } {
	const dir = mkdtempSync(join(tmpdir(), "rpc-"));
	const path = join(dir, "s.sock");
	const stop = listen(path);
	return {
		path,
		stop: () => {
			stop();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

/** Sends `requests` and collects the answers, split at "\n" only. */
function ask(path: string, requests: object[]): Promise<{ id: number; result?: unknown; error?: string }[]> {
	return new Promise((resolve, reject) => {
		const client = connect(path);
		const answers: { id: number; result?: unknown; error?: string }[] = [];
		let rest = "";
		client.setEncoding("utf8");
		client.on("error", reject);
		client.on("data", (chunk: string) => {
			rest += chunk;
			let end = rest.indexOf("\n");
			while (end >= 0) {
				answers.push(JSON.parse(rest.slice(0, end)));
				rest = rest.slice(end + 1);
				end = rest.indexOf("\n");
			}
			if (answers.length === requests.length) {
				client.end();
				resolve(answers);
			}
		});
		// Raw JSON, as serde_json writes it: U+2028 is not escaped.
		for (const request of requests) client.write(`${JSON.stringify(request)}\n`);
	});
}

test("a client that goes away in the middle of large answers does not stop the brain", async () => {
	const { path, stop } = socket();
	const uncaught: unknown[] = [];
	const catcher = (error: unknown) => uncaught.push(error);
	process.on("uncaughtException", catcher);
	try {
		for (let round = 0; round < 3; round++) {
			await new Promise<void>((resolve) => {
				const client = connect(path);
				for (let id = 1; id <= 100; id++) client.write(`${JSON.stringify({ id, method: "test.big" })}\n`);
				let got = 0;
				client.on("data", (chunk) => {
					got += chunk.length;
					if (got > 300_000 && !client.destroyed) {
						client.destroy();
						setTimeout(resolve, 600);
					}
				});
			});
		}
		assert.deepEqual(uncaught, []);
		// The socket still answers.
		assert.deepEqual(await ask(path, [{ id: 7, method: "test.echo", params: { text: "still here" } }]), [{ id: 7, result: "still here" }]);
	} finally {
		process.off("uncaughtException", catcher);
		stop();
	}
});

test("a request that holds U+2028 or U+2029 is read as one request, and its answer is one line", async () => {
	const { path, stop } = socket();
	try {
		const text = "first\u2028second\u2029third";
		const answers = await ask(path, [
			{ id: 1, method: "test.echo", params: { text } },
			{ id: 2, method: "test.echo", params: { text: "next" } },
		]);
		assert.deepEqual(answers, [
			{ id: 1, result: text },
			{ id: 2, result: "next" },
		]);
	} finally {
		stop();
	}
});

test("line escapes U+2028 and U+2029, so even a reader that ends lines at them reads one message", () => {
	const written = line({ text: "a\u2028b\u2029c" });
	assert.ok(!written.includes("\u2028") && !written.includes("\u2029"));
	assert.equal(written.split("\n").length, 2);
	assert.deepEqual(JSON.parse(written), { text: "a\u2028b\u2029c" });
});

test("readLines joins a character split across chunks and reads a last line without a newline", async () => {
	const input = new PassThrough();
	const lines: string[] = [];
	readLines(input, (one) => lines.push(one));
	const bytes = Buffer.from('{"t":"é"}\n\n  \n{"t":"end"}');
	const split = bytes.indexOf(0xa9); // inside the two bytes of "é"
	input.write(bytes.subarray(0, split));
	input.write(bytes.subarray(split));
	input.end();
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(lines, ['{"t":"é"}', '{"t":"end"}']);
});

test("bounded lines reject an oversized frame including any valid-looking tail, then resume", async () => {
	const input = new PassThrough();
	const lines: string[] = [];
	readLines(input, one => lines.push(one), 4);
	input.write("12345");
	input.write("{}\n[]\n1234567\n");
	input.end("true");
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(lines, ["", "[]", "", "true"]);
});

test("half an emoji in an answer does not make the whole of it unreadable", async () => {
	const { line } = await import("../src/rpc.ts");
	const sent = line({ title: "a\ud83d", whole: "\u{1F600}", typed: "\\ud83d" });
	assert.doesNotMatch(sent.replaceAll("\\\\", ""), /\\ud8/);
	assert.deepEqual(JSON.parse(sent), { title: "a\ufffd", whole: "\u{1F600}", typed: "\\ud83d" });
});
