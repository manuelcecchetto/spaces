// A ChatStore over a real Harness in a folder of its own, with pi-ai's faux provider as the model, for tests of what
// `chats.ts` does with a conversation. Not a test itself (no `.test.ts`).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "chat-store-"));
process.env.SPACES_HOME ??= home;

import { BACKGROUND_CONTEXT as context } from "@earendil-works/chord/context";
import { createModels, fauxAssistantMessage, fauxProvider, type FauxResponseStep } from "@earendil-works/pi-ai";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

const { ChatStore } = await import("../src/chats.ts");
const { current, has } = await import("../src/topics.ts");

export { context, fauxAssistantMessage };

export async function chatStore(responses: FauxResponseStep[] = [], registry = createRegistry()) {
	const dir = mkdtempSync(join(tmpdir(), "chat-store-db-"));
	const faux = fauxProvider({ provider: "faux", models: [{ id: "one" }], tokensPerSecond: 100_000 });
	const models = createModels();
	models.setProvider(faux.provider);
	faux.setResponses(responses);
	const harness = await Harness.open(await openNodeSqliteStorage(join(dir, "brain.sqlite")), { registry, models, env: () => undefined } as never, context);
	const store = new ChatStore(harness, async () => ({ model: { provider: "faux", modelId: "one" }, thinkingLevel: "off", cwd: dir, instructions: null, tools: null }), context);
	await store.load();
	/** The view of a chat as the window gets it, once it holds what `until` wants (two seconds at most). */
	const view = async (id: number, until: (value: any) => boolean = () => true): Promise<any> => {
		const end = Date.now() + 5_000;
		for (;;) {
			const value = has(`chat/${id}`) ? current(`chat/${id}`).value : undefined;
			if (value !== undefined && until(value)) return value;
			if (Date.now() > end) throw new Error(`chat ${id} never got there: ${JSON.stringify(value)?.slice(0, 2000)}`);
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	};
	return {
		harness,
		store,
		faux,
		view,
		done: async () => {
			await harness.close(context);
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
