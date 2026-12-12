// The providers' marks, wherever a provider is listed (Settings › Models, connecting one): its logo on a small tile,
// in the brand's own colours where it has them, in the colour of the text where its brand is black and white, and its
// first letter for a provider with no mark (one set up by hand in models.json). With a state, a dot at the corner
// says how it stands. The files are in `assets/logos/` (see its README).

import { div, image, svg } from "gpui-kit";
import { radius, tone } from "./theme.js";
import { icon } from "./ui.js";

export const LOCAL_PROVIDER = "apple-local";
export const LOCAL_MODEL = `${LOCAL_PROVIDER}/foundation`;

/** @typedef {import("gpui-kit").Context} Context */

/** Each provider's mark: a file in its colours (`-color`), or in one colour. More accounts take their provider's. */
const MARKS = /** @type {Record<string, string>} */ ({
  "claude-code": "claude-color",
  anthropic: "claude-color",
  "openai-codex": "openai",
  openai: "openai",
  "github-copilot": "githubcopilot",
  google: "gemini-color",
  "google-vertex": "vertexai-color",
  xai: "grok",
  meta: "meta-color",
  zai: "zai",
  "zai-coding-cn": "zai",
  "amazon-bedrock": "bedrock-color",
  "ant-ling": "ling-color",
  azure: "azure-color",
  baseten: "baseten",
  cerebras: "cerebras-color",
  "cloudflare-ai-gateway": "cloudflare-color",
  "cloudflare-workers-ai": "cloudflare-color",
  deepseek: "deepseek-color",
  fireworks: "fireworks",
  huggingface: "huggingface-color",
  "kimi-coding": "kimi-color",
  moonshotai: "moonshot",
  "moonshotai-cn": "moonshot",
  minimax: "minimax-color",
  "minimax-cn": "minimax-color",
  mistral: "mistral-color",
  nvidia: "nvidia-color",
  opencode: "opencode",
  "opencode-go": "opencode",
  openrouter: "openrouter",
  together: "together-color",
  "vercel-ai-gateway": "vercel",
  groq: "groq",
});
/** Families of providers named by a prefix: every Qwen and Xiaomi plan. */
const FAMILIES = [
  ["qwen-", "qwen-color"],
  ["xiaomi", "xiaomimimo"],
];

/** The mark of a provider, or of the provider an account belongs to (`claude-code-2`). @param {string} id */
const markOf = (id) => {
  const own = MARKS[id] ?? MARKS[id.replace(/-\d+$/, "")];
  if (own !== undefined) return own;
  return FAMILIES.find(([prefix]) => id.startsWith(prefix))?.[1];
};

/**
 * A provider's logo alone, with no tile: in a menu or beside a name. Its first letter for a provider with no mark.
 * @param {{ id: string, name: string }} provider @param {number} size @param {Context} cx
 */
export const providerLogo = (provider, size, cx) => {
  const colors = tone(cx);
  if (provider.id === LOCAL_PROVIDER) return icon("monitor", size).text_color(colors.fg);
  const file = markOf(provider.id);
  if (file === undefined)
    return div()
      .size(size)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .text_size(Math.round(size * 0.82))
      .font_semibold()
      .text_color(colors.muted)
      .child((provider.name.trim()[0] ?? "?").toUpperCase());
  return file.endsWith("-color")
    ? image(`assets/logos/${file}.svg`).size(size).flex_none()
    : svg(`assets/logos/${file}.svg`).size(size).flex_none().text_color(colors.fg);
};

/**
 * A provider's mark on a tile. `state` adds the dot: "on" signed in (green), "signing" (amber), "failed" (red), "off"
 * signed out (grey); without it there is none, as for one not connected yet.
 * @param {{ id: string, name: string }} provider
 * @param {"on" | "signing" | "failed" | "off" | null} state
 * @param {Context} cx
 * @param {{ size?: number }} [options] The tile's side, 34 as it comes.
 */
export const providerMark = (provider, state, cx, options) => {
  const colors = tone(cx);
  const size = options?.size ?? 34;
  const inner = providerLogo(provider, Math.round(size * 0.53), cx);
  const dot = state === null ? null : { on: colors.ok, signing: colors.warn, failed: colors.bad, off: colors.faint }[state];
  return div()
    .relative()
    .flex_none()
    .size(size)
    .child(div().size_full().flex().items_center().justify_center().rounded(radius.control).bg(colors.wash).child(inner))
    .when(dot !== null, (el) =>
      el.child(
        div()
          .absolute()
          .right(-2)
          .bottom(-2)
          .size(Math.max(9, Math.round(size / 3)))
          .rounded_full()
          .bg(dot ?? colors.faint)
          .shadow([{ spread: 2, color: colors.panel }]),
      ),
    );
};
