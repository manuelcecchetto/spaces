// Sends one request to a running brain and prints the answer:
//   node brain/bin/call.ts chat.send '{"text":"hello"}'
//   node brain/bin/call.ts watch '{"topic":"chat","rev":0}'
// The brain is the one of the app using the same home: SPACES_HOME, or the home of a run from the repository.
// For the installed app: SPACES_HOME="$HOME/Library/Application Support/Spaces".
import { connect } from "node:net";
import { createInterface } from "node:readline";
import { SOCKET } from "../src/home.ts";

const [method, params = "{}"] = process.argv.slice(2);
if (method === undefined) {
	console.error("usage: call.ts <method> [params as JSON]");
	process.exit(2);
}
const socket = connect(SOCKET);
socket.on("error", (error) => {
	console.error(`no brain is listening on ${SOCKET}: ${error.message}`);
	process.exit(1);
});
socket.write(`${JSON.stringify({ id: 1, method, params: JSON.parse(params) })}\n`);
createInterface({ input: socket }).once("line", (line) => {
	const answer = JSON.parse(line) as { result?: unknown; error?: string };
	if (answer.error !== undefined) console.error(answer.error);
	else console.log(JSON.stringify(answer.result, null, 2));
	// No `process.exit` here: it would cut a long answer short when the output is a pipe.
	socket.end();
	process.exitCode = answer.error === undefined ? 0 : 1;
});
