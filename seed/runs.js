// The conversations other work started (`agent.run`, a tool's own run): the `runs` topic, sorted for the sidebar,
// which lists each under the conversation that started it, as a space lists the spaces within it (`runRows` in
// main.js). This is the app's choice of how to show them; the brain only says who started what.

/**
 * A run as the `runs` topic lists it.
 * @typedef {{ name: string | null, chat: number, space: string | null, parent: number | null, by: string | null, title: string | null,
 *   model: string | null, status: "running" | "done" | "failed" | "stopped", startedAt: number, endedAt: number | null,
 *   usage: { cost: number } | null, text: string | null, error: string | null }} Run
 */

/** How many runs of one group the sidebar lists; the rest are counted in a line under them. */
export const SHOWN = 30;

/**
 * The runs by the listed conversation that started them, oldest first, and the ones nobody listed started (a timer,
 * an addition, a conversation since deleted), newest first. A run started by another run stands with that one's.
 * @param {Run[]} runs @param {{ id: number }[]} chats @returns {{ under: Map<number, Run[]>, loose: Run[] }}
 */
export function family(runs, chats) {
  const listed = new Set(chats.map((chat) => chat.id));
  const byChat = new Map(runs.map((run) => [run.chat, run]));
  /** @type {Map<number, Run[]>} */
  const under = new Map();
  /** @type {Run[]} */
  const loose = [];
  for (const run of runs) {
    let at = run.parent;
    // At most a few steps up: a record that names itself must never hold the sidebar in a loop.
    for (let steps = 0; at !== null && !listed.has(at) && steps < 8; steps++) at = byChat.get(at)?.parent ?? null;
    if (at !== null && listed.has(at)) under.set(at, [...(under.get(at) ?? []), run]);
    else loose.push(run);
  }
  for (const list of under.values()) list.sort((a, b) => a.startedAt - b.startedAt);
  loose.sort((a, b) => b.startedAt - a.startedAt);
  return { under, loose };
}

/** What a run is called: the name it was started with, else the start of what it was asked. @param {Run} run */
export const runLabel = (run) => run.name ?? (run.title || `Run ${run.chat}`);

/** What a run cost, for a row's end: "$0.42", or nothing before it is known. @param {Run} run */
export const runCost = (run) => (run.usage?.cost ? `$${run.usage.cost < 0.01 ? "0.01" : run.usage.cost.toFixed(2)}` : "");
