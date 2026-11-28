// The accounts models come from, on Settings › Models (`model.js`): the ones connected, more accounts of Claude and
// ChatGPT, and connecting another.
//
// The sign-ins are pi's (its auth.json), which Spaces runs on; Settings never says so, since the person uses Spaces.
// Connecting one is `connect.js`, which home shows too while no model is connected. Claude and ChatGPT can have more
// than one: "Add account" opens the provider's sign-in page (Claude Code's, or ChatGPT's asking who signs in), and
// the account is named after the email signed in with. Each is a provider of its own (`claude-code-2`,
// `openai-codex-2`, …); nobody picks a folder or types a command.

import { View } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import Connect from "../connect.js";
import { follow, providers } from "../lib/brain.js";
import { away, emit } from "../lib/bus.js";
import { depth, radius, space, tone, type } from "../theme.js";
import { button, dialog, dialogActions, dialogButton, iconButton, setting, settingsGroup } from "../ui.js";
import { providerMark } from "../marks.js";

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("../connect.js").Provider} Provider */

/**
 * Says in a toast why a change to an account did not happen (the claude CLI missing, a refused rename), so a dialog
 * that closed does not read as done. @param {Promise<unknown>} work @param {string} what
 */
const tell = (work, what) => void work.catch((error) => emit("action-error", { text: `${what}: ${error?.message ?? error}` }));

