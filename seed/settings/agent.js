// Settings › Agent: what the agent reaches beyond the app. The web, the person's other apps through Cua Driver, the
// MCP servers of config.json, and the person's own instructions and skills, kept in config.json and applied at once.
// Then what the app adds to the brain (`brain/` of the app), which the agent writes and publishes: shown here so a
// file that did not load says why.

import { View } from "gpui-kit";
import { phone } from "host";
import { h_flex, Input, InputState } from "gpui-base";
import { chats, follow, secrets, settings } from "../lib/brain.js";
import { away, emit } from "../lib/bus.js";
import { toggle } from "../parts.js";
import { radius, space, tone, type } from "../theme.js";
import { button, iconButton, page, setting, settingsGroup } from "../ui.js";

/** @typedef {import("gpui-kit").Context} Context */


/** What each of the engine's other hooks does, as the row of a file that gives it says. */
const HOOKS = {
  afterResponse: "sees every reply",
  beforeRequest: "changes requests",
  beforeProviderRequest: "changes provider requests",
  onYield: "keeps runs going",
  afterRun: "told when runs end",
  beforeCompact: "asked before compacting",
};
export const name = "Agent";
export const icon = "bot";

/** The secret web search signs in to Exa with (`EXA_KEY` in the brain's web.ts). */
const EXA_KEY = "exa";

/** What the person asks the agent when Cua Driver is not installed. */
const SETUP = "Set up computer use: install Cua Driver and help me switch on its permissions.";

/**
 * @typedef {{ installed: boolean, version: string | null, accessibility: boolean | null, screenRecording: boolean | null,
 *   problem: string | null }} Computer
 * @typedef {{ name: string, description: string | null, enabled: boolean, tools: number | null, problem: string | null,
 *   signIn?: "needed" | "signed-in" | "none" | null, signingIn?: string | null }} Server
 */

