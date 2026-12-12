// One possible local navigator. Content doesn't depend on this list, the settings pages or a particular order.
import { View, div } from "gpui-kit";
import { ready } from "host";
import { on, go } from "./lib/bus.js";
import { follow, connections } from "./lib/brain.js";
import { installTheme, tone } from "./theme.js";
import { setSheet, setWayBack, button, page, settingsGroup, setting } from "./ui.js";
import { ConnectedSpace } from "./lib/connected.js";
export default class ClientWindow extends View {
  init(_, cx) {
    installTheme();
    this.entries = [];
    this.trail = [];
    this.edit = false;
    // These local management pages are optional. A bare client still opens its own entries.
    cx.spawn(async cx => {
      try {
        const path = "./spaces/shared/pages/";
        const list = await import(path + "connections.js");
        const detail = await import(path + "workspace.js");
        this.management = { connections: list.default, workspace: detail.default };
        cx.notify();
      } catch { /* No editor installed. */ }
    });
    follow(cx, "connections", (links) => {
      this.entries = (links ?? [])
        .flatMap((l) => (l.pins ?? []).map((p) => ({ ...p, anchor: l.anchor, room: l.id, id: l.anchor + "-" + p.space })))
        .sort((a, b) => a.order - b.order);
      if (this.trail.at(-1)?.content && !this.entries.some((p) => p.id === this.trail.at(-1).id)) this.trail.pop();
    });
    on(cx, "go", (to, cx) => {
      const entry = this.entries.find((e) => e.id === to?.space);
      if (entry) {
        this.trail.push({ content: true, id: entry.id, title: entry.name, view: cx.new(ConnectedSpace, entry) });
        return;
      }
      if (!this.management || (to?.page !== "workspace" && to?.page !== "connections")) return;
      if (this.trail.at(-1)?.id === "new") this.trail.pop();
      this.trail.push({
        id: to.id ?? "connections",
        title: to.title,
        view: cx.new(this.management[to.page], { id: to.id, thin: true }),
      });
    });
    on(cx, "back", () => this.trail.pop());
    ready("window");
  }
  render(cx) {
    setSheet(window.viewport_size().width);
    const step = this.trail.at(-1);
    setWayBack(step ? (this.trail.at(-2)?.title ?? "Spaces") : null);
    const act = (id, label, onClick) => button({ id, label, onClick }, cx);
    const body = step?.view ?? page("Spaces", null, cx);
    if (!step) {
      if (this.entries.length)
        body
          .child(
            settingsGroup(
              null,
              this.entries.map((p, i) =>
                setting(
                  {
                    title: p.name,
                    control: !this.edit
                      ? act(p.id, "Open", () => go({ space: p.id }))
                      : div()
                          .flex()
                          .children(
                            [
                              i > 0 &&
                                act(
                                  "up-" + p.id,
                                  "Move up",
                                  () => void connections({ op: "up", room: p.room, space: p.space, anchor: p.anchor }),
                                ),
                              act(
                                "remove-" + p.id,
                                "Remove",
                                () => void connections({ op: "unplace", room: p.room, space: p.space, anchor: p.anchor }),
                              ),
                            ].filter(Boolean),
                          ),
                  },
                  cx,
                ),
              ),
              cx,
            ),
          )
          .child(
            act("edit", this.edit ? "Done" : "Arrange", (_, cx) => {
              this.edit = !this.edit;
              cx.notify();
            }),
          );
      if (this.management) body.child(act("connections", "Connections", () => go({ page: "connections", title: "Connections" })));
    }
    return div()
      .id("client-" + (step?.id ?? "home"))
      .size_full()
      .bg(tone(cx).panel)
      .overflow_y_scrollbar()
      .child(body);
  }
}
