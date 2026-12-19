// The window’s connection controls. Connecting, granting access and arranging pins are separate actions.
// A private invitation passes between the clipboard and the local brain, never through an input or a data key.
import { impact, review } from "./source-impact.js";
import { View, div } from "gpui-kit";
import { Input, InputState, h_flex } from "gpui-base";
import { randomUUID } from "crypto";
import { data, follow, sources } from "./lib/brain.js";
import { away, linked, on } from "./lib/bus.js";
import { PIN_KEY, pinRecord, pinsOf, validName } from "./lib/source-pins.js";
import { picker, pickerState, toggle } from "./parts.js";
import { button, icon, muted, page, setting, settingsGroup } from "./ui.js";
import { radius, space, tone, type } from "./theme.js";
import SourceReader, { sourceIcon } from "./source-reader.js";

const scope = (s) => (s.kind === "brain" ? "Whole brain" : `Original space · ${s.space}`);
const requestName = {
  data_set: "Replace value",
  data_add: "Add records",
  data_edit: "Edit records",
  continue: "Continue conversation",
  command: "Run command",
  run_update: "Run updater",
};
function requestDetails(a) {
  const value = (v) => (typeof v === "string" ? v : JSON.stringify(v, null, 2));
  if (a.key) return `${a.key}\n\n${a.previous === undefined ? "" : `Was: ${a.previous}\n\n`}${value(a.value)}`;
  if (a.tool === "continue") return `Chat ${a.chat}\n\n${a.text}`;
  if (a.tool === "command")
    return `${a.space} · ${a.name}\n${Object.entries(a.inputs)
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
      .join("\n")}`;
  return a.space;
}
const disclosure = (s) => (s.model ? "Model access allowed" : "No model access");
const reach = (kind) =>
  kind === "brain"
    ? "Read current and future space data and notes, visible chats and completed agent results. This can include private material."
    : "Read this space’s data and notes as they change. No chats, agent results or other spaces.";
const line = (...children) => h_flex().flex_wrap().items_center().gap(space.sm).children(children.filter(Boolean));
const field = (state, cx) =>
  h_flex()
    .w_full()
    .h(36)
    .px(space.sm)
    .items_center()
    .rounded(radius.control)
    .border(1)
    .border_color(tone(cx).lineStrong)
    .bg(tone(cx).sunken)
    .child(Input.new(state).flex_1().h(32).text_size(type.body).text_color(tone(cx).fg));

