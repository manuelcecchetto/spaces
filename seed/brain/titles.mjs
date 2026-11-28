// titles: how a conversation is named when it is made. A new one is named after the first line of its first message
// (at most 80 characters), else the name of its first file; a fork keeps the title asked for, else its source's with
// " (fork)". With no title the brain calls it "New chat". Change the rule here (rename later from `brain.afterRun`
// with `chat.rename`, such as by what the run did), or delete the file and every new conversation is "New chat".

export function title({ text, files, fork }) {
  if (fork !== null) return (fork.asked ?? "").trim().slice(0, 80) || `${fork.title} (fork)`;
  return text.trim().split("\n")[0].slice(0, 80) || (files[0] ?? "");
}

export default function (brain) {
  brain.title((naming) => title(naming) || undefined);
}
