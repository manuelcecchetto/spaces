// What an answer of the agent's draws beyond markdown: rows for files and fenced blocks of its own kinds.
//
// The markdown view draws text, tables and code, and nothing of the app's own (no icons, no charts). So an answer is
// cut into parts first (`richText`), and each part is drawn by whoever draws it best:
//
//   - a line that is links to files or spaces, with a bullet or not and what they are after a colon, is a row: each
//     file's icon and name as a link that opens it in the Mac's app for it, each space's own icon (the one the sidebar
//     shows, `knowSpaces`) and name as a link that opens it, then the words.
//       - [DOMAIN.md](~/Code/x/docs/DOMAIN.md): product terms and who owns what
//   - a fenced block whose language is a key of `BLOCKS` is drawn by that function, from the block's text:
//       ```chart  { "title": "Cost per week", "unit": "$", "kind": "bar" | "columns", "data": [["W1", 12], ["W2", 30]] }
//       ```stats  { "items": [{ "label": "Users", "value": "1,240", "delta": "+12%" }] }
//       ```mermaid  a diagram from Mermaid text, drawn by `diagram.js`
//       ```latex  (or `math`, `tex`) one formula on its own, drawn by `math.js`
//   - a paragraph with maths in it (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`) is drawn by `math.js`, words and formulas;
//   - everything else is markdown, as before.
//
// Open for more: a new kind of block is one more entry of `BLOCKS`, `(body, look) => element`, where `body` is the
// text inside the fence and `look` holds the colours and a key for ids. It is drawn inside the transcript's list, so
// it takes no `cx`: colours come in `look`, and a press does its work through `emit` (lib/bus.js). A body it cannot
// read returns null and is shown as code. Say in `prompts/app.md` ("Blocks in your answers") how the agent writes it.

import { div } from "gpui-kit";
import { h_flex, v_flex, TextView } from "gpui-base";
import { drawDiagram } from "./diagram.js";
import { drawMath, drawMathText, mathParagraphs } from "./math.js";
import { fileOf, followLink, go, openFile } from "./lib/bus.js";
import { dim, radius, space, type } from "./theme.js";
import { icon } from "./ui.js";

/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {{ colors: Record<string, any>, key: string }} Look */
/** @typedef {{ label: string, path: string, line?: number, to?: { space: string, page?: string, id?: string } }} Link */

const KINDS = [
  ["file-text", ["md", "markdown", "mdx", "txt", "pdf", "doc", "docx", "rtf", "pages", "odt", "rst", "adoc", "html", "htm"]],
  ["file-spreadsheet", ["xlsx", "xls", "csv", "tsv", "numbers", "ods"]],
  ["presentation", ["pptx", "ppt", "key", "odp"]],
  ["file-image", ["png", "jpg", "jpeg", "gif", "webp", "heic", "svg", "tif", "tiff", "bmp", "avif"]],
  ["file-play", ["mp4", "mov", "m4v", "webm"]],
  ["file-music", ["mp3", "m4a", "wav", "aac", "flac", "ogg"]],
];

/** The spaces as the sidebar lists them, by id: their name and icon, for links to them. @type {Map<string, { name: string, glyph: string }>} */
const spaces = new Map();

/** Tells answers the spaces there are (main.js, whenever they change). @param {{ id: string, name: string, glyph: string }[]} list */
export function knowSpaces(list) {
  spaces.clear();
  for (const entry of list) spaces.set(entry.id, { name: entry.name, glyph: entry.glyph });
}

/** A link's address as a space, or a page of one: `space:<id>` or `space:<id>/<page>/<record id>`. @param {string} href */
function spaceOf(href) {
  const match = /^spaces?:(?:\/\/)?([a-z0-9-]+)(?:\/([a-z0-9-]+)(?:\/(.+?))?)?\/?$/.exec(href.trim());
  if (match === null) return undefined;
  const [, space, page, id] = match;
  return { space, page, id: id === undefined ? undefined : decodeURIComponent(id) };
}

/** The icon a file wears, by its kind. @param {string} path */
export function fileIcon(path) {
  const name = path.replace(/\/+$/, "").split("/").pop() ?? "";
  if (path.endsWith("/") || !name.includes(".")) return "folder";
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  for (const [glyph, list] of KINDS) if (list.includes(ext)) return glyph;
  return "file-code";
}

