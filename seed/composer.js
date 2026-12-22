// The prompt field: where the person writes to the agent, picks the model and how hard it thinks, and sends.
//
// It is a view of its own, so the first screen and a conversation each hold one. Whoever holds it says which
// conversation it writes to with `set_props({ chat, busy })`; with no `chat`, sending starts a new conversation.
// `place` names where it stands ("home", "chat"), so the window can hand it the files dropped while it is in sight.

import { View, div } from "gpui-kit";
import { h_flex, v_flex, Button, Popover, Textarea, TextareaState } from "gpui-base";
import { chats, files, follow } from "./lib/brain.js";
import { emit, on } from "./lib/bus.js";
import { depth, dim, radius, space, tone, type } from "./theme.js";
import { phone } from "host";
import { attachments, composerHeight, icon, iconButton, menu, menuItem, menuLabel, photoMenu, pressed } from "./ui.js";
import { LOCAL_MODEL, providerLogo } from "./marks.js";
import { THINKING } from "./layout.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ id: string, name: string, provider: string, providerName?: string }} Model */

/** How the levels of thinking read. */
/**
 * A model's name without its provider's brand, which the logo beside it already says: "Claude Opus 5.5" is "Opus 5.5",
 * "Default (Claude Opus 5.5)" is "Default (Opus 5.5)". @param {{ name: string, providerName?: string }} model
 */
const shortName = (model) => {
  const brand = (model.providerName ?? "").split(/[\s·]/)[0];
  if (brand.length < 3) return model.name;
  const shorter = model.name.replace(new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "g"), "").trim();
  return shorter === "" ? model.name : shorter;
};
// The names of the thinking levels are `THINKING` in layout.js.
/**
 * On a phone the field is ChatGPT's: a pill above the home bar, one line at rest with "+" and send, opening to the
 * model while the keyboard is up. Its sizes follow Apple's guidelines: text at 17 (the system's body size, which also
 * keeps iOS from zooming), round buttons 40 across.
 */
const TOUCH = phone() !== null;
const BUTTON = TOUCH ? 40 : 32;

/**
 * What was picked in a field's menu before its conversation exists, by the field's place: it is the new
 * conversation's, not the default. Kept here rather than in the view, so home's ideas start their conversation with
 * it too (`takePicked`). @type {Map<string | undefined, { model?: string, thinkingLevel?: string }>}
 */
const picks = new Map();

/** What was picked in the field at `place` for a conversation not made yet, taken: the field shows the default again. @param {string} place */
export function takePicked(place) {
  const picked = picks.get(place) ?? {};
  picks.delete(place);
  if (place === "home") emit("home-model", null);
  return picked;
}

