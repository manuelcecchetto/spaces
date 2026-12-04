// The moments of a message the app decides (`additions.ts`, asked from `ChatStore.send` and `fork`): what the model is
// told around it (`brain.beforeSend`, default `seed/brain/frame.mjs`), how a new conversation is named (`brain.title`,
// default `seed/brain/titles.mjs`), and which conversation a message to a space goes to (`brain.conversation`, no
// default). The app's own files are loaded as the brain loads them, over a real Harness with the faux model.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const home = mkdtempSync(join(tmpdir(), "send-hooks-"));
process.env.SPACES_HOME = home;
const folder = join(home, "live", "brain");
mkdirSync(folder, { recursive: true });
const seed = join(import.meta.dirname, "..", "..", "seed", "brain");
for (const file of ["frame.mjs", "titles.mjs"]) copyFileSync(join(seed, file), join(folder, file));
after(() => rmSync(home, { recursive: true, force: true }));

const { createRegistry } = await import("@earendil-works/pi-durable");
const { fauxAssistantMessage } = await import("@earendil-works/pi-ai");
const { startAdditions, loadAdditions } = await import("../src/additions.ts");
const { chatStore, context } = await import("./chat-store.fixture.ts");
const { current } = await import("../src/topics.ts");

const registry = createRegistry();
startAdditions(registry, { workOf: () => ({ cwd: home, instructions: null }), spaceOf: () => undefined, windowOf: () => undefined, move: async () => {}, goOn: async () => {} });
const answers = Array.from({ length: 12 }, (_, n) => fauxAssistantMessage(`answer ${n}`));

/** What the model was told in a conversation's first message. */
async function told(harness: Awaited<ReturnType<typeof chatStore>>["harness"], id: number): Promise<string> {
	const conversation = await harness.conversation(id as never, context);
	const page = await conversation!.entries({ order: "ascending" }, 50, undefined, context);
	const said = page.items.filter((entry) => entry.kind === "app.said").at(-1);
	const message = said?.model?.[0] as { content: string | { type: string; text?: string }[] };
	return typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join("");
}

test("with the app's defaults, a message and its title are as before", { timeout: 20_000 }, async () => {
	await loadAdditions("defaults");
	const { harness, store, view, done } = await chatStore(answers, registry);
	try {
		const id = await store.send(undefined, "Plan the trip\nwith details", "trip");
		await view(id, (value) => !value.busy);
		assert.match(await told(harness, id), /^\[Sent from the space "trip", while the person stays where they are\. Your answer shows in the notch/);
		assert.match(await told(harness, id), /Do not call `show` for this space\.\]\n\nPlan the trip\nwith details$/);
		const page = await store.send(id, "this page", undefined, [], undefined, {}, undefined, {}, { space: "trip", chat: id, trail: [{ page: "day", id: "second" }] });
		await view(page, (value) => !value.busy && value.turns.length === 2);
		assert.match(await told(harness, page), /on its page "day" with id "second"/);
		const plain = await store.send(undefined, "just words");
		await view(plain, (value) => !value.busy);
		assert.equal(await told(harness, plain), "just words");
		const titles = () => Object.fromEntries((current("chats").value as { id: number; title: string }[]).map((one) => [one.id, one.title]));
		assert.equal(titles()[id], "Plan the trip");
		const fork = await store.fork(id);
		assert.equal(titles()[fork], "Plan the trip (fork)");
		const named = await store.fork(id, undefined, "Day 2");
		assert.equal(titles()[named], "Day 2");
	} finally {
		await done();
	}
});

test("with no file, the model gets the words alone and a new chat is 'New chat'", { timeout: 20_000 }, async () => {
	for (const file of ["frame.mjs", "titles.mjs"]) unlinkSync(join(folder, file));
	await loadAdditions("none");
	const { harness, store, view, done } = await chatStore(answers, registry);
	try {
		const id = await store.send(undefined, "hello", "trip");
		await view(id, (value) => !value.busy);
		assert.equal(await told(harness, id), "hello");
		assert.equal((current("chats").value as { id: number; title: string }[]).find((one) => one.id === id)?.title, "New chat");
	} finally {
		await done();
	}
});

test("a file can reframe, name, and choose the conversation of a space", { timeout: 20_000 }, async () => {
	writeFileSync(
		join(folder, "mine.mjs"),
		`export default function (brain) {
			brain.beforeSend(({ text, space, here }) => ({ text: "[" + (space ?? "home") + "|" + (here.space ?? "-") + "] " + text }));
			brain.title(({ text, fork }) => (fork ? "forked" : "T:" + text.slice(0, 3)));
			brain.conversation(({ text, using, chats }) => (text.startsWith("fresh") ? "new" : text.startsWith("first") ? chats.at(-1)?.id : text.startsWith("bad") ? 12345 : undefined));
		}`,
	);
	await loadAdditions("mine");
	const { harness, store, view, done } = await chatStore(answers, registry);
	try {
		const one = await store.send(undefined, "hello", "diet");
		await view(one, (value) => !value.busy);
		assert.equal(await told(harness, one), "[diet|-] hello");
		assert.equal((current("chats").value as { id: number; title: string }[]).find((chat) => chat.id === one)?.title, "T:hel");
		const two = await store.send(undefined, "fresh start", "diet");
		assert.notEqual(two, one, "the file asked for a new conversation");
		await view(two, (value) => !value.busy);
		assert.equal(await store.send(undefined, "again", "diet"), two, "nothing chosen: the one the space uses");
		await view(two, (value) => !value.busy);
		assert.equal(await store.send(undefined, "first one please", "diet"), one, "a conversation of the space by its id");
		await view(one, (value) => !value.busy);
		assert.equal(await store.send(undefined, "bad choice", "diet"), two, "a choice that is not the space's is passed over: the one it uses");
	} finally {
		await done();
	}
});
