// Files handed to a conversation (`keep` in files.ts, `ChatStore.send` in chats.ts): a file keeps the name the person
// knows it by, a picture the app cannot make smaller still goes (as a file) instead of failing the send after an empty
// conversation was listed, and the list says the level of thinking a conversation runs at.
// Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

// A home of its own, set before anything reads it: the shell an agent runs in may name the person's.
const home = mkdtempSync(join(tmpdir(), "attach-send-home-"));
process.env.SPACES_HOME = home;
const theirs = mkdtempSync(join(tmpdir(), "attach-send-"));
after(() => [home, theirs].forEach((path) => rmSync(path, { recursive: true, force: true })));

const { chatStore, fauxAssistantMessage } = await import("./chat-store.fixture.ts");
const { keep } = await import("../src/files.ts");
const { current } = await import("../src/topics.ts");

test("a kept file is shown by its own name, commas, brackets and accents included", async () => {
	const named = join(theirs, "Q3 report, v2 (final) – Müller's.pdf");
	writeFileSync(named, "%PDF-1.4");
	const [file] = await keep([named]);
	assert.equal(file.name, "Q3 report, v2 (final) – Müller's.pdf");
	// What a file system or an address cannot hold is still replaced.
	const odd = join(theirs, 'a:b?"c".txt');
	writeFileSync(odd, "x");
	const [other] = await keep([odd]);
	assert.equal(other.name, "a-b-c-.txt");
});

test("a picture that cannot be made smaller goes as a file, and makes one conversation", { timeout: 20_000 }, async () => {
	const broken = join(theirs, "broken.png");
	writeFileSync(broken, "not a picture at all");
	const [picture] = await keep([broken]);
	assert.equal(picture.image, true);
	const { store, view, done } = await chatStore([fauxAssistantMessage("read it")]);
	try {
		const before = (current("chats").value as unknown[] | undefined)?.length ?? 0;
		const id = await store.send(undefined, "what is this", undefined, [picture.src]);
		const answered = await view(id, (value) => !value.busy && value.turns[0]?.answer !== undefined);
		assert.equal(answered.turns[0].answer.text, "read it");
		assert.deepEqual(answered.turns[0].files.map((file: { name: string }) => file.name), ["broken.png"]);
		const list = current("chats").value as { id: number; thinks?: string }[];
		assert.equal(list.length, before + 1);
		assert.equal(list.find((one) => one.id === id)?.thinks, "off", "the list says the level it runs at");
	} finally {
		await done();
	}
});
