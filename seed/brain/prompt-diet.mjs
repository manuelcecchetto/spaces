// prompt-diet: keeps the agent's system prompt small (owner, 2026-12-09: "I don't need a 100k system prompt, 10–20k").
// Every token of the prompt is read again on every step, and a new conversation pays to cache all of it before its
// first word (agent-ttft: ~100k tokens cost 4 s to the first token, ~10k cost 1 s). So the long reference is not in the
// prompt: it is files the agent reads when the work needs them, and the prompt names where they are.
//
// - design: DESIGN.md is read before visual work (prompts/app.md says so), not carried in every message.
// - runtime_guide: the runtime's own guide (it comes from the program, so it changes with an update) is written to
//   runtime-guide.md in the app's home, outside the app's repository, and the prompt names it.
// - personal: the person's AGENTS.md is long; the prompt keeps its first section headings and says to read it
//   whole before work in a repository, git, shell, CI or verification. Their skills stay listed, one line each.
// - codemode: the scripts' tool declarations are found with searchTools()/describeTool(), not listed.
// - published_spaces: each space's line cut to its first clause (its folder kept); the whole line is its SPACE.md.
// - personal skills: each description cut to its first sentence.
// Delete this file to put everything back in the prompt.

const README = "Read it before";
/** The first sentence of a description, at most 160 characters. */
const firstSentence = (words) => {
  const one = /^(.{20,}?[.!?])(\s|$)/.exec(words)?.[1] ?? words;
  return one.length > 160 ? `${one.slice(0, 160).replace(/\s+\S*$/, "")}…` : one;
};

import { writeFileSync } from "node:fs";
import { join } from "node:path";

export default function (brain) {
  const guide = join(brain.home, "runtime-guide.md");
  let written = "";
  brain.wrapSection("design", ({ text }) =>
    text ? `The design rules are \`DESIGN.md\` at the app's root (about 9k tokens). ${README} building, restyling or reviewing anything visual, and follow them.` : text,
  );

  brain.wrapSection("runtime_guide", ({ text }) => {
    if (!text) return text;
    if (text !== written) {
      try {
        writeFileSync(guide, text.replace(/^<runtime_guide>\n?|\n?<\/runtime_guide>$/g, ""));
        written = text;
      } catch {
        return undefined; // cannot write it: keep it in the prompt
      }
    }
    return `How the runtime works (no DOM, builder calls, snake_case host methods, \`Type.new\`, state in \`init\`, \`cx.notify()\`, controlled controls, theme tokens) is \`${guide}\`. ${README} writing or debugging view code.`;
  });

  brain.wrapSection("personal", ({ text }) => {
    if (!text) return text;
    text = text.replace(/^(- [^:]+SKILL\.md: )(.*)$/gm, (_all, head, words) => head + firstSentence(words));
    // Keep the frame and the skills (one line each); replace each instructions file by where it is and its headings.
    return text.replace(/<instructions from="([^"]+)">\n([\s\S]*?)\n<\/instructions>/g, (_all, from, body) => {
      const heads = [...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]).join(", ");
      return `<instructions from="${from}">\nThe person's standing rules (${heads}). ${README} any work in a repository, with git, the shell, CI, waiting, verification or outbound requests, and keep to them: read \`${from}\` once per conversation.\n</instructions>`;
    });
  });

  brain.wrapSection("published_spaces", ({ text }) => {
    if (!text) return text;
    return text.replace(/^(\s*- [a-z0-9-]+: )(.*)$/gm, (_all, head, rest) => {
      const folder = /\((works in [^)]+)\)\s*$/.exec(rest)?.[1];
      const pages = /\((pages: [^)]+)\)\s*$/.exec(rest)?.[1];
      const words = rest.replace(/\s*\((works in|pages:)[^)]+\)\s*$/, "");
      const cut = words.length > 90 ? `${words.slice(0, 90).replace(/[ ,;:(]+[^ ,;:(]*$/, "")}…` : words;
      return `${head}${cut}${folder ? ` (${folder})` : ""}${pages ? ` (${pages})` : ""}`;
    });
  });

  brain.wrapSection("codemode", ({ text }) =>
    text
      ? "`codemode` runs JavaScript that calls tools as `await tools.<name>(args)` (MCP servers as `tools.mcp__<server>__<tool>`). Find a tool's declaration with `await describeTool(name)` or `await searchTools(query)` in the script; `store`/`load` keep values between scripts."
      : text,
  );
}
