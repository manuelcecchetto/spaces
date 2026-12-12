// Minigolf: six holes of mini golf, played turn by turn between this Mac, paired devices and anyone with a Co-edit
// link (share.json starts Share… on it). Each player has a ball of their own colour; on your turn you pull back from
// your ball like a slingshot and let go. The game is one shared value: only the player whose turn it is writes, and
// they write the shot with where it ended, so every window replays the same roll and lands on the same spot.
//
// minigolf/game: { status: "lobby" | "playing" | "done", seats: { "<player id>": <ms sat down> },
//   people: { "<player id>": { name, animal?, colour? } }, players: ["<player id>"] (turn order, from the seats at Start),
//   hole: <index in HOLES>, turn: <index in players>, balls: { "<player id>": { x, y, in: bool } },
//   strokes: { "<player id>": [<strokes per hole>] }, shot?: { n, by, hole, from: [x, y], v: [vx, vy], end: [x, y], sunk, water },
//   holeDone?: bool, startedAt? }
// Course units: a hole is 100 wide and 160 high, y down. Players come from lib/players.js.

import { PathBuilder, View, div, image } from "gpui-kit";
import * as host from "host";
import { h_flex, v_flex } from "gpui-base";
import { data, follow } from "../../lib/brain.js";
import { radius, space, tone, type } from "../../theme.js";
import { iconButton, narrow, sheetWidth, solid } from "../../ui.js";
import { action } from "../../parts.js";
import { colourOf, devicesOf, face, lobby, person, seated, sitDown, standUp, whoAmI } from "../../lib/players.js";

export const name = "Minigolf";
export const icon = "flag";
export const fill = true;

/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {{ x: number, y: number, w: number, h: number }} Box */
/** @typedef {{ name: string, par: number, tee: [number, number], cup: [number, number], walls?: Box[], sand?: Box[], water?: Box[], bumpers?: { x: number, y: number, r: number }[] }} Hole */

const W = 100;
const H = 160;
const BALL = 1.6;
const CUP = 2.6;
const MAX_SPEED = 150;
const PULL = 32;
const MOST = 6;
const GIVE_UP = 8;

/** @type {Hole[]} */
const HOLES = [
  { name: "Warm-up", par: 2, tee: [50, 140], cup: [50, 28], sand: [{ x: 8, y: 70, w: 22, h: 30 }] },
  { name: "Dogleg", par: 3, tee: [22, 140], cup: [22, 26], walls: [{ x: 0, y: 78, w: 68, h: 6 }], sand: [{ x: 76, y: 66, w: 24, h: 30 }] },
  { name: "The pond", par: 3, tee: [50, 146], cup: [50, 22], water: [{ x: 18, y: 66, w: 64, h: 30 }] },
  { name: "Pinball", par: 3, tee: [50, 146], cup: [50, 20], bumpers: [{ x: 32, y: 86, r: 6 }, { x: 68, y: 86, r: 6 }, { x: 50, y: 60, r: 7 }, { x: 22, y: 44, r: 4 }, { x: 78, y: 44, r: 4 }] },
  { name: "The gate", par: 3, tee: [50, 146], cup: [78, 24], walls: [{ x: 0, y: 82, w: 42, h: 6 }, { x: 58, y: 82, w: 42, h: 6 }], sand: [{ x: 40, y: 40, w: 24, h: 18 }], water: [{ x: 70, y: 52, w: 30, h: 10 }] },
  { name: "Zigzag", par: 4, tee: [14, 146], cup: [86, 20], walls: [{ x: 30, y: 108, w: 70, h: 6 }, { x: 0, y: 60, w: 70, h: 6 }], sand: [{ x: 74, y: 70, w: 26, h: 20 }], water: [{ x: 6, y: 74, w: 22, h: 16 }] },
];

const inside = (/** @type {Box} */ b, /** @type {number} */ x, /** @type {number} */ y) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

/**
 * Rolls a ball from `from` at velocity `v` until it stops, drops in the cup or lands in water: every frame (60 a
 * second) and how it ended. The same in every window, so a watcher's replay matches the shooter's.
 * @param {Hole} hole @param {[number, number]} from @param {[number, number]} v
 */