export default class Accounts extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Provider[]} */
    this.list = [];
    this.connect = cx.new(Connect, {});
    /** The steps of signing in to one of the accounts, drawn under its line. */
    this.signing = cx.new(Connect, { steps: true });
    /** @type {{ provider: string, adding: string | null, done: boolean, error: string | null } | null} */
    this.login = null;
    /** The account being renamed, and its new name. @type {string | null} */
    this.renaming = null;
    this.newName = InputState.new({ placeholder: "Name" });
    this.newName.on("change", (_event, cx) => cx.notify());
    this.newName.on("submit", (_event, cx) => this.rename(cx));
    follow(cx, "providers", (list) => (this.list = list ?? []));
    follow(cx, "login", (login) => (this.login = login));
  }

  /** Asks before signing out; the main Claude login is Claude Code's on the whole Mac. @param {Provider} provider @param {Context} cx */
  signOut(provider, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    const words = provider.account
      ? "Its models can no longer be chosen, and spaces on it go back to your model until you sign in again."
      : provider.canAddAccount
        ? provider.id === "claude-code"
          ? "Its models can no longer be chosen, and Claude Code is signed out on this Mac too."
          : "Its models can no longer be chosen."
        : "Its models can no longer be chosen.";
    window.open_dialog(() =>
      dialog(look, `Sign out of ${provider.name}?`, words).child(
        dialogActions([
          dialogButton(look, { id: "sign-out-cancel", label: "Cancel", onClick: () => window.close_dialog() }),
          dialogButton(look, {
            id: "sign-out",
            label: "Sign out",
            kind: "danger",
            onClick: () => {
              window.close_dialog();
              tell(providers.signOut(provider.id), `Not signed out of ${provider.name}`);
            },
          }),
        ]),
      ),
    );
  }

  /** @param {Provider} provider @param {Context} cx */
  removeAccount(provider, cx) {
    const look = { colors: tone(cx), shadows: depth(cx) };
    window.open_dialog(() =>
      dialog(look, `Remove ${provider.name}?`, "It is signed out here, and spaces on it go back to your model.").child(
        dialogActions([
          dialogButton(look, { id: "account-remove-cancel", label: "Cancel", onClick: () => window.close_dialog() }),
          dialogButton(look, {
            id: "account-remove",
            label: "Remove",
            kind: "danger",
            onClick: () => {
              window.close_dialog();
              tell(providers.removeAccount(provider.id), `${provider.name} was not removed`);
            },
          }),
        ]),
      ),
    );
  }

  /** @param {Provider} provider @param {Context} cx */
  startRenaming(provider, cx) {
    this.renaming = this.renaming === provider.id ? null : provider.id;
    this.newName.set_value(provider.account?.name ?? provider.name);
    cx.notify();
  }

  /** @param {Context} cx */
  rename(cx) {
    const words = this.newName.value().trim();
    if (this.renaming === null || words === "") return;
    tell(providers.renameAccount(this.renaming, words), "The account was not renamed");
    this.renaming = null;
    cx.notify();
  }

  /** An account is being added (`providers.addAccount`), or its adding ended without signing in: the provider it is for. */
  adding() {
    return this.login !== null && !this.login.done && this.login.adding !== null ? this.login.adding : null;
  }

  /** A sign-in is under way, of any provider. */
  busy() {
    return this.login !== null && !this.login.done && this.login.error === null;
  }

  /** The field that renames an account, under its line. @param {Context} cx */
  renameField(cx) {
    const colors = tone(cx);
    return h_flex()
      .w_full()
      .gap(space.sm)
      .child(
        Input.new(this.newName)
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
      .child(button({ id: "account-rename-save", label: "Save", kind: "main", disabled: this.newName.value().trim() === "", onClick: (_event, cx) => this.rename(cx) }, cx));
  }

  /** The accounts added to Claude and ChatGPT. @param {Context} cx */
  accounts(cx) {
    const models = (/** @type {number} */ count) => (count === 0 ? "no models" : count === 1 ? "1 model" : `${count} models`);
    return this.list
      // The account being added is not listed until it is signed in: its sign-in stands under its provider's line.
      .filter((one) => one.account && !(this.adding() && this.login?.provider === one.id))
      .map((provider) => {
        const shown = this.login?.provider === provider.id && !this.login.done;
        // A sign-in that ended without signing in stays shown, with why, beside a way to try again.
        const signing = shown && this.login?.error === null;
        const failed = shown && this.login?.error !== null;
        return setting(
          {
            leading: providerMark(provider, provider.connected ? "on" : signing ? "signing" : failed ? "failed" : "off", cx),
            title: provider.name,
            words: provider.connected
              ? `${provider.how ?? "Signed in"} · ${models(provider.models)}`
              : signing
                ? "Sign in with the other account in the page that opened."
                : failed
                  ? "Not signed in."
                  : "Signed out.",
            control: h_flex()
              .gap(space.xs)
              .items_center()
              .child(iconButton(`account-rename-${provider.id}`, "pencil", (_event, cx) => this.startRenaming(provider, cx), cx).tooltip("Rename"))
              // Signing out is the computer Spaces runs on's own (the brain refuses it from another device).
              .when(!signing && !(provider.connected && away()), (el) =>
                el.child(
                  provider.connected
                    ? button({ id: `account-sign-out-${provider.id}`, label: "Sign out", onClick: (_event, cx) => this.signOut(provider, cx) }, cx)
                    : button({ id: `account-sign-in-${provider.id}`, label: "Sign in", disabled: this.busy(), onClick: () => providers.signIn(provider.id, "oauth") }, cx),
                ),
              )
              .child(iconButton(`account-remove-${provider.id}`, "x", (_event, cx) => this.removeAccount(provider, cx), cx).tooltip("Remove")),
            below: shown ? this.signing : this.renaming === provider.id ? this.renameField(cx) : null,
          },
          cx,
        );
      });
  }

  /** @param {Context} cx */
  render(cx) {
    const connected = this.list.filter((one) => one.connected && !one.account);
    const accounts = this.accounts(cx);
    const models = (/** @type {number} */ count) => (count === 0 ? "no models" : count === 1 ? "1 model" : `${count} models`);
    return v_flex()
      .w_full()
      .gap(space.lg)
      .when(connected.length > 0, (el) => el.child(
        settingsGroup(
          "Accounts",
          connected.map((provider) =>
            setting(
              {
                leading: providerMark(provider, this.adding() === provider.id && this.login?.error === null ? "signing" : "on", cx),
                title: provider.name,
                words: `${provider.how ?? "Connected"} · ${models(provider.models)}`,
                control: h_flex()
                  .gap(space.sm)
                  .when(provider.canAddAccount === true, (el) =>
                    el.child(
                      button(
                        {
                          // One per provider: two buttons with one id take each other's clicks.
                          id: `account-add-${provider.id}`,
                          label: "Add account",
                          disabled: this.busy(),
                          // The account appears below at once, with the steps of signing in to it.
                          onClick: () => tell(providers.addAccount(provider.id), `No account was added to ${provider.name}`),
                        },
                        cx,
                      ),
                    ),
                  )
                  .when(provider.canSignOut && !away(), (el) =>
                    el.child(button({ id: `sign-out-${provider.id}`, label: "Sign out", onClick: (_event, cx) => this.signOut(provider, cx) }, cx)),
                  ),
                // Adding an account to it: the steps of signing in, right under it.
                below: this.adding() === provider.id ? this.signing : null,
              },
              cx,
            ),
          ),
          cx,
        ),
      ))
      // Most people have one; the group is there once they added another.
      .when(accounts.length > 0, (el) => el.child(settingsGroup("More accounts", accounts, cx)))
      .child(settingsGroup(connected.length > 0 ? "Connect another" : "Connect one", [this.connect], cx));
  }
}
