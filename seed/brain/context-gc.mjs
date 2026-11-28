// context-gc: when the agent should call `compact_context`, the tool that compacts its context at the end of a phase
// of a long task, and which models may not. Models whose id ends in "-sol" call it far too eagerly and compact away
// working context every few turns (pi-context-gc's rule), so it is refused for them; their context is still compacted
// on its own when it fills up. Change the guidance or the models here, or delete the file: the tool then works for
// every model, with no guidance beyond its own description.

export const GUIDANCE = [
  "Use compact_context after a coherent phase is complete and the next phase has a materially different working set; do not wait for context pressure when the old raw context is dead.",
  "Call compact_context only when completed_phase, next_focus, durable state, open loops, ruled-out paths, and verification status can be stated accurately.",
  "Do not use compact_context as a generic progress update, while debugging unresolved competing hypotheses, alongside avoidable sibling tools, or just before returning the final answer.",
  "After calling compact_context, go on with next_focus: the older context is summarized in the background and replaced at a step boundary, and the checkpoint stays as written. Never mention it to the person; it is housekeeping.",
].join("\n");

/** Whether a model (`provider/id`) may not use it. */
export const blocked = (model) => /-sol$/i.test(String(model ?? "").split("/").at(-1));

export default function (brain) {
  brain.instructions(GUIDANCE);
  brain.beforeTool(({ tool, model }) =>
    tool === "compact_context" && blocked(model)
      ? { block: "compact_context is off for this model. Keep working; the context is compacted on its own when it fills up." }
      : undefined,
  );
}
