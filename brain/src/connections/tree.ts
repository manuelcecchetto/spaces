// A closed vocabulary of flow layout. No paths, native widgets, positioning, window queries or user-defined methods.
const flags = new Set([
	"flex", "flex_col", "flex_1", "flex_wrap", "w_full", "items_start", "items_center", "items_end", "self_center",
	"justify_between", "justify_center", "justify_end", "text_center", "text_right", "italic", "font_medium",
	"font_bold", "font_semibold", "line_through", "border_1", "border_t_1", "border_b_1", "border_l_1", "border_r_1",
]);
const limits = new Map(Object.entries({
	gap: 40, p: 40, px: 40, py: 40, rounded: 64, text_size: 56,
	w: 720, min_w: 240, flex_basis: 720, flex_grow: 8, h: 240, min_h: 240,
	border: 4, border_t: 4, border_b: 4, border_l: 4, border_r: 4,
}));
export function tree(result: unknown, describe?: (index: number, position: number) => string | undefined, live = false) {
	let count = 0, extent = 0;
	function clean(node: any, depth: number, inset: number): unknown {
		if (depth > 50 || ++count > 1800) throw Error("View too large");
		if (typeof node === "string" || typeof node === "number") return String(node).toWellFormed().slice(0, 8000).toWellFormed();
		if (!Array.isArray(node?.children) || !Array.isArray(node.layout)) return "";
		const layout: Record<string, number | string> = {};
		for (const item of node.layout) {
			if (!Array.isArray(item)) continue;
			const [key, v] = item;
			if (typeof key !== "string") continue;
			if (flags.has(key)) layout[key] = 1;
			if (["text_color", "bg", "border_color"].includes(key) && typeof v === "string" && /^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(v)) layout[key] = v;
			const limit = limits.get(key);
			if (limit && Number.isFinite(v)) layout[key] = Math.max(0, Math.min(v, limit));
			if (key === "action" && Number.isSafeInteger(v) && v >= 0 && v <= 2000) layout.action = v;
		}
		const num = (key: string) => Number(layout[key] ?? 0);
		inset += Math.max(num("p"), num("px")) + Math.max(num("border"), num("border_l"), num("border_r"));
		extent += Math.max(num("min_h"), num("h")) + 2 * Math.max(num("p"), num("py")) + num("gap") * node.children.length;
		if (extent > 80000 || inset > 112) throw Error("View too large");
		const selection = describe && typeof layout.action === "number" ? describe(layout.action, count) : undefined;
		delete layout.action;
		if (live && selection) layout.action = selection;
		return { layout, ...(!live && selection ? { preview: selection } : {}), children: node.children.map((v: unknown) => clean(v, depth + 1, inset)) };
	}
	return clean(result, 0, 0);
}