export function roll(hole, from, v) {
  let [x, y] = from;
  let [vx, vy] = v;
  const frames = [[x, y]];
  const step = 1 / 240;
  for (let tick = 0; tick < 240 * 14; tick++) {
    x += vx * step;
    y += vy * step;
    // The rails round the course.
    if (x < BALL) ((x = BALL), (vx = Math.abs(vx) * 0.78));
    if (x > W - BALL) ((x = W - BALL), (vx = -Math.abs(vx) * 0.78));
    if (y < BALL) ((y = BALL), (vy = Math.abs(vy) * 0.78));
    if (y > H - BALL) ((y = H - BALL), (vy = -Math.abs(vy) * 0.78));
    // Walls: pushed out along the shortest way, the speed into the wall turned back.
    for (const b of hole.walls ?? []) {
      const cx = Math.max(b.x, Math.min(x, b.x + b.w));
      const cy = Math.max(b.y, Math.min(y, b.y + b.h));
      let nx = x - cx;
      let ny = y - cy;
      let d = Math.hypot(nx, ny);
      if (d >= BALL) continue;
      if (d === 0) {
        const pens = [[x - b.x, -1, 0], [b.x + b.w - x, 1, 0], [y - b.y, 0, -1], [b.y + b.h - y, 0, 1]].sort((a, c) => a[0] - c[0]);
        [, nx, ny] = pens[0];
        x += nx * (pens[0][0] + BALL);
        y += ny * (pens[0][0] + BALL);
      } else {
        nx /= d;
        ny /= d;
        x = cx + nx * BALL;
        y = cy + ny * BALL;
      }
      const into = vx * nx + vy * ny;
      if (into < 0) ((vx -= 1.78 * into * nx), (vy -= 1.78 * into * ny));
    }
    // Bumpers give back a little more than they take.
    for (const b of hole.bumpers ?? []) {
      const nx = x - b.x;
      const ny = y - b.y;
      const d = Math.hypot(nx, ny);
      if (d >= b.r + BALL || d === 0) continue;
      const ux = nx / d;
      const uy = ny / d;
      x = b.x + ux * (b.r + BALL);
      y = b.y + uy * (b.r + BALL);
      const into = vx * ux + vy * uy;
      if (into < 0) ((vx -= 2.1 * into * ux), (vy -= 2.1 * into * uy));
    }
    const speed = Math.hypot(vx, vy);
    if (tick % 4 === 0) frames.push([x, y]);
    // The cup takes a ball that is slow enough over it.
    if (Math.hypot(x - hole.cup[0], y - hole.cup[1]) < CUP && speed < 75) {
      frames.push([hole.cup[0], hole.cup[1]]);
      return { frames, end: hole.cup, sunk: true, water: false };
    }
    if ((hole.water ?? []).some((b) => inside(b, x, y))) return { frames, end: from, sunk: false, water: true };
    const drag = ((hole.sand ?? []).some((b) => inside(b, x, y)) ? 260 : 70) * step;
    if (speed <= drag || speed < 1.5) {
      frames.push([x, y]);
      return { frames, end: /** @type {[number, number]} */ ([x, y]), sunk: false, water: false };
    }
    vx *= (speed - drag) / speed;
    vy *= (speed - drag) / speed;
  }
  return { frames, end: /** @type {[number, number]} */ ([x, y]), sunk: false, water: false };
}

/** @param {any} value */
const read = (value) => {
  const players = Array.isArray(value?.players) ? value.players.filter((/** @type {unknown} */ one) => typeof one === "string") : [];
  return {
    status: value?.status === "playing" || value?.status === "done" ? value.status : "lobby",
    seats: value?.seats && typeof value.seats === "object" ? value.seats : {},
    people: value?.people && typeof value.people === "object" ? value.people : {},
    players,
    hole: Number.isInteger(value?.hole) ? Math.max(0, Math.min(HOLES.length - 1, value.hole)) : 0,
    turn: Number.isInteger(value?.turn) ? value.turn : 0,
    balls: value?.balls && typeof value.balls === "object" ? value.balls : {},
    strokes: value?.strokes && typeof value.strokes === "object" ? value.strokes : {},
    shot: value?.shot && typeof value.shot === "object" ? value.shot : null,
    holeDone: value?.holeDone === true,
    ...(value?.startedAt ? { startedAt: value.startedAt } : {}),
  };
};
/** @typedef {ReturnType<typeof read>} Game */

