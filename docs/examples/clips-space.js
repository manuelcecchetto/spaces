// clips: a small video workbench on the `media` module, drawn natively (no web page). An example, not shipped:
// copy it to a home's `spaces/clips/main.js` and publish it to try pixels and video (docs/notes/runtime.md).
// clips/items: [{ id, name, path, duration?, inAt?, outAt?, stills: [{ id, at, look: "plain" | "mono" | "warm" | "invert" }] }]
// clips/chosen: "<clip id>" (local, this window only)
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as media from "media";
import { data, files, local } from "../../lib/brain.js";
import { page, iconButton, narrow } from "../../ui.js";
import { action, card, heading, empty, segmented, item, thumb } from "../../parts.js";
import { tone, type, space, radius } from "../../theme.js";

export const name = "Clips";
export const icon = "film";

const SPEEDS = [0.5, 1, 1.5, 2];
const LOOKS = [
  { id: "plain", label: "Plain" },
  { id: "mono", label: "Mono" },
  { id: "warm", label: "Warm" },
  { id: "invert", label: "Invert" },
];

/** "1:05.2" for 65.2 seconds. */
const clock = (seconds) => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "–:––";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
};

/** Changes a frame's RGBA bytes in place to one of the looks. */
const apply = (bytes, look) => {
  for (let i = 0; i < bytes.length; i += 4) {
    const r = bytes[i], g = bytes[i + 1], b = bytes[i + 2];
    if (look === "mono") {
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      bytes[i] = bytes[i + 1] = bytes[i + 2] = y;
    } else if (look === "warm") {
      bytes[i] = Math.min(255, r * 1.12 + 12);
      bytes[i + 2] = b * 0.82;
    } else if (look === "invert") {
      bytes[i] = 255 - r; bytes[i + 1] = 255 - g; bytes[i + 2] = 255 - b;
    }
  }
};

export default class Clips extends View {
  init(_props, cx) {
    this.items = null;
    this.restoring = null;
    this.chosen = null;
    this.video = null; // { id, src, clip }
    this.state = null;
    this.stills = new Map(); // still id -> { pixels, raw: Uint8Array, look }
    this.scrubbing = false;
    data.follow(cx, "clips/items", (value, cx) => {
      this.items = value ?? [];
      this.openChosen(cx);
    });
    local.follow(cx, "clips/chosen", (value, cx) => {
      this.chosen = value ?? null;
      this.openChosen(cx);
    });
    // What the player says, four times a second while it plays: the time, the scrubber.
    this.ticker = cx.timer.every(100, (cx) => {
      if (!this.video) return;
      this.restoreStep();
      try {
        this.state = media.state(this.video.id);
      } catch {
        this.state = null;
      }
      const clip = this.clip();
      // Loop between the in and out marks.
      if (clip && this.state?.state === "playing" && clip.outAt != null && this.state.position >= clip.outAt) {
        media.seek(this.video.id, clip.inAt ?? 0);
      }
      if (clip && this.state?.duration && clip.duration !== this.state.duration) this.save({ ...clip, duration: this.state.duration });
      cx.notify();
    });
  }

  clip() {
    return this.items?.find((one) => one.id === (this.chosen ?? this.items[0]?.id)) ?? null;
  }

  /** Opens the chosen clip's file, closing the one before. */
  openChosen(cx) {
    const clip = this.clip();
    if (!clip || this.video?.clip === clip.id) return;
    if (this.video) media.close(this.video.id);
    for (const still of this.stills.values()) media.close(still.pixels.id);
    this.stills.clear();
    try {
      const opened = media.open(clip.path, { autoplay: false, maxWidth: 1600 });
      this.video = { ...opened, clip: clip.id };
      if (clip.inAt) media.seek(opened.id, clip.inAt);
      this.restoreStills(clip);
      this.state = media.state(opened.id);
      this.error = null;
    } catch (error) {
      this.video = null;
      this.error = String(error?.message ?? error);
    }
    cx.notify();
  }

  async save(clip) {
    const items = (await data.get("clips/items")) ?? [];
    await data.set("clips/items", items.map((one) => (one.id === clip.id ? clip : one)));
  }

