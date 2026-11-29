// product: the drawn windows fit their column, and the six kinds of space take turns.
//
// A window is drawn at the app's own size and scaled to the width it is given (--k). Where that width is as narrow as
// a phone, it is drawn as the app lays a space out on an iPhone instead (pd-narrow), and the frame takes the height
// of what it shows. A window in the steps of `how` is drawn larger than its picture, which crops it.
//
// The six kinds of space: a tab shows its window; they move on by themselves every few seconds until a tab is picked,
// and wait while the pointer is over them or the section is out of sight. Without this file all six stand one under
// another; with reduced motion they do not move on by themselves.
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const fit = (frame) => {
    const scale = frame.firstElementChild;
    const width = frame.clientWidth;
    if (!scale || width === 0) return;
    const how = frame.closest(".pd-how-pic");
    const fixed = how || frame.classList.contains("pd-lookwin");
    const narrow = !fixed && width < 760;
    frame.classList.toggle("pd-narrow", narrow);
    const design = narrow ? 390 : parseFloat(getComputedStyle(frame).getPropertyValue("--pd-w")) || 1120;
    // In a step of `how`, the sheet (or for the last step, the sidebar and the start of the sheet) fills the picture.
    const k = how ? Math.min(1, (how.clientWidth - 20) / (design - 196 - 8)) : Math.min(1, width / design);
    frame.style.setProperty("--k", k.toFixed(4));
    frame.style.height = narrow ? `${Math.ceil(scale.offsetHeight * k)}px` : "";
  };
  const frames = [...document.querySelectorAll(".pd-winframe")];
  const widths = new WeakMap();
  if ("ResizeObserver" in window) {
    // Only a change of width is news: the height this sets would otherwise come back as one.
    const seen = new ResizeObserver((entries) => requestAnimationFrame(() => entries.forEach(({ target }) => {
      if (widths.get(target) === target.clientWidth) return;
      widths.set(target, target.clientWidth);
      fit(target);
    })));
    frames.forEach((frame) => seen.observe(frame));
  } else {
    frames.forEach(fit);
    addEventListener("resize", () => frames.forEach(fit));
  }

  const does = document.querySelector(".pd-does");
  if (!does) return;
  does.classList.add("pd-js");
  const tabs = [...does.querySelectorAll(".pd-tab")];
  const panes = [...does.querySelectorAll(".pd-pane")];
  const TIME = 7000;
  let at = 0;
  let auto = !still;
  const pick = (i, focus) => {
    at = (i + tabs.length) % tabs.length;
    tabs.forEach((tab, j) => {
      tab.setAttribute("aria-selected", String(j === at));
      tab.tabIndex = j === at ? 0 : -1;
    });
    panes.forEach((pane, j) => pane.classList.toggle("on", j === at));
    panes[at].querySelectorAll(".pd-winframe").forEach(fit);
    if (focus) tabs[at].focus();
  };
  const stop = () => {
    auto = false;
    does.classList.remove("pd-auto");
  };
  tabs.forEach((tab, i) => tab.addEventListener("click", () => { stop(); pick(i); }));
  does.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || !e.target.closest(".pd-tab")) return;
    e.preventDefault();
    stop();
    pick(at + step, true);
  });
  if (auto) {
    does.style.setProperty("--pd-time", `${TIME}ms`);
    does.classList.add("pd-auto");
    // The bar under the shown tab is the clock: when it is full, the next one is shown.
    does.addEventListener("animationend", (e) => {
      if (auto && e.animationName === "pd-fill") pick(at + 1);
    });
    does.addEventListener("pointerenter", () => does.classList.add("pd-held"));
    does.addEventListener("pointerleave", () => does.classList.remove("pd-held"));
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([entry]) => does.classList.toggle("pd-held", !entry.isIntersecting), { threshold: 0.25 }).observe(does);
    }
  }
})();
