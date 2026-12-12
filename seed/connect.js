// Connecting a provider: the rows that sign in to one, with an account or an API key, and the steps of signing in.
//
// The sign-ins are pi's own (its auth.json), so pi in the terminal has the same ones. Signing in happens in steps the
// provider decides: a page in the browser, a code to enter there, a key to paste. Each step is the `login` topic's
// value and is drawn under the provider it is for. Settings › Models shows these rows under "Connect another", and
// home shows them as the welcome while no model is connected. The introduction (`onboarding.js`) shows them as tiles
// with each provider's mark (`{ tiles: true }`), the marks from `assets/logos/`.

import { View, div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { Spinner } from "gpui-component";
import { follow, providers, settings } from "./lib/brain.js";
import { emit } from "./lib/bus.js";
import { picker, pickerState } from "./parts.js";
import { depth, mono, radius, space, tone, type } from "./theme.js";
import { button, icon, pill, pressed, rule, setting } from "./ui.js";
import { LOCAL_MODEL, LOCAL_PROVIDER, providerMark } from "./marks.js";

/** @typedef {import("gpui-kit").Context} Context */
/**
 * @typedef {{ id: string, name: string, connected: boolean, how: string | null, models: number, canSignIn: boolean, canAddKey: boolean,
 *   canSignOut: boolean, canAddAccount?: boolean, account?: { name: string, folder: string } | null }} Provider
 * `account` is one more login to a provider (Settings › Models lists those): its own name, without the
 * provider's, and the folder it is kept in.
 */
/** @typedef {{ kind: string, type?: string, message?: string, url?: string | null, code?: string, instructions?: string | null, options?: { id: string, label: string }[] }} Step */
/** @typedef {{ n: number, provider: string, type: string, step: Step | null, error: string | null, done: boolean }} Login */

/**
 * The providers most people already pay for, offered first, under the name of what they pay for. Claude Code keeps
 * its own login: signing in runs `claude auth login`, whose page opens in the browser like the others'.
 */
const FEATURED = [
  { id: "openai-codex", title: "ChatGPT", words: "With your ChatGPT plan.", logo: "openai" },
  { id: "claude-code", title: "Claude", words: "With your Claude plan.", logo: "claude" },
];
/** Other providers the tiles name with their mark, before the menu of all the rest. */
const KNOWN = [
  { id: "github-copilot", title: "GitHub Copilot", logo: "githubcopilot" },
  { id: "google", title: "Gemini", logo: "gemini" },
  { id: "openrouter", title: "OpenRouter", logo: "openrouter" },
  { id: "mistral", title: "Mistral", logo: "mistral" },
  { id: "xai", title: "Grok", logo: "grok" },
];
/** A provider's mark, in the colour of the text around it. @param {string} name @param {number} size */
const logo = (name, size) => svg(`assets/logos/${name}.svg`).w(size).h(size).flex_none();

export default class Connect extends View {
  /** @param {{ tiles?: boolean, steps?: boolean, welcome?: boolean } | undefined} props @param {Context} cx */
  init(props, cx) {
    /** Drawn as tiles with the providers' marks, for the introduction, rather than as rows. */
    this.tiles = props?.tiles === true;
    this.welcome = props?.welcome === true;
    this.usingLocal = false;
    if (this.tiles) follow(cx, "settings", (value) => (this.usingLocal = value?.model === LOCAL_MODEL));
    /** Only the steps of the sign-in under way, for a view that draws its own rows (Settings › Models' accounts). */
    this.onlySteps = props?.steps === true;
    /** @type {Provider[]} */
    this.list = [];
    /** @type {Login | null} */
    this.login = null;
    /** The other provider chosen in the menu. @type {string | null} */
    this.chosen = null;
    this.other = pickerState();
    /** The field a step of signing in asks to fill: a key, a code. */
    this.field = InputState.new({ placeholder: "" });
    this.field.on("submit", () => this.answer());
    this.field.on("change", (_event, cx) => cx.notify());
    /** The sign-in whose page was just copied. @type {number | null} */
    this.copied = null;
    /** Which step the field was last made ready for. */
    this.asked = "";
    /**
     * Just before the field in the Tab order: a new step that asks for a key or a code puts the keyboard here, then one
     * stop on, in the field, so a pasted key lands in it. Before, the field waited for a click and ⌘V after "Add a key"
     * went nowhere (stranger's first run, 2026-12-11).
     */
    this.lead = cx.focus_handle();
    /** The step whose field this view drew last: only a view that draws it takes the keyboard (several follow `login`). */
    this.drawn = "";
    // More accounts of a provider are added and signed in to in Settings › Models, not here.
    follow(cx, "providers", (/** @type {Provider[] | null} */ list) => {
      this.list = (list ?? []).filter((one) => !one.account);
      this.underWay();
    });
    follow(cx, "login", (login, cx) => (providers.openPage(login, cx), this.follow(login, cx)));
  }

  /** @param {Login | null} login @param {Context} cx */
  follow(login, cx) {
    this.login = login;
    if (login?.done) {
      // Connected: it is listed with the others, and nothing is left to show.
      this.chosen = null;
      providers.cancel();
    } else this.underWay();
    const step = login?.step;
    const asked = step?.kind === "prompt" ? `${login?.n}:${step.message}` : "";
    if (asked !== this.asked) {
      this.asked = asked;
      this.field.set_value("");
      this.field.set_masked(step?.type === "secret");
      // Once the field is drawn under its provider.
      if (asked !== "" && step?.type !== "select")
        cx.timer.after(40, () => {
          if (this.drawn !== asked) return;
          this.lead.focus();
          window.focus_next();
        });
    }
  }

  /**
   * A sign-in under way that was started elsewhere (the introduction, left with Skip for now) is shown with its steps
   * and Cancel: every button waits while one is under way, and with nothing drawn for it they waited with no way out.
   * A featured provider's steps are drawn under its own row already.
   */
  underWay() {
    const login = this.login;
    if (login === null || login.done || this.chosen !== null || FEATURED.some((one) => one.id === login.provider)) return;
    if (this.list.some((one) => one.id === login.provider)) this.chosen = login.provider;
  }

  /** Puts a sign-in's page on the clipboard, and says so for a moment. @param {number} n @param {string} url @param {Context} cx */
  copy(n, url, cx) {
    cx.write_to_clipboard(url);
    this.copied = n;
    cx.notify();
    cx.timer.after(1600, (cx) => {
      if (this.copied === n) this.copied = null;
      cx.notify();
    });
  }

  answer() {
    const value = this.field.value().trim();
    if (this.login === null || value === "") return;
    providers.answer(this.login.n, value).catch((error) => emit("action-error", { text: `Not sent: ${error?.message ?? error}` }));
  }

  /** The step of signing in to this provider, if one is under way, under its line. @param {string} id @param {Context} cx */
  steps(id, cx) {
    const login = this.login;
    if (login === null || login.provider !== id || login.done) return null;
    const colors = tone(cx);
    const line = (/** @type {string} */ text, /** @type {string} */ color = colors.muted) =>
      div().text_size(type.ui).line_height(1.5).text_color(color).child(text);
    const cancel = button({ id: `login-${login.n}-cancel`, label: login.error === null ? "Cancel" : "Close", onClick: () => providers.cancel() }, cx);
    const box = v_flex().w_full().gap(space.sm).p(space.md).rounded(radius.box).bg(colors.wash);
    const waiting = (/** @type {string} */ text) =>
      box.child(h_flex().gap(space.sm).items_center().child(Spinner.new().size("xsmall").color(colors.muted)).child(line(text))).child(h_flex().child(cancel));
    if (login.error !== null) return box.child(line(login.error, colors.bad)).child(h_flex().child(cancel));
    const step = login.step;
    if (step === null) return waiting("Starting…");
    if (step.kind === "prompt" && step.type === "select")
      return box
        .child(line(step.message ?? "", colors.fg))
        .child(
          h_flex()
            .flex_wrap()
            .gap(space.sm)
            .children((step.options ?? []).map((option) => pill(`login-${login.n}-${option.id}`, cx).on_click(() => providers.answer(login.n, option.id).catch((error) => emit("action-error", { text: `Not sent: ${error?.message ?? error}` }))).child(option.label)))
            .child(cancel),
        );
    if (step.kind === "prompt") {
      this.drawn = `${login.n}:${step.message}`;
      const typed = this.field.value().trim() !== "";
      return box
        .child(line(step.message ?? "", colors.fg))
        .child(
          h_flex()
            .w_full()
            .gap(space.sm)
            .child(div().id(`login-${login.n}-lead`).absolute().size(0).track_focus(this.lead).tab_index(0))
            .child(
              Input.new(this.field)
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
            .child(button({ id: `login-${login.n}-go`, label: "Continue", kind: "main", disabled: !typed, onClick: () => this.answer() }, cx))
            .child(cancel),
        )
        // Asked while a page in the browser is open: the way back to that page stays.
        .when(Boolean(step.url), (el) =>
          el.child(
            h_flex().gap(space.sm).child(
              button({ id: `login-${login.n}-again`, label: "Open the page again", glyph: "external-link", onClick: (_event, cx) => cx.open_url(step.url ?? "") }, cx),
            ).child(
              // For a private window, signed in as someone else than the browser is.
              button({ id: `login-${login.n}-copy`, label: this.copied === login.n ? "Copied" : "Copy link", holds: ["Copy link", "Copied"], glyph: "copy", onClick: (_event, cx) => this.copy(login.n, step.url ?? "", cx) }, cx),
            ),
          ),
        );
    }
    if (step.kind === "open")
      return box
        .child(line("Continue in your browser. This updates by itself when you are done there.", colors.fg))
        .when(Boolean(step.instructions), (el) => el.child(line(step.instructions ?? "")))
        .child(
          h_flex()
            .gap(space.sm)
            .child(button({ id: `login-${login.n}-open`, label: "Open the page again", glyph: "external-link", onClick: (_event, cx) => cx.open_url(step.url ?? "") }, cx))
            .child(button({ id: `login-${login.n}-copy`, label: this.copied === login.n ? "Copied" : "Copy link", holds: ["Copy link", "Copied"], glyph: "copy", onClick: (_event, cx) => this.copy(login.n, step.url ?? "", cx) }, cx))
            .child(cancel),
        );
    if (step.kind === "code")
      return box
        .child(line("Enter this code on the page that opened:", colors.fg))
        .child(div().text_size(type.title).font_semibold().font_family(mono).text_color(colors.fg).child(step.code ?? ""))
        .child(
          h_flex()
            .gap(space.sm)
            .child(button({ id: `login-${login.n}-open`, label: "Open the page", glyph: "external-link", onClick: (_event, cx) => cx.open_url(step.url ?? "") }, cx))
            .child(cancel),
        );
    return waiting(step.message ?? "Working…");
  }

  /** No account or key: the model being available is not consent to choose it. @param {Provider} provider @param {Context} cx */
  localRow(provider, cx) {
    const use = () => settings.set({ model: LOCAL_MODEL }).catch((error) => emit("action-error", { text: `Model not changed: ${error.message}` }));
    const control = this.usingLocal
      ? h_flex().gap(6).items_center().text_color(tone(cx).ok).child(icon("check", 14)).child("Selected")
      : button({ id: "choose-local", label: "Use offline", onClick: use }, cx);
    return setting({
      leading: providerMark(provider, null, cx),
      title: provider.name,
      words: "Apple’s small model answers text questions for free, without a key. It can’t build spaces.",
      control,
    }, cx);
  }

  /** The buttons that connect a provider, the way it allows. All are plain: the choices are equal. @param {Provider} provider @param {Context} cx */
  ways(provider, cx) {
    const busy = this.login !== null && this.login.error === null && !this.login.done;
    return h_flex()
      .gap(space.sm)
      .when(provider.canAddKey, (el) =>
        el.child(button({ id: `key-${provider.id}`, label: "Add a key", disabled: busy, onClick: () => providers.signIn(provider.id, "api_key") }, cx)),
      )
      .when(provider.canSignIn, (el) =>
        el.child(
          button({ id: `sign-in-${provider.id}`, label: "Sign in", disabled: busy, onClick: () => providers.signIn(provider.id, "oauth") }, cx),
        ),
      );
  }

  /**
   * The providers as tiles: the four most people pay for, large, with their mark and the ways to connect each; then
   * the marks of a few more and a menu of the rest, the one chosen opening its ways under them. A connected one says
   * so. The steps of signing in stand under the tiles.
   * @param {Context} cx
   */
  grid(cx) {
    const colors = tone(cx);
    const shadows = depth(cx);
    const tile = (/** @type {typeof FEATURED[number]} */ one) => {
      const provider = this.list.find((other) => other.id === one.id);
      if (provider === undefined) return null;
      const actions = provider.connected
        ? h_flex().h(30).gap(6).items_center().text_size(type.ui).text_color(colors.ok).child(icon("check", 14)).child("Connected")
        : this.ways(provider, cx);
      const words = one.words;
      return v_flex()
        .flex_1()
        .min_w(240)
        .gap(space.sm)
        .p(space.lg)
        .rounded(radius.box)
        .bg(colors.panel)
        .shadow(shadows.card)
        .when(provider.connected, (el) => el.shadow([{ spread: 1, color: colors.ok }, ...shadows.card]))
        .child(div().size(28).text_color(colors.fg).child(logo(one.logo, 28)))
        .child(div().pt(space.xs).text_size(15).font_medium().text_color(colors.fg).child(one.title))
        .child(div().min_h(36).text_size(type.small).line_height(1.4).text_color(colors.muted).child(words))
        .child(h_flex().pt(space.xs).child(actions));
    };
    const tiles = FEATURED.map(tile).filter((one) => one !== null);
    const rows = [];
    for (let at = 0; at < tiles.length; at += 2) rows.push(h_flex().w_full().gap(space.md).children(tiles.slice(at, at + 2)));
    const local = this.list.find((one) => one.id === LOCAL_PROVIDER);
    if (local) rows.push(v_flex().w_full().rounded(radius.box).bg(colors.panel).shadow(shadows.card).child(this.localRow(local, cx)));
    const known = KNOWN.filter((one) => this.list.some((other) => other.id === one.id));
    const rest = this.list.filter((one) => one.id !== LOCAL_PROVIDER && !FEATURED.some((featured) => featured.id === one.id) && !KNOWN.some((other) => other.id === one.id));
    const chosen = this.list.find((one) => one.id === this.chosen);
    const choose = (/** @type {string} */ id) => {
      this.chosen = id;
      if (this.login !== null && this.login.provider !== id) providers.cancel();
    };
    const mark = (/** @type {typeof KNOWN[number]} */ one) => {
      const connected = this.list.find((other) => other.id === one.id)?.connected === true;
      const picked = this.chosen === one.id;
      return h_flex()
        .id(`connect-tile-${one.id}`)
        .flex_none()
        .h(32)
        .px(space.md)
        .gap(space.sm)
        .items_center()
        .rounded_full()
        .bg(colors.panel)
        .shadow(picked ? [{ spread: 2, color: colors.accent }, ...shadows.card] : shadows.card)
        .text_size(type.ui)
        .text_color(colors.fg)
        .cursor_pointer()
        .hover((style) => style.bg(colors.menu))
        .active(pressed)
        .on_click((_event, cx) => (choose(one.id), cx.notify()))
        .child(logo(one.logo, 16))
        .child(one.title)
        .when(connected, (el) => el.child(icon("check", 13).text_color(colors.ok)));
    };
    const featuredLogin = this.login !== null && FEATURED.some((one) => one.id === this.login?.provider) ? this.steps(this.login.provider, cx) : null;
    return v_flex()
      .w_full()
      .gap(space.md)
      .children(rows)
      .when(featuredLogin !== null, (el) => el.child(featuredLogin ?? div()))
      .child(
        h_flex()
          .w_full()
          .pt(space.sm)
          .flex_wrap()
          .gap(space.sm)
          .items_center()
          .children(known.map(mark))
          .child(
            picker(
              "connect-provider",
              this.other,
              rest.map((one) => ({ id: one.id, label: one.name })),
              rest.some((one) => one.id === this.chosen) ? this.chosen : null,
              (id) => choose(id),
              cx,
              { placeholder: "More", width: 240 },
            ),
          ),
      )
      .when(chosen !== undefined, (el) =>
        el.child(
          v_flex()
            .w_full()
            .rounded(radius.box)
            .bg(colors.panel)
            .shadow(shadows.card)
            .child(
              setting(
                {
                  title: chosen?.name ?? "",
                  words: chosen?.connected
                    ? "Connected."
                    : chosen?.canSignIn
                      ? "Sign in with your account, or use an API key."
                      : "Connect it with an API key.",
                  control: chosen === undefined || chosen.connected ? null : this.ways(chosen, cx),
                  below: chosen === undefined ? null : this.steps(chosen.id, cx),
                },
                cx,
              ),
            ),
        ),
      );
  }

  /** @param {Context} cx */
  render(cx) {
    if (this.onlySteps) return this.steps(this.login?.provider ?? "", cx) ?? div();
    if (this.tiles) return this.grid(cx);
    const local = this.welcome && this.list.find((one) => one.id === LOCAL_PROVIDER);
    const others = this.list.filter((one) => !one.connected && one.id !== LOCAL_PROVIDER);
    const featured = FEATURED.flatMap((one) => {
      const provider = others.find((other) => other.id === one.id);
      return provider === undefined ? [] : [{ ...one, provider }];
    });
    const rest = others.filter((one) => !FEATURED.some((featured) => featured.id === one.id));
    const chosen = rest.find((one) => one.id === this.chosen);
    const rows = [
      ...featured.map(({ title, words, provider }) =>
        setting({ leading: providerMark(provider, null, cx), title, words, control: this.ways(provider, cx), below: this.steps(provider.id, cx) }, cx),
      ),
      ...(local ? [this.localRow(local, cx)] : []),
      setting(
        {
          // A tile like the providers' marks, so the rows line up.
          leading: h_flex().flex_none().size(34).items_center().justify_center().rounded(radius.control).bg(tone(cx).wash).text_color(tone(cx).muted).child(icon("plus", 16)),
          title: featured.length > 0 ? "Another provider" : "Provider",
          words: "With your account where the provider has one, or with an API key.",
          control: picker(
            "connect-provider",
            this.other,
            rest.map((one) => ({ id: one.id, label: one.name })),
            this.chosen,
            (id) => {
              this.chosen = id;
              if (this.login !== null && this.login.provider !== id) providers.cancel();
            },
            cx,
            { placeholder: "Choose one", width: 220 },
          ),
        },
        cx,
      ),
      ...(chosen === undefined
        ? []
        : [
            setting(
              {
                leading: providerMark(chosen, null, cx),
                title: chosen.name,
                words: chosen.canSignIn ? "Sign in with your account, or use an API key." : "Connect it with an API key.",
                control: this.ways(chosen, cx),
                below: this.steps(chosen.id, cx),
              },
              cx,
            ),
          ]),
    ];
    return v_flex()
      .w_full()
      .children(rows.flatMap((one, index) => (index === 0 ? [one] : [rule(cx), one])));
  }
}