  async add() {
    const picked = await files.pick({ multiple: true, prompt: "Add clips" });
    if (picked.length === 0) return;
    const items = (await data.get("clips/items")) ?? [];
    const added = picked.map((file) => ({ id: crypto.randomUUID(), name: file.name, path: file.path, stills: [] }));
    await data.set("clips/items", [...items, ...added]);
    await local.set("clips/chosen", added[0].id);
  }

  async remove(clip) {
    const items = (await data.get("clips/items")) ?? [];
    await data.set("clips/items", items.filter((one) => one.id !== clip.id));
    if (this.chosen === clip.id) await local.set("clips/chosen", null);
  }

  toggle() {
    if (!this.video || !this.state) return;
    if (this.state.state === "playing" || this.state.state === "buffering") media.pause(this.video.id);
    else media.play(this.video.id);
  }

  /** One frame forward or back: paused, a frame's length away. */
  step(direction) {
    if (!this.video || !this.state) return;
    media.pause(this.video.id);
    const fps = 30;
    media.seek(this.video.id, Math.max(0, this.state.position + direction / fps));
  }

  mark(which) {
    const clip = this.clip();
    if (!clip || !this.state) return;
    const at = Math.round(this.state.position * 100) / 100;
    void this.save(which === "in" ? { ...clip, inAt: at, outAt: clip.outAt != null && clip.outAt <= at ? null : clip.outAt } : { ...clip, outAt: at > (clip.inAt ?? 0) ? at : null });
  }

  /** Keeps the frame shown now as a still of the clip. */
  grab() {
    const clip = this.clip();
    if (!clip || !this.video) return;
    const frame = media.frame(this.video.id);
    if (!frame) return;
    const still = { id: crypto.randomUUID(), at: Math.round(frame.time * 100) / 100, look: "plain" };
    this.keepStill(still, frame);
    void this.save({ ...clip, stills: [...(clip.stills ?? []), still] });
  }

  /** Finds each kept still's frame again with a second player, paused, one still at a time (see `restoreStep`). */
  restoreStills(clip) {
    if (this.restoring) media.close(this.restoring.finder.id);
    const pending = (clip.stills ?? []).filter((still) => !this.stills.has(still.id));
    this.restoring = pending.length === 0 ? null : { clip: clip.id, finder: media.open(clip.path, { autoplay: false, muted: true }), pending, index: 0, asked: false, waited: 0 };
  }

  /** One step of the restore, on each tick: seek to the next still, then take its frame once it is there. */
  restoreStep() {
    const job = this.restoring;
    if (!job) return;
    const still = job.pending[job.index];
    const state = still && this.video?.clip === job.clip ? media.state(job.finder.id) : null;
    if (!state || state.state === "error") {
      media.close(job.finder.id);
      this.restoring = null;
      return;
    }
    if (state.state !== "paused") return;
    if (!job.asked) {
      media.seek(job.finder.id, still.at);
      job.asked = true;
      job.waited = 0;
      return;
    }
    const frame = media.frame(job.finder.id);
    job.waited += 1;
    // The frame at the still's time, once it is decoded (a seek lands within half a frame).
    if (frame && (Math.abs(frame.time - still.at) < 0.05 || job.waited > 40)) {
      this.keepStill(still, frame);
      if (still.look !== "plain") this.restyleKept(still.id, still.look);
      job.index += 1;
      job.asked = false;
    }
  }

  keepStill(still, frame) {
    const pixels = media.pixels(frame.width, frame.height);
    media.write(pixels.id, frame.bytes);
    this.stills.set(still.id, { pixels, raw: frame.bytes, look: "plain" });
  }

  restyleKept(id, look) {
    const kept = this.stills.get(id);
    if (!kept) return;
    const bytes = kept.raw.slice();
    apply(bytes, look);
    media.write(kept.pixels.id, bytes);
    kept.look = look;
  }

  restyle(clip, still, look) {
    this.restyleKept(still.id, look);
    void this.save({ ...clip, stills: clip.stills.map((one) => (one.id === still.id ? { ...one, look } : one)) });
  }

