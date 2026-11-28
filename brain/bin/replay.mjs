// Sends a conversation of a home, up to one entry, through the Claude Code provider of one pi-claude-code
// checkout, and prints how the model answered. This is how a provider error the person met is reproduced, and a
// fix checked, without touching the conversation:
//   node brain/bin/replay.mjs <home> <conversation> <last entry> [connector dir]
// The connector defaults to the app's own (`brain/node_modules/@earendil-works/pi-claude-code`). The database is
// opened read-only. It makes one real model call on the Claude Code subscription.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BRAIN = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [home, conversation, last, connector = join(BRAIN, "node_modules/@earendil-works/pi-claude-code")] =
	process.argv.slice(2);
if (home === undefined || !/^\d+$/.test(conversation ?? "") || !/^\d+$/.test(last ?? "")) {
	console.error("usage: replay.mjs <home> <conversation> <last entry> [connector dir]");
	process.exit(2);
}
const file = join(resolve(home), "brain.sqlite");
// A database with no write-ahead log is not in use and opens as immutable; read-only would need to create one.
const database = `file:${file.replaceAll(" ", "%20")}?${existsSync(`${file}-wal`) ? "mode=ro" : "immutable=1"}`;
const rows = execFileSync(
	"sqlite3",
	[database, "-json", `select json_extract(record,'$.model') as model from entries where conversation_id=${conversation} and id<=${last} order by id`],
	{ maxBuffer: 1 << 28 },
).toString();
const messages = JSON.parse(rows || "[]").flatMap((row) => (row.model ? JSON.parse(row.model) : []));
console.log(`${messages.length} messages, ending with ${messages.slice(-2).map((message) => message.role).join(", ")}`);

const { createJiti } = createRequire(join(BRAIN, "package.json"))("jiti");
// One module cache, so the model catalog that discovery fills is the one the stream reads.
const jiti = createJiti(import.meta.url, { moduleCache: true });
const { streamClaudeCode } = await jiti.import(join(connector, "src/stream.ts"));
const { discoverClaudeModels } = await jiti.import(join(connector, "src/claude-cli.ts"));
const { modelFromDiscovery } = await jiti.import(join(connector, "src/model-catalog.ts"));
// As the app does at start: which model "default" is decides how the system history is sent.
(await discoverClaudeModels(process.env)).map(modelFromDiscovery);

const model = {
	id: "default",
	name: "Default",
	api: "claude-code-stream-json",
	provider: "claude-code",
	baseUrl: "",
	reasoning: true,
	input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
	contextWindow: 200000,
	maxTokens: 32000,
};
const started = Date.now();
let end;
for await (const event of streamClaudeCode(model, { messages }, { reasoning: process.env.LEVEL ?? "medium" }))
	if (event.type === "done" || event.type === "error") end = event;
const message = end.message ?? end.error;
console.log(
	JSON.stringify({
		ms: Date.now() - started,
		stopReason: message.stopReason,
		error: message.errorMessage,
		cacheRead: message.usage?.cacheRead,
		cacheWrite: message.usage?.cacheWrite,
		content: message.content?.map((block) => (block.type === "toolCall" ? `tool:${block.name}` : block.type)),
	}),
);
process.exit(0);
