// A conversation's turns kept up to date from what changed (`chat.watch`, `Ledger` in brain/src/patches.ts), so
// the whole conversation is not sent again each time the agent takes a step. No view imports this: `chats.follow`
// in `lib/brain.js` does, and hands views the turns.

/**
 * @typedef {{ at: number, head?: Record<string, unknown>, length: number, steps: [number, unknown][] }} TurnPatch
 * @typedef {{ epoch: string, rev: number, full: boolean, length: number, fields: Record<string, unknown>, turns: TurnPatch[] }} Patch
 */

/**
 * The turns after `patch`, and which of them changed, or `undefined` when the patch does not fit them (it names a
 * turn the window does not have), and the whole conversation has to be asked for again. Turns that did not change
 * are the same objects as before.
 * @template {{ steps: unknown[] }} T
 * @param {readonly T[]} turns @param {Patch} patch
 * @returns {{ turns: T[], changed: number[] } | undefined}
 */
export function applyPatch(turns, patch) {
  const next = patch.full ? [] : turns.slice(0, patch.length);
  const changed = [];
  for (const { at, head, length, steps } of patch.turns) {
    const old = next[at];
    if (head === undefined && old === undefined) return undefined;
    const kept = old?.steps ?? [];
    const merged = kept.slice(0, length);
    for (const [index, step] of steps) merged[index] = step;
    if (merged.length !== length || !whole(merged)) return undefined;
    next[at] = /** @type {T} */ ({ ...(head ?? old), steps: merged });
    changed.push(at);
  }
  if (next.length !== patch.length || !whole(next)) return undefined;
  return { turns: next, changed };
}

/** Whether a list has something at every place: `some` and `every` pass over the holes a patch could leave. @param {readonly unknown[]} list */
function whole(list) {
  for (let i = 0; i < list.length; i++) if (list[i] === undefined) return false;
  return true;
}
