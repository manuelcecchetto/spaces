// frame: what the agent is told around a message, besides the words themselves. A message sent from a space says
// which space, which page and record the person is on there, and that the answer shows in the space's notch; a
// message with files says where each is kept on this Mac. The transcript always shows what the person wrote; this is
// only what the model reads. Change it here (shorter, in another language, with what is selected), or delete the
// file and the agent is told the words alone.

/** Names are written without brackets or quotes, which would end the line they stand in. */
const plain = (value) => String(value ?? "").replace(/[[\]"]/g, "");

/** Where the person is, for a message to the conversation of `space`: they may have moved on to another space. */
export function seen(space, here) {
  const looking = here?.space ?? null;
  if (looking === space) return "which the person is looking at and stays on";
  return looking ? `while the person looks at the space "${looking}" and stays there` : "while the person stays where they are";
}

/** Which page of the space the person is on: nothing on the space's own view. */
export function onPage(space, here) {
  const trail = here?.trail ?? [];
  const top = trail.at(-1);
  if (here?.space !== space || top?.page === undefined) return "";
  const id = top.id === undefined ? "" : ` with id "${plain(top.id)}"`;
  const way = trail.map((step) => plain(step.title ?? step.page ?? step.space ?? "")).join(" › ");
  return `, on its page "${plain(top.page)}"${id} (spaces/${space}/pages/${plain(top.page)}.js; the trail the person followed reads ${way})`;
}

/** What the agent is told about the files of a message. */
export function attachedNote(files) {
  return (
    `[Attached by the person and saved on this Mac. Read a file from its path with your tools. A space shows a picture ` +
    `with image("uploads/…") and can keep that name in the app's data.]\n` +
    files.map((file) => `- ${file.src} (${file.name}): ${file.path}`).join("\n")
  );
}

/** The whole message the model reads. */
export function frame({ space, text, files, here }) {
  let words =
    space === null
      ? text
      : `[Sent from the space "${space}"${onPage(space, here)}, ${seen(space, here)}. Your answer ` +
        `shows in the notch at the top of the space, which opens to the whole conversation. Do not call \`show\` for this space.]\n\n${text}`;
  if (files.length > 0) words += `\n\n${attachedNote(files)}`;
  return words;
}

export default function (brain) {
  brain.beforeSend((message) => ({ text: frame(message) }));
}
