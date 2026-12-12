// A portable space has two independent revisions: behavior and data. A code edit cannot expand the data manifest.
export type Program = { owner: string; files: Record<string, string> };
export type Records = { revision: number; values: Record<string, unknown> };
export function program(value: unknown): Program {
	const p = value as Program;
	if (
		!p ||
		typeof p.owner !== "string" ||
		!/^[a-z0-9][a-z0-9-]{0,62}$/.test(p.owner) ||
		!p.files ||
		!Object.hasOwn(p.files, "main.js")
	)
		throw Error("Choose a space with a main.js");
	const files = Object.entries(p.files);
	if (
		files.length > 20 ||
		JSON.stringify(files).length > 80000 ||
		files.some(
			([file, source]) =>
				!/^([a-z0-9_-]+\/)*[a-z0-9_-]+\.js$/i.test(file) || typeof source !== "string" || !source.isWellFormed(),
		)
	)
		throw Error("Use up to 20 view modules and 80,000 characters");
	return { owner: p.owner, files: Object.fromEntries(files) };
}
export function records(owner: string, input: unknown): Records {
	const data = input as Records;
	if (
		!Number.isSafeInteger(data?.revision) ||
		data.revision < 0 ||
		!data.values ||
		typeof data.values !== "object" ||
		Array.isArray(data.values)
	)
		throw Error("Invalid data manifest");
	const keys = Object.keys(data.values);
	if (keys.length > 32 || keys.some((k) => !k.startsWith(owner + "/") || !/^[-a-z0-9]+\/[a-z0-9._/-]{1,140}$/i.test(k)))
		throw Error("Choose up to 32 keys of this space only");
	const body = JSON.stringify(data.values);
	if (body.length > 100000) throw Error("Selected data is too large");
	function check(v: unknown, depth: number) {
		if (depth > 32 || (typeof v === "string" && !v.isWellFormed()) || (typeof v === "number" && !Number.isFinite(v)))
			throw Error("Invalid shared data");
		if (v && typeof v === "object")
			for (const [key, item] of Object.entries(v)) {
				if (["__proto__", "prototype", "constructor"].includes(key) || !key.isWellFormed()) throw Error("Invalid field");
				check(item, depth + 1);
			}
	}
	check(data.values, 0);
	return { revision: data.revision, values: data.values };
}
export function mutate(owner: string, old: Records, next: unknown) {
	const data = records(owner, next);
	if (old.revision !== data.revision) throw Error("Data changed. Refresh first.");
	if (JSON.stringify(Object.keys(old.values).sort()) !== JSON.stringify(Object.keys(data.values).sort()))
		throw Error("Cannot change the data manifest");
	return { ...data, revision: old.revision + 1 };
}