const total = (/** @type {number[] | undefined} */ list) => (list ?? []).reduce((sum, one) => sum + (one ?? 0), 0);
const parUpTo = (/** @type {number} */ holes) => HOLES.slice(0, holes).reduce((sum, one) => sum + one.par, 0);
const tap = (/** @type {"medium" | "selection" | "success" | "light"} */ kind) => {
  try {
    if (host.phone() !== null) host.haptic(kind);
  } catch {}
};

export default class Minigolf extends View {
  /** @param {unknown} _props @param {Context} cx */
  init(_props, cx) {
    /** @type {Game} */
    this.game = read(null);
    this.loaded = false;
    /** @type {string | null} */
    this.me = null;
    /** @type {import("../../lib/players.js").Player | null} */
    this.self = null;
    this.hostInfo = null;
    this.devices = null;
    this.all = devicesOf(null, null);
    /** Pulling back: where the press started and where it is now, in course units. @type {{ at: [number, number], now: [number, number] } | null} */
    this.aim = null;
    /** A shot rolling on screen: whose, its frames and the frame shown. @type {{ by: string, frames: number[][], at: number } | null} */
    this.rolling = null;
    this.origin = { x: 0, y: 0 };
    this.scale = 3;
    this.ending_ = false;

    data.follow(cx, "minigolf/game", (value, cx) => {
      const next = read(value);
      const fresh = this.loaded && next.shot && next.shot.n !== this.game.shot?.n;
      this.game = next;
      this.loaded = true;
      if (next.status !== "playing") this.ending_ = false;
      if (fresh) this.replay(cx);
    });
    follow(cx, "remote/host", (value) => ((this.hostInfo = value), (this.all = devicesOf(this.hostInfo, this.devices))));
    follow(cx, "remote/devices", (value) => ((this.devices = value), (this.all = devicesOf(this.hostInfo, this.devices))));
    cx.spawn(async (cx) => {
      this.self = await whoAmI();
      this.me = this.self.id;
      cx.notify();
    });
  }

  /** Rolls the newest shot on screen, then shows where it ended. @param {any} cx */
  replay(cx) {
    const shot = this.game.shot;
    if (!shot) return;
    const hole = HOLES[shot.hole ?? this.game.hole] ?? HOLES[0];
    const { frames } = roll(hole, shot.from, shot.v);
    const started = !this.rolling;
    this.rolling = { by: shot.by, frames, at: 0 };
    if (!started) return;
    cx.spawn(async (/** @type {any} */ cx) => {
      while (this.rolling && this.rolling.at < this.rolling.frames.length - 1) {
        this.rolling.at += 1;
        cx.notify();
        await cx.sleep(16);
      }
      const sunk = this.game.shot?.sunk;
      this.rolling = null;
      if (sunk) tap("success");
      cx.notify();
    });
  }

  /** @param {Game} next @param {Context} cx */
  put(next, cx) {
    const fresh = next.shot && next.shot.n !== this.game.shot?.n;
    this.game = next;
    if (fresh) this.replay(cx);
    cx.notify();
    void data.set("minigolf/game", next);
  }

  get current() {
    return this.game.players[this.game.turn] ?? null;
  }

  get mine() {
    const g = this.game;
    return g.status === "playing" && !g.holeDone && this.me !== null && this.current === this.me && !this.rolling;
  }

  /** @param {string} id */
  who(id) {
    return person(id, this.game.people, this.all);
  }

  /** @param {string} id @param {Context} cx */
  toggle(id, cx) {
    const now = this.game;
    if (now.status !== "lobby") return;
    if (now.seats[id] !== undefined) return this.put(standUp(now, id), cx);
    if (seated(now.seats).length >= MOST) return;
    const who = id === this.me && this.self ? this.self : { ...person(id, now.people, this.all), photo: undefined };
    this.put(sitDown(now, who), cx);
  }

  /** Everyone's ball on the tee of a hole. @param {string[]} players @param {number} at */
  tee(players, at) {
    const [x, y] = HOLES[at].tee;
    return Object.fromEntries(players.map((id, i) => [id, { x: x + (i - (players.length - 1) / 2) * 0.01, y, in: false }]));
  }

  /** @param {string[]} players @param {Context} cx */
  start(players, cx) {
    if (players.length === 0) return;
    const g = this.game;
    this.put({ ...read(null), seats: g.seats, people: g.people, status: "playing", players, hole: 0, turn: 0, balls: this.tee(players, 0), strokes: Object.fromEntries(players.map((id) => [id, []])), shot: null, startedAt: Date.now() }, cx);
  }

