// moves: a conversation that shows a space moves into it, as the conversation that space uses, so its work goes on
// there and the notch over the space is it. This is how what the person drops in one place is routed to where it
// belongs: one started from home moves into any space it shows (the person asked about that space); one of a space
// moves into a space within its own (a release asked for in the project goes to the project's releases) and into a
// space with no conversations yet, such as one it made for its task. It never moves sideways or upwards into a space
// that has conversations of its own. The space it leaves starts a new conversation with its next message.
// Change the rule here, or delete the file and conversations stay where they started.

/** Whether the space `inner` is within `outer`, however deep, by the `within` of each space's SPACE.md. */
export function inside(hints, inner, outer) {
  const seen = new Set();
  for (let at = hints?.[inner]?.within; typeof at === "string" && !seen.has(at); at = hints?.[at]?.within) {
    if (at === outer) return true;
    seen.add(at);
  }
  return false;
}

/**
 * Whether a conversation of `from` (null: home) that shows `space` moves there, given every conversation's space
 * and where each space is (`space-hints`).
 */
export function movesTo(spaces, from, space, hints = {}) {
  if (from === space) return false;
  return from === null || !spaces.includes(space) || inside(hints, space, from);
}

export default function (brain) {
  let chats = [];
  let hints = {};
  brain.follow("chats", (value) => (chats = Array.isArray(value) ? value : []));
  brain.follow("space-hints", (value) => (hints = value !== null && typeof value === "object" ? value : {}));

  brain.afterTool(async ({ chat, space: from, tool, args, failed }) => {
    if (tool !== "show" || failed || typeof args.space !== "string") return undefined;
    const spaces = chats.flatMap((one) => (one.space ? [one.space] : []));
    if (!movesTo(spaces, from, args.space, hints)) return undefined;
    await brain.call("chat.place", { chat, space: args.space });
    return `This conversation is now the space ${args.space}'s: the next messages come from there.`;
  });
}
