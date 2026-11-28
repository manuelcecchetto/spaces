// project-notes: the notes of a project the agent works in, given where the work goes there: the AGENTS.md (or
// CLAUDE.md) of the folder and of the folders above it, as a space with a folder gets at its start. A conversation
// started from home, or one that moves to another project, gets them after the first tool call that works in that
// folder: `read`, `edit` or `write` of a file there, or a command that starts with `cd <folder>` or runs
// `git -C <folder>`. Each file once a conversation. A file is known by its text, not its path: a git worktree holds a
// copy of the project's AGENTS.md, and notes the conversation already has (from another checkout, or in its
// instructions) are named in one line instead of given again.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Which tools say where they work. */
const TOOLS = new Set(["read", "edit", "write", "bash"]);

// What each conversation was given, kept across reloads of this file (a publish loads it anew), for this run of the
// brain: each text of notes with the file it came from, and the files named as the same as one of those.
const given = (globalThis[Symbol.for("spaces.project-notes")] ??= new Map());

/** A path as the agent writes it: `~/` for the home folder, relative to the working directory. */
function absolute(path, cwd) {
  const expanded = path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;
  if (isAbsolute(expanded)) return resolve(expanded);
  return cwd ? resolve(cwd, expanded) : undefined;
}

/** The first word of a command line that is a path, unquoted. */
const word = (text) => /^\s*(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/.exec(text)?.slice(1).find((part) => part !== undefined);

/** The folder a call works in, when it is obvious from its arguments. */
export function folderOf(tool, args, cwd) {
  if (tool === "read" || tool === "edit" || tool === "write") {
    const path = typeof args.path === "string" ? absolute(args.path, cwd) : undefined;
    if (path === undefined) return undefined;
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ? path : dirname(path);
  }
  if (tool === "bash" && typeof args.command === "string") {
    const command = args.command;
    const target = /^\s*cd\s+/.test(command) ? word(command.replace(/^\s*cd\s+/, "")) : /\bgit\s+-C\s+/.test(command) ? word(command.split(/\bgit\s+-C\s+/)[1] ?? "") : undefined;
    const folder = target === undefined ? undefined : absolute(target, cwd);
    return folder !== undefined && statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : undefined;
  }
  return undefined;
}

/**
 * The remark for `files` (the notes of `folder`, outermost first: `{ shown, text }`) that `chat` was not given yet,
 * and marks them given; nothing when it has them all. `instructions` are the conversation's own.
 */
export function notesFor(chat, folder, files, instructions = "") {
  const known = given.get(chat) ?? { texts: new Map(), named: new Set() };
  given.set(chat, known);
  const parts = [];
  for (const { shown, text } of files) {
    const at = instructions.indexOf(text);
    const before = known.texts.get(text) ?? (at >= 0 ? (/<notes from="([^"]+)">\n?$/.exec(instructions.slice(0, at))?.[1] ?? "your instructions") : undefined);
    if (before === shown) continue;
    if (before !== undefined) {
      // The same text from another place (a worktree's copy): said once, so the agent knows it holds here too.
      if (!known.named.has(shown)) parts.push(`<notes from="${shown}">Same as the notes of ${before}, which you have.</notes>`);
      known.named.add(shown);
      continue;
    }
    known.texts.set(text, shown);
    parts.push(`<notes from="${shown}">\n${text}\n</notes>`);
  }
  if (parts.length === 0) return undefined;
  const where = folder === homedir() ? "~" : folder.startsWith(homedir() + "/") ? `~${folder.slice(homedir().length)}` : folder;
  return `You are working in ${where}. Keep to the notes of this project there, the most general first; where they disagree, the more specific wins.\n\n${parts.join("\n\n")}`;
}

export default function (brain) {
  brain.afterTool(async ({ chat, tool, args, cwd, instructions }) => {
    if (!TOOLS.has(tool)) return undefined;
    const folder = folderOf(tool, args, cwd);
    if (folder === undefined) return undefined;
    const files = await brain.call("folder.notes", { folder });
    return notesFor(chat, folder, files, instructions ?? "");
  });
}
