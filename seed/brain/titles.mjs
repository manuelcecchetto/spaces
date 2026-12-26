// titles: how a conversation is named when it is made. A new one is named after the first line of its first message
// (at most 80 characters), else the name of its first file; a fork keeps the title asked for, else its source's with
// " (fork)". With no title the brain calls it "New chat". Change the rule here (rename later from `brain.afterRun`
// with `chat.rename`, such as by what the run did), or delete the file and every new conversation is "New chat".

/** At most 80, and never half of an emoji. */
const cut = (text) => text.slice(0, 80).replace(/[\uD800-\uDBFF]$/, "");

export function title({ text, files, fork }) {
  if (fork !== null) return cut((fork.asked ?? "").trim()) || `${fork.title} (fork)`;
  return cut(text.trim().split("\n")[0]) || (files[0] ?? "");
}

// On this Mac: the first line is usable straight away, even if the answer or the short naming run fails.
// A fork, a later answer or a title the person changed must never be renamed here.
const LOCAL = "apple-local/foundation";
export default function (brain) {
  const pending = new Map();
  let chats = [];
  brain.follow("chats", (value) => (chats = Array.isArray(value) ? value : []));
  brain.title((naming) => {
    const first = title(naming).trim();
    if (!naming.fork && naming.text.trim()) pending.set(naming.chat, { first, text: Array.from(naming.text.trim().slice(0, 961)).slice(0, 480).join("") });
    return first || undefined;
  });
  brain.afterRun(async ({ chat, stopped, error, answer }) => {
    const question = pending.get(chat);
    pending.delete(chat);
    if (!question || stopped || error || !answer) return;
    const unchanged = () => chats.some((one) => one.id === chat && one.model === LOCAL && one.title === question.first);
    if (!unchanged()) return;
    try {
      const result = await brain.call("agent.run", {
        parent: chat, model: LOCAL, tools: [], maxTurns: 1,
        instructions: "Write only a 3 to 6 word title in the language of the question. Return a noun phrase on one line. Do not answer the question.",
        prompt: `Give this question a short title.\nQuestion: ${JSON.stringify(question.text)}\nTitle:`,
      });
      const name = result.trim().split("\n")[0].replace(/^(?:title:|[\s#*`"“])+|[\s*`"”.]+$/gi, "");
      if (name.length >= 3 && name.length <= 64 && unchanged()) await brain.call("chat.rename", { chat, title: name });
    } catch { /* The first line is still the title. */ }
  });
}
