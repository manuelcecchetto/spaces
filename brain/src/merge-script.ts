// A second pass for scripts git could not merge by line. Work from the three actual blobs, never from
// conflict markers. No printer: unchanged bytes (including comments and the owner's formatting) stay put.
import { parse, type AnyNode, type Comment, type Token } from "acorn";
import { diffArrays } from "diff";

const options = { ecmaVersion: "latest", sourceType: "module" } as const;
const conflict = (): never => { throw new Error("overlapping edits"); };

type Span = { start: number; end: number };
type Piece = Span & { key: string };

/** Complete items which may sit next to one another when both sides added something at the same spot. */
function items(source: string, root: AnyNode) {
	const members: Piece[] = [];
	const defaults: Piece[] = [];
	function visit(node: AnyNode, parent?: AnyNode) {
		const { start, end } = node;
		let key: string | undefined;
		if (node.type === "ImportDeclaration") key = `from:${node.source.value}`;
		if (node.type === "ImportSpecifier") key = `import:${node.local.name}`;
		if ((node.type === "MethodDefinition" || node.type === "Property") && !node.computed && node.key.type === "Identifier")
			key = `${node.type}:${node.key.name}`;
		if (parent?.type === "ArrayExpression") {
			const id = /\bid:\s*(["'`])(.+?)\1/.exec(source.slice(start, end));
			if (id !== null) key = `row:${id[2]}`;
		}
		if (key !== undefined) members.push({ start, end, key });
		if (node.type === "Property" && key && node.value.type === "Literal") {
			const { start, end, value } = node.value;
			if (typeof value === "number" || (typeof value === "string" && /^#[a-f\d]{3,8}$/i.test(value)))
				defaults.push({ start, end, key: `${key}:${typeof value}` });
		}
		for (const value of Object.values(node)) {
			for (const child of Array.isArray(value) ? value : [value])
				if (typeof child?.type === "string") visit(child, node);
		}
	}
	visit(root);
	return { members, defaults };
}

/** One range in a parsed script. A first pass compares lines. Overlapping lines get one pass on JS tokens,
 * never on characters: e.g. two people editing the same string do not get a third string. */
function script(source: string) {
	const tokens: Token[] = [];
	const comments: Comment[] = [];
	const tree = parse(source, { ...options, onToken: tokens, onComment: comments });
	const { members, defaults } = items(source, tree);
	const units = [...tokens, ...comments].sort((a, b) => a.start - b.start);
	function range(start: number, end: number) {
		const text = source.slice(start, end);
		return {
			text, start, range,
			atoms(lines: boolean) {
				if (lines) return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
				const parts: string[] = [];
				let position = start;
				for (const unit of units) {
					if (unit.end <= start || unit.start >= end) continue;
					if (unit.start < start || unit.end > end) conflict();
					// Leading whitespace belongs to the token: the addition in `{ a, b }` is `, b`, not
					// two separate edits sharing the old space before the brace.
					parts.push(source.slice(position, unit.end));
					position = unit.end;
				}
				if (position < end) parts.push(source.slice(position, end));
				return parts;
			},
			setting() {
				const first = start + text.length - text.trimStart().length;
				return defaults.find((item) => item.start === first && item.end === end)?.key;
			},
			// Apart from separators and comments, the whole insertion must be accounted for by named siblings.
			keys() {
				const found: string[] = [];
				let position = start;
				for (const member of members) {
					if (member.start < position || member.end > end) continue;
					if (source.slice(position, member.start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "").match(/[^\s,]/)) conflict();
					found.push(member.key);
					position = member.end;
				}
				if (!found.length || /[^\s,]/.test(source.slice(position, end))) conflict();
				return found;
			},
		};
	}
	return range(0, source.length);
}
type Range = ReturnType<typeof script>;
type Edit = Span & { side: number; delta: number };

/** Each run of deleted and inserted atoms is one replacement in the common ancestor's coordinates. */
function edits(base: Range, variant: Range, side: number, lines: boolean): Edit[] {
	const changes = diffArrays(base.atoms(lines), variant.atoms(lines), { maxEditLength: 6000, timeout: 2500 }) ?? conflict();
	const result: Edit[] = [];
	let at = base.start;
	for (let i = 0; i < changes.length; i++) {
		const change = changes[i];
		const size = change.value.join("").length;
		if (!change.added && !change.removed) {
			at += size;
			continue;
		}
		const start = at;
		if (change.removed) at += size;
		const added = change.added ? size : changes[i + 1]?.added ? changes[++i].value.join("").length : 0;
		result.push({ start, end: at, side, delta: added - (at - start) });
	}
	return result;
}

/** Group overlapping changes. The running offsets locate that same range in each side, even when e.g. one
 * changed three lines and the other changed only the middle one. Adjacent edits need no tie-break. */
function combine(base: Range, mine: Range, next: Range, theme: boolean, lines: boolean): string {
	const all = [...edits(base, mine, 0, lines), ...edits(base, next, 1, lines)].sort((a, b) => a.start - b.start || a.end - b.end);
	const offsets = [mine.start - base.start, next.start - base.start];
	let at = base.start, result = "";
	for (let i = 0; i < all.length;) {
		const { start } = all[i];
		const leftStart = start + offsets[0], rightStart = start + offsets[1];
		result += base.range(at, start).text;
		at = start;
		do {
			const edit = all[i++];
			offsets[edit.side] += edit.delta;
			at = Math.max(at, edit.end);
		} while (i < all.length && (all[i].start < at || (at === start && all[i].end === at)));
		const original = base.range(start, at);
		const left = mine.range(leftStart, at + offsets[0]);
		const right = next.range(rightStart, at + offsets[1]);
		if (left.text === right.text || right.text === original.text) result += left.text;
		else if (left.text === original.text) result += right.text;
		else if (start === at) {
			const keys = [...left.keys(), ...right.keys()];
			if (new Set(keys).size !== keys.length) conflict();
			result += left.text + right.text;
		} else if (lines) result += combine(original, left, right, theme, false);
		// Only a customized theme property takes precedence over a new default. Never choose a side for code.
		else if (theme && original.setting() && original.setting() === left.setting() && original.setting() === right.setting()) result += left.text;
		else conflict();
	}
	return result + base.text.slice(at - base.start);
}

export function mergeScript(file: string, base: string, owner: string, shipped: string): string {
	const merged = combine(script(base), script(owner), script(shipped), file === "theme.js", true);
	parse(merged, options);
	return merged;
}
