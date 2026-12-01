// editor: a video editor drawn natively on the `media` module. Clips play one after the other with transitions
// between them, overlays (titles, pictures, boxes) sit over them with entrances, exits and keyframes, the preview is
// the very frame the export writes (media.compose), and export is an MP4 with sound in Downloads. Everything is
// data, so the agent edits a cut the same way the person does: read editor/project, write it back with data_set.
//
// editor/media: [{ id, path, name, duration, width, height, hasAudio }]          the files added, the bin
// editor/sound: { [media id]: { rate: 10, peaks: [0..1, …] } }                  how loud each file is, 10 parts a second
// editor/project: {
//   name, width, height, fps,                                                    the frame (even sides) and its rate
//   clips: [{ id, media, in, out, volume?,                                       in order; in/out are seconds of the file
//             transition?: { kind: "fade" | "wipe" | "slide" | "zoom", duration } }],   how it comes in over the clip before
//   overlays: [{ id, kind: "title" | "image" | "box", start, end,                 seconds on the timeline
//                x, y, width, height,                                            in the frame's pixels
//                text?, size?, color?, background?, align?: "left" | "center",   a title
//                image?: "<full path>", fill?: "#rrggbb[aa]", radius?,           a picture, a box
//                enter?: "fade" | "rise" | "slide" | "pop" | "none", exit?: same, ease?: seconds (0.4)
//                keyframes?: [{ at: <seconds from its start>, x?, y?, opacity?, rotate?, scale? }] }]   moves between them
// }
// editor/exports: [{ id, path, name, seconds, at }]                               what was exported, newest first
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import * as media from "media";
import { homedir } from "os";
import { agent, data, files } from "../../lib/brain.js";
import { openFile } from "../../lib/bus.js";
import { page, iconButton, narrow } from "../../ui.js";
import { action, card, heading, empty, item, thumb, segmented } from "../../parts.js";
import { tone, type, space, radius } from "../../theme.js";

export const name = "Editor";
export const icon = "clapperboard";

const RATE = 10;
const THUMBS = 12;
const PREVIEW = 640; // the preview is composed this wide: a quarter of the pixels of 1280