/** A number as it is read, with digits grouped (the runtime has no locale). @param {number} value */
const figure = (value) => {
  const [whole, part] = String(Math.round(value * 100) / 100).split(".");
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${part ? `.${part}` : ""}`;
};

/** A box a block stands in. @param {Look} look */
const box = (look) => v_flex().w_full().gap(space.sm).p(space.md).rounded(radius.box).bg(look.colors.wash);

/** @param {string} title @param {Look} look */
const caption = (title, look) => div().text_size(type.ui).font_medium().text_color(look.colors.muted).child(title);

/**
 * A chart: bars across with their values, or columns up. `data` is `[[label, value], …]` or `[{ label, value }, …]`.
 * @param {string} body @param {Look} look @returns {Element | null}
 */
function chart(body, look) {
  const spec = JSON.parse(body);
  const raw = Array.isArray(spec) ? spec : spec.data;
  if (!Array.isArray(raw)) return null;
  const data = raw
    .map((entry) => (Array.isArray(entry) ? { label: String(entry[0]), value: Number(entry[1]) } : { label: String(entry?.label ?? ""), value: Number(entry?.value) }))
    .filter((entry) => Number.isFinite(entry.value));
  if (data.length === 0) return null;
  const unit = typeof spec.unit === "string" ? spec.unit : "";
  const most = Math.max(...data.map((entry) => Math.abs(entry.value)), 1e-9);
  const colors = look.colors;
  const fill = colors.series?.[0] ?? colors.accent;
  const value = (/** @type {number} */ n) => (unit === "$" || unit === "€" || unit === "£" ? `${unit}${figure(n)}` : `${figure(n)}${unit ? ` ${unit}` : ""}`);
  const el = box(look).when(typeof spec.title === "string", (el) => el.child(caption(spec.title, look)));
  if (spec.kind === "columns" && data.length > 10) {
    // Per-column text would wrap a digit at a time. Keep a shared scale and endpoint labels.
    const plot = v_flex().flex_1().min_w_0().gap(space.xs);
    const bars = h_flex().relative().w_full().h(120).items_end().gap(1);
    for (const y of [0, 60, 120]) {
      bars.child(h_flex().absolute().left(0).right(0).top(y).gap(3)
        .children(Array.from({ length: 28 }, () => div().flex_1().h(1).bg(colors.lineStrong))));
    }
    bars.children(data.map((entry) => div().flex_1().min_w_0().h(Math.max(1, Math.round(Math.abs(entry.value) / most * 120))).bg(fill)));
    plot.child(bars).child(h_flex().w_full().justify_between().children(
      [0, Math.floor(data.length / 2), data.length - 1].map((i) => div().max_w("32%").truncate().text_size(type.tiny).text_color(colors.muted).child(data[i].label)),
    ));
    const scale = v_flex().max_w("35%").h(132).justify_between().items_end().children(
      [most, most / 2, 0].map((n) => div().truncate().text_size(type.tiny).text_color(colors.muted).child(value(n))),
    );
    return el.child(h_flex().w_full().items_start().gap(space.sm).child(plot).child(scale));
  }
  if (spec.kind === "columns") {
    return el.child(
      h_flex()
        .w_full()
        .h(164)
        .items_end()
        .gap(space.xs)
        .children(
          data.map((entry) =>
            v_flex()
              .flex_1()
              .min_w_0()
              .h_full()
              .justify_end()
              .items_center()
              .gap(4)
              .child(div().text_size(type.tiny).text_color(colors.muted).child(value(entry.value)))
              .child(div().w_full().max_w(48).h(Math.max(2, Math.round((Math.abs(entry.value) / most) * 110))).flex_none().rounded_t(4).bg(fill))
              .child(div().w_full().text_center().truncate().text_size(type.tiny).text_color(colors.faint).child(entry.label)),
          ),
        ),
    );
  }
  return el.children(
    data.map((entry) =>
      h_flex()
        .w_full()
        .items_center()
        .gap(space.sm)
        .child(div().w(140).flex_none().truncate().text_size(type.ui).text_color(colors.fg).child(entry.label))
        .child(
          div()
            .flex_1()
            .min_w_0()
            .h(10)
            .rounded_full()
            .bg(colors.raised)
            .child(div().h_full().w(`${Math.max(1, Math.round((Math.abs(entry.value) / most) * 100))}%`).rounded_full().bg(fill)),
        )
        .child(div().w(84).flex_none().text_right().text_size(type.ui).text_color(colors.muted).child(value(entry.value))),
    ),
  );
}

/**
 * A strip of figures, each with its label and how it moved: `{ "items": [{ "label", "value", "delta"? }] }`. A delta
 * that starts with "-" is red, any other green; `"good": "down"` turns that round.
 * @param {string} body @param {Look} look @returns {Element | null}
 */
function stats(body, look) {
  const spec = JSON.parse(body);
  const items = Array.isArray(spec) ? spec : spec.items;
  if (!Array.isArray(items) || items.length === 0) return null;
  const colors = look.colors;
  return h_flex()
    .w_full()
    .flex_wrap()
    .gap(space.sm)
    .children(
      items.map((item) => {
        const delta = item?.delta === undefined ? "" : String(item.delta);
        const down = delta.startsWith("-") || delta.startsWith("−");
        const good = spec.good === "down" ? down : !down;
        return v_flex()
          .flex_1()
          .min_w(120)
          .gap(4)
          .p(space.md)
          .rounded(radius.box)
          .bg(colors.wash)
          .child(div().truncate().text_size(type.small).text_color(colors.muted).child(String(item?.label ?? "")))
          .child(
            h_flex()
              .items_baseline()
              .gap(space.sm)
              .child(div().text_size(type.stat).text_color(colors.fg).child(String(item?.value ?? "")))
              .when(delta !== "", (el) =>
                el.child(
                  div()
                    .px(6)
                    .rounded(radius.small)
                    .text_size(type.small)
                    .text_color(good ? colors.ok : colors.bad)
                    .bg(good ? colors.okSoft : colors.badSoft)
                    .child(delta),
                ),
              ),
          );
      }),
    );
}

/** The kinds of fenced block an answer can hold, by the fence's language. Add to it for a new kind. */
/** A fenced `mermaid` block: the diagram of its text (`diagram.js`), in a quiet box as wide as the answer. @param {string} body @param {Look} look */
function mermaid(body, look) {
  if (body.trim() === "") return null;
  return div().w_full().p(space.md).rounded(radius.box).bg(look.colors.wash).child(drawDiagram(body, look.colors, 640));
}

/** A fenced `latex` block: one formula, on a line of its own. @param {string} body @param {Look} look */
function latex(body, look) {
  if (body.trim() === "") return null;
  return div().w_full().flex().justify_center().overflow_hidden().child(drawMath(body, look.colors, { display: true, room: 640 }));
}

export const BLOCKS = /** @type {Record<string, (body: string, look: Look) => Element | null>} */ ({ chart, stats, mermaid, latex, math: latex, tex: latex });

const BULLET = /^(\s*)([-*+]|\d+\.)\s+/;
const LINK = /^\[([^\]\n]+)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/;

/**
 * A line that is links to files, and what follows them: `- [a.md](/x/a.md) and [b.md](/x/b.md): what they are`.
 * A link to a space counts as well, as `to`.
 * @param {string} line @returns {{ bullet: string | undefined, lead?: string, files: Link[], words: string } | undefined}
 */
function fileLine(line) {
  const bullet = BULLET.exec(line);
  let rest = bullet === null ? line.trim() : line.slice(bullet[0].length).trim();
  // A few words before the links, ending in a colon: "Folders: [docs](…), [adr](…)".
  const lead = /^([^\[\]()`]{1,40}):\s+(?=\[)/.exec(rest);
  if (lead !== null) rest = rest.slice(lead[0].length);
  /** @type {Link[]} */
  const found = [];
  for (;;) {
    const link = LINK.exec(rest);
    if (link === null) break;
    const label = link[1].replace(/`/g, "");
    const file = fileOf(link[2]);
    const place = file === undefined ? spaceOf(link[2]) : undefined;
    if (file !== undefined) found.push({ label, ...file });
    else if (place !== undefined) found.push({ label, path: "", to: place });
    else return undefined;
    rest = rest.slice(link[0].length);
    const joint = /^\s*(,|and|&)\s*/.exec(rest);
    if (joint === null || !rest.slice(joint[0].length).startsWith("[")) break;
    rest = rest.slice(joint[0].length);
  }
  if (found.length === 0) return undefined;
  const words = rest.replace(/^\s*(:|—|–|-)\s*/, "").trim();
  // A sentence that only begins with a link stays a sentence.
  if (words !== "" && !/^\s*(:|—|–|-|\()/.test(rest)) return undefined;
  if (lead !== null && words !== "") return undefined;
  return { bullet: bullet?.[2], lead: lead?.[1], files: found, words };
}

/** Markdown's emphasis and code marks, which a row draws as plain words. @param {string} text */
const plain = (text) => text.replace(/\*\*|__|`/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

/** The rows of a run of file lines. @param {NonNullable<ReturnType<typeof fileLine>>[]} lines @param {Look} look */
function fileRows(lines, look) {
  const colors = look.colors;
  return v_flex()
    .w_full()
    .gap(6)
    .children(
      lines.map((line, row) =>
        h_flex()
          .w_full()
          .items_start()
          .gap(space.sm)
          .when(line.bullet !== undefined, (el) =>
            el.child(
              /^\d/.test(line.bullet ?? "")
                ? div().flex_none().w(16).text_size(type.body).text_color(colors.muted).child(line.bullet ?? "")
                : div().flex_none().w(16).h(22).flex().items_center().justify_center().child(div().size(5).rounded_full().bg(colors.faint)),
            ),
          )
          .child(
            h_flex()
              .flex_1()
              .min_w_0()
              .flex_wrap()
              .items_center()
              .gap_x(space.sm)
              .when(line.lead !== undefined, (el) => el.child(div().flex_none().text_size(type.body).text_color(colors.fg).child(`${plain(line.lead ?? "")}:`)))
              .children(
                line.files.map((file, at) =>
                  h_flex()
                    .id(`${look.key}-file-${row}-${at}`)
                    .flex_none()
                    .max_w_full()
                    .h(22)
                    .items_center()
                    .gap(5)
                    .cursor_pointer()
                    .hover((style) => style.opacity(dim.hover))
                    .on_click(() =>
                      file.to !== undefined
                        ? go({ ...file.to, title: file.to.page === undefined ? spaces.get(file.to.space)?.name : file.label })
                        : openFile(file.path),
                    )
                    .tooltip(file.to !== undefined ? `Open ${spaces.get(file.to.space)?.name ?? file.label}` : file.path)
                    .child(icon(file.to !== undefined ? (spaces.get(file.to.space)?.glyph ?? "layout-grid") : fileIcon(file.path), 15).text_color(colors.accent))
                    .child(div().min_w_0().truncate().text_size(type.body).text_color(colors.accent).child(file.label)),
                ),
              )
              .when(line.words !== "", (el) =>
                el.child(div().min_w(160).flex_1().text_size(type.body).line_height(1.5).text_color(colors.fg).child(plain(line.words))),
              ),
          ),
      ),
    );
}

/**
 * The parts of an answer, each drawn by what draws it best (see the head of this file). With nothing of its own in
 * it, it is the markdown view alone, as before.
 * @param {string} key A name for the answer, stable while it is shown. @param {string} text @param {Record<string, any>} colors
 */
export function richText(key, text, colors) {
  /** @type {({ text: string } | { files: NonNullable<ReturnType<typeof fileLine>>[] } | { block: string, body: string, fence: string })[]} */
  const parts = [];
  /** @type {string[]} */
  let lines = [];
  const flush = () => {
    if (lines.join("").trim() !== "") parts.push({ text: lines.join("\n") });
    lines = [];
  };
  /** @type {{ block: string, body: string[], fence: string, open: string } | undefined} */
  let custom;
  let fenced = false;
  for (const line of text.split("\n")) {
    const fence = /^\s*(```|~~~)\s*([\w-]*)/.exec(line);
    if (custom !== undefined) {
      if (fence !== null && fence[1] === custom.fence) {
        flush();
        parts.push({ block: custom.block, body: custom.body.join("\n"), fence: `${custom.open}\n${custom.body.join("\n")}\n${line}` });
        custom = undefined;
      } else custom.body.push(line);
      continue;
    }
    if (fence !== null) {
      if (!fenced && BLOCKS[fence[2]] !== undefined) {
        custom = { block: fence[2], body: [], fence: fence[1], open: line };
        continue;
      }
      fenced = !fenced;
    }
    const files = fenced ? undefined : fileLine(line);
    if (files === undefined) {
      lines.push(line);
      continue;
    }
    flush();
    const last = parts[parts.length - 1];
    if (last !== undefined && "files" in last) last.files.push(files);
    else parts.push({ files: [files] });
  }
  // A block still open when the answer ends (it is being written) is shown as code until it closes.
  if (custom !== undefined) lines.push(custom.open, ...custom.body);
  flush();
  if (parts.length === 1 && "text" in parts[0] && !/[$\\]/.test(parts[0].text)) return TextView.markdown(key, parts[0].text).selectable(true).on_link_click(followLink);
  return v_flex()
    .w_full()
    .gap(space.md)
    .children(
      parts.map((part, index) => {
        const look = { colors, key: `${key}-${index}` };
        if ("files" in part) return fileRows(part.files, look);
        if ("block" in part) {
          let drawn = null;
          try {
            drawn = BLOCKS[part.block]?.(part.body, look) ?? null;
          } catch {
            drawn = null;
          }
          return drawn ?? TextView.markdown(look.key, part.fence).selectable(true);
        }
        return prose(look.key, part.text, colors);
      }),
    );
}

/** Markdown, with its paragraphs that hold maths drawn by `math.js`. @param {string} key @param {string} text @param {Record<string, any>} colors */
function prose(key, text, colors) {
  const pieces = mathParagraphs(text);
  if (pieces.length === 1 && "markdown" in pieces[0]) return TextView.markdown(key, text).selectable(true).on_link_click(followLink);
  return v_flex()
    .w_full()
    .gap(space.md)
    .children(
      pieces.map((piece, at) =>
        "markdown" in piece
          ? TextView.markdown(`${key}-m${at}`, piece.markdown).selectable(true).on_link_click(followLink)
          : drawMathText(piece.math, colors, { key: `${key}-m${at}`, room: 640 }),
      ),
    );
}