  /** @param {Context} cx */
  nextHole(cx) {
    const g = this.game;
    if (!g.holeDone) return;
    const hole = g.hole + 1;
    if (hole >= HOLES.length) return this.put({ ...g, status: "done", holeDone: false }, cx);
    // The best score on the last hole tees off first.
    const order = [...g.players].sort((a, b) => (g.strokes[a]?.[g.hole] ?? 0) - (g.strokes[b]?.[g.hole] ?? 0));
    this.put({ ...g, hole, turn: g.players.indexOf(order[0]), balls: this.tee(g.players, hole), holeDone: false }, cx);
  }

  /** Lets the ball go. @param {[number, number]} v @param {Context} cx */
  shoot(v, cx) {
    const g = this.game;
    const me = this.me;
    if (!this.mine || me === null) return;
    const ball = g.balls[me];
    if (!ball || ball.in) return;
    const hole = HOLES[g.hole];
    const from = /** @type {[number, number]} */ ([ball.x, ball.y]);
    const result = roll(hole, from, v);
    tap("medium");
    const mine = [...(g.strokes[me] ?? [])];
    mine[g.hole] = (mine[g.hole] ?? 0) + 1 + (result.water ? 1 : 0);
    const out = !result.sunk && mine[g.hole] >= GIVE_UP;
    if (out) mine[g.hole] = GIVE_UP;
    const balls = { ...g.balls, [me]: { x: result.end[0], y: result.end[1], in: result.sunk || out } };
    const left = g.players.filter((id) => !balls[id]?.in);
    let turn = g.turn;
    for (let i = 1; i <= g.players.length; i++) {
      const at = (g.turn + i) % g.players.length;
      if (!balls[g.players[at]]?.in) {
        turn = at;
        break;
      }
    }
    this.put({ ...g, balls, strokes: { ...g.strokes, [me]: mine }, turn, holeDone: left.length === 0, shot: { n: (g.shot?.n ?? 0) + 1, by: me, hole: g.hole, from, v, end: result.end, sunk: result.sunk, water: result.water } }, cx);
  }

  /** Where a pointer is on the course, in course units. @param {any} e */
  point(e) {
    if (e.bounds) this.origin = { x: e.bounds.x, y: e.bounds.y };
    const lp = e.local_position ?? { x: e.position.x - this.origin.x, y: e.position.y - this.origin.y };
    return /** @type {[number, number]} */ ([lp.x / this.scale, lp.y / this.scale]);
  }

  /** @param {any} e @param {any} cx */
  down(e, cx) {
    if (!this.mine) return;
    const p = this.point(e);
    this.aim = { at: p, now: p };
    tap("selection");
    cx.notify();
  }

  /** @param {any} e @param {any} cx */
  move(e, cx) {
    if (!this.aim) return;
    this.aim.now = this.point(e);
    cx.notify();
  }

  /** The shot an aim makes: away from where it is pulled, faster the further. */
  pull() {
    if (!this.aim) return null;
    const dx = this.aim.at[0] - this.aim.now[0];
    const dy = this.aim.at[1] - this.aim.now[1];
    const d = Math.hypot(dx, dy);
    if (d < 1.5) return null;
    const power = Math.min(1, d / PULL);
    return { power, v: /** @type {[number, number]} */ ([(dx / d) * power * MAX_SPEED, (dy / d) * power * MAX_SPEED]) };
  }

  /** @param {any} _e @param {any} cx */
  up(_e, cx) {
    const shot = this.pull();
    this.aim = null;
    if (shot) this.shoot(shot.v, cx);
    cx.notify();
  }

  /** @param {any} e @param {any} cx */
  finger(e, cx) {
    if (e.phase === "started") this.down(e, cx);
    else if (e.phase === "moved") this.move(e, cx);
    else this.up(e, cx);
  }

