// Writes the licences of everything a built Spaces carries into one text file, which the bundle ships as
// THIRD-PARTY-LICENSES.txt: the Rust packages compiled into the program for one platform, the brain's Node packages,
// and Node itself. Apache-2.0 and MIT both ask that their text travels with a copy; before this file a download had
// the licences of git, ripgrep, MathJax and Pele only.
//
// The Rust packages are the ones the program links for the target (cargo metadata, normal dependencies from the
// root; build scripts and proc macros are not in the program). Each package's own licence files are used, and
// identical texts are written once with the packages they cover. A package that ships no licence file is listed
// with the licence it declares, under the standard text of that licence at the end.
//
// Usage: node scripts/licenses.mjs <out file> [--target <rust triple>]      (the host's triple by default)
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const at = args.indexOf("--target");
const target = at >= 0 ? args[at + 1] : /^host: (.+)$/m.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))?.[1];
const out = args.find((arg, index) => !arg.startsWith("--") && (at < 0 || index !== at + 1));
if (!out || !target) {
	console.error("usage: node scripts/licenses.mjs <out file> [--target <rust triple>]");
	process.exit(2);
}

/** A file that holds licence terms, by its name. */
const LICENCE = /^(licen[cs]e|copying|notice|unlicense|copyright)([-_.].*)?$/i;
const here = (dir) =>
	readdirSync(dir)
		.filter((name) => LICENCE.test(name) && statSync(join(dir, name)).isFile())
		.sort()
		.map((name) => ({ name, text: readFileSync(join(dir, name), "utf8").replace(/\r\n/g, "\n").trim() }));
/**
 * The licence files of a package, as { name, text }: its own, and those of the folders right under it, where a
 * package keeps the source of what it wraps (quickjs-jit-sys has QuickJS's in quickjs/). Not node_modules, which
 * are packages of their own.
 */
const licencesIn = (dir) => [
	...here(dir),
	...readdirSync(dir)
		.filter((name) => name !== "node_modules" && !name.startsWith(".") && statSync(join(dir, name)).isDirectory())
		.sort()
		.flatMap((name) => here(join(dir, name))),
];

/** Every text once, with what it covers: Map<hash, { text, covers: string[] }>. */
const texts = new Map();
/** What ships no licence file of its own: { name, licence, from }. */
const bare = [];
const note = (label, licence, from, files) => {
	if (files.length === 0) return void bare.push({ name: label, licence: licence ?? "not declared", from: from ?? "" });
	for (const file of files) {
		const key = createHash("sha256").update(file.text).digest("hex");
		const entry = texts.get(key) ?? { text: file.text, covers: [] };
		entry.covers.push(`${label} (${licence ?? "see text"})`);
		texts.set(key, entry);
	}
};

// Rust: the packages reachable from the root by normal dependencies, for this target.
const metadata = JSON.parse(
	execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", "--filter-platform", target], { cwd: root, encoding: "utf8", maxBuffer: 1 << 30 }),
);
const packages = new Map(metadata.packages.map((one) => [one.id, one]));
const nodes = new Map(metadata.resolve.nodes.map((one) => [one.id, one]));
const linked = new Set();
const walk = [metadata.resolve.root];
while (walk.length > 0) {
	const id = walk.pop();
	if (linked.has(id)) continue;
	linked.add(id);
	for (const dep of nodes.get(id)?.deps ?? []) if (dep.dep_kinds.some((kind) => kind.kind === null)) walk.push(dep.pkg);
}
linked.delete(metadata.resolve.root);
const crates = [...linked].map((id) => packages.get(id)).sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
for (const crate of crates) note(`${crate.name} ${crate.version}`, crate.license, crate.repository, licencesIn(dirname(crate.manifest_path)));

// Node: the packages the bundle copies (not @types, which it leaves out), and Node itself.
const modules = join(root, "brain", "node_modules");
let npm = 0;
const visit = (dir) => {
	for (const name of readdirSync(dir).sort()) {
		if (name.startsWith(".") || name === "@types") continue;
		const path = join(dir, name);
		if (!statSync(path).isDirectory()) continue;
		if (name.startsWith("@")) {
			visit(path);
			continue;
		}
		const manifest = join(path, "package.json");
		if (!existsSync(manifest)) continue;
		const pkg = JSON.parse(readFileSync(manifest, "utf8"));
		if (pkg.name && pkg.version) {
			npm += 1;
			const licence = typeof pkg.license === "string" ? pkg.license : pkg.license?.type;
			const from = typeof pkg.repository === "string" ? pkg.repository : pkg.repository?.url;
			note(`${pkg.name} ${pkg.version} (npm)`, licence, from, licencesIn(path));
		}
		if (existsSync(join(path, "node_modules"))) visit(join(path, "node_modules"));
	}
};
if (existsSync(modules)) visit(modules);
const nodeLicence = [join(dirname(process.execPath), "..", "LICENSE"), join(dirname(process.execPath), "LICENSE")].find((path) => existsSync(path));
note(`Node.js ${process.version}`, "MIT and others", "https://github.com/nodejs/node", nodeLicence ? [{ name: "LICENSE", text: readFileSync(nodeLicence, "utf8").replace(/\r\n/g, "\n").trim() }] : []);

const rule = "=".repeat(100);
const lines = [
	"Spaces: licences of third-party software",
	"",
	`Spaces itself is under the Apache License 2.0. This build (${target}) holds ${crates.length} Rust packages, ${npm} Node packages`,
	"and Node.js. Their licences follow: each text once, under the packages it covers. Git and ripgrep are separate",
	"programs with their licences beside them (git/, bin/); MathJax and Pele have theirs in seed/lib/.",
	"",
];
const ordered = [...texts.values()].sort((a, b) => b.covers.length - a.covers.length || a.covers[0].localeCompare(b.covers[0]));
for (const entry of ordered) lines.push(rule, ...entry.covers.sort(), rule, "", entry.text, "");
if (bare.length > 0) {
	lines.push(rule, "Packages that ship no licence file of their own, with the licence each declares and where it comes from.", "The standard texts of the Apache License 2.0 and the MIT License apply to them as declared.", rule, "");
	for (const one of bare.sort((a, b) => a.name.localeCompare(b.name))) lines.push(`${one.name}: ${one.licence}${one.from ? `, ${one.from}` : ""}`);
	lines.push("", rule, "Apache License 2.0", rule, "", readFileSync(join(root, "LICENSE"), "utf8").trim(), "");
	lines.push(rule, "MIT License", rule, "", MIT(), "");
}
writeFileSync(out, `${lines.join("\n")}\n`);
console.error(`${out}: ${crates.length} Rust packages, ${npm} Node packages, ${texts.size} licence texts, ${bare.length} without a file of their own`);

function MIT() {
	return [
		"Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated",
		'documentation files (the "Software"), to deal in the Software without restriction, including without limitation',
		"the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and",
		"to permit persons to whom the Software is furnished to do so, subject to the following conditions:",
		"",
		"The above copyright notice and this permission notice shall be included in all copies or substantial portions",
		"of the Software.",
		"",
		'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO',
		"THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE",
		"AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF",
		"CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS",
		"IN THE SOFTWARE.",
	].join("\n");
}