  /** The scrubber: the clip's length, what has played, the in and out marks; a press or a drag goes there. */
  scrubber(cx) {
    const colors = tone(cx);
    const clip = this.clip();
    const duration = this.state?.duration ?? 0;
    const share = (at) => (duration > 0 ? Math.min(1, Math.max(0, at / duration)) : 0);
    const seekAt = (event) => {
      const x = event.local_position?.x;
      const width = event.bounds?.width;
      if (!this.video || x === undefined || !width || duration <= 0) return;
      media.seek(this.video.id, Math.max(0, Math.min(duration, (x / width) * duration)));
    };
    const inAt = clip?.inAt;
    const outAt = clip?.outAt;
    return div()
      .id("scrubber")
      .relative()
      .w_full()
      .h(28)
      .cursor_pointer()
      .on_mouse_down("left", (event, cx) => {
        this.scrubbing = true;
        seekAt(event);
        cx.notify();
      })
      .on_mouse_move((event) => this.scrubbing && seekAt(event))
      .on_mouse_up("left", (_event, cx) => {
        this.scrubbing = false;
        cx.notify();
      })
      .child(div().absolute().left_0().right_0().top(12).h(4).rounded_full().bg(colors.wash))
      .when(inAt != null || outAt != null, (el) =>
        el.child(
          div()
            .absolute()
            .top(10)
            .h(8)
            .rounded(radius.small)
            .bg(colors.accentSoft)
            .left(`${share(inAt ?? 0) * 100}%`)
            .w(`${(share(outAt ?? duration) - share(inAt ?? 0)) * 100}%`),
        ),
      )
      .child(div().absolute().left_0().top(12).h(4).rounded_full().bg(colors.accent).w(`${share(this.state?.position ?? 0) * 100}%`))
      // The knob: a track as wide as the bar less the knob, so its left edge at the share keeps it inside.
      .child(
        div()
          .absolute()
          .left_0()
          .right(16)
          .top(6)
          .h(16)
          .child(div().absolute().top_0().size(16).rounded_full().bg(colors.fg).left(`${share(this.state?.position ?? 0) * 100}%`)),
      );
  }

  player(cx) {
    const colors = tone(cx);
    const clip = this.clip();
    const s = this.state;
    const playing = s?.state === "playing" || s?.state === "buffering";
    const speed = s?.speed ?? 1;
    const wide = !narrow();
    return card(cx, "player")
      .child(
        div()
          .w_full()
          .h(wide ? 420 : 210)
          .rounded(radius.box)
          .bg(colors.sunken)
          .overflow_hidden()
          .when(Boolean(this.video), (el) => el.child(image(this.video.src).size_full().object_fit("contain")))
          .when(s?.state === "error" || Boolean(this.error), (el) =>
            el.flex().items_center().justify_center().child(div().text_color(colors.muted).text_size(type.ui).child(s?.error ?? this.error ?? "")),
          ),
      )
      .child(this.scrubber(cx))
      .child(
        h_flex()
          .w_full()
          .flex_wrap()
          .gap(space.sm)
          .items_center()
          .child(iconButton("back", "chevron-left", () => this.step(-1), cx))
          .child(iconButton("play", playing ? "pause" : "play", () => this.toggle(), cx, { box: 36, mark: 18 }))
          .child(iconButton("forward", "chevron-right", () => this.step(1), cx))
          .child(
            div()
              .text_size(type.ui)
              .font_features("tnum")
              .text_color(colors.muted)
              .child(`${clock(s?.position)} / ${clock(s?.duration)}`),
          )
          .child(div().flex_1())
          .child(action({ id: "mark-in", label: clip?.inAt != null ? `In ${clock(clip.inAt)}` : "Mark in", glyph: "arrow-right-to-line", onClick: () => this.mark("in") }, cx))
          .child(action({ id: "mark-out", label: clip?.outAt != null ? `Out ${clock(clip.outAt)}` : "Mark out", glyph: "arrow-left-to-line", onClick: () => this.mark("out") }, cx))
          .child(action({ id: "grab", label: "Grab still", glyph: "camera", kind: "ink", onClick: () => this.grab() }, cx)),
      )
      .child(
        h_flex()
          .w_full()
          .flex_wrap()
          .gap(space.md)
          .items_center()
          .child(
            segmented(
              "speed",
              SPEEDS.map((one) => ({ id: String(one), label: `${one}×` })),
              String(SPEEDS.includes(speed) ? speed : 1),
              (id) => this.video && media.speed(this.video.id, Number(id)),
              cx,
            ),
          )
          .child(div().flex_1())
          .child(
            div()
              .text_size(type.small)
              .text_color(colors.faint)
              .child(s ? `${s.width}×${s.height} · ${s.decoder ?? "opening…"}${s.dropped ? ` · ${s.dropped} late` : ""}` : ""),
          ),
      );
  }