  /** The hole and every ball on it. @param {Context} cx */
  course(cx) {
    const colors = tone(cx);
    const g = this.game;
    const hole = HOLES[g.hole];
    const height = window.viewport_size().height;
    const room = Math.min(sheetWidth() - (narrow() ? 24 : 64), 460);
    const s = Math.max(2, Math.min(room / W, (height - (host.phone() !== null ? 300 : 230)) / H));
    this.scale = s;
    const box = (/** @type {Box} */ b, /** @type {string} */ fill, /** @type {number} */ round) =>
      div().absolute().left(b.x * s).top(b.y * s).w(b.w * s).h(b.h * s).rounded(round).bg(fill);
    const flag = 15 * s;
    const balls = g.players
      .filter((id) => g.balls[id] && !g.balls[id].in)
      .map((id) => {
        let { x, y } = g.balls[id];
        if (this.rolling?.by === id) [x, y] = this.rolling.frames[this.rolling.at];
        return { id, x, y, current: id === this.current && !g.holeDone };
      });
    // The ball that just dropped rolls on screen until it is in.
    if (this.rolling && !balls.some((one) => one.id === this.rolling?.by)) {
      const [x, y] = this.rolling.frames[this.rolling.at];
      balls.push({ id: this.rolling.by, x, y, current: false });
    }
    const size = Math.max(9, BALL * 2 * s);
    const me = this.me ? g.balls[this.me] : null;
    const shot = this.pull();
    const lines = [];
    if (shot && me) {
      const reach = 10 + shot.power * 46;
      const ux = shot.v[0] / Math.hypot(shot.v[0], shot.v[1]);
      const uy = shot.v[1] / Math.hypot(shot.v[0], shot.v[1]);
      const path = PathBuilder.stroke(Math.max(2, s * 0.7))
        .move_to(me.x * s, me.y * s)
        .line_to((me.x + ux * reach) * s, (me.y + uy * reach) * s)
        .dash_array([s * 2, s * 1.6])
        .build();
      lines.push(window.paint_path(path, colors.golfBall).absolute().top_0().left_0().size_full());
      const back = PathBuilder.stroke(Math.max(1, s * 0.35))
        .move_to(me.x * s, me.y * s)
        .line_to((me.x - ux * shot.power * PULL * 0.6) * s, (me.y - uy * shot.power * PULL * 0.6) * s)
        .build();
      lines.push(window.paint_path(back, colors.golfCup).absolute().top_0().left_0().size_full());
    }
    const stage = div()
      .id("golf-course")
      .relative()
      .flex_none()
      .w(W * s)
      .h(H * s)
      .rounded(radius.box)
      .overflow_hidden()
      .bg(colors.golfTurf)
      .border(Math.max(4, Math.round(s * 1.6)))
      .border_color(colors.golfWall)
      .when(this.mine, (el) => el.cursor_crosshair())
      .on_mouse_down("left", (e, cx) => this.down(e, cx))
      .on_mouse_move((e, cx) => this.move(e, cx))
      .on_mouse_up("left", (e, cx) => this.up(e, cx))
      .child(image("assets/minigolf/turf.jpg").absolute().top_0().left_0().size_full().object_fit("cover").opacity(0.85))
      .children((hole.water ?? []).map((b) => box(b, colors.golfWater, 3 * s)))
      .children((hole.sand ?? []).map((b) => box(b, colors.golfSand, 5 * s)))
      .children((hole.walls ?? []).map((b) => box(b, colors.golfWall, s)))
      .children((hole.bumpers ?? []).map((b) => div().absolute().left((b.x - b.r) * s).top((b.y - b.r) * s).size(b.r * 2 * s).rounded_full().bg(colors.golfWall).border(Math.max(2, s * 0.8)).border_color(colors.golfSand)))
      .child(div().absolute().left((hole.tee[0] - 5) * s).top((hole.tee[1] - 2) * s).w(10 * s).h(4 * s).rounded(s).bg(colors.golfTurfEdge))
      .child(div().absolute().left((hole.cup[0] - CUP) * s).top((hole.cup[1] - CUP) * s).size(CUP * 2 * s).rounded_full().bg(colors.golfCup))
      .children(lines)
      .children(
        balls.map((one) =>
          div()
            .absolute()
            .left(one.x * s - size / 2)
            .top(one.y * s - size / 2)
            .size(size)
            .rounded_full()
            .bg(colors.golfBall)
            .border(one.current ? 3 : 2)
            .border_color(colourOf(this.who(one.id), colors.series)),
        ),
      )
      .child(image("assets/minigolf/flag.png").absolute().left(hole.cup[0] * s - flag * 0.44).top(hole.cup[1] * s - flag * 0.77).size(flag));
    if (typeof stage.on_mouse_up_out === "function") stage.on_mouse_up_out("left", (e, cx) => this.up(e, cx));
    if (typeof stage.on_touch_drag === "function") stage.on_touch_drag((e, cx) => this.finger(e, cx));
    return stage;
  }

