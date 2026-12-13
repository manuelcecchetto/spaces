// recall: the agent's memory of every conversation, as two tools on the brain's full-text index (`chat.search`,
// `chat.entries` with `around`). The brain indexes everything; what is decided here is how the agent uses it: which
// kinds it reads by default (what the person said and the agent's own words, before tools' output), that the
// conversation asking is left out (it already has its context), how much comes back, and when to reach for it. Change
// any of it here, or delete the file and the agent has no recall.

/** What a search reads unless the agent names kinds: words people and the agent wrote, then tool calls and output. */
const KINDS = ["said", "text", "thinking", "tool", "output", "summary"];
/** The most of one entry `recall_open` gives, so a log does not fill the context. */
const ENTRY = 2_000;

/** One stored entry in a line or a few: who, and what. */
function lineOf(entry) {
  const message = entry.model?.[0];
  const parts = Array.isArray(message?.content) ? message.content : [];
  const texts = typeof message?.content === "string" ? message.content : parts.filter((part) => part?.type === "text").map((part) => part.text ?? "").join("\n");
  const cut = (text) => (text.length > ENTRY ? `${text.slice(0, ENTRY)}… (${text.length - ENTRY} more characters)` : text);
  switch (entry.kind) {
    case "app.said":
      return `[${entry.id}] Person: ${cut(String(entry.data?.text ?? ""))}`;
    case "pi.user":
      return `[${entry.id}] Prompt: ${cut(texts)}`;
    case "pi.compaction":
      return `[${entry.id}] Summary of what came before: ${cut(texts)}`;
    case "pi.tool-result":
      return `[${entry.id}] ${message?.toolName ?? "tool"} output${message?.isError ? " (failed)" : ""}: ${cut(texts)}`;
    case "pi.assistant": {
      const said = parts.filter((part) => part?.type === "text").map((part) => part.text).join("\n");
      const calls = parts.filter((part) => part?.type === "toolCall").map((part) => `${part.name} ${cut(JSON.stringify(part.arguments ?? {}))}`);
      return [said && `[${entry.id}] Agent: ${cut(said)}`, ...calls.map((call) => `[${entry.id}] Agent called ${call}`)].filter(Boolean).join("\n");
    }
    default:
      return "";
  }
}

const when = (at) => (typeof at === "number" ? new Date(at).toISOString().slice(0, 16).replace("T", " ") : "");

export default function (brain) {
  const { obj, str, num, bool, arr, opt } = brain.schema;

  brain.tool({
    name: "search",
    description:
      "Search every earlier conversation with the person, and the agent runs, for what was said, decided, run or found: " +
      "the person's messages, the agent's answers and thinking, tool calls with their arguments, tools' output (errors, " +
      "paths, PR links) and summaries. Every word must appear in one passage and matches as a prefix; \"quoted words\" " +
      "are a phrase. Answers conversations newest first, each with passages and their entry ids; read around one with " +
      "recall_open. Filters: space (its id), kinds (said, text, thinking, tool, output, summary), days (only the last " +
      "N), best (rank by match instead of date).",
    parameters: obj({
      query: str(),
      localOnly: opt(bool()),
      space: opt(str()),
      kinds: opt(arr(str())),
      days: opt(num()),
      best: opt(bool()),
      limit: opt(num()),
    }),
    execute: async ({ query, space, kinds, days, best, limit }, call) => {
      const found = await brain.call("chat.search", {
        query,
        runs: true,
        archived: true,
        kinds: Array.isArray(kinds) && kinds.length > 0 ? kinds : KINDS,
        ...(space ? { space } : {}),
        ...(typeof days === "number" && days > 0 ? { since: Date.now() - days * 86_400_000 } : {}),
        ...(best ? { order: "best" } : {}),
        limit: Math.min(20, Math.max(1, limit ?? 8)) + 1,
      });
      const others = found.filter((one) => one.chat !== call.chat).slice(0, Math.min(20, Math.max(1, limit ?? 8)));
      const partial = found.some((one) => one.partial) ? "\n(The index is still being built for the first time: older conversations may be missing.)" : "";
      if (others.length === 0) return `Nothing found for "${query}".${partial}`;
      return (
        others
          .map((one) => {
            const head = `Chat ${one.chat}: ${one.title}${one.space ? ` (space ${one.space})` : ""}${one.run ? " (agent run)" : ""}, ${when(one.updatedAt)}, ${one.hits} match${one.hits === 1 ? "" : "es"}`;
            const lines = one.passages.map((passage) => `  [${passage.entry}] ${passage.kind}${passage.tool ? ` ${passage.tool}` : ""} ${when(passage.at)}: ${passage.text.replace(/\s+/g, " ")}`);
            return [head, ...lines].join("\n");
          })
          .join("\n\n") + partial
      );
    },
  });

  brain.tool({
    name: "open",
    description: "Read what was said around an entry of an earlier conversation that recall_search found. Include origin for a connected chat: { chat, entry, around (entries before and after, 6) }.",
    parameters: obj({ chat: num(), entry: num(), around: opt(num()), origin: opt(str()) }),
    execute: async ({ chat, entry, around }) => {
      const page = await brain.call("chat.entries", { chat, around: entry, limit: Math.min(30, Math.max(1, around ?? 6)) });
      const lines = page.items.map(lineOf).filter(Boolean);
      return lines.length === 0 ? `Nothing readable around entry ${entry} of chat ${chat}.` : lines.join("\n");
    },
  });

  brain.tool({
    name: "continue",
    description: "Send a message to an idle original conversation, using its history and model without tools. May cost money. Only on explicit request. Use its origin and chat number from recall_search. Read the status: review is NOT a send; submitted is NOT a completed answer.",
    parameters: obj({ origin: str(), chat: num(), text: str() }),
    execute: async ({origin,chat,text}) => JSON.stringify(await brain.call("sources", {op:"stage",anchor:origin,purpose:"model",input:{tool:"continue",chat,text}})),
  });

  brain.instructions(
    "When the person refers to earlier work (\"like we did\", \"the bug from last week\", a decision, a command, an error, " +
      "a PR) that is not in this conversation, look it up with recall_search, then recall_open around the best passage, " +
      "before asking them or saying you do not know. Try two or three phrasings when the first finds nothing.",
  );
}