  stillsCard(cx) {
    const colors = tone(cx);
    const clip = this.clip();
    const stills = clip?.stills ?? [];
    const shown = stills.filter((still) => this.stills.has(still.id));
    return card(cx, "stills")
      .child(heading("Stills", cx, { glyph: "images" }))
      .when(shown.length === 0, (el) =>
        el.child(div().text_size(type.ui).text_color(colors.muted).child("Grab a still from the player to keep a frame and try a look on it.")),
      )
      .children(
        shown.map((still) => {
          const kept = this.stills.get(still.id);
          return v_flex()
            .w_full()
            .gap(space.sm)
            .child(image(kept.pixels.src).w_full().h(150).rounded(radius.box).object_fit("cover"))
            .child(
              h_flex()
                .w_full()
                .flex_wrap()
                .gap(space.sm)
                .items_center()
                .child(div().text_size(type.small).text_color(colors.muted).font_features("tnum").child(`at ${clock(still.at)}`))
                .child(div().flex_1())
                .child(segmented(`look-${still.id}`, LOOKS, kept.look, (look) => this.restyle(clip, still, look), cx)),
            );
        }),
      );
  }

  list(cx) {
    const colors = tone(cx);
    const chosen = this.clip();
    return card(cx, "list")
      .child(heading("Clips", cx, { glyph: "film" }))
      .children(
        (this.items ?? []).map((clip) =>
          div()
            .id(`clip-${clip.id}`)
            .w_full()
            .rounded(radius.control)
            .when(clip.id === chosen?.id, (el) => el.bg(colors.raised))
            .cursor_pointer()
            .on_click(() => void local.set("clips/chosen", clip.id))
            .child(
              item(
                {
                  id: `clip-row-${clip.id}`,
                  title: clip.name,
                  meta: [clip.duration ? clock(clip.duration) : null, (clip.stills?.length ?? 0) > 0 ? `${clip.stills.length} still${clip.stills.length === 1 ? "" : "s"}` : null]
                    .filter(Boolean)
                    .join(" · ") || undefined,
                  leading: thumb({ glyph: "film" }, cx),
                },
                cx,
              ),
            ),
        ),
      )
      .child(action({ id: "add", label: "Add clips…", glyph: "plus", onClick: () => void this.add() }, cx));
  }

  render(cx) {
    if (this.items !== null && this.items.length === 0) {
      return page("Clips", null, cx).child(
        empty({ glyph: "film", title: "No clips yet", words: "Add a video from this Mac to play it, mark a part and grab stills.", action: action({ id: "add-first", label: "Add clips…", glyph: "plus", kind: "ink", onClick: () => void this.add() }, cx) }, cx),
      );
    }
    const wide = !narrow();
    return page("Clips", this.clip()?.name ?? null, cx, { wide: true }).child(
      h_flex()
        .w_full()
        .gap(space.lg)
        .items_start()
        .when(!wide, (el) => el.flex_col())
        .child(v_flex().when(wide, (el) => el.flex_1()).when(!wide, (el) => el.w_full()).min_w_0().gap(space.lg).child(this.player(cx)))
        .child(v_flex().w(wide ? 320 : "100%").flex_none().gap(space.lg).child(this.list(cx)).child(this.stillsCard(cx))),
    );
  }
}
