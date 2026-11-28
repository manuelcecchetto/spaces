// Spaces' own update (`update.ts`): only a description signed with the release key is trusted, and a version is
// installed only when it is newer. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";

const { failing, newer, opened } = await import("../src/update.ts");

const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const KEY = publicKey.export({ format: "der", type: "spki" }).toString("base64");
const GOOD = { version: "0.1.7", url: "https://download.usespaces.app/Spaces-0.1.7-arm64.dmg", sha256: "a".repeat(64), size: 1234 };

/** `update.json` as the release writes it: the manifest in base64 and its signature. */
const signed = (manifest: object, key = privateKey) => {
	const payload = Buffer.from(JSON.stringify(manifest));
	return JSON.stringify({ manifest: payload.toString("base64"), signature: sign(null, payload, key).toString("base64") });
};

test("a description signed with the release key is read", () => {
	assert.deepEqual(opened(signed(GOOD), KEY), GOOD);
});

test("a description signed with another key, or changed after signing, is refused", () => {
	const other = generateKeyPairSync("ed25519").privateKey;
	assert.throws(() => opened(signed(GOOD, other), KEY), /signature does not match/);
	const outer = JSON.parse(signed(GOOD));
	outer.manifest = Buffer.from(JSON.stringify({ ...GOOD, url: "https://elsewhere.example/evil.dmg" })).toString("base64");
	assert.throws(() => opened(JSON.stringify(outer), KEY), /signature does not match/);
	assert.throws(() => opened(JSON.stringify({ manifest: outer.manifest }), KEY), /no signature/);
	assert.throws(() => opened("<html>", KEY), /not JSON/);
});

test("a signed description that is incomplete or points outside https is refused", () => {
	for (const bad of [{ ...GOOD, url: "http://download.usespaces.app/x.dmg" }, { ...GOOD, sha256: "xyz" }, { ...GOOD, size: 0 }, { ...GOOD, version: "latest" }]) {
		assert.throws(() => opened(signed(bad), KEY), /incomplete/, JSON.stringify(bad));
	}
});

test("versions compare by number, not by text", () => {
	assert.equal(newer("0.1.10", "0.1.9"), true);
	assert.equal(newer("0.2.0", "0.1.99"), true);
	assert.equal(newer("1.0", "0.9.9"), true);
	assert.equal(newer("0.1.6", "0.1.6"), false);
	assert.equal(newer("0.1.5", "0.1.6"), false);
	assert.equal(newer("0.1.6", "0.1.6-beta"), false);
});

test("a failed look keeps a staged version ready, and says a network failure in plain words", () => {
	const offline = Object.assign(new Error("getaddrinfo ENOTFOUND usespaces.app"), { code: "ENOTFOUND" });
	assert.deepEqual(failing(offline, { version: "0.1.30" }), { state: "ready", version: "0.1.30", error: undefined });
	for (const error of [offline, new Error("the download answered 404"), new Error("the download stalled")]) {
		const left = failing(error, null);
		assert.equal(left.state, "failed");
		assert.match(left.error ?? "", /^Could not reach usespaces\.app\. Check the connection/);
	}
	assert.match(failing(new Error("the update description's signature does not match"), null).error ?? "", /could not be checked \(the update description's signature/);
});
