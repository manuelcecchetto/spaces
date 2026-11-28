// Follows one conversation of a running brain two ways at once, as the window does (`chat.watch`, patches applied
// by `seed/lib/turns.js`) and whole (the topic `chat/<id>`), and checks that both have the same turns at every
// revision both saw. Prints how many bytes each way took. Stops when the chat is no longer busy, or after `seconds`.
//   SPACES_HOME=<home> node brain/bin/patch-check.ts <chat> [seconds]
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";

import { applyPatch } from "../../seed/lib/turns.js";
import { SOCKET } from "../src/home.ts";
import type { Patch } from "../src/patches.ts";

const chat = Number(process.argv[2]);
const seconds = Number(process.argv[3] ?? 600);
if (!Number.isInteger(chat)) {
	console.error("usage: patch-check.ts <chat> [seconds]");
	process.exit(2);
}

const socket = connect(SOCKET);
const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void; bytes: (n: number) => void }>();
let next = 0;
createInterface({ input: socket }).on("line", (line) => {
	const answer = JSON.parse(line) as { id: number; result?: unknown; error?: string };
	const waiting = pending.get(answer.id);
	if (waiting === undefined) return;
	pending.delete(answer.id);
	waiting.bytes(line.length);
	if (answer.error !== undefined) waiting.reject(new Error(answer.error));
	else waiting.resolve(answer.result);
});
const call = <T>(method: string, params: unknown, bytes: (n: number) => void): Promise<T> =>
	new Promise((resolve, reject) => {
		const id = ++next;
		pending.set(id, { resolve: resolve as (value: unknown) => void, reject, bytes });
		socket.write(`${JSON.stringify({ id, method, params })}\n`);
	});

type Turns = { steps: unknown[] }[];
const whole = new Map<number, Turns>();
const patched = new Map<number, Turns>();
const sent = { whole: 0, patches: 0, wholeAnswers: 0, patchAnswers: 0, refetched: 0, largestPatch: 0 };
let busy = true;
const until = Date.now() + seconds * 1000;
const going = () => Date.now() < until && busy;

const followWhole = async () => {
	let rev = 0;
	while (going()) {
		const got = await call<{ value: { busy: boolean; turns: Turns }; rev: number }>("watch", { topic: `chat/${chat}`, rev }, (n) => (sent.whole += n));
		sent.wholeAnswers += 1;
		rev = got.rev;
		whole.set(rev, got.value.turns);
		busy = got.value.busy;
	}
};
const followPatches = async () => {
	let turns: Turns = [];
	let rev = 0;
	let epoch: string | undefined;
	while (going()) {
		let patch = await call<Patch>("chat.watch", { chat, rev, ...(epoch === undefined ? {} : { epoch }) }, (n) => {
			sent.patches += n;
			sent.largestPatch = Math.max(sent.largestPatch, n);
		});
		sent.patchAnswers += 1;
		let applied = applyPatch(turns, patch);
		if (applied === undefined) {
			sent.refetched += 1;
			patch = await call<Patch>("chat.watch", { chat, rev: 0 }, (n) => (sent.patches += n));
			applied = applyPatch([], patch);
			if (applied === undefined) throw new Error("a whole patch did not fit");
		}
		turns = applied.turns;
		rev = patch.rev;
		epoch = patch.epoch;
		patched.set(rev, turns);
	}
};

await Promise.all([followWhole(), followPatches()]);
// The last change, both ways.
const last = await call<{ value: { turns: Turns }; rev: number }>("watch", { topic: `chat/${chat}`, rev: 0 }, () => {});
whole.set(last.rev, last.value.turns);
socket.end();

let compared = 0;
const differ: number[] = [];
for (const [rev, turns] of patched) {
	const other = whole.get(rev);
	if (other === undefined) continue;
	compared += 1;
	if (!isDeepStrictEqual(JSON.parse(JSON.stringify(turns)), other)) differ.push(rev);
}
const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;
console.log(
	JSON.stringify({
		revisions: { whole: whole.size, patched: patched.size, compared, differ: differ.slice(0, 10), refetched: sent.refetched },
		bytes: {
			whole: kb(sent.whole),
			patches: kb(sent.patches),
			perWholeAnswer: kb(sent.whole / Math.max(1, sent.wholeAnswers)),
			perPatch: kb(sent.patches / Math.max(1, sent.patchAnswers)),
			largestPatch: kb(sent.largestPatch),
		},
	}),
);
process.exitCode = differ.length === 0 && compared > 0 ? 0 : 1;