export default class Sources extends View {
  init(props, cx) {
    this.destinations = props?.destinations ?? [];
    this.start = props?.within ?? "";
    this.links = [];
    this.pins = [];
    this.name = InputState.new({ placeholder: "Name" });
    this.address = InputState.new({ placeholder: "Local IP address" });
    for (const input of [this.name, this.address]) input.on("change", (_, cx) => cx.notify());
    this.menu = pickerState();
    this.mode = "index";
    data.follow(cx, PIN_KEY, (value) => {
      this.pins = pinsOf(value);
    });
    follow(cx, "connections", (links) => {
      this.links = links ?? [];
    });
    on(cx, "link", (event, cx) => {
      if (event?.up === false) this.links = [];
      if (event?.up) this.reload(cx);
    });
    if (props?.impact && !away()) review(this, props.impact, cx);
    else if (props?.pin) this.open(props.pin, cx);
    else if (!away() && props?.place) this.place(props.place, cx);
    else this.reload(cx);
    cx.timer.every(20_000, (cx) => {
      if (this.mode === "index" && !this.review && !this.busy && !this.loading && linked()) this.reload(cx);
    });
  }
  reload(cx) {
    if (this.loading || !linked()) return;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        this.incoming = await sources({ op: "list" });
      } catch {
        this.incoming = null;
      }
      if (!away()) {
        try {
          this.host = await sources({ op: "manage" });
        } catch {
          this.host = null;
        }
      }
      this.loading = false;
      cx.notify();
    });
  }
  show(mode, cx) {
    this.reader?.release();
    this.reader = this.review = this.notice = this.invite = this.inspected = null;
    this.mode = mode;
    this.model = false;
    this.menu.open = false;
    this.name.set_value("");
    if (mode === "index") this.reload(cx);
    cx.notify();
  }
  open(ref, cx) {
    this.show("read", cx);
    this.ref = ref;
    this.reader = cx.new(SourceReader, { ref });
  }
  place(ref, cx) {
    this.show("place", cx);
    this.ref = ref;
    this.within = ref.id ? (ref.within ?? "") : this.start;
    this.name.set_value(validName(ref.name) ? ref.name : "");
  }
  // Hold the exact reviewed command. Neither a clipboard change nor a later edit changes it.
  confirm(command, title, words, label, cx) {
    this.review = { command, title, words, label };
    cx.notify();
  }
  run(command, cx) {
    if (this.busy || away() || !linked()) return;
    if (command.op === "disconnect") return review(this,command.anchor,cx,command);
    this.busy = true;
    this.notice = this.review = null;
    cx.notify();
    cx.spawn(async (cx) => {
      const { op } = command;
      let receipt;
      try {
        if (op === "save") {
          const { id } = this.ref;
          if (id) await data.edit(PIN_KEY, { id, set: { name: command.name, within: command.within || null } });
          else await data.add(PIN_KEY, pinRecord(randomUUID(), this.ref, command.name, command.within));
        } else if (op === "unpin") {
          await data.edit(PIN_KEY, { id: command.id, remove: true });
        } else {
          const answer = await sources(command);
          if (["send", "status", "approve", "decline", "cancel"].includes(op)) receipt = answer;
          if (op === "inspect") {
            this.show("connect", cx);
            this.invite = command.invite;
            this.inspected = answer;
            return;
          }
          if (op === "connect") {
            this.place(answer, cx);
            this.notice = "Connected. You can also leave it unpinned.";
            this.reload(cx);
            return;
          }
          if (op === "offer") cx.write_to_clipboard(answer);
        }
        this.show("index", cx);
        this.notice = receipt
          ? `Request: ${receipt}.`
          : {
              rule: "Sharing rule saved.",
              direct: "Sending preference saved.",
              save: "Placement saved.",
              unpin: "Pin removed. Access is unchanged.",
              offer: "Private invitation copied. Send it securely within 10 minutes.",
              revoke: "Access revoked.",
              forget: "Connection forgotten. Any pins will show as unavailable.",
            }[op];
      } catch {
        // Do not surface transport errors containing an invitation, and never retry a write automatically.
        if (op !== "inspect") this.show("index", cx);
        this.notice =
          op === "inspect"
            ? "Could not read the invitation. Copy a fresh private invitation and try again."
            : "Change not confirmed. Refresh and check your connections and pins before trying again.";
      } finally {
        this.busy = false;
        cx.notify();
      }
    });
  }
  render(cx) {
    const local = !away();
    const act = (id, label, fn, kind = "quiet", disabled = false) =>
      button({ id: `source-${id}`, label, kind, disabled: disabled || this.busy || !linked(), onClick: (_, cx) => fn(cx) }, cx);
    const back = act("index", "Connections", (cx) => this.show("index", cx));
    if (!linked()) return page("Connections", "Unavailable. Reconnect to your computer.", cx);
    if (this.review && local) {
      const { title, words, label, command } = this.review;
      return page(title, null, cx)
        .child(div().text_size(type.body).line_height(1.5).text_color(tone(cx).fg).child(words))
        .child(
          line(
            act("cancel", "Cancel", (cx) => {
              this.review = null;
              cx.notify();
            }),
            act(
              "confirm",
              label,
              (cx) => this.run(command, cx),
              ["disconnect", "forget", "revoke", "unpin"].includes(command.op) ? "danger" : "main",
            ),
          ),
        );
    }
    if (this.mode === "impact" && local) return impact(this, act, back, cx);
    if (this.mode === "rules" && local) {
      const grant = this.ref;
      const out = page(grant.label, scope(grant), cx, { actions: [back] });
      const rules = [
        ["data", "Change records", "Change, append or remove data in the original spaces."],
        [
          "tools",
          "Run space tools",
          "Run published updaters and named commands with this computer’s permissions. They may change files or use accounts.",
        ],
        ...(grant.kind === "brain" && grant.model
          ? [
              [
                "chats",
                "Continue conversations",
                "Send messages to existing chats using their history and model, without the agent’s tools. Replies can include private context and cost money.",
              ],
            ]
          : []),
      ];
      return out.child(
        settingsGroup(
          "Sharing rules",
          rules.map(([part, label, words]) => {
            const current = grant.rules?.[part] ?? "deny";
            return setting(
              {
                title: label,
                words,
                below: line(
                  ...[
                    ["deny", "Deny"],
                    ["review", "Review each"],
                    ["allow", "Allow"],
                  ].map(([rule, name]) =>
                    act(
                      `${part}-${rule}`,
                      (rule === current ? "✓  " : "") + name,
                      (cx) =>
                        this.confirm(
                          { op: "rule", id: grant.id, part, rule },
                          `${label}: ${name}?`,
                          `${grant.label} · ${scope(grant)}\n\n${words}\n\n${rule === "allow" ? "Applies automatically to current and future items in this scope until changed." : rule === "review" ? "You’ll review each request before it runs." : "New requests will be refused."}`,
                          name,
                          cx,
                        ),
                      "quiet",
                      current === rule,
                    ),
                  ),
                ),
              },
              cx,
            );
          }),
          cx,
        ),
      );
    }
    if (this.mode === "read")
      return page(this.ref.name, null, cx, {
        actions: [back, ...(local ? [act("place", this.ref.id ? "Edit pin…" : "Place…", (cx) => this.place(this.ref, cx))] : [])],
      }).child(this.reader);
    const title = {
      index: "Connections",
      connect: "Connect",
      offer: "Offer read access",
      place: this.ref?.id ? "Edit pin" : "Place connection",
    }[this.mode];
    const actions =
      this.mode === "index"
        ? [act("reload", this.loading ? "Refreshing…" : "Refresh", (cx) => this.reload(cx), "quiet", this.loading)]
        : [back];
    const out = page(title, null, cx, { actions });
    const group = (title, rows) => {
      if (rows.length) out.child(settingsGroup(title, rows, cx));
    };
    const row = (title, words, control, below) => setting({ title, words, control, below }, cx);
    const name = this.name.value().trim();
    const named = (title) =>
      row(title, name && !validName(name) ? "Use one line of up to 60 characters." : null, null, field(this.name, cx));
    const allow = (title, words) =>
      row(
        title,
        words,
        toggle(
          "source-model",
          this.model,
          (v, cx) => {
            this.model = v;
            cx.notify();
          },
          cx,
        ),
      );
    const choose = (options, selected, change) => picker("source-choice", this.menu, options, selected, change, cx);
    if (this.busy) return out.child(muted("Working…", cx));
    if (this.notice) out.child(muted(this.notice, cx));
    if (this.mode === "place" && local) {
      const ref = this.ref;
      const choices = [
        { id: "", label: "Sidebar" },
        ...this.destinations.flatMap((d) => [
          { id: `@${d.id}`, label: `Under ${d.name}` },
          { id: d.id, label: `In ${d.name}` },
        ]),
      ];
      group(null, [
        named("Name here"),
        row(
          "Show in",
          "Under adds a sidebar row. In opens the content alongside that space.",
          null,
          line(
            choose(choices, this.within, (id) => {
              this.within = id;
            }),
          ),
        ),
      ]);
      out.child(
        line(
          act(
            "save",
            "Save pin",
            (cx) => this.run({ op: "save", name, within: this.within }, cx),
            "main",
            !validName(name) || !choices.some((d) => d.id === this.within),
          ),
          ref.id &&
            act("unpin", "Remove pin…", (cx) =>
              this.confirm(
                { op: "unpin", id: ref.id },
                "Remove this pin?",
                `Remove “${ref.name}” from this layout. Your connection and New Chat access won’t change.`,
                "Remove pin",
                cx,
              ),
            ),
        ),
      );
      return out;
    }
    if (this.mode === "connect" && local) {
      const s = this.inspected;
      group(null, [
        row(scope(s), `${s.host}:${s.port} · ${reach(s.kind)} The owner decides separately whether you can change anything.`),
        named("Name on this home"),
        s.model
          ? allow(
              "Allow models in New Chat",
              "Let your model read this material even when unpinned. Recall terms can also go to this brain.",
            )
          : row("No model access", "The source permits reading here only."),
      ]);
      return out.child(
        line(
          act(
            "connect",
            "Connect",
            (cx) => this.run({ op: "connect", invite: this.invite, name, model: s.model === true && this.model }, cx),
            "main",
            !validName(name),
          ),
        ),
      );
    }
    if (this.mode === "offer" && local) {
      if (!this.host) return out.child(muted("Hosting unavailable. Return to Connections and refresh.", cx));
      const host = this.host.host || this.address.value().trim();
      const selected = this.host.spaces.find((s) => s.id === this.original);
      const options = [
        { id: "*", label: "Whole brain" },
        ...this.host.spaces.map((s) => ({ id: s.id, label: `${s.title} · ${s.id}` })),
      ];
      const kind = this.original === "*" ? "brain" : "space";
      group(null, [
        named("Who is this for?"),
        row(
          "Read access",
          this.original ? reach(kind) : "Choose one original space or your whole brain.",
          null,
          line(
            choose(options, this.original, (id) => {
              this.original = id;
              this.model = false;
            }),
          ),
        ),
        allow("Allow disclosure to models", "The recipient can then opt in to sending this material to their models."),
        this.host.host
          ? row("Hosting on", `${host}:${this.host.port}`)
          : row("Host on", "Use 127.0.0.1 for this computer only, or a reachable private IP address.", null, field(this.address, cx)),
      ]);
      const command = { op: "offer", host, kind, ...(selected ? { space: selected.id } : {}), label: name, model: this.model };
      return out.child(
        line(
          act(
            "review",
            "Review invitation…",
            (cx) =>
              this.confirm(
                command,
                "Host and copy invitation?",
                `Host on ${host} for “${name}”. Anyone with this private invitation can accept it once within 10 minutes.\n\n${scope(command)}. ${reach(kind)} Edits and execution are off until you allow them. ${disclosure(command)}.\n\nAccess continues until revoked. Revoking won’t recall copies.`,
                "Host and copy",
                cx,
              ),
            "main",
            !validName(name) || !host || (kind === "space" && !selected),
          ),
        ),
      );
    }
    if (local)
      out.child(
        line(
          act(
            "paste",
            "Paste invitation…",
            (cx) => {
              const invite = cx.read_from_clipboard()?.trim();
              if (invite) this.run({ op: "inspect", invite }, cx);
              else {
                this.notice = "Copy a private invitation first.";
                cx.notify();
              }
            },
            "main",
          ),
          act(
            "offer",
            "Offer access…",
            (cx) => {
              this.show("offer", cx);
              this.address.set_value(this.host.host || "127.0.0.1");
              this.original = this.host.spaces.some((s) => s.id === this.start) ? this.start : null;
            },
            "quiet",
            !this.host,
          ),
        ),
      );
    const place = (ref, key) => local && act(`place-${key}`, ref.id ? "Edit pin…" : "Place…", (cx) => this.place(ref, cx));
    const entry = (ref, words, key, extra) =>
      setting(
        {
          title: ref.name,
          words,
          leading: icon(sourceIcon(ref.kind)).text_color(tone(cx).muted),
          control: act(`open-${key}`, "Open", (cx) => this.open(ref, cx)),
          below: local ? line(place(ref, key), extra) : null,
        },
        cx,
      );
    const requests = local ? (this.host?.work ?? []) : [];
    const waiting = requests.filter((r) => r.status === "review" || (r.status === "pending" && r.side === "there"));
    const request = (r, i) => {
      const here = r.side === "here";
      const a = r.action;
      const title = `${here ? "To" : "From"} ${r.label} · ${requestName[a.tool]}`;
      const details = a.key ?? a.space ?? `Chat ${a.chat}`;
      const check = () => act(`check-${i}`, "Check status", (cx) => this.run({ op: "status", id: r.id }, cx));
      if (!waiting.includes(r))
        return row(
          title,
          `${details} · ${r.status}`,
          here && ["unconfirmed", "pending", "started"].includes(r.status) ? check() : null,
        );
      const prompt = here ? "Send this exact request?" : "Allow this request once?";
      const what =
        a.tool === "continue"
          ? "The model can use previous context and incur charges."
          : a.key
            ? "This changes the original data."
            : "This can use the computer’s permissions and accounts.";
      return row(
        title,
        details,
        null,
        line(
          act(`review-${i}`, "Review…", (cx) =>
            this.confirm(
              { op: here ? "send" : "approve", id: r.id, decision: r.decision },
              prompt,
              `${title}\n${what}\n\n${requestDetails(a)}`,
              here ? "Send" : "Allow once",
              cx,
            ),
          ),
          act(`refuse-${i}`, here ? "Cancel" : "Decline", (cx) =>
            this.run({ op: here ? "cancel" : "decline", id: r.id, decision: r.decision }, cx),
          ),
        ),
      );
    };
    group("Waiting for you", waiting.map(request));
    if (!this.incoming)
      out.child(muted(this.incoming === null ? "Connections unavailable. Refresh to try again." : "Loading connections…", cx));
    else
      group(
        "Connected here",
        this.incoming.map((s, i) =>
          entry(
            s,
            `${scope(s)} · ${disclosure(s)}`,
            `in-${i}`,
            local &&
              line(
                s.model &&
                  act(`sending-${i}`, s.direct ? "Sending: direct…" : "Sending: review…", (cx) =>
                    this.confirm(
                      { op: "direct", anchor: s.anchor, allow: !s.direct },
                      s.direct ? "Review outgoing requests?" : "Send requests directly?",
                      s.direct
                        ? `You’ll review each request to ${s.name} before it leaves here.`
                        : `Let New Chat send changes, tool inputs and messages directly to ${s.name}. The other brain’s rules still apply. This can send private text and cause changes or charges.`,
                      s.direct ? "Review each" : "Send directly",
                      cx,
                    ),
                  ),
                act(`impact-${i}`, "Dependencies", cx => review(this,s.anchor,cx)),
              ),
          ),
        ),
      );
    for (const [i, link] of this.links.entries()) {
      if (!link.anchor) continue;
      if (local && !link.host) group(null, [row(link.name, link.paused ? "Disconnected" : "Shared connection",
        act("link-impact-"+i, "Dependencies", cx => review(this,link.anchor,cx)))]);
      if (link.paused || link.error || !link.room) {
        group(link.name, [row("Shared spaces unavailable", "Reconnect at the source.")]);
        continue;
      }
      group(
        local && !link.host ? null : link.name,
        (link.room.spaces ?? []).map((s, j) =>
          entry(
            { kind: "shared", name: s.document.title, anchor: link.anchor, room: link.id, space: s.id },
            "Shared space",
            `shared-${i}-${j}`,
          ),
        ),
      );
    }
    if (this.incoming?.length === 0 && !this.links.length)
      out.child(muted(local ? "No incoming connections." : "Connect on your computer.", cx));
    group(
      "Pins on this home",
      this.pins.map((p, i) =>
        entry(
          p,
          p.within
            ? `${p.within.startsWith("@") ? "Under" : "In"} ${this.destinations.find((d) => d.id === p.within.replace(/^@/, ""))?.name ?? "missing space"}`
            : "Sidebar",
          `pin-${i}`,
          local && act("pin-impact-"+i, "Dependencies", cx => review(this,p.anchor,cx)),
        ),
      ),
    );
    if (local && this.host === null) out.child(muted("Hosting controls unavailable. Refresh to try again.", cx));
    if (local && this.host)
      group(
        "Access you offered",
        this.host.grants.map((s, i) =>
          row(
            s.label,
            `${s.pending ? "Invited" : "Connected"} · ${scope(s)} · ${disclosure(s)}${s.pending ? "" : `\nRecords: ${s.rules?.data ?? "deny"} · Tools: ${s.rules?.tools ?? "deny"}${s.kind === "brain" && s.model ? ` · Chats: ${s.rules?.chats ?? "deny"}` : ""}`}`,
            null,
            line(
              !s.pending &&
                act(`rules-${i}`, "Sharing rules…", (cx) => {
                  this.show("rules", cx);
                  this.ref = s;
                }),
              act(`revoke-${i}`, "Revoke…", (cx) =>
                this.confirm(
                  { op: "revoke", id: s.id },
                  "Revoke access?",
                  `End the invitation or access for “${s.label}” to ${scope(s)}. Copies already made won’t be recalled.`,
                  "Revoke",
                  cx,
                ),
              ),
            ),
          ),
        ),
      );
    group(
      "Recent requests",
      requests
        .filter((r) => !waiting.includes(r))
        .reverse()
        .slice(0, 20)
        .map(request),
    );
    return out;
  }
}
