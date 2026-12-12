// A one-time copy, never a subscription to a private key. The owner chooses each module and key.
import { readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { program, records } from "./portable.ts";
import { render } from "./render.ts";
import type { Command } from "./protocol.ts";
export async function collect(c: Command, live: string, get: (key: string) => Promise<unknown>) {
	const { owner, keys, modules = ["main.js"] } = c;
	if (
		typeof owner !== "string" ||
		!Array.isArray(keys) ||
		!Array.isArray(modules) ||
		!modules.every((x) => typeof x === "string") ||
		!keys.every((x) => typeof x === "string")
	)
		throw Error("Name the exact modules and keys");
	const p = program({ owner, files: Object.fromEntries(modules.map((k) => [k, ""])) });
	const data = records(owner, { revision: 0, values: Object.fromEntries(keys.map((k) => [k, null])) });
	const root = join(await realpath(live), "spaces", owner);
	for (const name of Object.keys(p.files)) {
		const path = await realpath(join(root, name));
		if (!path.startsWith(root + sep)) throw Error("Use published files of this space");
		p.files[name] = await readFile(path, "utf8");
	}
	for (const key of Object.keys(data.values)) data.values[key] = await get(key);
	await render(p, data, false);
	return { program: p, data };
}
export async function catalog(live: string, keys: string[]) {
	const { readdir } = await import("node:fs/promises");
	const root = join(live, "spaces");
	const list = [];
	for (const entry of await readdir(root, { withFileTypes: true })) {
		const owner = entry.name;
		if (!entry.isDirectory() || !/^[-a-z0-9]+$/.test(owner) || owner === "shared") continue;
		const files = (await readdir(join(root, owner), { recursive: true })).filter((f) => f.endsWith(".js") && f !== "update.js");
		if (files.includes("main.js")) list.push({ owner, files, keys: keys.filter((k) => k.startsWith(owner + "/")) });
	}
	return list;
}
