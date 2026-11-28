// nav-bench.mjs <socket> <x1,y1> <x2,y2> [rounds] : clicks two sidebar rows in turn and times each from the click
// to the window telling the brain where it now is (its `here` message), over one socket connection.
import { connect } from "node:net";
import { createInterface } from "node:readline";

const [socketPath, a, b, rounds = "5"] = process.argv.slice(2);
const socket = connect(socketPath);
const lines = createInterface({ input: socket });
let next = 0;
const waiting = new Map();
lines.on("line", (line) => {
	const message = JSON.parse(line);
	const settle = waiting.get(message.id);
	waiting.delete(message.id);
	settle?.(message);
});
const call = (method, params) =>
	new Promise((resolve) => {
		const id = ++next;
		waiting.set(id, resolve);
		socket.write(`${JSON.stringify({ id, method, params })}\n`);
	});

const point = (text) => {
	const [x, y] = text.split(",").map(Number);
	return { x, y };
};
const first = (await call("watch", { topic: "ui", rev: 0 })).result;
let rev = first.rev;
let seen = first.value.n;
const times = [];
for (let round = 0; round < Number(rounds) * 2; round++) {
	const target = point(round % 2 === 0 ? a : b);
	const started = performance.now();
	const before = seen;
	call("dev.input", { type: "click", ...target });
	// Wait for a `here` message the window sends after the click.
	for (;;) {
		const answer = (await call("watch", { topic: "ui", rev })).result;
		rev = answer.rev;
		seen = answer.value.n;
		if (answer.value.recent.some((message) => message.name === "here" && message.n > before)) {
			times.push(performance.now() - started);
			break;
		}
	}
	await new Promise((resolve) => setTimeout(resolve, 400));
}
const sorted = [...times].sort((x, y) => x - y);
console.log(`click → window moved: median ${sorted[Math.floor(sorted.length / 2)].toFixed(0)} ms, max ${sorted.at(-1).toFixed(0)} ms (${times.map((t) => t.toFixed(0)).join(", ")})`);
socket.end();
