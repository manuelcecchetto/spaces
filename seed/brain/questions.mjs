// questions: what a question the agent asks may do besides wait. As it ships: a question asked with a time limit
// (`extra: { timeout: <seconds> }`) answers itself when the time is up, with the answer marked `default: true`, else
// the first one. The card (`question.js`) counts down from the topic `questions/timers` and its "Keep waiting" calls
// `questions.hold`. The agent is told of it in the description of `ask_question`. The brain knows none of this: it
// passes a question's `choices` and `extra` on unread. Change the rules here (a default for every question at night,
// no limit at all), or delete the file and every question waits for the person.

/** The shortest and longest a question may be given, in seconds. */
const SHORTEST = 5;
const LONGEST = 24 * 60 * 60;

/** What a question answers itself with, and when: `{ until, answer, label }` (`label` is how the card names it), or undefined when it just waits. */
export function limit(asked) {
  const seconds = asked?.extra?.timeout;
  if (asked?.secret === true || typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const choices = Array.isArray(asked.choices) ? asked.choices : [];
  const choice = choices.find((one) => one?.default === true) ?? choices[0];
  if (typeof choice?.label !== "string") return undefined;
  const answer = typeof choice.value === "string" && choice.value.trim() !== "" ? choice.value : choice.label;
  const from = typeof asked.at === "number" ? asked.at : Date.now();
  return { until: from + Math.min(LONGEST, Math.max(SHORTEST, seconds)) * 1000, answer, label: choice.label };
}

const TOLD =
  " An answer's record may say `default: true`: the one you would go with. With `extra: { timeout: <seconds> }` the " +
  "question answers itself with the default (else the first answer) when the time is up, and you are told that " +
  "answer; use a limit only when the person asked not to be held up, and never for anything that cannot be taken " +
  "back. `extra: { multiple: true }` lets the person pick several answers, which come back joined by commas. An " +
  "answer's `value` is what you are told instead of its label.";

export default function (brain) {
  const timers = brain.topic("timers", {});
  /** Questions the person asked to keep waiting, by `<chat>/<id>`. */
  const held = new Set();
  /** The clock of each question that will answer itself. @type {Map<string, ReturnType<typeof setTimeout>>} */
  const clocks = new Map();
  let waiting = [];

  const arrange = () => {
    const next = {};
    const keys = new Set();
    for (const asked of waiting) {
      const key = `${asked.chat}/${asked.id}`;
      keys.add(key);
      const found = held.has(key) ? undefined : limit(asked);
      if (found === undefined) continue;
      next[key] = found;
      if (clocks.has(key)) continue;
      clocks.set(
        key,
        setTimeout(() => {
          clocks.delete(key);
          // Answered meanwhile: the brain refuses it, and that is fine.
          void brain.call("chat.answer", { chat: asked.chat, question: asked.id, text: found.answer }).catch(() => undefined);
        }, Math.max(0, found.until - Date.now())),
      );
    }
    for (const [key, clock] of clocks) {
      if (next[key] !== undefined) continue;
      clearTimeout(clock);
      clocks.delete(key);
    }
    for (const key of held) if (!keys.has(key)) held.delete(key);
    if (JSON.stringify(timers.get()) !== JSON.stringify(next)) timers.set(next);
  };

  brain.follow("questions", (list) => {
    waiting = Array.isArray(list) ? list : [];
    arrange();
  });
  brain.method(
    "hold",
    ({ chat, question }) => {
      const key = `${chat}/${question}`;
      if (!waiting.some((one) => one.chat === chat && one.id === question)) throw new Error("That question is no longer waiting.");
      if (held.has(key)) return null;
      const timer = timers.get()[key];
      if (!timer) throw new Error("That question has no timer.");
      if (!clocks.has(key) || timer.until <= Date.now()) throw new Error("The timer expired before the Mac received Keep waiting.");
      held.add(key);
      arrange();
      return null;
    },
    "Keeps a question waiting for the person instead of answering itself when its time is up: { chat, question (its id) }.",
  );
  brain.onStop(() => {
    for (const clock of clocks.values()) clearTimeout(clock);
    clocks.clear();
  });
  brain.wrapTool("ask_question", (tool) => ({ description: tool.description + TOLD }));
}
