// alerts: the agent tells the person through the system's notifications that a run ended (its answer, or why it
// stopped) or that it asks something and waits. Only while the person is not watching that conversation: the window
// is not in front, or it shows neither the conversation nor its space. Not for a run the person stopped. A click opens
// the conversation, or its space with the conversation in the notch. Settings › General › Notifications turns it off
// (`agentNotifications`); the switches for all notifications and for each space still hold. Change when it alerts and
// what it says here, or delete the file for none.

/** Markdown made into one plain line, for the body of a notification. */
export function plain(text, most = 240) {
  const line = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*_#>|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > most ? `${line.slice(0, most - 1).trimEnd()}…` : line;
}

/** Whether the person sees the conversation now (`here`: `{ active, space, chat }`), so a notification would repeat it. */
export function watches(here, about) {
  if (!here?.active) return false;
  if (here.chat === about.chat) return true;
  return about.space !== null && here.space === about.space;
}

/** The notification for a run that ended, or none. `about` is `{ chat, space, title }`. */
export function ended(here, about, { answer, error, stopped }) {
  if (stopped || watches(here, about)) return undefined;
  const failed = answer === null && error !== null;
  return { title: failed ? "Stopped" : "Finished", body: plain(failed ? error : (answer ?? "")) || about.title };
}

/** The notification for a question the agent waits on, or none when the person watches it already. */
export function asked(here, about, question, secret) {
  if (watches(here, about)) return undefined;
  return { title: secret ? "Needs a key from you" : "Needs your answer", body: plain(question) };
}

export default function (brain) {
  let here = null;
  let on = true;
  let chats = [];
  let waiting = new Set();
  brain.follow("here", (value) => (here = value));
  brain.follow("settings", (value) => (on = value?.agentNotifications !== false));
  brain.follow("chats", (value) => (chats = Array.isArray(value) ? value : []));

  const about = (chat, space) => ({ chat, space: space ?? null, title: chats.find((one) => one.id === chat)?.title ?? "Spaces" });
  const post = (who, alert) => {
    if (alert === undefined || !on) return;
    void brain.call("notifications.post", {
      ...alert,
      chat: who.chat,
      ...(who.space === null ? { heading: who.title } : { space: who.space }),
    });
  };

  brain.afterRun(({ chat, space, answer, error, stopped }) => {
    // A side discussion stays in its transcript, not in notification previews.
    if (chats.some((one) => one.id === chat && one.parent !== undefined)) return;
    const who = about(chat, space);
    post(who, ended(here, who, { answer, error, stopped }));
  });

  // A question is new when its id was not waiting before; the first value is what waited when this file loaded.
  let first = true;
  brain.follow("questions", (list) => {
    const now = Array.isArray(list) ? list : [];
    if (!first)
      for (const one of now) {
        if (waiting.has(`${one.chat}:${one.id}`)) continue;
        const who = about(one.chat, one.space);
        post(who, asked(here, who, one.question ?? "", one.secret === true));
      }
    first = false;
    waiting = new Set(now.map((one) => `${one.chat}:${one.id}`));
  });
}
