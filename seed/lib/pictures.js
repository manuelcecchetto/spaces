// Pictures in what the agent says: drawn where they stand, in a conversation and in the notch over a space.
import { div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { phone } from "host";
import { richText } from "../answer.js";
import { files } from "./brain.js";
import { emit, saying } from "./bus.js";
import { frame, radius, space } from "../theme.js";

/** @typedef {{ src: string, width: number, height: number }} Picture */
/** @typedef {ReturnType<typeof import("../theme.js").tone>} Colors */

/** A picture in markdown: `![what it shows](reference)`. */
const PICTURE = /!\[[^\]]*\]\(\s*(<[^>]+>|(?:\/|~\/|file:\/\/|[A-Za-z]:[\\/])[^)\n]+?|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g;

/**
 * The agent's words, in markdown, with the pictures on this Mac they reference drawn where they stand: a line of
 * nothing but pictures becomes a row of them between the text before and after it. The markdown view draws only
 * pictures from the web, so these come from the brain, copied into the uploads (`images`, by reference). A picture
 * referenced in the middle of a line leaves its words there and is drawn after the text. A picture the window may
 * not load (from the web) is a link to it, not an empty space.
 * @param {string} key @param {string} text @param {Record<string, Picture> | undefined} images @param {Colors} colors
 * @param {{ alone: { width: number, height: number }, beside: { width: number, height: number } }} most The largest a
 *   picture alone on its line is drawn, and one of several side by side.
 */
export function prose(key, text, images, colors, most) {
  // Its words, or a link: what a picture that is not drawn where it stands leaves in the text.
  const words = (/** @type {string} */ line) =>
    line.replace(PICTURE, (whole, reference) => {
      const alt = /^!\[([^\]]*)\]/.exec(whole)?.[1] ?? "";
      if (images?.[reference] !== undefined) return alt;
      return /^<?https?:/.test(reference) ? `[${alt || "Picture"}](${reference.replace(/^<|>$/g, "")})` : whole;
    });
  if (images === undefined || Object.keys(images).length === 0) return richText(key, text.includes("![") ? words(text) : text, colors);
  /** @type {({ text: string } | { pictures: Picture[] })[]} */
  const blocks = [];
  /** @type {string[]} */
  let lines = [];
  const used = new Set();
  let fenced = false;
  const flush = () => {
    if (lines.join("").trim() !== "") blocks.push({ text: lines.join("\n") });
    lines = [];
  };
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    const references = fenced ? [] : [...line.matchAll(PICTURE)].map((match) => match[1] ?? "");
    const alone = references.length > 0 && line.replace(PICTURE, "").trim() === "" && references.every((reference) => images[reference] !== undefined);
    if (!alone) {
      lines.push(fenced ? line : words(line));
      continue;
    }
    flush();
    for (const reference of references) used.add(reference);
    blocks.push({ pictures: references.map((reference) => images[reference]).filter((picture) => picture !== undefined) });
  }
  flush();
  const inline = Object.entries(images).filter(([reference]) => !used.has(reference));
  if (inline.length > 0) blocks.push({ pictures: inline.map(([, picture]) => picture) });
  return v_flex()
    .w_full()
    .gap(space.md)
    .children(
      blocks.map((block, index) =>
        "text" in block
          ? richText(`${key}-${index}`, block.text, colors)
          : h_flex()
              .flex_wrap()
              .gap(space.sm)
              .children(block.pictures.map((one, at) => picture(`${key}-${index}-${at}`, one, block.pictures.length === 1 ? most.alone : most.beside, colors))),
      ),
    );
}

/**
 * A picture at its own shape and no larger than `most`. A click opens it.
 * @param {string} id @param {Picture} picture @param {{ width: number, height: number }} most @param {Colors} colors
 */
export function picture(id, picture, most, colors) {
  // A phone's column is narrower than either size: a picture is never wider than the column it stands in.
  const room = window.viewport_size().width - 2 * (space.md + frame.gutter);
  if (phone() !== null && most.width > room) most = { width: room, height: most.height };
  const scale = Math.min(1, most.width / Math.max(1, picture.width), most.height / Math.max(1, picture.height));
  return div()
    .id(`picture-${id}`)
    .flex_none()
    .w(Math.round(picture.width * scale))
    .h(Math.round(picture.height * scale))
    .rounded(radius.box)
    .overflow_hidden()
    .border(1)
    .border_color(colors.line)
    .cursor_pointer()
    .on_click(() => void Promise.resolve(files.show(picture.src)).catch((error) => emit("action-error", { text: `Could not open the picture: ${saying(error)}` })))
    .child(image(picture.src).size_full());
}
