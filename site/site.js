// The site's motion, kept small: the hero's window turns through ten people's spaces, and the switcher of what a space
// does moves on by itself until a tab is picked. Everything else is still; the page is whole
// without this file, showing the first of each.
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // The hero turns through ten people's windows by itself, one every five seconds; it waits only while the hero is
  // out of sight or the tab is hidden.
  const people = [...document.querySelectorAll(".persona")];
  if (people.length > 1 && !still) {
    const stage = document.getElementById("stage");
    const bars = [...stage.querySelectorAll(".whose-b i")];
    const names = [...stage.querySelectorAll(".whose-n span")];
    const TIME = 5000; // how long each person's space stays
    let at = 0;
    let seen = true;
    stage.style.setProperty("--turn", `${TIME}ms`);
    // It waits only while nobody can see it. Not under the pointer: the stage is most of the screen, and a resting
    // mouse held it still for good (the owner saw it "not looping at all").
    const hold = () => stage.classList.toggle("held", !seen || document.hidden);
    // The bar under the window is the clock: when the shown one is full, the next person comes in.
    const sweep = stage.querySelector(".sweep");
    let last = null;
    const turn = () => {
      stage.classList.add("turned"); // the hero's own entrance is over: from now on each one is repainted in
      last?.classList.remove("prev");
      last = people[at];
      last.classList.remove("on");
      last.classList.add("prev"); // stays under the new one until the ring has passed
      last.setAttribute("aria-hidden", "true");
      sweep.classList.remove("go");
      void sweep.offsetWidth; // start the ring again from the notch
      sweep.classList.add("go");
      at = (at + 1) % people.length;
      people[at].classList.add("on");
      people[at].removeAttribute("aria-hidden");
      bars.forEach((b, i) => { b.classList.toggle("on", i === at); b.classList.toggle("done", i < at); });
      names.forEach((n, i) => n.classList.toggle("on", i === at));
    };
    stage.addEventListener("animationend", (e) => {
      if (e.animationName === "fill") turn();
      if (e.animationName === "repaint") last?.classList.remove("prev");
    });
    // The first waits until the hero has come in.
    setTimeout(() => stage.classList.add("turning"), 1100);
    document.addEventListener("visibilitychange", hold);
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; hold(); }, { threshold: 0.1 }).observe(stage);
    }
  }

  // What it does: a tab shows its picture; the list moves on by itself every few seconds until a tab is picked, and
  // waits while the pointer is over it or the section is out of sight.
  const show = document.querySelector(".showcase");
  if (show) {
    const tabs = [...show.querySelectorAll(".sc-tab")];
    const arts = [...show.querySelectorAll(".sc-art")];
    const TIME = 6000;
    let at = 0;
    let auto = !still;
    const pick = (i) => {
      at = (i + tabs.length) % tabs.length;
      tabs.forEach((t, j) => { t.classList.toggle("on", j === at); t.setAttribute("aria-selected", String(j === at)); });
      arts.forEach((a, j) => a.classList.toggle("on", j === at));
    };
    tabs.forEach((tab, i) => tab.addEventListener("click", () => {
      auto = false;
      show.classList.remove("auto");
      pick(i);
    }));
    show.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      auto = false;
      show.classList.remove("auto");
      pick(at + (e.key === "ArrowDown" ? 1 : -1));
      tabs[at].focus();
    });
    if (auto) {
      show.style.setProperty("--sc-time", `${TIME}ms`);
      show.classList.add("auto");
      // The bar's animation is the clock: when it ends, the next tab is shown.
      show.addEventListener("animationend", (e) => {
        if (auto && e.animationName === "sc-fill") pick(at + 1);
      });
      show.addEventListener("pointerenter", () => show.classList.add("held"));
      show.addEventListener("pointerleave", () => show.classList.remove("held"));
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(([entry]) => show.classList.toggle("held", !entry.isIntersecting), { threshold: 0.3 }).observe(show);
      }
    }
  }

})();
