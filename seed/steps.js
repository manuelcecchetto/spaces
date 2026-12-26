// How a tool call reads in a conversation and in the notch: its icon, its verb while it runs and once it is done, how
// a turn's summary counts it, and, for a tool that says more than its output, a drawing of its own under its row.
//
// A tool of the app's own additions (`brain/<name>.mjs`, `brain.tool`) reads as its bare name with a wrench until it is
// named here, in either of two ways:
//
//   TOOLS.deploy_run = { glyph: "rocket", doing: "Deploying", did: "Deployed" };   // in this file
//   call.details({ look: { glyph: "rocket", doing: "Deploying", did: "Deployed" }, done: 3, of: 8 });  // from the tool
//
// and its `details` (what `call.details(json)` set, carried on the step while it runs and after) is drawn by a renderer
// registered for its name, here or from any file the window loads:
//
//   drawStep("deploy_run", (step, colors) => meter(...));   // an element, or null to draw nothing
//
// The renderer is given the step (`name`, `status`, `details`, `output`, …) and the colours of `tone(cx)`; it runs
// while the transcript is built, after `render` returned, so it takes no `cx` and keeps no state of its own.

/** @typedef {{ glyph: string, doing: string, did: string, count?: [string, string, string] }} ToolLook */

/** How each tool reads, by name. @type {Record<string, ToolLook>} */
export const TOOLS = {
  read: { glyph: "file-text", doing: "Reading", did: "Read", count: ["read", "file", "files"] },
  write: { glyph: "file-pen", doing: "Writing", did: "Wrote", count: ["wrote", "file", "files"] },
  edit: { glyph: "file-pen", doing: "Editing", did: "Edited", count: ["edited", "file", "files"] },
  bash: { glyph: "square-terminal", doing: "Running", did: "Ran", count: ["ran", "command", "commands"] },
  publish: { glyph: "rocket", doing: "Publishing", did: "Published", count: ["published", "", ""] },
  show: { glyph: "eye", doing: "Showing", did: "Showed" },
  look: { glyph: "scan-eye", doing: "Looking", did: "Looked" },
  ask_question: { glyph: "message-circle-question-mark", doing: "Asking", did: "Asked" },
  app_errors: { glyph: "bug", doing: "Checking for errors", did: "Checked for errors" },
  data_get: { glyph: "database", doing: "Reading", did: "Read" },
  data_set: { glyph: "database", doing: "Updating", did: "Updated" },
  data_add: { glyph: "database-plus", doing: "Adding to", did: "Added to", count: ["added", "record", "records"] },
  data_commit: { glyph: "database", doing: "Saving changes", did: "Saved changes" },
  data_keys: { glyph: "database", doing: "Listing the data", did: "Listed the data" },
  // The agent tidying its context at the end of a phase (brain/src/context-gc.ts); named by the phase it closed.
  compact_context: { glyph: "fold-vertical", doing: "Tidying up context", did: "Tidied up context" },
};
/** A tool named nowhere: a wrench, and its name for a verb. */
export const OTHER = { glyph: "wrench", doing: "", did: "" };

/**
 * How one call reads: its tool's entry in `TOOLS`, else the `look` its own details give (`{ glyph, doing, did }`, any
 * of them), else `OTHER`. @param {{ name?: string, details?: any } | undefined} step @returns {ToolLook}
 */
export function toolOf(step) {
  const named = step?.name === undefined ? undefined : TOOLS[step.name];
  if (named !== undefined) return named;
  const look = step?.details?.look;
  if (look === null || typeof look !== "object") return OTHER;
  const text = (/** @type {unknown} */ value, /** @type {string} */ otherwise) => (typeof value === "string" ? value : otherwise);
  return { glyph: text(look.glyph, OTHER.glyph), doing: text(look.doing, ""), did: text(look.did, "") };
}

/** The renderers of a tool's details, by tool name. @type {Map<string, (step: any, colors: any) => any>} */
const RENDERERS = new Map();

/** Draws the details of every call of a tool with `draw(step, colors)` from now on; a later one replaces it. @param {string} name @param {(step: any, colors: any) => any} draw */
export const drawStep = (name, draw) => void RENDERERS.set(name, draw);

/**
 * The drawing of a call's details, when its tool has a renderer and the call has details: an element, or null. A
 * renderer that throws draws nothing, and says why in the log. @param {any} step @param {any} colors
 */
export function stepDrawing(step, colors) {
  const draw = RENDERERS.get(step?.name);
  if (draw === undefined || step?.details === undefined) return null;
  try {
    return draw(step, colors) ?? null;
  } catch (error) {
    console.error(`the step renderer of ${step.name} failed: ${error?.message ?? error}`);
    return null;
  }
}
