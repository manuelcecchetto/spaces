// The painted line: one white stroke that underlines each headline, runs down the page's margins between them and
// ends in a ring round Download. It is measured from where the headlines really stand ([data-ul], in the order of the
// page), so it holds at any width, and it is drawn once: nothing here moves or listens to scrolling. The roughness of
// paint is worked into the points themselves, not a filter over a layer the size of the page. Without this script
// each headline carries a plain bar (story.css).
(() => {
  const root = document.querySelector(".st");
  if (!root) return;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "st-line");
  svg.setAttribute("aria-hidden", "true");
  root.prepend(svg);
  const probe = document.createElementNS(NS, "path");

  // A path's points every few pixels, each pushed a little off by slow waves, joined through their midpoints.
  const rough = (d, wobble, seed) => {
    probe.setAttribute("d", d);
    const length = probe.getTotalLength();
    const count = Math.max(2, Math.ceil(length / 12));
    const points = [];
    for (let i = 0; i <= count; i++) {
      const at = (length * i) / count;
      const p = probe.getPointAtLength(at);
      const edge = Math.min(1, at / 40, (length - at) / 40);  // the ends stay where they were put
      points.push([
        p.x + edge * wobble * (Math.sin(at / 83 + seed) + 0.6 * Math.sin(at / 29 + seed * 2.3)),
        p.y + edge * wobble * (Math.cos(at / 71 + seed * 1.7) + 0.6 * Math.sin(at / 23 + seed)),
      ]);
    }
    let out = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i];
      const [nx, ny] = points[i + 1];
      out += `Q${x.toFixed(1)} ${y.toFixed(1)} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
    }
    const last = points[points.length - 1];
    return `${out}L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
  };
  const ellipse = (cx, cy, rx, ry) =>
    `M${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx - rx * 0.6} ${cy - ry * 0.82}`;

  const draw = () => {
    const box = root.getBoundingClientRect();
    const W = box.width;
    const H = root.scrollHeight;
    const phone = W <= 760;
    const pad = phone ? 20 : 48;
    const L = pad / 2;
    const R = W - pad / 2;
    const stroke = phone ? 4.5 : 6;
    const turn = phone ? 16 : 36;
    const place = (el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top, width: r.width, height: r.height };
    };
    const marks = [...root.querySelectorAll("[data-ul]")].filter((el) => el.offsetParent);
    const paths = [];
    const add = (d, width, wobble = 2.2, seed = paths.length + 1) => paths.push([rough(d, wobble, seed), width]);
    let d = "";
    let side = null;  // the margin the line is running down
    marks.forEach((el, n) => {
      const r = place(el);
      const circled = el.hasAttribute("data-circle");
      const gap = el.getAttribute("data-ul");
      const y = circled ? r.top + r.height / 2 : r.bottom + (gap === "" ? (phone ? 10 : 16) : +gap * (phone ? 0.7 : 1)) + stroke / 2;
      if (circled) {
        const rx = Math.min(r.width / 2 + (phone ? 18 : 40), (R - L) / 2 - 4);
        add(ellipse(r.left + r.width / 2, y, rx, r.height / 2 + (phone ? 20 : 28)), stroke, 1.6);
      }
      if (side === null) {
        // The first headline: the line starts under its first letter.
        const loop = el.hasAttribute("data-loop") && W >= 1100;
        if (loop) {
          const k = W / 1440;
          const x = (v) => (v * k).toFixed(1);
          const yy = (v) => (y + v - 506).toFixed(1);
          d = `M${pad + 4} ${y}L${x(780)} ${y}C${x(890)} ${y} ${x(900)} ${yy(650)} ${x(1010)} ${yy(705)}`
            + `C${x(1140)} ${yy(780)} ${x(1345)} ${yy(800)} ${x(1335)} ${yy(695)}`
            + `C${x(1327)} ${yy(615)} ${x(1185)} ${yy(630)} ${x(1195)} ${yy(745)}`
            + `C${x(1205)} ${yy(860)} ${R} ${yy(810)} ${R} ${yy(980)}`;
        } else {
          d = `M${pad + 4} ${y}L${R - turn} ${y}Q${R} ${y} ${R} ${y + turn}`;
        }
        side = R;
        return;
      }
      const from = side;
      const to = side === R ? L : R;
      const s = from === R ? -1 : 1;
      d += `L${from} ${y - turn}Q${from} ${y} ${from + s * turn} ${y}`;
      // A headline may have a bell beside it ([data-bell], then .st-bell): the underline rises into a normal curve
      // across that box on its way past, the middle everyone builds for.
      const bell = el.hasAttribute("data-bell") ? el.parentElement.querySelector(".st-bell") : null;
      if (bell && bell.offsetParent) {
        const b = place(bell);
        const middle = (b.left + b.right) / 2;
        const sigma = b.width / 6.4;
        const steps = 48;
        for (let i = 0; i <= steps; i++) {
          const x = s > 0 ? b.left + (b.width * i) / steps : b.right - (b.width * i) / steps;
          d += `L${x.toFixed(1)} ${(y - b.height * Math.exp(-(((x - middle) / sigma) ** 2) / 2)).toFixed(1)}`;
        }
      }
      d += `L${to - s * turn} ${y}Q${to} ${y} ${to} ${y + turn}`;
      side = to;
    });
    const ringed = root.querySelector("[data-ring]");
    if (ringed) {
      const r = place(ringed);
      const big = !!ringed.closest(".st-last");
      const width = big ? (phone ? 16 : 28) : 9;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const rx = r.width / 2 - width / 2;
      const ry = r.height / 2 - width / 2;
      add(ellipse(cx, cy, rx, ry), width, big ? 3 : 1.4, 5);
      if (side !== null) {
        const top = cy - ry;
        const drop = Math.min(phone ? 150 : 260, Math.max(60, top - 400));
        d += `L${side} ${top - drop}C${side} ${top - drop * 0.35} ${(side + cx) / 2} ${top - drop * 0.3} ${cx} ${top}`;
      }
    }
    if (d) add(d, stroke, 2.4, 11);
    svg.setAttribute("width", W);
    svg.setAttribute("height", H);
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.replaceChildren(...paths.map(([path, width]) => {
      const one = document.createElementNS(NS, "path");
      one.setAttribute("d", path);
      one.setAttribute("stroke-width", width);
      return one;
    }));
  };

  // Drawn when the page is laid out, and again when its size changes (a new width, the font arriving, a picture).
  let waiting = 0;
  const soon = () => { cancelAnimationFrame(waiting); waiting = requestAnimationFrame(draw); };
  draw();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(soon);
  if (window.ResizeObserver) new ResizeObserver(soon).observe(root);
  else addEventListener("resize", soon);
  addEventListener("load", soon);
})();
