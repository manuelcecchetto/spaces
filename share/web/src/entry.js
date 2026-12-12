// What a shared link shows: one space alone on the sheet, in its own look, read-only, and the pages it links to.
// It stands where main.js stands in the app, so it keeps the trail a link makes (`go` and `back` on the bus) and tells
// `page()` the way back. A link out of the space goes nowhere: the share holds only this space.
import { View, div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { call } from "brain";
import { on } from "./lib/bus.js";
// Only what every copy of the app has: a person's agent may have reshaped theme.js and ui.js, so the rest is asked for.
import * as theme from "./theme.js";
import * as ui from "./ui.js";
const { tone, type, wear } = theme;
const paper = (cx) => (theme.paper ? theme.paper(cx) : cx.theme().is_dark ? "#000000" : "#ffffff");
const windowFill = (cx) => (theme.windowFill ? theme.windowFill(cx) : tone(cx).pane);
const setWayBack = (title) => ui.setWayBack?.(title);

export default class Shared extends View {
  init(_props, cx) {
    /** @type {{ page?: string, id?: string, title: string, view: any }[]} */
    this.trail = [];
    this.failure = null;
    this.space = "";
    cx.spawn(async (cx) => {
      let motion;
      try {
        const share = await call("share.what", {});
        this.space = share.space;
        const looks = await Promise.all([...(share.within ?? []), share.space].map((one) => import(`./spaces/${one}/main.js`).then((module) => module.theme, () => undefined)));
        wear(looks);
        // If the visitor is already reading this sheet, don't make its rows vanish and cascade in again.
        // Not every copy of the app has motion.js. Only hold the first draw, not later navigation or edits.
        if (share.previewed) {
          motion = await import("./motion.js").catch(() => null);
          motion?.hold?.(true);
        }
        await this.open({ title: share.name ?? share.space }, cx);
        // A share made of a page opens there, with the space one step back.
        if (typeof share.page === "string") await this.open({ page: share.page, id: share.id ?? undefined, title: share.title ?? share.page }, cx);
      } catch (error) {
        this.failure = `${error}\n${error?.stack ?? ""}`;
      }
      cx.notify();
      cx.timer.after(50, () => {
        void call("share.drawn", { what: "drawn" });
        motion?.hold?.(false);
      });
    });
    on(cx, "go", (to, cx) => {
      if (to === null || typeof to !== "object" || typeof to.page !== "string") return;
      if (typeof to.space === "string" && to.space !== this.space) return;
      void this.open({ page: to.page, id: to.id === undefined || to.id === null ? undefined : String(to.id), title: to.title ?? to.page }, cx).then(() => cx.notify());
    });
    on(cx, "back", (_value, cx) => {
      if (this.trail.length < 2) return;
      this.trail.pop()?.view.release?.();
      this.moved();
      cx.notify();
    });
  }

  /** @param {{ page?: string, id?: string, title: string }} place */
  async open(place, cx) {
    if (place.page !== undefined && !/^[a-z0-9][a-z0-9-]*$/.test(place.page)) return;
    const module = await import(place.page === undefined ? `./spaces/${this.space}/main.js` : `./spaces/${this.space}/pages/${place.page}.js`);
    const view = cx.new(module.default, place.page === undefined || place.id === undefined ? {} : { id: place.id });
    this.trail.push({ ...place, view });
    this.moved();
  }

  /** `page()` draws the way back from the title of the step before. */
  moved() {
    setWayBack(this.trail.length > 1 ? this.trail[this.trail.length - 2].title : null);
  }

  render(cx) {
    const colors = tone(cx);
    const last = this.trail.length - 1;
    return div()
      .size_full()
      .bg(paper(cx))
      .child(
        v_flex()
          .size_full()
          .bg(windowFill(cx))
          .child(
            div()
              .relative()
              .size_full()
              .bg(colors.pane)
              .when(this.trail.length === 0, (el) => el.child(div().p(32).text_size(type.ui).text_color(this.failure ? colors.bad : colors.muted).child(this.failure ?? "")))
              // Every step stays drawn, the ones under the last hidden, so going back finds it scrolled where it was.
              .children(
                this.trail.map((step, index) =>
                  v_flex()
                    .id(`shared-${index}`)
                    .absolute()
                    .top_0()
                    .left_0()
                    .size_full()
                    .overflow_y_scroll()
                    .when(index !== last, (el) => el.invisible())
                    .child(step.view),
                ),
              ),
          ),
      );
  }
}
