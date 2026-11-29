// Devices: the tick that travels. A picture marked data-dv-live shows one item ticked on a phone and the same tick
// landing on the other screens about a second later. Without this file, or with reduced motion, every screen shows
// it ticked and nothing moves. With it, the picture is armed (the item unticked) and played each time it comes into
// sight, then left as it ended; it plays again after it has been out of sight. Only opacity and transforms move.
(() => {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
  const pictures = [...document.querySelectorAll("[data-dv-live]")];
  if (pictures.length === 0) return;
  const arm = (el) => {
    el.classList.remove("dv-go");
    el.classList.add("dv-armed", "dv-live-on");
  };
  pictures.forEach(arm);
  const seen = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) {
        // Two frames: the armed state is drawn before the change that moves it.
        requestAnimationFrame(() => requestAnimationFrame(() => target.classList.add("dv-go")));
      } else {
        arm(target);
      }
    }
  }, { threshold: 0.55 });
  pictures.forEach((el) => seen.observe(el));
})();