  /** Whose turn, and what to do. @param {Context} cx */
  status(cx) {
    const colors = tone(cx);
    const g = this.game;
    const hole = HOLES[g.hole];
    const current = this.current ?? "";
    const seatedHere = this.me !== null && g.players.includes(this.me);
    const shot = this.pull();
    const last = g.shot && g.shot.by && g.shot.hole === g.hole && !this.rolling ? g.shot : null;
    const words = g.holeDone
      ? g.hole + 1 >= HOLES.length
        ? "Last hole done."
        : "Everyone is in."
      : this.rolling
        ? `${this.rolling.by === this.me ? "Your" : `${this.who(this.rolling.by).name}'s`} ball is rolling…`
        : this.mine
          ? shot
            ? `Power ${Math.round(shot.power * 100)}%: let go to shoot`
            : "Pull back from anywhere and let go"
          : `Waiting for ${this.who(current).name}…${seatedHere ? "" : " You are watching."}`;
    const note = last && !g.holeDone && !this.mine ? (last.water ? `${this.who(last.by).name} found the water: one stroke more.` : last.sunk ? `${this.who(last.by).name} is in.` : "") : last?.water && this.mine ? "Into the water: back where you were, one stroke more." : "";
    return v_flex()
      .w_full()
      .items_center()
      .gap(6)
      .child(div().text_size(type.small).text_color(colors.muted).child(`Hole ${g.hole + 1} of ${HOLES.length} · ${hole.name} · Par ${hole.par}`))
      .child(
        h_flex()
          .items_center()
          .gap(10)
          .when(!g.holeDone, (el) => el.child(face(this.who(current), 26, colors)))
          .child(div().text_size(type.title).font_semibold().text_color(colors.fg).child(g.holeDone ? "Hole done" : this.current === this.me ? "Your turn" : `${this.who(current).name}'s turn`)),
      )
      .child(div().h(18).text_size(type.ui).text_color(this.mine ? colors.accent : colors.muted).child(words))
      .when(Boolean(note), (el) => el.child(div().text_size(type.small).text_color(colors.warn).child(note)))
      .when(g.holeDone && !this.rolling, (el) =>
        el.child(action({ id: "next-hole", label: g.hole + 1 >= HOLES.length ? "See the results" : `Hole ${g.hole + 2}`, glyph: "flag", kind: "ink", onClick: (_e, cx) => this.nextHole(cx) }, cx)),
      );
  }

  /** The card: a row per player, a column per hole. @param {Context} cx */
  card(cx) {
    const colors = tone(cx);
    const g = this.game;
    const slim = narrow();
    const col = slim ? 30 : 40;
    const cell = (/** @type {any} */ child, /** @type {boolean} */ now = false) => div().w(col).h_full().flex().flex_none().items_center().justify_center().when(now, (el) => el.bg(colors.wash)).child(child);
    const words = (/** @type {string} */ text, /** @type {string} */ ink, bold = false) => div().text_size(type.ui).text_color(ink).when(bold, (el) => el.font_semibold()).child(text);
    const row = (/** @type {string} */ key, /** @type {any} */ label, /** @type {any[]} */ cells, line = true) =>
      h_flex().id(`golf-row-${key}`).w_full().h(40).items_center().when(line, (el) => el.border_t(1).border_dashed().border_color(colors.line)).child(div().flex_1().min_w_0().pl(10).child(label)).children(cells);
    const played = g.status === "done" ? HOLES.length : g.hole + (g.holeDone ? 1 : 0);
    return v_flex()
      .w_full()
      .rounded(radius.box)
      .border(1)
      .border_color(colors.edge)
      .bg(colors.panel)
      .overflow_hidden()
      .child(
        row(
          "head",
          words("Par", colors.muted),
          [...HOLES.map((one, at) => cell(words(String(one.par), colors.faint), at === g.hole && g.status === "playing")), cell(words(String(parUpTo(HOLES.length)), colors.muted))],
          false,
        ),
      )
      .children(
        g.players.map((id) =>
          row(
            id,
            h_flex().gap(8).items_center().child(face(this.who(id), 22, colors)).child(div().min_w_0().truncate().text_size(type.ui).text_color(colors.fg).child(id === this.me ? "You" : this.who(id).name)),
            [
              ...HOLES.map((one, at) => {
                const n = g.strokes[id]?.[at];
                const ink = n === undefined ? colors.faint : n < one.par ? colors.ok : n > one.par ? colors.warn : colors.fg;
                return cell(words(n === undefined ? "" : String(n), ink), at === g.hole && g.status === "playing");
              }),
              cell(words(String(total(g.strokes[id])), colors.fg, true)),
            ],
          ),
        ),
      )
      .child(div().px(10).py(6).text_size(type.small).text_color(colors.faint).child(played > 0 ? `Par after ${played} ${played === 1 ? "hole" : "holes"}: ${parUpTo(played)}` : "Lowest total wins."));
  }

