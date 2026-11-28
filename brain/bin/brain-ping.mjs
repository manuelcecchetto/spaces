// brain-ping.mjs <socket> <count> <every ms> : how long the brain takes to answer a request that needs no work.
import { connect } from "node:net";
import { createInterface } from "node:readline";
const [path, count = "30", every = "500"] = process.argv.slice(2);
const socket = connect(path);
const lines = createInterface({ input: socket });
let id = 0; const waiting = new Map();
lines.on("line", (line) => { const m = JSON.parse(line); waiting.get(m.id)?.(); waiting.delete(m.id); });
const times = [];
for (let i = 0; i < Number(count); i++) {
	const started = performance.now();
	await new Promise((resolve) => { waiting.set(++id, resolve); socket.write(`${JSON.stringify({ id, method: "watch", params: { topic: "settings", rev: 0 } })}\n`); });
	times.push(performance.now() - started);
	await new Promise((resolve) => setTimeout(resolve, Number(every)));
}
const sorted = [...times].sort((a, b) => a - b);
console.log(`brain answers: median ${sorted[sorted.length >> 1].toFixed(1)} ms, p90 ${sorted[Math.floor(sorted.length * 0.9)].toFixed(1)} ms, max ${sorted.at(-1).toFixed(0)} ms`);
socket.end();