export default class AgentSettings extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    this.webSearch = true;
    this.exaKey = false;
    this.computerUse = true;
    this.codeMode = true;
    /** @type {Computer} */
    this.computer = { installed: false, version: null, accessibility: null, screenRecording: null, problem: null };
    /** @type {Server[]} */
    this.servers = [];
    /** @type {{ path: string, found: boolean }[]} */
    this.instructions = [];
    /** @type {{ path: string, count: number | null }[]} */
    this.skills = [];
    /** What the app adds to the brain, file by file (`additions.ts` in the brain). @type {{ file: string, methods: string[], topics: string[], tools: string[], instructions: boolean, model?: boolean, afterTool?: boolean, beforeTool?: boolean, hooks?: string[], error: string | null }[]} */
    this.additions = [];
    follow(cx, "brain-additions", (list) => (this.additions = list ?? []));
    /** Why a server's sign-in could not start, by its name, until the next press. */
    this.signInFailed = {};
    /** The Exa key field is open. */
    this.keying = false;
    this.key = InputState.new({ placeholder: "Paste your Exa key" });
    this.key.set_masked(true);
    this.key.on("submit", (_event, cx) => this.saveKey(cx));
    this.key.on("change", (_event, cx) => cx.notify());
    follow(cx, "settings", (value) => {
      if (value === null || value === undefined) return;
      this.webSearch = value.webSearch !== false;
      this.exaKey = value.exaKey === true;
      this.computerUse = value.computerUse !== false;
      this.codeMode = value.codeMode !== false;
      this.computer = value.computer ?? this.computer;
      this.servers = value.servers ?? [];
      this.instructions = value.instructions ?? [];
      this.skills = value.skills ?? [];
    });
  }

  /** @param {Context} cx */
  /** Saves the Exa key; the field stays open with it when that fails, and a toast says why. @param {Context} cx */
  saveKey(cx) {
    const value = this.key.value().trim();
    if (value === "") return;
    cx.spawn(async (cx) => {
      try {
        await secrets.set(EXA_KEY, value);
        this.key.set_value("");
        this.keying = false;
      } catch (error) {
        emit("action-error", { text: `The Exa key was not saved: ${error?.message ?? error}` });
      }
      cx.notify();
    });
  }

  /** Adds the person's files or folders, chosen in the system's dialog. @param {"instructions" | "skills"} which */
  add(which) {
    settings.choose({ directories: which === "skills" }).then((paths) => {
      const now = (which === "skills" ? this.skills : this.instructions).map((one) => one.path);
      const next = [...now, ...paths.filter((path) => !now.includes(path))];
      if (next.length !== now.length) settings.set({ [which]: next });
    });
  }

  /** @param {"instructions" | "skills"} which @param {string} path */
  remove(which, path) {
    const now = (which === "skills" ? this.skills : this.instructions).map((one) => one.path);
    settings.set({ [which]: now.filter((one) => one !== path) });
  }

  /** @param {Context} cx */
  render(cx) {
    return page(name, "What the agent can reach beyond Spaces.", cx)
      .child(this.web(cx))
      .child(this.apps(cx))
      .child(this.mcp(cx))
      .child(this.own(cx))
      .when(this.additions.length > 0, (el) => el.child(this.added(cx)));
  }

  /** What the app adds to the brain, file by file: what each adds, or why it did not load. @param {Context} cx */
  added(cx) {
    const rows = this.additions.map((one) => {
      const parts = [
        one.methods.length > 0 ? `${one.methods.length} method${one.methods.length === 1 ? "" : "s"}` : "",
        one.topics.length > 0 ? `${one.topics.length} topic${one.topics.length === 1 ? "" : "s"}` : "",
        one.tools.length > 0 ? `${one.tools.length} tool${one.tools.length === 1 ? "" : "s"} for the agent` : "",
        one.instructions ? "instructions" : "",
        one.model ? "chooses the model" : "",
        one.afterTool ? "notes after tool calls" : "",
        one.beforeTool ? "asked before tool calls" : "",
        ...(one.hooks ?? []).map((hook) => HOOKS[hook] ?? hook),
      ].filter(Boolean);
      return setting(
        {
          title: one.file.replace(/\.mjs$/, ""),
          words: one.error ?? (parts.join(" · ") || "Adds nothing"),
          control:
            one.error === null
              ? null
              : button({ id: `agent-addition-fix-${one.file}`, label: "Ask to fix", onClick: () => chats.send(undefined, `brain/${one.file}: ${one.error} Fix it and publish.`).then((chat) => emit("select", chat)) }, cx),
        },
        cx,
      );
    });
    return settingsGroup("Added by your spaces", rows, cx);
  }

  /** @param {Context} cx */
  web(cx) {
    const colors = tone(cx);
    const rows = [
      setting(
        {
          title: "Web search",
          words: "Finds and reads pages when the answer is not in what it knows. Searches go to Exa, without anything about you.",
          control: toggle("agent-web", this.webSearch, (on) => settings.set({ webSearch: on }), cx),
        },
        cx,
      ),
    ];
    if (this.webSearch)
      rows.push(
        setting(
          {
            title: "Exa key",
            words: this.exaKey
              ? "Your own key is in use, with your own limit."
              : away()
                ? "Without one, searches share Exa's free limit. It is added on the computer Spaces runs on, in Settings › Agent."
                : "Without one, searches share Exa's free limit. A free key from dashboard.exa.ai lifts it.",
            // Keys are kept on the computer Spaces runs on, and only it may change them (the brain refuses another device).
            control: away() ? null : button(
              {
                id: "agent-exa-key",
                label: this.keying ? "Cancel" : this.exaKey ? "Replace" : "Add key",
                onClick: (_event, cx) => {
                  this.keying = !this.keying;
                  this.key.set_value("");
                  cx.notify();
                },
              },
              cx,
            ),
            below: this.keying && !away()
              ? h_flex()
                  .w_full()
                  .gap(space.sm)
                  .child(
                    Input.new(this.key)
                      .flex_1()
                      .h(32)
                      .px(10)
                      .rounded(radius.control)
                      .border(1)
                      .border_color(colors.line)
                      .bg(colors.sunken)
                      .text_size(type.body)
                      .text_color(colors.fg),
                  )
                  .child(
                    button(
                      { id: "agent-exa-save", label: "Save", kind: "main", disabled: this.key.value().trim() === "", onClick: (_event, cx) => this.saveKey(cx) },
                      cx,
                    ),
                  )
              : null,
          },
          cx,
        ),
      );
    return settingsGroup("The web", rows, cx);
  }

  /** @param {Context} cx */
  apps(cx) {
    const rows = [
      setting(
        {
          title: "Use your other apps",
          words: "Clicks, types and reads in your apps when you ask, through Cua Driver: in the background, with a cursor of its own, while you keep working.",
          control: toggle("agent-computer", this.computerUse, (on) => settings.set({ computerUse: on }), cx),
        },
        cx,
      ),
    ];
    if (this.computerUse) rows.push(this.driver(cx));
    return settingsGroup("Your other apps", rows, cx);
  }

  /** Cua Driver: whether it is there, and whether macOS lets it see and use the apps. @param {Context} cx */
  driver(cx) {
    const driver = this.computer;
    if (!driver.installed)
      return setting(
        {
          title: "Cua Driver",
          words: "Not installed. It is free and open source, from Cua; the agent installs it with you.",
          control: button(
            { id: "agent-computer-setup", label: "Set up…", kind: "main", onClick: () => chats.send(undefined, SETUP).then((chat) => emit("select", chat)) },
            cx,
          ),
        },
        cx,
      );
    const missing = [driver.accessibility === false ? "Accessibility" : null, driver.screenRecording === false ? "Screen Recording" : null].filter(Boolean);
    const allowed = driver.accessibility === true && driver.screenRecording === true;
    const permissions = allowed
      ? "It can see and use your apps."
      : missing.length > 0
        ? `It needs ${missing.join(" and ")}, which you switch on in System Settings.`
        : "Its permissions are checked the first time the agent uses an app.";
    const words = [driver.version === null ? null : `Version ${driver.version}.`, permissions, driver.problem === null ? null : `It last failed to start: ${driver.problem}`]
      .filter(Boolean)
      .join(" ");
    return setting(
      {
        title: "Cua Driver",
        words,
        control: allowed
          ? null
          : // Its window opens on the computer Spaces runs on: not offered from another device.
            away()
            ? null
            : button({ id: "agent-computer-grant", label: "Permissions…", kind: missing.length > 0 ? "main" : "quiet", onClick: () => settings.grantComputer() }, cx),
      },
      cx,
    );
  }

  /** @param {Context} cx */
  mcp(cx) {
    /** How a server is doing, in a few words. @param {Server} server */
    const state = (server) => {
      if (!server.enabled) return "Off";
      if (server.signingIn) return "Finish signing in in your browser";
      if (this.signInFailed[server.name]) return `Sign-in did not start: ${this.signInFailed[server.name]}`;
      if (server.signIn === "needed") return "Needs sign-in";
      if (server.problem !== null) {
        // A server that did not start says so with its own name first; the row already shows the name.
        const problem = server.problem.split("\n")[0];
        const own = `${server.name} could not start: `;
        return problem.startsWith(own) ? `Could not start: ${problem.slice(own.length)}` : `Not working: ${problem}`;
      }
      return server.tools === null ? "Starting" : `${server.tools} tool${server.tools === 1 ? "" : "s"}`;
    };
    const rows = [
      setting(
        {
          title: "Scripts",
          words: "Writes one short script that calls its tools, to read many files or sift a long result in a single step.",
          control: toggle("agent-code-mode", this.codeMode, (on) => settings.set({ codeMode: on }), cx),
        },
        cx,
      ),
    ];
    for (const server of this.servers) rows.push(
      setting(
        {
          title: server.name,
          words: [server.description, state(server)].filter(Boolean).join(" · "),
          control: h_flex()
            .gap(space.sm)
            .items_center()
            // A server that wants an OAuth sign-in: its page opens in this window's browser, on the device pressed.
            .when(server.enabled && (server.signIn === "needed" || Boolean(server.signingIn)), (el) =>
              el.child(
                button(
                  {
                    id: `agent-server-${server.name}-sign-in`,
                    label: server.signingIn ? "Open the page again" : "Sign in…",
                    kind: server.signingIn ? "quiet" : "main",
                    onClick: (_event, cx) => {
                      if (server.signingIn) return void cx.open_url(server.signingIn);
                      delete this.signInFailed[server.name];
                      cx.spawn(async (cx) => {
                        try {
                          const started = await settings.signInServer(server.name);
                          if (started?.url) cx.open_url(started.url);
                        } catch (error) {
                          // Said on the row, so a press that opens nothing says why.
                          this.signInFailed[server.name] = String(error?.message ?? error).replace(/^Error: /, "");
                        }
                        cx.notify();
                      });
                    },
                  },
                  cx,
                ),
              ),
            )
            .child(toggle(`agent-server-${server.name}`, server.enabled, (on) => settings.set({ server: { name: server.name, enabled: on } }), cx)),
        },
        cx,
      ),
    );
    rows.push(
      setting(
        {
          title: this.servers.length === 0 ? "MCP servers" : "Add or change servers",
          words: "Tools from MCP servers, listed in the settings file the way Claude Code, Codex and Cursor list them. They apply when you save it.",
          // The file opens in an editor of the computer Spaces runs on; a window of another device only says where it is.
          control: !away() ? button({ id: "agent-edit-config", label: "Open settings file", glyph: "file-text", onClick: () => settings.editConfig() }, cx) : null,
        },
        cx,
      ),
    );
    return settingsGroup("Tools", rows, cx);
  }

  /** The person's own instructions and skills, for all their work. @param {Context} cx */
  own(cx) {
    const rows = [
      ...this.instructions.map((one) =>
        setting(
          {
            title: one.path,
            words: one.found ? "Instructions, read into every conversation" : "Instructions · not found",
            control: iconButton(`agent-instructions-remove-${one.path}`, "x", () => this.remove("instructions", one.path), cx).tooltip("Remove"),
          },
          cx,
        ),
      ),
      ...this.skills.map((one) =>
        setting(
          {
            title: one.path,
            words: one.count === null ? "Skills · not found" : `${one.count} skill${one.count === 1 ? "" : "s"}, listed for every conversation`,
            control: iconButton(`agent-skills-remove-${one.path}`, "x", () => this.remove("skills", one.path), cx).tooltip("Remove"),
          },
          cx,
        ),
      ),
      setting(
        {
          title: this.instructions.length + this.skills.length === 0 ? "None yet" : "Add more",
          // They are files of the computer Spaces runs on, chosen in its dialog: another device has none to point at.
          words: away()
            ? "A file of instructions or a folder of skills on the computer Spaces runs on. Add them there."
            : "A file of instructions you keep for all your work, such as an AGENTS.md, or a folder of skills (a SKILL.md in each).",
          control: away()
            ? null
            : h_flex()
                .gap(space.sm)
                .child(button({ id: "agent-add-instructions", label: "Instructions…", onClick: () => this.add("instructions") }, cx))
                .child(button({ id: "agent-add-skills", label: "Skills…", onClick: () => this.add("skills") }, cx)),
        },
        cx,
      ),
    ];
    return settingsGroup("Your instructions", rows, cx);
  }
}
