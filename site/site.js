// The hero's motion: its window turns through ten people's spaces by itself. Each part of the site has its own
// script for what moves in it (parts/<name>.js). The page is whole without any of them.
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
})();