const tc = (s) => {
  const at = Math.max(0, s ?? 0);
  const minutes = Math.floor(at / 60);
  return `${minutes}:${(at - minutes * 60).toFixed(1).padStart(4, "0")}`;
};
const uid = () => Math.random().toString(36).slice(2, 10);
const length = (clip) => Math.max(0, clip.out - clip.in);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (p) => p * p * (3 - 2 * p);
const escape = (text) => String(text ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Where each clip sits: a clip with a transition starts that long before the one before ends. */
export const layout = (clips) => {
  let end = 0;
  const placed = clips.map((clip, index) => {
    const overlap = index === 0 ? 0 : Math.min(clip.transition?.duration ?? 0, length(clip), length(clips[index - 1]));
    const start = Math.max(0, end - overlap);
    end = start + length(clip);
    return { clip, start, end, overlap };
  });
  return { placed, total: end };
};

/** An overlay's place and look at a time of its own (seconds from its start): keyframes, then its way in and out. */
const pose = (o, u) => {
  let p = { x: o.x ?? 0, y: o.y ?? 0, opacity: 1, rotate: 0, scale: 1 };
  const keys = [...(o.keyframes ?? [])].sort((a, b) => a.at - b.at);
  if (keys.length) {
    const next = keys.findIndex((k) => k.at > u);
    const a = next <= 0 ? keys[next === 0 ? 0 : keys.length - 1] : keys[next - 1];
    const b = next <= 0 ? a : keys[next];
    const t = b === a ? 0 : smooth(clamp((u - a.at) / (b.at - a.at), 0, 1));
    for (const field of ["x", "y", "opacity", "rotate", "scale"]) {
      const from = a[field] ?? p[field];
      const to = b[field] ?? from;
      p[field] = from + (to - from) * t;
    }
  }
  const ease = o.ease ?? 0.4;
  const life = o.end - o.start;
  const way = (kind, k) => {
    if (k >= 1 || kind === "none") return;
    const e = smooth(clamp(k, 0, 1));
    if (kind === "fade") p.opacity *= e;
    if (kind === "rise") { p.opacity *= e; p.y += (1 - e) * 40; }
    if (kind === "slide") { p.opacity *= e; p.x -= (1 - e) * 120; }
    if (kind === "pop") { p.opacity *= e; p.scale *= 0.85 + 0.15 * e; }
  };
  way(o.enter ?? "fade", u / ease);
  way(o.exit ?? "fade", (life - u) / ease);
  return p;
};

const titleSvg = (o, w, h) => {
  const size = o.size ?? Math.round(h * 0.55);
  const anchor = o.align === "left" ? "start" : "middle";
  const x = o.align === "left" ? size * 0.5 : w / 2;
  const back = o.background ? `<rect width="${w}" height="${h}" rx="${o.radius ?? 14}" fill="${o.background}"/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${back}<text x="${x}" y="${h / 2 + size * 0.35}" text-anchor="${anchor}" font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-weight="700" font-size="${size}" fill="${o.color ?? "#ffffff"}">${escape(o.text)}</text></svg>`;
};

/** The layers of the frame at time `t`, in the project's pixels scaled by `s` (the preview is smaller). */
export const layersAt = (project, bin, t, s = 1) => {
  const W = project.width * s;
  const H = project.height * s;
  const file = (id) => bin.find((one) => one.id === id);
  const layers = [];
  for (const one of layout(project.clips ?? []).placed) {
    if (t < one.start || t >= one.end) continue;
    const media = file(one.clip.media);
    if (!media) continue;
    const layer = { video: media.path, time: one.clip.in + (t - one.start), fit: "cover" };
    const into = t - one.start;
    if (one.overlap > 0 && into < one.overlap) {
      const p = smooth(into / one.overlap);
      const kind = one.clip.transition?.kind ?? "fade";
      if (kind === "fade") layer.opacity = p;
      if (kind === "wipe") layer.clip = { x: 0, y: 0, width: W * p, height: H };
      if (kind === "slide") layer.x = W * (1 - p);
      if (kind === "zoom") {
        const k = 0.6 + 0.4 * p;
        Object.assign(layer, { opacity: p, width: W * k, height: H * k, x: (W - W * k) / 2, y: (H - H * k) / 2 });
      }
    }
    layers.push(layer);
  }
  for (const o of project.overlays ?? []) {
    if (t < o.start || t >= o.end) continue;
    const p = pose(o, t - o.start);
    const w = (o.width ?? 400) * p.scale;
    const h = (o.height ?? 100) * p.scale;
    const box = {
      x: (p.x - (w - (o.width ?? 400)) / 2) * s,
      y: (p.y - (h - (o.height ?? 100)) / 2) * s,
      width: w * s,
      height: h * s,
      opacity: clamp(p.opacity, 0, 1),
      rotate: p.rotate,
    };
    if (o.kind === "title") layers.push({ svg: titleSvg(o, Math.round(o.width ?? 400), Math.round(o.height ?? 100)), ...box, fit: "fill" });
    if (o.kind === "image" && o.image) layers.push({ image: o.image, fit: "contain", ...box });
    if (o.kind === "box") {
      // Drawn at the project's size; compose scales it to the box, at the box's resolution.
      layers.push({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(o.width ?? 400)}" height="${Math.round(o.height ?? 100)}"><rect width="100%" height="100%" rx="${o.radius ?? 0}" fill="${o.fill ?? "#000000aa"}"/></svg>`, ...box, fit: "fill" });
    }
  }
  return layers;
};

export default class Editor extends View {
  init(_props, cx) {
    this.bin = null;
    this.sound = {};
    this.project = null;
    this.exports = [];
    this.at = 0;
    this.selected = null; // { kind: "clip" | "overlay", id }
    this.thumbs = new Map();
    this.preview = null; // pixels of the composed frame
    this.drawing = false;
    this.again = false;
    this.playing = null; // { from, started } while playing
    this.exporting = null;
    this.error = null;
    data.follow(cx, "editor/media", (value, cx) => {
      this.bin = value ?? [];
      for (const one of this.bin) this.thumbnails(one, cx);
      this.draw(cx);
    });
    data.follow(cx, "editor/sound", (value) => {
      this.sound = value ?? {};
    });
    data.follow(cx, "editor/project", (value, cx) => {
      this.project = value ?? null;
      this.draw(cx);
    });
    data.follow(cx, "editor/exports", (value) => {
      this.exports = value ?? [];
    });
    // While it plays: the clock moves, and each frame is composed as fast as it can be (one at a time).
    this.ticker = cx.timer.every(30, (cx) => {
      if (!this.playing) return;
      const { total } = layout(this.clips());
      this.at = this.playing.from + (Date.now() - this.playing.started) / 1000;
      if (this.at >= total) {
        this.at = total;
        this.playing = null;
      }
      this.draw(cx);
      cx.notify();
    });
  }

  clips() {
    return this.project?.clips ?? [];
  }

  file(id) {
    return this.bin?.find((one) => one.id === id) ?? null;
  }

  /** Composes the frame at the playhead into the preview; the newest place wins while one is being drawn. */
  draw(cx) {
    if (!this.project?.width || !this.bin) return;
    if (this.drawing) {
      this.again = true;
      return;
    }
    const s = Math.min(1, PREVIEW / this.project.width);
    const w = Math.round(this.project.width * s);
    const h = Math.round(this.project.height * s);
    if (!this.preview || this.preview.width !== w || this.preview.height !== h) {
      if (this.preview) media.close(this.preview.id);
      this.preview = media.pixels(w, h);
    }
    const { total } = layout(this.clips());
    const t = Math.min(this.at, Math.max(0, total - 0.001));
    this.drawing = true;
    cx.spawn(async (cx) => {
      try {
        await media.compose(layersAt(this.project, this.bin, t, s), { into: this.preview.id });
        this.error = null;
      } catch (error) {
        this.error = String(error?.message ?? error);
      }
      this.drawing = false;
      if (this.again) {
        this.again = false;
        this.draw(cx);
      }
      cx.notify();
    });
  }

  thumbnails(file, cx) {
    if (this.thumbs.has(file.id)) return;
    this.thumbs.set(file.id, []);
    cx.spawn(async (cx) => {
      try {
        const frames = await media.thumbnails(file.path, THUMBS, { maxHeight: 56 });
        this.thumbs.set(
          file.id,
          frames.map((frame) => {
            const pixels = media.pixels(frame.width, frame.height);
            media.write(pixels.id, frame.bytes);
            return { at: frame.time, pixels };
          }),
        );
        cx.notify();
      } catch {}
    });
  }

  async add() {
    const picked = await files.pick({ multiple: true, prompt: "Add to the timeline" });
    if (picked.length === 0) return;
    const bin = (await data.get("editor/media")) ?? [];
    const project = (await data.get("editor/project")) ?? { name: "Edit", fps: 30, width: 0, height: 0, clips: [], overlays: [] };
    const sound = (await data.get("editor/sound")) ?? {};
    for (const one of picked) {
      try {
        const probe = await media.probe(one.path);
        if (!probe.hasVideo || !probe.duration) continue;
        const file = { id: uid(), path: one.path, name: one.name, duration: probe.duration, width: probe.width, height: probe.height, hasAudio: probe.hasAudio };
        bin.push(file);
        project.clips.push({ id: uid(), media: file.id, in: 0, out: probe.duration, ...(project.clips.length ? { transition: { kind: "fade", duration: 0.6 } } : {}) });
        if (!project.width) {
          const scale = Math.min(1, 1280 / probe.width);
          project.width = Math.round((probe.width * scale) / 2) * 2;
          project.height = Math.round((probe.height * scale) / 2) * 2;
        }
        if (probe.hasAudio) {
          const { peaks } = await media.peaks(one.path, Math.max(1, Math.min(36_000, Math.round(probe.duration * RATE))));
          sound[file.id] = { rate: RATE, peaks: peaks.map((peak) => Math.round(peak * 100) / 100) };
        }
      } catch (error) {
        this.error = `${one.name}: ${String(error?.message ?? error)}`;
      }
    }
    await data.set("editor/sound", sound);
    await data.set("editor/media", bin);
    await data.set("editor/project", project);
  }

  async edit(change) {
    const project = (await data.get("editor/project")) ?? this.project;
    if (project) await data.set("editor/project", change({ overlays: [], ...project }));
  }

  seek(at, cx) {
    const { total } = layout(this.clips());
    this.at = clamp(at, 0, total);
    if (this.playing) this.playing = { from: this.at, started: Date.now() };
    this.draw(cx);
    cx.notify();
  }

  toggle(cx) {
    if (this.playing) {
      this.playing = null;
    } else {
      const { total } = layout(this.clips());
      if (this.at >= total - 0.05) this.at = 0;
      this.playing = { from: this.at, started: Date.now() };
    }
    cx.notify();
  }

  split() {
    const { placed } = layout(this.clips());
    const hit = [...placed].reverse().find((one) => this.at >= one.start && this.at < one.end);
    if (!hit) return;
    const at = hit.clip.in + (this.at - hit.start);
    if (at - hit.clip.in < 0.1 || hit.clip.out - at < 0.1) return;
    const second = { ...hit.clip, id: uid(), in: at, transition: undefined };
    void this.edit((p) => ({ ...p, clips: p.clips.flatMap((one) => (one.id === hit.clip.id ? [{ ...one, out: at }, second] : [one])) }));
  }

  addOverlay(kind) {
    const W = this.project?.width ?? 1280;
    const H = this.project?.height ?? 720;
    const start = this.at;
    const o =
      kind === "title"
        ? { id: uid(), kind, text: "A title", start, end: start + 3, x: W * 0.1, y: H * 0.72, width: W * 0.8, height: H * 0.14, background: "#00000088", enter: "rise", exit: "fade" }
        : { id: uid(), kind: "box", start, end: start + 3, x: W * 0.05, y: H * 0.05, width: W * 0.3, height: H * 0.12, fill: "#ffffff22", radius: 12, enter: "fade", exit: "fade" };
    this.selected = { kind: "overlay", id: o.id };
    void this.edit((p) => ({ ...p, overlays: [...(p.overlays ?? []), o] }));
  }

  async addPicture() {
    const [file] = await files.pick({ multiple: false, prompt: "Add a picture" });
    if (!file) return;
    const H = this.project?.height ?? 720;
    const o = { id: uid(), kind: "image", image: file.path, start: this.at, end: this.at + 3, x: 40, y: 40, width: H * 0.3, height: H * 0.3, enter: "pop", exit: "fade" };
    this.selected = { kind: "overlay", id: o.id };
    void this.edit((p) => ({ ...p, overlays: [...(p.overlays ?? []), o] }));
  }

  setClip(id, change) {
    void this.edit((p) => ({ ...p, clips: p.clips.map((one) => (one.id === id ? change(one) : one)) }));
  }

  setOverlay(id, change) {
    void this.edit((p) => ({ ...p, overlays: (p.overlays ?? []).map((one) => (one.id === id ? change(one) : one)) }));
  }

  remove() {
    const gone = this.selected;
    this.selected = null;
    if (gone?.kind === "clip") void this.edit((p) => ({ ...p, clips: p.clips.filter((one) => one.id !== gone.id) }));
    if (gone?.kind === "overlay") void this.edit((p) => ({ ...p, overlays: (p.overlays ?? []).filter((one) => one.id !== gone.id) }));
  }

  /** The cut, frame by frame through media.compose, with every clip's sound mixed under it (crossfaded where clips overlap). */
  async export(cx) {
    const project = this.project;
    const { placed, total } = layout(this.clips());
    if (!project || total <= 0 || this.exporting) return;
    const fps = project.fps ?? 30;
    const frames = Math.max(1, Math.round(total * fps));
    const RATE_HZ = 48_000;
    const made = media.encode(`${homedir()}/Downloads/${project.name ?? "Edit"}.mp4`, { width: project.width, height: project.height, fps, audio: { sampleRate: RATE_HZ, channels: 2 } });
    this.exporting = { done: 0, total: frames, id: made.id };
    cx.notify();
    try {
      const mix = new Float32Array(Math.ceil(total * RATE_HZ) * 2);
      for (const one of placed) {
        const file = this.file(one.clip.media);
        if (!file?.hasAudio) continue;
        const got = await media.samples(file.path, one.clip.in, length(one.clip), { sampleRate: RATE_HZ, channels: 2 });
        const samples = new Float32Array(got.bytes.buffer, got.bytes.byteOffset, got.bytes.byteLength / 4);
        const volume = one.clip.volume ?? 1;
        const at = Math.round(one.start * RATE_HZ) * 2;
        const fadeIn = one.overlap * RATE_HZ;
        const next = placed[placed.indexOf(one) + 1];
        const fadeOut = (next?.overlap ?? 0) * RATE_HZ;
        const n = samples.length / 2;
        for (let i = 0; i < n && at / 2 + i < mix.length / 2; i += 1) {
          let g = volume;
          if (i < fadeIn) g *= i / fadeIn;
          if (n - i < fadeOut) g *= (n - i) / fadeOut;
          mix[at + i * 2] += samples[i * 2] * g;
          mix[at + i * 2 + 1] += samples[i * 2 + 1] * g;
        }
      }
      for (let s = 0; s < mix.length; s += RATE_HZ * 2) media.addSound(made.id, mix.subarray(s, Math.min(mix.length, s + RATE_HZ * 2)), s / 2 / RATE_HZ);
      for (let index = 0; index < frames; index += 1) {
        if (!this.exporting) throw new Error("Cancelled");
        const t = index / fps;
        await media.compose(layersAt(project, this.bin, Math.min(t, total - 0.001)), { export: { id: made.id, at: t } });
        this.exporting.done = index + 1;
        if (index % 10 === 0) cx.notify();
      }
      const done = await media.finish(made.id);
      const exports = (await data.get("editor/exports")) ?? [];
      await data.set("editor/exports", [{ id: uid(), path: done.path, name: done.path.split("/").pop(), seconds: total, at: Date.now() }, ...exports].slice(0, 20));
      this.error = null;
    } catch (error) {
      try {
        media.cancel(made.id);
      } catch {}
      if (this.exporting) this.error = `Export stopped: ${String(error?.message ?? error)}`;
    }
    this.exporting = null;
    cx.notify();
  }

  ask(shown, words) {
    agent.here(
      "editor",
      `${words}\n\nThe cut is editor/project; its shape is the comment at the top of spaces/editor/main.js (clips with transitions, overlays with enter/exit and keyframes, all in the frame's pixels and timeline seconds). The files are editor/media, how loud each is over time editor/sound. Read them with data_get and write the new project with data_set, keeping ids of what you keep. Say in two lines what you changed.`,
      { shown },
    );
  }

  // ---- drawing ----

  previewCard(cx) {
    const colors = tone(cx);
    const { total } = layout(this.clips());
    const wide = !narrow();
    const ratio = this.project?.width ? this.project.height / this.project.width : 9 / 16;
    return card(cx, "preview")
      .child(
        div()
          .w_full()
          .h(wide ? 400 : 200)
          .rounded(radius.box)
          .bg(colors.sunken)
          .overflow_hidden()
          .when(Boolean(this.preview), (el) => el.child(image(this.preview.src).size_full().object_fit("contain"))),
      )
      .child(
        h_flex()
          .w_full()
          .flex_wrap()
          .gap(space.sm)
          .items_center()
          .child(iconButton("back", "skip-back", () => this.seek(0, cx), cx))
          .child(iconButton("play", this.playing ? "pause" : "play", () => this.toggle(cx), cx, { box: 36, mark: 18 }))
          .child(iconButton("frame", "chevron-right", () => this.seek(this.at + 1 / (this.project?.fps ?? 30), cx), cx))
          .child(div().text_size(type.ui).font_features("tnum").text_color(colors.muted).child(`${tc(this.at)} / ${tc(total)}`))
          .child(div().flex_1())
          .child(action({ id: "split", label: "Split", glyph: "scissors", disabled: total <= 0, onClick: () => this.split() }, cx))
          .child(
            this.exporting
              ? action({ id: "cancel", label: `Exporting ${Math.round((this.exporting.done / this.exporting.total) * 100)}%…`, glyph: "x", onClick: () => (this.exporting = null) }, cx)
              : action({ id: "export", label: "Export…", glyph: "download", kind: "ink", disabled: total <= 0, onClick: (_e, cx) => cx.spawn((cx) => this.export(cx)) }, cx),
          ),
      )
      .when(Boolean(this.error), (el) => el.child(div().text_size(type.small).text_color(colors.bad).child(this.error)))
      .when(ratio < 0, (el) => el);
  }

  clipBlock(one, total, cx) {
    const colors = tone(cx);
    const { clip } = one;
    const selected = this.selected?.kind === "clip" && this.selected.id === clip.id;
    const thumbs = (this.thumbs.get(clip.media) ?? []).filter((t) => t.at >= clip.in - 0.5 && t.at <= clip.out + 0.5);
    return div()
      .id(`clip-${clip.id}`)
      .absolute()
      .top_0()
      .h(56)
      .left(`${(one.start / total) * 100}%`)
      .w(`${(length(clip) / total) * 100}%`)
      .rounded(radius.small)
      .overflow_hidden()
      .border(selected ? 2 : 1)
      .border_color(selected ? colors.accent : colors.line)
      .bg(colors.raised)
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.selected = selected ? null : { kind: "clip", id: clip.id };
        cx.notify();
      })
      .child(h_flex().size_full().overflow_hidden().children(thumbs.map((t) => image(t.pixels.src).flex_1().min_w(0).h_full().object_fit("cover"))))
      .when(one.overlap > 0, (el) =>
        el.child(div().absolute().top_0().bottom_0().left_0().w(`${(one.overlap / length(clip)) * 100}%`).bg(colors.accentSoft).border_r(1).border_color(colors.accent)),
      );
  }

  overlayBar(o, row, total, cx) {
    const colors = tone(cx);
    const selected = this.selected?.kind === "overlay" && this.selected.id === o.id;
    return div()
      .id(`overlay-${o.id}`)
      .absolute()
      .top(row * 26)
      .h(22)
      .left(`${(clamp(o.start, 0, total) / total) * 100}%`)
      .w(`${(Math.max(0, Math.min(o.end, total) - Math.max(o.start, 0)) / total) * 100}%`)
      .px(6)
      .rounded(radius.small)
      .overflow_hidden()
      .bg(selected ? colors.accent : colors.wash)
      .border(1)
      .border_color(selected ? colors.accent : colors.line)
      .text_size(type.tiny)
      .text_color(selected ? colors.onAccent : colors.fg)
      .cursor_pointer()
      .on_click((_e, cx) => {
        this.selected = selected ? null : { kind: "overlay", id: o.id };
        cx.notify();
      })
      .child(div().truncate().child(o.kind === "title" ? o.text ?? "Title" : o.kind === "image" ? (o.image ?? "").split("/").pop() : "Box"));
  }

  timeline(cx) {
    const colors = tone(cx);
    const { placed, total } = layout(this.clips());
    const overlays = this.project?.overlays ?? [];
    const seekAt = (event, cx) => {
      const x = event.local_position?.x;
      const width = event.bounds?.width;
      if (x === undefined || !width || total <= 0) return;
      this.seek((x / width) * total, cx);
    };
    const marks = narrow() ? 2 : 5;
    const rows = Math.max(1, Math.min(4, overlays.length));
    return card(cx, "timeline")
      .child(heading("Timeline", cx, { glyph: "gallery-horizontal" }))
      .child(
        div()
          .id("ruler")
          .relative()
          .w_full()
          .h(20)
          .cursor_pointer()
          .on_mouse_down("left", (event, cx) => {
            this.scrubbing = true;
            seekAt(event, cx);
          })
          .on_mouse_move((event, cx) => this.scrubbing && seekAt(event, cx))
          .on_mouse_up("left", () => (this.scrubbing = false))
          .child(div().absolute().left_0().right_0().bottom_0().h(1).bg(colors.lineStrong))
          .children(
            Array.from({ length: marks + 1 }, (_, i) =>
              div()
                .absolute()
                .top_0()
                .when(i < marks, (el) => el.left(`${(i / marks) * 100}%`))
                .when(i === marks, (el) => el.right_0())
                .text_size(type.tiny)
                .font_features("tnum")
                .text_color(colors.faint)
                .child(tc((total * i) / marks)),
            ),
          ),
      )
      .child(
        div()
          .relative()
          .w_full()
          .h(56 + 8 + rows * 26)
          .when(total > 0, (el) =>
            el
              .children(placed.map((one) => this.clipBlock(one, total, cx)))
              .child(div().absolute().top(64).left_0().right_0().h(rows * 26).children(overlays.map((o, i) => this.overlayBar(o, i % rows, total, cx))))
              .child(div().absolute().top_0().bottom_0().w(2).bg(colors.accent).left(`${Math.min(100, (this.at / total) * 100)}%`)),
          ),
      )
      .child(this.inspector(cx));
  }

  inspector(cx) {
    const colors = tone(cx);
    const sel = this.selected;
    const clip = sel?.kind === "clip" ? this.clips().find((one) => one.id === sel.id) : null;
    const o = sel?.kind === "overlay" ? (this.project?.overlays ?? []).find((one) => one.id === sel.id) : null;
    const row = () => h_flex().w_full().flex_wrap().gap(space.sm).items_center();
    if (clip) {
      const first = this.clips()[0]?.id === clip.id;
      return v_flex()
        .w_full()
        .gap(space.sm)
        .child(div().text_size(type.small).text_color(colors.muted).child(`${this.file(clip.media)?.name ?? "Clip"} · ${tc(clip.in)}–${tc(clip.out)} of the file`))
        .when(!first, (el) =>
          el.child(
            row()
              .child(div().text_size(type.small).text_color(colors.muted).child("Comes in with"))
              .child(
                segmented(
                  `tr-${clip.id}`,
                  ["cut", "fade", "wipe", "slide", "zoom"].map((k) => ({ id: k, label: k[0].toUpperCase() + k.slice(1) })),
                  clip.transition?.duration ? clip.transition.kind : "cut",
                  (kind) => this.setClip(clip.id, (c) => ({ ...c, transition: kind === "cut" ? undefined : { kind, duration: c.transition?.duration || 0.8 } })),
                  cx,
                ),
              ),
          ),
        )
        .child(row().child(iconButton("delete", "trash", () => this.remove(), cx)));
    }
    if (o) {
      return v_flex()
        .w_full()
        .gap(space.sm)
        .child(div().text_size(type.small).text_color(colors.muted).child(`${o.kind === "title" ? `“${o.text}”` : o.kind} · ${tc(o.start)}–${tc(o.end)}${o.keyframes?.length ? ` · ${o.keyframes.length} keyframes` : ""}`))
        .child(
          row()
            .child(div().text_size(type.small).text_color(colors.muted).child("Comes in"))
            .child(
              segmented(
                `in-${o.id}`,
                ["none", "fade", "rise", "slide", "pop"].map((k) => ({ id: k, label: k[0].toUpperCase() + k.slice(1) })),
                o.enter ?? "fade",
                (enter) => this.setOverlay(o.id, (x) => ({ ...x, enter })),
                cx,
              ),
            ),
        )
        .child(
          row()
            .child(action({ id: "o-here", label: "Start here", glyph: "arrow-right-to-line", onClick: () => this.setOverlay(o.id, (x) => ({ ...x, start: this.at, end: Math.max(this.at + 0.5, x.end) })) }, cx))
            .child(action({ id: "o-end", label: "End here", glyph: "arrow-left-to-line", onClick: () => this.setOverlay(o.id, (x) => ({ ...x, end: Math.max(x.start + 0.3, this.at) })) }, cx))
            .child(iconButton("delete", "trash", () => this.remove(), cx)),
        );
    }
    return row()
      .child(action({ id: "add-title", label: "Title", glyph: "type", onClick: () => this.addOverlay("title") }, cx))
      .child(action({ id: "add-box", label: "Box", glyph: "square", onClick: () => this.addOverlay("box") }, cx))
      .child(action({ id: "add-picture", label: "Picture…", glyph: "image", onClick: () => void this.addPicture() }, cx))
      .child(div().flex_1().min_w(120).text_size(type.small).text_color(colors.faint).child("Press a clip or an overlay to change it"));
  }

  side(cx) {
    const asking = [
      { id: "intro", label: "Add an intro title", glyph: "type", words: "Add an intro: a big centred title for the first 3 seconds that rises in, and a smaller subtitle under it that fades in half a second later." },
      { id: "transitions", label: "Add transitions", glyph: "blend", words: "Give every cut a fitting transition (fade, wipe, slide or zoom) of 0.5 to 1 second." },
      { id: "silence", label: "Cut the silences", glyph: "audio-lines", words: "Cut the silent parts: wherever editor/sound stays under 0.03 for more than 0.6 s, split the clip around it and leave it out, keeping 0.15 s on each side." },
      { id: "teaser", label: "Make a 10 s teaser", glyph: "sparkles", words: "Make the cut a teaser of about 10 seconds: four to six short loud moments with transitions, a title at the start and a lower third that slides in." },
    ];
    return v_flex()
      .w_full()
      .gap(space.lg)
      .child(
        card(cx, "ask")
          .child(heading("Ask the agent", cx, { glyph: "wand-sparkles" }))
          .children(asking.map((one) => action({ id: `ask-${one.id}`, label: one.label, glyph: one.glyph, onClick: () => this.ask(one.label, one.words) }, cx))),
      )
      .child(
        card(cx, "files")
          .child(heading("Files", cx, { glyph: "film" }))
          .children((this.bin ?? []).map((file) => item({ id: `file-${file.id}`, title: file.name, meta: `${tc(file.duration)} · ${file.width}×${file.height}${file.hasAudio ? "" : " · no sound"}`, leading: thumb({ glyph: "film" }, cx) }, cx)))
          .child(action({ id: "add", label: "Add videos…", glyph: "plus", onClick: () => void this.add() }, cx)),
      )
      .when(this.exports.length > 0, (el) =>
        el.child(
          card(cx, "exports")
            .child(heading("Exported", cx, { glyph: "download" }))
            .children(
              this.exports.slice(0, 5).map((one) =>
                div()
                  .id(`export-${one.id}`)
                  .w_full()
                  .cursor_pointer()
                  .on_click(() => openFile(one.path))
                  .child(item({ id: `export-row-${one.id}`, title: one.name, meta: tc(one.seconds), leading: thumb({ glyph: "file-video-camera" }, cx) }, cx)),
              ),
            ),
        ),
      );
  }

  render(cx) {
    if (this.bin !== null && this.bin.length === 0) {
      return page("Editor", null, cx).child(
        empty(
          {
            glyph: "clapperboard",
            title: "Nothing to edit yet",
            words: "Add videos from this Mac: they go on the timeline one after the other, ready to cut, dress with titles and export.",
            action: action({ id: "add-first", label: "Add videos…", glyph: "plus", kind: "ink", onClick: () => void this.add() }, cx),
          },
          cx,
        ),
      );
    }
    const wide = !narrow();
    const { total } = layout(this.clips());
    return page("Editor", this.project ? `${this.project.name} · ${tc(total)} · ${this.project.width}×${this.project.height}` : null, cx, { wide: true }).child(
      h_flex()
        .w_full()
        .gap(space.lg)
        .items_start()
        .when(!wide, (el) => el.flex_col())
        .child(v_flex().when(wide, (el) => el.flex_1()).when(!wide, (el) => el.w_full()).min_w_0().gap(space.lg).child(this.previewCard(cx)).child(this.timeline(cx)))
        .child(div().w(wide ? 300 : "100%").flex_none().child(this.side(cx))),
    );
  }
}