export default class Composer extends View {
  /**
   * @param {{ chat?: number, run?: string, busy?: boolean, place?: string, hint?: string } | undefined} props `hint` is what the
   * empty field says. @param {Context} cx
   */
  init(props, cx) {
    /** Where this field stands. */
    this.place = props?.place;
    /** The conversations, for the model the one this writes to runs on. @type {{ id: number, model?: string, thinking?: string, thinks?: string }[]} */
    this.chats = [];
    follow(cx, "chats", (list) => (this.chats = list ?? []));
    /**
     * What is attached to the message being written. Kept with the words (`draft:<place>`), as `files:<place>`: a
     * publish loads the app anew, and the words came back without the file they were written about.
     * @type {import("./lib/brain.js").Upload[]}
     */
    this.files = [];
    try {
      const keptFiles = JSON.parse(window.sessionStorage.getItem(`files:${props?.place}`) ?? "[]");
      if (Array.isArray(keptFiles)) this.files = keptFiles;
    } catch {}
    /** The question card stands in this field's place (`chat.js`): files dropped meanwhile wait here, out of sight. */
    this.asking = false;
    /** Files still being kept for this field, by the drop's id: how many waiting tiles it shows. @type {Record<string, number>} */
    this.coming = {};
    /** On a phone, the "+" menu of where a picture comes from (`photoMenu`). */
    this.photos = { open: false };
    this.update(props);
    /** @type {{ model: string | null, thinkingLevel: string, thinkingLevels: string[], models: Model[] }} */
    this.settings = { model: null, thinkingLevel: "medium", thinkingLevels: [], models: [] };
    /** The menu of models and thinking levels is open. */
    this.choosing = false;
    this.focused = false;
    /** Just before the field in the Tab order: ⌘K puts the keyboard here, then one stop on, in the field. */
    this.lead = cx.focus_handle();
    // Words put in the field for the person to read, change and send themselves (home's starter prompt).
    on(cx, "draft", (/** @type {{ place?: string, text?: string }} */ given, cx) => {
      if (given?.place !== this.place || typeof given.text !== "string") return;
      this.draft.set_value(given.text);
      window.sessionStorage.setItem(`draft:${this.slot}`, given.text);
      cx.notify();
      cx.timer.after(40, () => {
        this.lead.focus();
        window.focus_next();
      });
    });
    on(cx, "type", (place, cx) => {
      if (place !== this.place) return;
      // Once the field is drawn where it now is.
      cx.timer.after(40, () => {
        this.lead.focus();
        window.focus_next();
      });
    });

    this.draft = TextareaState.new({ placeholder: props?.hint ?? "Ask anything", suggestions: true });
    this.draft.set_auto_grow(TOUCH ? 1 : 2, 12);
    this.draft.set_submit_on_enter(true);
    this.draft.on("submit", (event, cx) => {
      if (!event.shift) this.send(cx);
    });
    // The send button follows whether there is anything to send, and the field's edge whether it has the keyboard.
    this.draft.on("change", (_event, cx) => cx.notify());
    // What is being written outlives the copy of the app it was typed in: a publish loads the app anew, and the new
    // copy's field starts with it. The window waits for a pause in typing before it shows that copy.
    const kept = window.sessionStorage.getItem(`draft:${this.slot}`);
    if (kept) this.draft.set_value(kept);
    this.draft.on("change", () => {
      this.saveText();
      if (this.draft.value() !== "") window.sessionStorage.setItem("typed", String(Date.now()));
    });
    this.draft.on("focus", (_event, cx) => ((this.focused = true), cx.notify()));
    this.draft.on("blur", (_event, cx) => ((this.focused = false), cx.notify()));

    follow(cx, "settings", (value) => (this.settings = value ?? this.settings));
    // The window's size changes with the keyboard: drawn again then, the phone's field closes as the keyboard goes.
    follow(cx, "window", () => {});
    // Files dropped on the window while this field is the one in sight.
    on(cx, "attach", (message) => {
      if (message?.to !== this.place) return;
      this.files.push(...message.files);
      this.keepFiles();
      if (this.asking) emit("action-error", { text: "Kept for your next message: answer the question first, then the file is in the field." });
    });
    on(cx, "attaching", (message) => {
      if (message?.count === 0) delete this.coming[message.id];
      else if (message?.to === this.place) this.coming[message.id] = message.count;
    });
    // Stopped before the agent read what was sent to steer it: the words and files come back here, to send again.
    on(cx, "unsent", (back) => {
      if (back?.chat === undefined || back.chat !== this.chat) return;
      this.restore();
    });
  }

  /** Opens the dialog for choosing files and attaches what was chosen. @param {Context} cx */
  attach(cx) {
    cx.spawn(async (cx) => {
      try {
        this.files.push(...(await files.pick()));
        this.keepFiles();
      } catch (error) {
        emit("action-error", { text: `The files could not be attached: ${error?.message ?? error}` });
      }
      cx.notify();
    });
  }

  /**
   * The "+" that attaches: on a Mac it opens the Mac's dialog for files; on a phone a menu of its photo library and
   * its camera (`photoMenu`). @param {Context} cx
   */
  plus(cx) {
    const colors = tone(cx);
    const onPhone = phone() !== null;
    const button = iconButton("prompt-attach", "plus", (_event, cx) => !onPhone && this.attach(cx), cx)
      .size(TOUCH ? BUTTON : 30)
      .mr(4)
      .rounded_full()
      .bg(colors.raised)
      .text_color(colors.fg)
      .when(!onPhone, (el) => el.tooltip("Attach files, or drop them on the window"));
    if (!onPhone) return button;
    return photoMenu("prompt-photos", this.photos, button, (picked, cx) => {
      this.files.push(...picked);
      this.keepFiles();
      cx.notify();
    }, cx);
  }

  /** What was picked in the menu before the conversation exists. */
  get pending() {
    return picks.get(this.place) ?? {};
  }

