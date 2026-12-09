## Pages and links

A space can go deeper than one view. What has more to it than a row can say (a day of a trip, a recipe, a room of the inventory, a project, a person) gets a page of its own, and its row or card opens it. A page is a file `spaces/<id>/pages/<page>.js` that default-exports a `View`. It is given `{ id }`, the id of what it shows, and follows the data as the space does; it is one level deeper, so its imports start with `../../../`:

```js
// spaces/trip/pages/day.js
import { View } from "gpui-kit";
import { data } from "../../../lib/brain.js";
import { page } from "../../../ui.js";

export default class Day extends View {
  init(props, cx) {
    this.id = props?.id;
    this.days = [];
    data.follow(cx, "trip/days", (value) => { this.days = value ?? []; });
  }

  render(cx) {
    const day = this.days.find((one) => one.id === this.id);
    return page(day?.title ?? "Day", null, cx); // .child(...) the content
  }
}
```

A link is `go` from `lib/bus.js`, or `opens` on a row or a card's heading from `parts.js`, which does the same and adds the chevron that says so:

```js
import { go } from "../../lib/bus.js";

item({ id: `day-${day.id}`, title: day.title, meta: "4 places", opens: { page: "day", id: day.id, title: day.title } }, cx);
heading("Weather", cx, { opens: { space: "weather" } });       // a card of an overview that stands for another space
go({ page: "day", id: day.id, title: day.title });              // a page of this space
go({ space: "calendar", page: "day", id: "2026-11-14", title: "Saturday" });  // a page of another space
```

- The window keeps the way the person came as a trail. The way back stands above the page's title, drawn by `page()` from ui.js ("‹ Life", also ⌘[), and says where it goes by the step before's `title`, and going back finds each page as it was left, scrolled where it was. So a page draws no back button and no trail of its own. Give every link the `title` of what it opens, the record's own name.
- A link to another space is a step like any other, so Back returns to where it was pressed: an overview space whose cards open the spaces behind them, a "See it in Calendar" button. Use `go` or `opens` for every link a space draws. `emit("open", "<space id>")` starts a new trail instead, as picking the space in the sidebar does.
- A page is for one thing, one or two steps deep. Do not make a page for what fits in a card, and do not split a few views of the same thing into pages: that is a `segmented` choice on the page.
- A page renders before its data arrives and with no `id` at all, which is how `publish` checks it: default every field and draw the empty state.
- What a space and its pages share (a row, a card, a formula) goes in a file of the space that is not a View, such as `spaces/<id>/shared.js`, imported by both. Every file in `pages/` is a page.
- `look({ space, page, id })` draws a page with the record of that id. Look at a page once, with one real record: the other records are drawn by the same code, and `publish` has already drawn it with no id. `show({ space, page, id, title })` takes the person to it, after its space.
- When a message is sent from a page, you are told which page and which id the person is on: "this" and "here" mean that record.
- A `spaces://` link opened from outside (a browser, Shortcuts, Raycast, another app) reaches the window as `link` on the bus, `{ url, from }`. What it does is `route` in `lib/links.js`: as it ships, `spaces://space/<id>` opens that space and every other link is ignored. To make one do more ("spaces://add?item=milk"), add a case there. Any web page can open such a link, so what it carries is untrusted text: check it, never run it, and ask the person before anything that writes.
