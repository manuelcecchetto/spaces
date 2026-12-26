import { selection } from "../selection.js";
import { EditRequests } from "../../../lib/edit-requests.js";
// A local control surface, never loaded from another home. The workspace holds decisions and evidence;
// drafts, fixture input and model choice live only in this view. The brain authorizes every command.
import { renderPage, portableTree, publishedView } from "../../../lib/shared-document.js";
import { View, div } from "gpui-kit";
import { InputState, h_flex, v_flex } from "gpui-base";
import { follow, connections, connectionView } from "../../../lib/brain.js";
import { go, emit } from "../../../lib/bus.js";
import { ago } from "../../../lib/format.js";
import { addRow, picker, pickerState, segmented } from "../../../parts.js";
import { space, type, tone } from "../../../theme.js";
import { button, page, narrow, setting, settingsGroup } from "../../../ui.js";

const options = (labels) => labels.map(([id, label]) => ({ id, label }));
const rightsOf = (m) => m.rights ?? (m.role === "worker" || m.role === "owner" ? ["create", "claim", "receive"] : []);
const can = (m, k) => m.role === "owner" || rightsOf(m).includes(k);
export default class WorkspacePage extends View {
  init(props, cx) {
    this.access = new EditRequests();
    [this.id, this.task] = (props?.id ?? "new").split("/");
    this.w = null;
    this.models = [];
    this.model = null;
    this.thin = props?.thin;
    this.tab = this.task === "access" ? "access" : "spaces";
    if (this.tab === "access") this.task = undefined;
    this.shareInput = false;
    this.collectionNames = [];
    this.selected = null;
    this.action = "read";
    this.right = "propose";
    this.preview = null;
    this.skipped = [];
    this.review = null;
    this.catalog = [];
    this.keys = [];
    this.modules = ["main.js"];
    this.manage = false;
    this.kind = "review";
    this.target = null;
    this.message = "";
    this.busy = false;
    this.days = "30";
    this.scope = "memory";
    this.recipient = null;
    this.duration = "7";
    this.fields = {};
    this.menus = {};
    for (const [key, placeholder] of Object.entries({
      name: "Your name here",
      alias: "Name on this device",
      spaceName: "Name of the shared space",
      title: "Connection name",
      invite: "Paste a private invitation",
      endpoint: "Forwarding host or DNS name",
      port: "Forwarding port",
      host: "Local IP address",
      question: "Title",
      reference: "Approved text or reference",
      metric: "Source name",
      arity: "Number of measurements (1–32)",
      collection: "Collection name",
      recordKey: "Record key",
      recordText: "Text value",
      seconds: "Lease in seconds",
      context: "Maximum marked entries (0–32)",
      signal: "Shared event",
      query: "Search team memory",
      note: "Shared note",
      text: "Shared entry",
      job: "({evidence}) => String(evidence.length) + ' entries'",
      fixture: "Input for this local check",
    }))
      this.fields[key] = InputState.new({ placeholder });
    this.fields.host.set_value("127.0.0.1");
    for (const key of [
      "action",
      "model",
      "target",
      "kind",
      "days",
      "scope",
      "executor",
      "recipient",
      "duration",
      "right",
      "layout",
    ])
      this.menus[key] = pickerState();
    follow(cx, "connections", (value, cx) => {
      const previous = this.w?.anchor;
      this.w = value?.find((w) => w.id === this.id) ?? null;
      this.access.bind(this.w, this.w?.room?.spaces?.find(s => s.id === this.task));
      if (!this.w?.room || previous !== this.w.anchor) {
        this.selected = this.preview = null;
        this.skipped = [];
        this.collectionNames = [];
      }
      this.loadTree(cx);
    });
    follow(cx, "settings", (value) => {
      this.models = (value?.models ?? [])
        .filter((m) => !m.provider.startsWith("claude-code"))
        .map((m) => ({ id: m.id, label: m.name, group: m.providerName }));
      if (!this.model) this.model = this.models.find((m) => m.id === value.model)?.id ?? this.models[0]?.id;
    });
  }
  loadTree(cx) {
    const s = this.w?.room?.spaces?.find((s) => s.id === this.task);
    if (!s?.program) {
      this.tree = this.stamp = null;
      return;
    }
    const draft = s.drafts.find((d) => d.id === this.preview)?.id;
    const args = { anchor: this.w.anchor, space: s.id, base: s.version, revision: s.data.revision, ...(draft ? { draft } : {}), dark: cx.theme().is_dark };
    const stamp = JSON.stringify([args, s.grants.find(g => g.right === "write" && g.member === this.w.me),
      this.w.room.members.find(m => m.id === this.w.me)?.generation]);
    if (this.stamp === stamp) return;
    this.stamp = stamp;
    this.tree = null;
    cx.spawn(async (cx) => {
      try {
        let draw;
        if (draft) {
          const { draft: proposal, ...base } = args;
          const inspect = (extra) => connections({ op: "inspect", room: this.id, ...base, ...extra });
          const [current, proposed] = await Promise.all([inspect({}), inspect({ draft: proposal })]);
          draw = { current: current.tree, tree: proposed.tree };
        } else draw = await connectionView({ room: this.id, ...args });
        if (this.stamp === stamp) this.tree = { ...draw, args };
      } catch {
        if (this.stamp === stamp) this.tree = { error: true };
      }
      cx.notify();
    });
  }
  send(cx, op, extra = {}, clear) {
    cx.spawn((cx) => this.submit(cx, op, extra, clear));
  }
  async submit(cx, op, extra, clear) {
    if (this.busy) return;
    this.busy = true;
    this.message = "";
    cx.notify();
    try {
      const anchor = extra.anchor;
      const result = op === "press"
        ? await connectionView({ room: this.id, ...extra })
        : await connections({ room: this.id, op, ...extra });
      if (op === "collection") {
        const get = (action) => connections({ room: this.id, anchor, op: "collection", action, collection: extra.collection });
        if (this.w?.anchor !== anchor) throw Error("Connection changed");
        if (extra.action === "list") {
          this.collectionNames = result;
          this.selected = null;
        } else {
          const selected = extra.action === "get" ? result : await get("get");
          if (this.w?.anchor !== anchor) throw Error("Connection changed");
          this.selected = selected;
          if (extra.action === "define") this.collectionNames = [...this.collectionNames, this.selected.name];
        }
      }
      if (op === "recompose" && this.w?.anchor === anchor && this.preview === extra.draft) {
        this.preview = result.proposed;
        this.skipped = [];
        this.loadTree(cx);
        this.message = "New draft shared. It needs its own approval.";
      }
      if (op === "workflow") {
        this.kind = "review";
        this.scope = "memory";
        this.fields.fixture.set_value("");
      }
      if (op === "place") {
        this.adding = null;
        this.message = "Added to your spaces.";
      }
      if (op === "catalog") this.catalog = result;
      if (op === "importSpace") {
        this.catalog = [];
        this.keys = [];
        this.modules = ["main.js"];
      }
      if (op === "receipt") this.message = result === "complete" ? "The host posted this result." :
        result === "absent" ? "No reservation found. Retry only with the same approval." : "Unconfirmed. Don’t spend another call.";
      if (op === "contextInput") this.review = result;
      if (op === "contextGrant") this.review = null;
      if (op === "append") this.shareInput = false;
      if (clear) this.fields[clear].set_value("");
      if (op === "recover" || op === "new" || op === "join")
        go({ page: "workspace", id: result, title: op === "new" ? extra.title : "Connection" });
      if (op === "feed") {
        cx.write_to_clipboard(result);
        this.message = "Copied the private reporting key. Store it securely.";
      }
      if (op === "invite") {
        cx.write_to_clipboard(result);
        this.message = `Copied a one-use invitation. It expires in ten minutes.`;
      }
      if (op === "forget") this.message = "Connection removed.";
    } catch (e) {
      if (op === "recompose") {
        this.preview = null;
        this.skipped = [];
        this.loadTree(cx);
        this.message = "Check the draft list before trying again. " + String(e.message ?? e);
        return;
      }
      if (op === "collection") this.selected = null;
      this.message = op === "press" ? "Change not confirmed. Reopen the space before trying again." : String(e.message ?? e);
    } finally {
      this.busy = false;
      cx.notify();
    }
  }
  render(cx) {
    const w = this.w,
      r = w?.room,
      shared = r?.spaces?.find((s) => s.id === this.task),
      t = r?.tasks.find((t) => t.id === this.task),
      me = r?.members.find((m) => m.id === w.me);
    const workflow = w?.workflow ?? {};
    const kinds = [
      ...options([
        ["review", "Model"],
        ["job", "Isolated job"],
      ]),
      ...(workflow.checks ?? []),
    ];
    const scopes = [
      ...options([
        ["memory", "Add notes"],
        ["storage", "Store references"],
        ["events", "Append events"],
      ]),
      ...kinds.map(({ id, label }) => ({ id: "request-" + id, label: `Request: ${label}` })),
    ];
    const member = (id) =>
      r.members.find((m) => m.id === id)?.name ?? r.feeds?.find((f) => f.id === id)?.title ?? "Former member";
    const row = (title, words, control, below) => setting({ title, words, control, below }, cx);
    const field = (k) => addRow(this.fields[k], cx, { glyph: "pencil", plain: true }),
      value = (k) => this.fields[k].value();
    const act = (id, label, fn, kind = "quiet") =>
      button({ id: `ps-${id}`, label, kind, disabled: this.busy, onClick: (_, cx) => fn(cx) }, cx);
    const send = (op, label, extra = () => ({}), clear, kind, id = op) =>
      act(id, label, (cx) => this.send(cx, op, extra(), clear), kind);
    const line = (...children) => h_flex().flex_wrap().gap(space.sm).items_center().children(children.filter(Boolean));
    const menu = (key, choices) =>
      picker(
        `ps-${key}`,
        this.menus[key],
        choices,
        this[key],
        (id, cx) => {
          this[key] = id;
          cx.notify();
        },
        cx,
      );
    const out = page(
      shared?.document.title ?? t?.title ?? w?.name ?? (this.id === "new" ? "Connect" : "Connection"),
      w ? `${me?.name ?? ""}${me ? " · " + me.role : ""}${t ? " · " + w.name : ""}` : "Connect only to people you trust.",
      cx,
    );
    const group = (title, ...rows) => out.child(settingsGroup(title, rows.filter(Boolean), cx));
    if (this.message || this.busy)
      out.child(
        div()
          .text_size(type.small)
          .text_color(tone(cx).muted)
          .child(this.busy ? "Working…" : this.message),
      );
    if (this.id === "new") {
      group(null, row("Display name", "Visible to everyone on this connection.", null, field("name")));
      if (!this.thin)
        group(
          "Create",
          row(
            "Keep the record here",
            "No one can connect until you start hosting.",
            send("new", "Create", () => ({ name: value("name"), title: value("title") }), "title", "main"),
            field("title"),
          ),
        );
      group(
        "Join",
        row(
          "Use an invitation",
          "Your name goes to the host. Your files, chats and settings stay here.",
          send("join", "Join", () => ({ name: value("name"), invite: value("invite") }), "invite"),
          field("invite"),
        ),
      );
      return out;
    }
    if (!w) return out;
    if (!this.thin && w.replica !== undefined && !r)
      group(
        "Recovery",
        row(
          `Saved revision ${w.replica}`,
          "Create a private copy. Check that the old host is down first. No access, drafts or claims transfer.",
          null,
          field("name"),
        ),
        row(
          "New connection name",
          null,
          send("recover", "Create copy", () => ({ revision: w.replica, title: value("spaceName"), name: value("name") })),
          field("spaceName"),
        ),
      );
    if (!r) {
      group(
        null,
        row(w.paused ? "Disconnected" : w.error || "Connecting", null, send("resume", "Reconnect")),
        !w.host &&
          row(
            "Forget this connection",
            "Removes any local recovery copy. You’ll need another invitation.",
            send("forget", "Forget", undefined, undefined, "danger"),
          ),
      );
      return out;
    }
    const allowed = (key) =>
      me.role === "owner" || (me.allowances?.[key]?.left > 0 && me.allowances[key].until > Date.now());
    const event = (e) => row(`${member(e.by)} · ${e.kind} · ${ago(e.at)}`, e.text);
    const models = () => menu("model", this.models);
    if (shared) {
      const id = shared.id,
        layout = w.layouts?.[id] ?? "shared";
      const active = shared.grants.filter((g) => g.remaining > 0);
      const may = (right) => active.some((g) => g.member === me.id && g.right === right);
      const preview = shared.drafts.find((d) => d.id === this.preview);
      const reviewing = preview?.base === shared.version;
      const choices = options([
        ["shared", `Shared · ${shared.document.layout}`],
        ["grouped", "Grouped"],
        ["reading", "Reading"],
        ["compact", "Compact"],
      ]);
      group(
        null,
        row(
          `Version ${shared.version}`,
          reviewing ? "Reviewing the shared layout" : "Layout on this home only",
          line(
            !reviewing && picker(
              "local-layout",
              this.menus.layout,
              choices,
              layout,
              (layout, cx) => this.send(cx, "layout", { space: id, layout }),
              cx,
            ),
            act("manage", this.manage ? "Done" : "Manage", (cx) => {
              this.manage = !this.manage;
              cx.notify();
            }),
          ),
        ),
      );
      if (!reviewing && (!shared.program || shared.document.sections.length)) out.child(renderPage(shared.document, r, layout, cx));
      if (shared.program && !preview) {
        const draw = this.tree;
        const editable = draw?.writable && !this.busy && !draw.args.draft;
        group(
          this.tree?.args?.draft ? "Draft · read only" : `Shared data · revision ${shared.data.revision}`,
          this.tree?.args
            ? publishedView(
                draw, w,
                layout,
                editable ? (cx, action, ids) => { if (draw === this.tree) void this.send(cx, "press", { ...draw.args, action, ...(ids ? { ids } : {}) }); } : null,
                cx,
              )
            : row(this.tree?.error ? "This view needs an unsupported feature" : "Opening view…"),
        );
      }
      if (!preview) this.access.append(out, w, shared, cx);
      if (shared.drafts.length)
        group(
          preview ? null : "Proposed changes",
          ...shared.drafts.filter(d => !preview || preview === d).map((d) =>
            row(
              d.document.title,
              `${member(d.by)} · v${d.base} · ${d.derivedFrom ? "selection " : ""}${d.id.slice(0, 8)}${d.base === shared.version ? "" : " · needs reconciliation"}`,
              act(`preview-${d.id}`, preview === d ? "Close" : "Review", (cx) => {
                this.preview = preview === d ? null : d.id;
                this.skipped = [];
                this.message = "";
                this.loadTree(cx);
                cx.notify();
              }),
            ),
          ),
        );
      const partial = this.skipped.length > 0;
      if (preview) {
        const args = () => ({ anchor: w.anchor, space: id, draft: preview.id, base: preview.base });
        const discard = (w.host || preview.by === me.id) && send("discard", "Discard draft", args, null, "danger");
        if (!reviewing) {
          group("Earlier proposal", row(preview.document.title, "Reconcile with the current version before reviewing.", discard,
            renderPage(preview.document, r, "shared", cx)));
          return out;
        }
        const { changes, document, takeProgram } = selection(shared, preview, this.skipped);
        const ready = !shared.program || this.tree?.args?.draft === preview.id;
        const column = (label, doc, tree) => {
          const box = v_flex().min_w_0().gap(space.md);
          if (narrow()) box.w_full(); else box.flex_1();
          box.child(div().text_size(type.small).text_color(tone(cx).muted).child(label + " · " + doc.layout))
            .child(div().text_size(type.prose).font_semibold().child(doc.title));
          if (!shared.program || doc.sections.length) box.child(renderPage(doc, r, "shared", cx));
          if (shared.program) box.child(tree ? portableTree(tree, "shared", null, cx)
            : div().child(this.tree?.error ? "Preview unavailable. Reopen to retry." : "Opening view…"));
          return box;
        };
        const count = changes.length - this.skipped.length;
        if (changes.length) group(count + " of " + changes.length + " selected",
          ...changes.map(({ label, detail, keep }, index) => row(label, detail,
            segmented("choice-" + index + "-" + keep, options([["keep", "Keep"], ["skip", "Reject"]]), keep ? "keep" : "skip",
              (choice, cx) => {
                if (this.busy) return;
                this.skipped = this.skipped.filter(i => i !== index);
                if (choice === "skip") this.skipped.push(index);
                cx.notify();
              }, cx))));
        if (partial) {
          group(null, row(count ? "Share as a new draft" : "No changes selected",
            !count ? "Keep at least one change." : !may("propose") ? "You need permission to propose changes."
            : "Everyone can review it. Earlier approvals won’t apply.",
            count && ready && may("propose") ? send("recompose", "Propose selection",
              () => ({ ...args(), document, takeProgram }), null, "main") : null));
        } else {
          const approved = shared.approvals?.some(a => a.member === me.id && a.draft === preview.id);
          const allowed = approved || (!preview.derivedFrom && !shared.exact && may("publish"));
          group(null, row(allowed ? "Publish the full proposal" : "Publication needs approval",
            shared.program ? "Review the source before publishing. The preview doesn’t show what clicks do."
              : "Personal layouts won’t change.", null,
            line(allowed && ready && send("publish", "Publish for everyone", args, null, "main"), discard)));
        }
        out.child((narrow() ? v_flex() : h_flex().items_start()).w_full().gap(space.lg)
          .child(column("Current", shared.document, this.tree?.current))
          .child(column("Proposed", preview.document, this.tree?.tree)));
        if (partial) out.child(column("Your result", document, takeProgram ? this.tree?.tree : this.tree?.current).w_full().flex_none());
      }
      if (!this.manage) return out;
      if (w.host) {
        const members = r.members
          .filter((m) => !m.revoked && (!m.until || m.until > Date.now()))
          .map((m) => ({ id: m.id, label: m.name }));
        const specs = (credits) => () => ({
          space: id,
          member: this.recipient,
          right: this.right,
          days: Number(this.duration),
          credits,
        });
        group(
          "Editing rights",
          row(
            "Require an exact draft",
            shared.program
                ? "This withdraws blanket rights. Portable drafts need source review and approval through the host API, not this preview."
                : "Turning this on withdraws blanket publishing rights. Turning it off won’t restore them.",
            send("publicationRule", shared.exact ? "Turn off" : "Require", () => ({ space: id, exact: !shared.exact })),
          ),
          row(
            "Choose who can change this space",
            "No one starts with editing rights. Proposing and publishing are separate.",
            null,
            line(
              menu("recipient", members),
              menu(
                "right",
                options([
                  ["propose", "Propose"],
                  ["publish", "Publish"],
                  ...(shared.program ? [["write", "Change records"]] : []),
                ]),
              ),
              menu(
                "duration",
                options([
                  ["1", "One day"],
                  ["7", "One week"],
                  ["30", "30 days"],
                ]),
              ),
            ),
          ),
          row(
            this.right === "publish" && shared.exact ? "Review a draft to authorize publication" : "Set remaining uses",
            this.right === "publish" ? "Changing publishing rights replaces any earlier approval for that person." : null,
            null,
            line(
              this.right === "publish" && preview && !partial && !preview.program && preview.base === shared.version && this.recipient &&
                send("spaceGrant", "Allow this draft", () => ({
                  ...specs(1)(), right: "publishDraft", draft: preview.id, base: preview.base,
                }), null, null, "permit-draft"),
              ...(this.right === "publish" && shared.exact ? [0] : [1, 10, 0]).map((n) => send("spaceGrant", n ? (this.right === "publish" ? `Any draft × ${n}` : `Allow ${n}`) : "Withdraw", specs(n), null, null, `edit-${n}`)),
            ),
          ),
        );
      }
      const approvals = shared.approvals ?? [];
      if (approvals.length)
        group("Approved drafts", ...approvals.map(a => row(member(a.member), a.draft)));
      if (active.length)
        group("Current permissions", ...active.map((g) => row(member(g.member), `${g.right} · ${g.remaining} remaining`)));
      if (shared.history.length)
        group(
          "Earlier versions",
          ...shared.history.map((d) =>
            row(
              `v${d.base} · ${d.document.title}`,
              `Replaced by ${member(d.publisher)}`,
              may("propose") &&
                send(
                  "propose",
                  "Propose restore",
                  () => ({ space: id, base: shared.version, document: d.document, program: d.program }),
                  null,
                  null,
                  `restore-${d.id}`,
                ),
            ),
          ),
        );
      return out;
    }
    if (t) {
      const base = { task: t.id, version: t.version },
        mine = t.holder === me.id,
        free = !t.holder || w.expired.includes(t.id),
        q = t.request;
      const cmd = (op, label, extra, clear, kind) => send(op, label, () => ({ ...base, ...extra?.() }), clear, kind);
      if (t.result) group(null, row(`Completed by ${member(t.holder)}`, t.result));
      else if (free)
        group(
          null,
          row(
            "Available",
            `Claims last ${(r.leaseMs ?? 120000) / 1000} seconds. Renew before expiry.`,
            can(me, "claim") && cmd("claim", "Claim", null, null, "main"),
          ),
        );
      else
        group(
          null,
          row(
            mine ? "You hold this claim" : `${member(t.holder)} is working`,
            "Only the current holder can finish.",
            mine && line(cmd("renew", "Renew"), cmd("release", "Release")),
          ),
        );
      if (!t.result && !free) {
        const child = q?.to === me.id;
        if (w.host && !mine && r.model) {
          const reviewed = this.review && this.review.revision === r.revision;
          const grant = (allow) => () => ({ ...base, member: t.holder, model: r.model, revision: r.revision, allow });
          group(
            "Model input",
            row(
              `${member(t.holder)} · ${r.model}`,
              "Only these inputs may be sent, until this claim’s current deadline. Calls also need a separate allowance.",
              null,
              reviewed ? div().w_full().text_size(type.ui).child(this.review.input) : null,
            ),
            row(
              t.disclosure ? "Input allowed" : "No current approval",
              null, null,
              line(
                reviewed ? send("contextGrant", "Allow this input", grant(true)) : cmd("contextInput", "Check input"),
                t.disclosure && send("contextGrant", "Withdraw", grant(false), null, "danger", "withdraw-input"),
              ),
            ),
          );
        }
        if (mine)
          group(
            "Shared record",
            row("Add entry", "Everyone here sees what you publish.", null, field("text")),
            row(
              "Include this entry in future job and model inputs",
              "Off unless selected. The title is always included.",
              act("input", this.shareInput ? "Included" : "Excluded", (cx) => {
                this.shareInput = !this.shareInput;
                cx.notify();
              }),
            ),
            line(
              ...(workflow.events?.length ? workflow.events : [{ id: "entry", label: "Post" }]).map((e) =>
                send(
                  "append",
                  e.label,
                  () => ({ ...base, kind: e.id, text: value("text"), input: this.shareInput }),
                  "text",
                  null,
                  "entry-" + e.id,
                ),
              ),
              cmd("finish", "Finish", () => ({ text: value("text") }), "text"),
            )
              .px(space.md)
              .py(space.sm),
          );
        if (child)
          group(
            "Request",
            row(
              `${member(q.from)} requests ${kinds.find((k) => k.id === q.kind)?.label ?? q.kind}`,
              "Accept below or decline. This does not transfer the claim.",
              cmd("decline", "Decline", () => ({ request: q.id })),
            ),
          );
        if (mine || child) {
          const kind = child ? q.kind : this.kind;
          const run = () => ({
            request: q?.id,
            kind,
            model: this.model,
            ...(kind === "review" ? {} : { fixture: value("fixture") }),
          });
          group(
            "Run here",
            !child && row("Check", null, menu("kind", kinds)),
            kind === "job"
              ? row(
                  child ? "Shared evidence only" : "Function of {question, evidence}",
                  child ? q.job : "Returns one text finding. No tools, files, network or model calls.",
                  child && cmd("accept", "Run and post", () => run()),
                  !child && field("job"),
                )
              : kind === "review"
                ? row(
                    `Send title and up to ${r.contextLimit ?? 0} marked entries`,
                    "The selected provider receives only those entries. Its answer is posted to everyone here.",
                    null,
                    line(
                      this.models.length && models(),
                      this.models.length ? cmd(child ? "accept" : "run", "Run and post", () => run()) : null,
                      !this.models.length && div().child("No personal model available"),
                    ),
                  )
                : row(
                    kinds.find((a) => a.id === kind)?.label ?? kind,
                    kinds.find((a) => a.id === kind)?.hint ?? "No handler installed on this home.",
                    kinds.some((a) => a.id === kind) &&
                      cmd(child ? "accept" : "check", "Check and post", () => run(), "fixture"),
                    field("fixture"),
                  ),
            !child &&
              kind === "review" &&
              !w.host &&
              r.model &&
              row(
                "Use the host’s model",
                `${r.model} · ${me.credits} ${me.credits === 1 ? "call" : "calls"} left. Each approval runs once here. The host can post the result even if you disconnect.`,
                null,
                line(
                  me.credits > 0 && t.disclosure && cmd("hostReview", "Run on host", () => ({ model: r.model, disclosure: t.disclosure.id })),
                  w.reviews?.[t.id] && send("receipt", "Check last call", () => ({ operation: w.reviews[t.id] })),
                ),
              ),
          );
        }
        if (mine) {
          const peers = r.members
            .filter((m) => m.id !== me.id && !m.revoked && can(m, "receive"))
            .map((m) => ({ id: m.id, label: m.name }));
          if (q) group("Delegation", row(`Waiting for ${member(q.to)}`, q.kind, cmd("cancel", "Withdraw", () => ({ request: q.id }))));
          else if (peers.length && allowed("request-" + this.kind))
            group(
              "Or ask another home",
              row(
                "Request the selected check",
                "They choose whether to run it and what local input to use.",
                null,
                line(
                  menu("target", peers),
                  cmd("delegate", "Request", () => ({ member: this.target, kind: this.kind, job: value("job") })),
                ),
              ),
            );
        }
      }
      group(
        "History",
        ...t.events
          .filter((e) => e.kind !== "completed")
          .reverse()
          .map(event),
      );
      return out;
    }
    out.child(
      h_flex().child(
        segmented(
          "ps-tabs",
          options([
            ["work", "Work"],
            ["spaces", "Spaces"],
            ["pulse", "Events"],
            ["memory", "Memory"],
            ["access", "Access"],
          ]),
          this.tab,
          (id, cx) => {
            this.tab = id;
            this.message = "";
            cx.notify();
          },
          cx,
        ),
      ),
    );
    if (this.tab === "spaces") {
      if (w.host)
        group(
          null,
          row(
            "New shared space",
            "Everyone here can read it. You decide who can change it.",
            send("newSpace", "Create", () => ({ title: value("spaceName") }), "spaceName"),
            field("spaceName"),
          ),
        );
      if (w.host && !this.thin) {
        group(
          "Copy an existing space",
          row(
            "Published views only",
            "Everyone here can read the selected source and data. The original stays private and changes independently.",
            send("catalog", "Choose"),
          ),
        );
        for (const { owner, files, keys } of this.catalog) {
          const toggle = (k, x) =>
            act(`pick-${k}-${x}`, this[k].includes(x) ? "Remove" : "Include", (cx) => {
              this[k] = this[k].includes(x) ? this[k].filter((y) => y !== x) : [...this[k], x];
              cx.notify();
            });
          group(
            null,
            row(
              owner,
              "main.js included",
              act("select-" + owner, this.owner === owner ? "Close" : "Select", (cx) => {
                this.owner = this.owner === owner ? null : owner;
                this.keys = [];
                this.modules = ["main.js"];
                cx.notify();
              }),
            ),
            ...(this.owner === owner
              ? [
                  ...files.filter((f) => f !== "main.js").map((f) => row(f, null, toggle("modules", f))),
                  ...keys.map((k) => row(k, null, toggle("keys", k))),
                  row(
                    `${this.modules.length} modules · ${this.keys.length} keys`,
                    "Check for private information before sharing.",
                    send(
                      "importSpace",
                      "Share copy",
                      () => ({ owner, title: value("spaceName") || owner, keys: this.keys, modules: this.modules }),
                      "spaceName",
                    ),
                  ),
                ]
              : []),
          );
        }
      }
      const pages = (r.spaces ?? []).map((s) =>
        row(
          s.document.title,
          w.pendingEdits?.[s.id] ? "Edit requests · " + w.pendingEdits[s.id] : null,
          line(
            act("add-" + s.id, this.adding === s.id ? "Cancel" : "Add to Spaces", (cx) => {
              this.adding = this.adding === s.id ? null : s.id;
              this.addAnchor = w.anchor;
              this.fields.alias.set_value("");
              cx.notify();
            }),
            act(s.id, "Manage", () => go({ page: "workspace", id: `${w.id}/${s.id}`, title: s.document.title })),
          ),
          this.adding === s.id
            ? div()
                .flex()
                .flex_col()
                .child(field("alias"))
                .child(send("place", "Add", () => ({ anchor: this.addAnchor, space: s.id, name: value("alias") }), "alias"))
            : null,
        ),
      );
      group("Shared spaces", ...(pages.length ? pages : [row("No shared spaces yet")]));
      const s = this.selected,
        collection = s?.name;
      const request = (action, label, args, id) =>
        send("collection", label, () => ({ anchor: w.anchor, collection, action, ...args?.() }), null, null, "collection-" + (id ?? action));
      group(
        "Collections",
        row(
          "Private by default",
          "Reading requires a grant. Recovery copies exclude collections.",
          request("list", "Refresh"),
        ),
        w.host &&
          row(
            "New collection",
            null,
            request("define", "Create", () => ({ collection: value("collection") })),
            field("collection"),
          ),
        ...this.collectionNames.map((name) =>
          row(
            name,
            null,
            line(
              act("list-" + name, "Open", () => go({ page: "collection", id: [w.id, w.anchor, name].join("/"), title: name })),
              request("get", "Manage", () => ({ collection: name }), "view-" + name),
            ),
          ),
        ),
      );
      if (s) {
        group(
          collection,
          ...s.items.filter((i) => i.value !== undefined).map((i) => row(i.key, JSON.stringify(i.value).slice(0, 500))),
          !s.writable && row("Read only"),
          s.writable && !s.leaseMs && row("Set a text record", null, null, field("recordKey")),
          s.writable &&
            !s.leaseMs &&
            row(
              "Value",
              "Saving replaces that key at the last revision read.",
              request("put", "Save", () => ({
                key: value("recordKey"),
                value: value("recordText"),
                version: s.items.find((i) => i.key === value("recordKey"))?.version ?? 0,
              })),
              field("recordText"),
            ),
          s.writable && s.leaseMs && row("Lease required", "Use a client that acquires a lease before saving."),
        );
        if (w.host)
          group(
            "Collection access",
            row(
              "Permission",
              "Read lasts seven days. Write and inference allow ten uses over seven days. Both require read access.",
              menu(
                "action",
                options([
                  ["read", "Read"],
                  ["write", "Write"],
                  ["infer", "Inference"],
                ]),
              ),
            ),
            ...r.members
              .filter((m) => m.id !== me.id && !m.revoked && m.until > Date.now())
              .map((m) => {
                const g = s.permits.find(
                  (p) => p.member === m.id && p.right === this.action && p.left && p.until > Date.now(),
                );
                return row(
                  m.name,
                  g ? "Allowed" : "Not allowed",
                  request(
                    "permit",
                    g ? "Withdraw" : "Allow",
                    () => ({ member: m.id, right: this.action, days: 7, credits: g ? 0 : this.action === "read" ? 1 : 10 }),
                    "access-" + m.id,
                  ),
                );
              }),
          );
      }
      return out;
    }
    if (this.tab === "work" || this.tab === "pulse") {
      if (this.tab === "pulse") {
        const signals = r.signals ?? [];
        if (signals.length)
          group(
            "Events",
            ...signals.map((s) =>
              row(
                s.text,
                `${member(s.by)} · ${s.addressed ? "Reviewed" : s.suggest ? "Check the change" : "Recorded"}`,
                null,
                !s.addressed &&
                  can(me, "create") &&
                  line(
                    send(
                      "resolve",
                      "Open work",
                      () => ({ signal: s.id, title: s.text.slice(0, 290) }),
                      null,
                      null,
                      `look-${s.id}`,
                    ),
                    w.host && send("dismiss", "Dismiss", () => ({ signal: s.id }), null, null, `dismiss-${s.id}`),
                  ),
              ),
            ),
          );
        if (allowed("events"))
          group(
            null,
            row(
              "New event",
              "Visible to everyone here.",
              send("emit", "Post", () => ({ text: value("signal") }), "signal"),
              field("signal"),
            ),
          );
      }
      const pulse = this.tab === "pulse",
        tasks = r.tasks.filter((t) => !pulse || w.pulse.includes(t.id));
      if (!pulse && can(me, "create"))
        group(
          null,
          row(
            "New work",
            null,
            send("create", "Add", () => ({ title: value("question") }), "question"),
            field("question"),
          ),
        );
      const rows = tasks.map((t) =>
        row(
          t.title,
          t.result
            ? `Completed · ${t.result}`
            : !t.holder || w.expired.includes(t.id)
              ? "Available"
              : t.request?.to === me.id
                ? "Your approval requested"
                : `${member(t.holder)} · ${t.events.at(-1).text || "In progress"}`,
          act(t.id, "Open", () => go({ page: "workspace", id: `${w.id}/${t.id}`, title: t.title })),
        ),
      );
      group(
        pulse ? "Requests and available work" : (workflow.title ?? "Work"),
        ...(rows.length ? rows : [row(pulse ? "Nothing needs attention" : "No work yet")]),
      );
    } else if (this.tab === "memory") {
      if (allowed("memory"))
        group(
          null,
          row(
            "Add a note",
            "Visible here, not sent to models.",
            send("note", "Publish", () => ({ text: value("note") }), "note"),
            field("note"),
          ),
        );
      if (allowed("storage"))
        group(
          null,
          row(
            "Store a reference",
            "Shared text only. References are never opened automatically.",
            send("artifact", "Store", () => ({ text: value("reference") }), "reference"),
            field("reference"),
          ),
        );
      group(
        null,
        row(
          "Find shared evidence",
          null,
          act("search", "Search", (cx) => {
            this.query = value("query").trim().toLowerCase();
            cx.notify();
          }),
          field("query"),
        ),
      );
      const match = (e) => !this.query || `${member(e.by)} ${e.kind} ${e.text}`.toLowerCase().includes(this.query);
      const references = (r.artifacts ?? []).filter(match);
      if (references.length) group("References", ...references.reverse().map(event));
      const notes = [
        ...r.notes,
        ...r.tasks.flatMap((t) => t.events.filter((e) => !!e.text).map((e) => ({ ...e, text: `${t.title} · ${e.text}` }))),
      ]
        .filter(match)
        .sort((a, b) => b.at - a.at);
      group("Shared entries", ...(notes.length ? notes.map(event) : [row("No matching entries")]));
    } else {
      if (w.host) {
        group(
          "Hosting",
          w.address
            ? row(
                `${w.address.host}:${w.address.port}`,
                "One listener serves all connections hosted here. Stopping it disconnects them all.",
                send("stop", "Stop hosting"),
              )
            : row(
                "Allow direct connections",
                "Use 127.0.0.1 for this computer only, or an address on your private network. Hosting resumes on restart.",
                send("listen", "Start hosting", () => ({ host: value("host") })),
                field("host"),
              ),
        );
        if (w.address)
          group(
            "Forwarding address",
            w.route
              ? row(
                  `${w.route.host}:${w.route.port}`,
                  "For new invitations and reporting keys on this host.",
                  send("route", "Use direct", () => ({ clear: true })),
                )
              : row(
                  "Use an existing private TCP tunnel",
                  "New invitations and reporting keys use this address. The listener stays local.",
                  null,
                  field("endpoint"),
                ),
            !w.route &&
              row(
                "Port",
                null,
                send("route", "Use address", () => ({ host: value("endpoint"), port: Number(value("port")) })),
                field("port"),
              ),
          );
        if (w.address)
          group(
            "Invitations",
            row(
              "Membership length",
              "The invitation itself expires in ten minutes.",
              menu(
                "days",
                options([
                  ["1", "One day"],
                  ["7", "One week"],
                  ["30", "30 days"],
                  ["365", "One year"],
                ]),
              ),
            ),
            ...["reader", "worker"].map((role) =>
              row(
                role === "reader" ? "Read only" : "Contributor",
                role === "reader"
                  ? "Can see common records. Collections need separate permission."
                  : "Can claim work and publish evidence. No model allowance by default.",
                send(
                  "invite",
                  "Copy invite",
                  () => ({ role: role === "reader" ? [] : ["create", "claim", "receive"], days: Number(this.days) }),
                  null,
                  null,
                  role,
                ),
              ),
            ),
          );
        group(
          "Work limits",
          row(`Claims · ${(r.leaseMs ?? 120000) / 1000} seconds`, null, null, field("seconds")),
          row(
            `Marked entries sent per job · ${r.contextLimit ?? 0}`,
            "Only explicitly marked entries are eligible.",
            send("configure", "Save", () => ({
              leaseMs: value("seconds") ? Number(value("seconds")) * 1000 : (r.leaseMs ?? 120000),
              contextLimit: value("context") ? Number(value("context")) : (r.contextLimit ?? 0),
            })),
            field("context"),
          ),
        );
        group(
          "Event sources",
          w.address &&
            row("New write-only key", "10 reports over 7 days. Choose the number of numeric fields.", null, field("metric")),
          w.address && row("Measurements per event", null, null, field("arity")),
          w.address &&
            line(
              ...(workflow.feed ? ["Raw events", "Apply local rule", "Rule + open work"] : ["Raw events"]).map((label, i) =>
                send(
                  "feed",
                  label,
                  () => ({
                    title: value("metric"),
                    credits: 10,
                    days: 7,
                    arity: Number(value("arity")),
                    automatic: i === 2,
                    transform: i > 0,
                  }),
                  "metric",
                  null,
                  "source-" + i,
                ),
              ),
            ),
          ...(r.feeds ?? []).map((f) =>
            row(
              f.title,
              `${f.left} remaining · ${f.automatic ? "Automatic" : "Events only"}`,
              f.left > 0 && send("unplug", "Disconnect", () => ({ feed: f.id }), null, null, f.id),
            ),
          ),
          !w.address && row("Start hosting to issue a key"),
        );
        group(
          "Model sharing",
          row(
            r.model || "No model offered",
            "Changing the model clears all call limits. Grant calls individually below.",
            null,
            line(
              this.models.length && models(),
              this.models.length && send("model", "Offer", () => ({ model: this.model })),
              r.model && send("model", "Withdraw", () => ({ model: "" }), null, null, "withdraw"),
            ),
          ),
        );
      } else group(null, row("Connected", `${w.address.host}:${w.address.port}`, button({ id:"review-dependencies", label:"Disconnect…", onClick: () => emit("source-impact", w.anchor) }, cx)));
      if (w.choices?.length || w.choice)
        group(
          "Workflow on this home",
          row(
            w.choices.find((x) => x.id === w.choice)?.label ?? "None",
            "Select local checks, event labels and attention rules for this connection. Previously issued source keys retain their rule until disconnected.",
            null,
            line(
              ...[...w.choices, { id: "", label: "None" }]
                .filter((x) => x.id !== (w.choice ?? ""))
                .map((x) => send("workflow", x.label, () => ({ name: x.id }), null, null, "recipe-" + x.id)),
            ),
          ),
        );
      const requesters = r.members
        .filter((m) => m.id !== me.id && !m.revoked && can(m, "claim"))
        .map((m) => ({ id: m.id, label: m.name }));
      if (can(me, "receive") && requesters.length)
        group(
          "Automatic jobs on this home",
          row(
            "Allow pure calculations for one day",
            "Only the shared question and evidence. No tools or model calls. Results are posted automatically.",
            null,
            line(
              menu("executor", requesters),
              ...[1, 10].map((credits) =>
                send(
                  "offerJobs",
                  `Allow ${credits}`,
                  () => ({ member: this.executor, credits }),
                  null,
                  null,
                  `offer-${credits}`,
                ),
              ),
            ),
          ),
          w.offer &&
            row(
              member(w.offer.from),
              w.offer.until > Date.now() ? `${w.offer.left} remaining` : "Expired",
              send("offerJobs", "Withdraw", () => ({ credits: 0 })),
            ),
        );
      const contributors = r.members.filter((m) => m.role !== "owner" && !m.revoked && m.until > Date.now());
      if (w.host && contributors.length) {
        const allowance = (credits) => () => ({
          credits,
          member: this.recipient,
          scope: this.scope,
          days: Number(this.duration),
        });
        group(
          "Capabilities",
          row(
            "Set a limit for one contributor",
            "Applies only here. Requests still need the other person’s approval.",
            null,
            line(
              menu(
                "recipient",
                contributors.map((m) => ({ id: m.id, label: m.name })),
              ),
              menu("scope", scopes),
            ),
          ),
          row(
            "Expires with membership or sooner",
            null,
            menu(
              "duration",
              options([
                ["1", "One day"],
                ["7", "One week"],
                ["30", "30 days"],
              ]),
            ),
            line(
              ...[1, 10, 0].map((n) => send("grant", n ? `Allow ${n}` : "Withdraw", allowance(n), null, null, `allow-${n}`)),
            ),
          ),
        );
      }
      if (w.host && contributors.length)
        group(
          "Recovery copies",
          ...contributors.map((m) => {
            const enabled = m.backupUntil > Date.now();
            return row(
              m.name,
              enabled
                ? "May keep a recovery copy. Withdrawal stops future updates only."
                : "Allow this brain to keep a copy for seven days. Existing copies cannot be recalled.",
              send(
                "backup",
                enabled ? "Withdraw" : "Allow",
                () => ({ member: m.id, days: enabled ? 0 : 7 }),
                null,
                null,
                "backup-" + m.id,
              ),
            );
          }),
        );
      if (!w.host && !this.thin && (me.backupUntil > Date.now() || w.replica !== undefined))
        group(
          "Recovery",
          row(
            w.replica === undefined ? "No copy yet" : `Saved revision ${w.replica}`,
            w.copying
              ? "Updating on this brain. Disconnect to recover."
              : "Keep a private copy without credentials. Disconnect to recover.",
            !w.copying && me.backupUntil > Date.now() && send("copy", "Keep copy"),
          ),
          w.replica !== undefined &&
            row("Stop and delete local copy", null, send("eraseCopy", "Delete copy", undefined, null, "danger")),
        );
      const limits = (m) =>
        scopes.flatMap((s) => {
          const a = m.allowances?.[s.id];
          return a?.left && a.until > Date.now() ? [`${s.label}: ${a.left}`] : [];
        });
      group(
        "Members",
        ...r.members.map((m) =>
          row(
            m.name,
            `${m.role}${m.revoked ? " · revoked" : m.role !== "owner" ? ` · ${m.credits} model calls` : ""}${
              m.revoked
                ? ""
                : limits(m)
                    .map((x) => " · " + x)
                    .join("")
            }`,
            null,
            w.host &&
              !m.revoked &&
              m.id !== me.id &&
              line(
                ...["create", "claim", "receive"].map((key) => {
                  const on = can(m, key);
                  return send(
                    "rights",
                    `${on ? "Remove" : "Allow"} ${key}`,
                    () => ({ member: m.id, rights: on ? rightsOf(m).filter((k) => k !== key) : [...rightsOf(m), key] }),
                    null,
                    null,
                    `right-${m.id}-${key}`,
                  );
                }),
                ...(r.model
                  ? [1, 5, 0].map((credits) =>
                      send(
                        "budget",
                        credits ? `Set ${credits}` : "Clear",
                        () => ({ credits, member: m.id }),
                        null,
                        null,
                        `${m.id}-${credits}`,
                      ),
                    )
                  : []),
                send("revoke", "Revoke", () => ({ member: m.id }), null, "danger", m.id),
              ),
          ),
        ),
      );
      if (r.audit.length) group("Access history", ...r.audit.slice().reverse().map(event));
    }
    return out;
  }
}
