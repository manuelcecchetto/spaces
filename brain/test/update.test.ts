// Spaces' own update (`update.ts`): only a description signed with the release key is trusted, and a version is
// installed only when it is newer. Run: `node --test brain/test/*.test.ts`.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { elapsed, failing, INSTALLER, mayInstall, newer, opened } = await import("../src/update.ts");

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

test("a start installs a waiting version once, and never under a window in use", () => {
	const waiting = { version: "0.2.8" };
	assert.equal(mayInstall(waiting, 1), true);
	assert.equal(mayInstall({ ...waiting, tried: true }, 1), false);
	assert.equal(mayInstall(waiting, elapsed("05:12")), false, "a brain that started again under an open window");
	assert.equal(mayInstall(null, 1), false);
	assert.deepEqual(["00:03\n", "  05:12", "02:05:12", "3-02:05:12"].map(elapsed), [3, 312, 7512, 266_712]);
});

test("the installer leaves a whole app whatever fails", { skip: process.platform !== "darwin" }, () => {
	/** Runs it on two pretend apps, with stand-ins for the commands named; `open` only notes what it was given. */
	const go = (stubs: Record<string, string>) => {
		const at = mkdtempSync(join(tmpdir(), "installer-"));
		const make = (name: string, text: string) => (mkdirSync(join(at, name)), writeFileSync(join(at, name, "v"), text), join(at, name));
		const [app, next, bin] = [make("Spaces.app", "old"), make("next.app", "new"), join(at, "bin")];
		mkdirSync(bin);
		for (const [name, text] of Object.entries({ open: `echo "$@" > "${at}/opened"`, ...stubs })) (writeFileSync(join(bin, name), `#!/bin/sh\n${text.replaceAll("@APP@", app)}\n`), chmodSync(join(bin, name), 0o755));
		writeFileSync(join(at, "i.sh"), INSTALLER);
		// Two processes that have ended.
		const gone = String(spawnSync("/usr/bin/true").pid);
		const out = spawnSync("/bin/sh", [join(at, "i.sh"), app, next, gone, gone], { env: { PATH: `${bin}:/usr/bin:/bin` }, encoding: "utf8" }).stdout;
		const left = { out, app: readFileSync(join(app, "v"), "utf8"), whole: !existsSync(join(app, "half")), opened: readFileSync(join(at, "opened"), "utf8").trim().replace(app, "APP"), old: existsSync(`${app}.old`) };
		rmSync(at, { recursive: true, force: true });
		return left;
	};
	const fine = go({});
	assert.deepEqual([fine.app, fine.opened, fine.old], ["new", "-n APP", false]);
	const full = go({ mv: 'case "$1" in *next.app) exit 1;; esac; exec /bin/mv "$@"', ditto: 'mkdir -p "$2"; touch "$2/half"; exit 1' });
	assert.deepEqual([full.app, full.whole, full.opened, full.old], ["old", true, "-n APP", false], "a disk that fills halfway");
	const again = go({ ps: 'echo "@APP@/Contents/MacOS/Spaces"' });
	assert.deepEqual([again.app, again.opened], ["old", "-n APP"], "opened again meanwhile");
	assert.match(again.out, /opened again: not installed/);
});