  set pending(picked) {
    if (Object.keys(picked).length === 0) picks.delete(this.place);
    else picks.set(this.place, picked);
    if (this.place === "home") emit("home-model", picked.model ?? null);
  }

  /** Keeps what is attached with the words, for the copy of the app a publish loads. */
  keepFiles() {
    if (this.files.length === 0) window.sessionStorage.removeItem(`files:${this.slot}`);
    else window.sessionStorage.setItem(`files:${this.slot}`, JSON.stringify(this.files));
  }

  // The full chat field is reused across conversations. Its contents are not:
  // a half-written question must never follow the person back to the original.
  get slot() {
    return this.place === "chat" && this.chat !== undefined ? "chat:" + this.chat : this.place;
  }

  saveText() {
    const key = "draft:" + this.slot;
    const value = this.draft.value();
    window.sessionStorage.setItem(key, value);
    // Only a draft explicitly brought back from a side chat survives quitting.
    if (!value) window.localStorage.removeItem(key);
    else if (window.localStorage.getItem(key) !== null) window.localStorage.setItem(key, value);
  }

  /** @param {{ chat?: number, run?: string, busy?: boolean, asking?: boolean, place?: string } | undefined} props */
  update(props) {
    const previous = this.slot;
    const resolving = this.chat < 0 && props?.chat > 0 && chats.same(this.chat, props.chat);
    if (props?.place !== undefined) this.place = props.place;
    this.asking = props?.asking === true;
    /** The space a new conversation sent from here is made in, when it is opened in full from that space. @type {string | undefined} */
    this.space = typeof props?.space === "string" ? props.space : undefined;
    /** The conversation this writes to and stops, the one in sight; undefined starts a new one. @type {number | undefined} */
    this.chat = props?.chat;
    /** The agent is working in that conversation. */
    this.busy = props?.busy ?? false;
    this.stopTarget = props?.run;
    if (this.draft && previous !== this.slot) {
      if (!resolving) {
        const key = "draft:" + this.slot;
        const returned = this.place === "chat" ? window.sessionStorage.getItem("return:" + this.chat) : null;
        const kept = window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key) ?? "";
        const value = [kept, returned].filter(Boolean).join("\n\n");
        if (returned) {
          window.localStorage.setItem(key, value);
          window.sessionStorage.removeItem("return:" + this.chat);
        }
        this.draft.set_value(value);
        this.files = [];
        try {
          const files = JSON.parse(window.sessionStorage.getItem("files:" + this.slot) ?? "[]");
          if (Array.isArray(files)) this.files = files;
        } catch {}
      }
      this.saveText();
      this.keepFiles();
    }
    if (this.draft) this.restore();
  }

  restore() {
    const back = chats.takeBack(this.chat, this.place);
    if (!back.text && !back.files.length) return;
    this.draft.set_value([back.text, this.draft.value().trim()].filter(Boolean).join("\n\n"));
    this.files.push(...back.files);
    this.keepFiles();
  }

  /** @param {Context} cx */
  send(cx) {
    const message = this.draft.value().trim();
    const attached = this.files;
    if (message === "" && attached.length === 0) return;
    if (attached.length && this.inForce() === LOCAL_MODEL) {
      emit("action-error", { text: "On this Mac only reads text. Remove the files and paste the words, or pick another model." });
      return;
    }
    this.draft.set_value("");
    window.sessionStorage.removeItem(`draft:${this.slot}`);
    window.localStorage.removeItem(`draft:${this.slot}`);
    this.files = [];
    this.keepFiles();
    // On a phone, sending puts the keyboard away, as ChatGPT does: the answer is what is read next.
    if (TOUCH && this.focused) this.lead.focus();
    const fresh = this.chat === undefined;
    const sent = chats.send(this.chat, message, { files: attached, returnTo: fresh ? "chat" : this.place, ...(fresh ? this.pending : {}), ...(fresh && this.space !== undefined ? { space: this.space } : {}) });
    if (fresh) {
      this.pending = {};
      // Open with the local bubble now, not after the brain creates the conversation.
      emit("select", sent.chat);
    }
    cx.notify();
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const shadows = depth(cx);
    const ready = this.draft.value().trim() !== "" || this.files.length > 0;
    const waiting = Object.values(this.coming).reduce((sum, count) => sum + count, 0);
    const attached = this.files.length + waiting > 0;
    // While the agent works and nothing is typed, the button stops it; otherwise it sends.
    const stop = this.busy && !ready;
    const chat = this.chat, target = this.stopTarget;
    // On a phone, while the keyboard is down and nothing is in it: one line, no model, a pill.
    const line = TOUCH && (phone()?.keyboard ?? 0) === 0 && !this.choosing && !attached && this.draft.value() === "";
    // Center the existing controls and text in the idle pill; expanded drafts grow naturally.
    const inset = line ? (composerHeight() - BUTTON) / 2 : TOUCH ? 7 : 10;
    const linePad = inset + 6;
    const round = TOUCH ? (line ? 999 : 26) : radius.field;
    return v_flex()
      .relative()
      .w_full()
      .rounded(round)
      .border(1)
      .border_color(this.focused ? colors.accent : colors.lineStrong)
      .bg(colors.panel)
      .shadow(this.focused ? shadows.focus : shadows.card)
      .child(div().id(`lead-${this.place}`).absolute().size(0).track_focus(this.lead).tab_index(0))
      .child(
        // The field is the whole card: its padding reaches under the controls, so a press anywhere that is not
        // one of them puts the keyboard in it.
        Textarea.new(this.draft)
          .w_full()
          .pl(line && this.inForce() !== LOCAL_MODEL ? BUTTON + inset + space.sm : 18)
          .pr(line ? BUTTON + 18 : 18)
          .pt(attached ? 82 : line ? linePad : TOUCH ? 13 : 14)
          .pb(line ? linePad : BUTTON + 20)
          .text_size(TOUCH ? 17 : type.prose)
          .line_height(1.6)
          .text_color(colors.fg),
      )
      .when(attached, (el) =>
        el.child(
          div()
            .id(`files-${this.place}`)
            .absolute()
            // A strip of tiles above the words, as the message will show them: one row, scrolled sideways when
            // there are more than fit, so the field keeps its height and its controls stay free.
            .left(14)
            .right(14)
            .top(14)
            .overflow_x_scroll()
            .child(
              attachments(this.files, colors, {
                cx,
                row: true,
                waiting,
                onRemove: (index, cx) => {
                  this.files.splice(index, 1);
                  this.keepFiles();
                  cx.notify();
                },
              }),
            ),
        ),
      )
      .child(
        h_flex()
          .absolute()
          .left(inset)
          .bottom(inset)
          .gap(2)
          .items_center()
          .when(this.inForce() !== LOCAL_MODEL, (el) => el.child(this.plus(cx)))
          .when(!line, (el) => el.child(this.chooser(cx))),
      )
      .child(
        div()
          .absolute()
          .right(inset)
          .bottom(inset)
          .child(
            stop
              ? this.round("stop", "square", colors.fg, colors.pane, true, [], () => chat !== undefined && chats.stop(chat, this.place, target))
              : this.round(
                  "send",
                  "arrow-up",
                  ready ? colors.accent : colors.raised,
                  ready ? colors.onAccent : colors.faint,
                  ready,
                  ready ? shadows.action : [],
                  (_event, cx) => this.send(cx),
                ),
          ),
      );
  }

  /**
   * The model in force here: in a conversation the one it runs on; before it exists what was picked for it, else the
   * default of Settings › Models, which a new conversation starts with.
   */
  inForce() {
    const chat = this.chat === undefined ? undefined : this.chats.find((chat) => chat.id === this.chat);
    return chat?.model ?? this.pending.model ?? this.settings.model;
  }

  /** The level of thinking in force here, found the same way. */
  thinkingInForce() {
    const chat = this.chat === undefined ? undefined : this.chats.find((chat) => chat.id === this.chat);
    // `thinks` is what it runs at (a space's `thinking:` included), which the brain lists beside its model.
    return chat?.thinking ?? chat?.thinks ?? this.pending.thinkingLevel ?? this.settings.thinkingLevel;
  }

  /**
   * Picks a model or a level of thinking for this conversation only, at once while it works; before it exists, for
   * the one its first message makes. The default stays what Settings › Models says.
   * @param {{ model?: string, thinkingLevel?: string }} change
   */
  pick(change) {
    if (this.chat === undefined) this.pending = { ...this.pending, ...change };
    else {
      // Show the pick at once; the chats topic confirms it, or the earlier choice returns if saving fails.
      const before = this.chats;
      const chat = this.chat;
      const shown = { ...(change.model === undefined ? {} : { model: change.model }), ...(change.thinkingLevel === undefined ? {} : { thinking: change.thinkingLevel }) };
      this.chats = before.map((one) => (one.id === chat ? { ...one, ...shown } : one));
      chats.configure(chat, change).catch((error) => {
        const now = this.chats.find((one) => one.id === chat);
        if (Object.entries(shown).every(([key, value]) => now?.[key] === value)) this.chats = before;
        // Said, so the pill going back is not a mystery: the brain's reason, such as a model that cannot be used now.
        const why = String(error?.message ?? error).replace(/^Error: /, "").replace(/\.?$/, ".");
        const next = /cannot be used/.test(why) ? " Connect it in Settings › Models, or pick another." : "";
        emit("action-error", { text: `The ${change.model === undefined ? "thinking level" : "model"} was not changed: ${why}${next}` });
      });
    }
  }

  /** The model in force and how hard it thinks, as one pill that opens the menu to change either. @param {Context} cx */
  chooser(cx) {
    const colors = tone(cx);
    const id = this.inForce();
    // A model that cannot be used now (its provider signed out, the model gone) is still named, and says so: the
    // brain answers on another until one is picked.
    const found = this.settings.models.find((model) => model.id === id);
    const gone = id !== null && id !== undefined && found === undefined && this.settings.models.length > 0;
    const model = found ?? (id ? { name: id.split("/").pop() ?? id } : undefined);
    return Popover.new("prompt-model")
      .open(this.choosing)
      .on_open_change((open, cx) => {
        this.choosing = open;
        cx.notify();
      })
      .anchor("bottom_left")
      .trigger(
        h_flex()
          .id("prompt-model-pill")
          .flex_none()
          .items_center()
          .gap(6)
          .h(TOUCH ? BUTTON : 30)
          .px(space.md)
          .rounded_full()
          .text_size(TOUCH ? 15 : type.ui)
          .text_color(colors.fg)
          .cursor_pointer()
          .when(this.choosing, (el) => el.bg(colors.raised))
          .hover((style) => style.bg(colors.raised))
          .active(pressed)
          .when(gone && !this.choosing, (el) => el.tooltip(id === LOCAL_MODEL ? "Check Apple Intelligence or pick another model." : `${id} cannot be used now. Pick another model, or the next answer comes from the default.`))
          .when(model?.provider !== undefined, (el) =>
            el.child(providerLogo({ id: model?.provider ?? "", name: model?.providerName ?? "" }, 14, cx)),
          )
          .when(gone, (el) => el.child(icon("triangle-alert", 13).text_color(colors.warn)))
          .child(model === undefined ? "No model" : shortName(model))
          // A phone's field has no room for the level of thinking beside the model; the menu says it.
          .when(phone() === null && id !== LOCAL_MODEL, (el) => el.child(div().text_color(colors.faint).child(THINKING[this.thinkingInForce()] ?? this.thinkingInForce())))
          .child(icon("chevron-down", 13).text_color(colors.faint)),
      )
      .content(this.choices(cx));
  }

  /** The menu: the models by who serves them, and beside them the levels of thinking. @param {Context} cx */
  choices(cx) {
    const colors = tone(cx);
    const choice = (/** @type {string} */ id, /** @type {string} */ label, /** @type {boolean} */ chosen, /** @type {() => void} */ choose) =>
      menuItem(
        {
          id,
          label,
          chosen,
          onClick: (_event, cx) => {
            choose();
            this.choosing = false;
            cx.notify();
          },
        },
        cx,
      );

    // The provider of the model in force comes first, so the choice made is in sight when the menu opens.
    const current = this.inForce();
    const mine = this.settings.models.find((model) => model.id === current)?.provider;
    const ordered = [...this.settings.models].sort((a, b) => Number(b.provider === mine) - Number(a.provider === mine));
    const models = [];
    // The model in force cannot be used now: the menu says so above the ones that can.
    if (current && !this.settings.models.some((model) => model.id === current) && this.settings.models.length > 0)
      models.push(div().px(space.sm).pt(space.xs).pb(space.sm).text_size(type.small).text_color(colors.warn).child(`${current} cannot be used now. Pick one of these.`));
    let provider = "";
    for (const model of ordered) {
      // Each provider opens its group with its mark beside its name, so whose models follow is seen before it is read.
      if (model.provider !== provider) {
        provider = model.provider;
        models.push(
          h_flex()
            .items_center()
            .gap(space.sm)
            .px(space.sm)
            .pt(models.length === 0 ? space.xs : space.md)
            .pb(space.xs)
            .when(models.length > 0, (el) => el.mt(space.xs).border_t_1().border_color(colors.line))
            .child(providerLogo({ id: model.provider, name: model.providerName ?? provider }, 14, cx))
            .child(div().text_size(type.small).font_medium().text_color(colors.muted).child(model.providerName ?? provider)),
        );
      }
      models.push(
        choice(`model-${model.id}`, shortName(model), model.id === current, () => this.pick({ model: model.id })),
      );
    }
    if (current === LOCAL_MODEL) return menu(cx, { id: "prompt-model", open: this.choosing, above: true })
      .w(272)
      .mb(space.sm)
      .child(v_flex().id("prompt-models").w_full().max_h(220).overflow_y_scrollbar().children(models))
      .child(div().px(space.sm).py(space.xs).text_size(type.small).text_color(colors.muted).child("Offline text chat. To build a list, use Home on your Mac."));
    // A phone has no room for two columns: the models, then the levels of thinking as a row of chips under them.
    if (TOUCH)
      return menu(cx, { id: "prompt-model", open: this.choosing, above: true })
        .w(272)
        .mb(space.sm)
        .child(v_flex().id("prompt-models").w_full().max_h(220).overflow_y_scrollbar().children(models))
        .child(div().h(1).mx(6).my(6).bg(colors.line))
        .child(menuLabel("Thinking", cx))
        .child(
          h_flex()
            .flex_wrap()
            .gap(6)
            .px(space.sm)
            .pb(space.sm)
            .children(
              this.settings.thinkingLevels.map((level) => {
                const chosen = level === this.thinkingInForce();
                return Button.new(`thinking-${level}`)
                  .h(32)
                  .px(space.md)
                  .rounded_full()
                  .border(1)
                  .border_color(chosen ? colors.accent : colors.line)
                  .bg(chosen ? colors.accentSoft : colors.menu)
                  .text_size(type.ui)
                  .text_color(chosen ? colors.accent : colors.fg)
                  .active(pressed)
                  .on_click((_event, cx) => {
                    this.pick({ thinkingLevel: level });
                    this.choosing = false;
                    cx.notify();
                  })
                  .child(THINKING[level] ?? level);
              }),
            ),
        );
    return menu(cx, { id: "prompt-model", open: this.choosing, above: true })
      .flex_row()
      .items_start()
      .mb(space.sm)
      .child(v_flex().id("prompt-models").w(248).max_h(360).overflow_y_scrollbar().children(models))
      .child(div().w(1).mx(6).self_stretch().bg(colors.line))
      .child(
        v_flex()
          .w(136)
          .child(menuLabel("Thinking", cx))
          .children(
            this.settings.thinkingLevels.map((level) =>
              choice(`thinking-${level}`, THINKING[level] ?? level, level === this.thinkingInForce(), () =>
                this.pick({ thinkingLevel: level }),
              ),
            ),
          ),
      );
  }

  /**
   * The round button at the end of the field.
   * @param {string} id @param {string} glyph @param {string} fill @param {string} ink @param {boolean} enabled
   * @param {import("gpui-kit").BoxShadowSpec[]} shadow
   * @param {(event: import("gpui-kit").ClickEvent, cx: Context) => void} onClick
   */
  round(id, glyph, fill, ink, enabled, shadow, onClick) {
    return Button.new(`prompt-${id}`)
      .disabled(!enabled)
      .flex()
      .flex_none()
      .items_center()
      .justify_center()
      .size(BUTTON)
      .rounded_full()
      .bg(fill)
      .shadow(shadow)
      .text_color(ink)
      .when(enabled, (el) => el.cursor_pointer().hover((style) => style.opacity(dim.hover)).active(pressed).on_click(onClick))
      .child(icon(glyph, TOUCH ? 20 : 16));
  }
}
