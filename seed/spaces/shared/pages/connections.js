// Optional administration. Neither an open space nor the local registry imports this page.
import { View } from "gpui-kit";
import { follow } from "../../../lib/brain.js";
import { go } from "../../../lib/bus.js";
import { page, settingsGroup, setting, button } from "../../../ui.js";
export default class Connections extends View {
  init(_, cx) {
    this.links = [];
    follow(cx, "connections", (links) => (this.links = links ?? []));
  }
  render(cx) {
    const row = (id, title, words, label) =>
      setting(
        {
          title,
          words,
          control: button({ id: `connection-${id}`, label, onClick: () => go({ page: "workspace", id, title }) }, cx),
        },
        cx,
      );
    return page("Connections", null, cx).child(
      settingsGroup(
        null,
        [
          ...this.links.map((l) => row(l.id, l.name, l.paused ? "Disconnected" : l.error || l.address?.host, "Manage")),
          row("new", "Connect", null, "Set up"),
        ],
        cx,
      ),
    );
  }
}