  /** How it ended. @param {Context} cx */
  ending(cx) {
    const colors = tone(cx);
    const g = this.game;
    const ranked = [...g.players].sort((a, b) => total(g.strokes[a]) - total(g.strokes[b]));
    const best = total(g.strokes[ranked[0]]);
    const winners = ranked.filter((id) => total(g.strokes[id]) === best);
    const par = parUpTo(HOLES.length);
    const vs = best - par === 0 ? "level par" : best < par ? `${par - best} under par` : `${best - par} over par`;
    const title = g.players.length === 1 ? `${best} strokes, ${vs}` : winners.length > 1 ? `A tie at ${best}` : winners[0] === this.me ? `You win with ${best}` : `${this.who(winners[0]).name} wins with ${best}`;
    return v_flex()
      .w_full()
      .items_center()
      .gap(space.md)
      .child(h_flex().gap(8).children(winners.map((id) => face(this.who(id), 44, colors))))
      .child(div().text_size(type.title).font_semibold().text_color(colors.fg).child(title))
      .child(
        h_flex()
          .gap(8)
          .child(action({ id: "again", label: "Play again", glyph: "rotate-cw", kind: "ink", onClick: (_e, cx) => this.start(g.players, cx) }, cx))
          .child(action({ id: "players", label: "Change players", onClick: (_e, cx) => this.end(cx) }, cx)),
      );
  }

  /** Back to the choice of players. @param {Context} cx */
  end(cx) {
    this.ending_ = false;
    this.aim = null;
    this.put({ ...read(null), seats: this.game.seats, people: this.game.people }, cx);
  }

  /** @param {Context} cx */
  render(cx) {
    const colors = tone(cx);
    const g = this.game;
    const small = host.phone() !== null;
    const body = v_flex()
      .w_full()
      .max_w(560)
      .mx_auto()
      .px(narrow() ? space.md : space.lg)
      .pt(small ? 60 : 44)
      .pb(small ? 96 : 64)
      .gap(space.lg)
      .items_center();
    if (this.loaded) {
      if (g.status === "lobby")
        body
          .child(image("assets/minigolf/hero.jpg").w_full().h(narrow() ? 180 : 240).rounded(radius.box).object_fit("cover"))
          .child(lobby({ game: g, me: this.me, self: this.self, all: this.all, max: MOST, noun: "player with a ball of their own", glyph: "flag", onToggle: (id, cx) => this.toggle(id, cx), onStart: (ids, cx) => this.start(ids, cx) }, cx));
      else if (g.status === "done") body.child(this.ending(cx)).child(this.card(cx));
      else body.child(this.status(cx)).child(this.course(cx)).child(this.card(cx));
    }
    return div()
      .size_full()
      .relative()
      .child(div().id("minigolf-scroll").size_full().overflow_y_scroll().child(body))
      .when(g.status === "playing", (el) =>
        el.child(
          div()
            .absolute()
            .top(small ? 14 : 10)
            .right(12)
            .child(
              this.ending_
                ? solid(
                    h_flex()
                      .items_center()
                      .gap(8)
                      .p(6)
                      .pl(12)
                      .rounded(radius.box)
                      .border(1)
                      .border_color(colors.edge)
                      .bg(colors.menu)
                      .child(div().text_size(type.ui).text_color(colors.fg).child("End this game?"))
                      .child(action({ id: "end-no", label: "Keep playing", onClick: (_e, cx) => ((this.ending_ = false), cx.notify()) }, cx))
                      .child(action({ id: "end-yes", label: "End game", kind: "ink", onClick: (_e, cx) => this.end(cx) }, cx)),
                  )
                : iconButton("end", "x", (_e, cx) => ((this.ending_ = true), cx.notify()), cx).tooltip("End game"),
            ),
        ),
      );
  }
}
