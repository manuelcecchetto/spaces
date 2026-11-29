// The download part's script: the pictures drawn at their own size are scaled to their room, the download page puts
// the visitor's own system first and marks it, and the Linux commands get a Copy button. Without it the page is whole:
// download.css scales the pictures in steps, and every system is shown in the same order, Mac first.
(() => {
  // A picture drawn at --dw wide is scaled to the width it has. Its room is its own box, which CSS sizes.
  const fits = [...document.querySelectorAll(".dl-fit")];
  const fit = () => {
    for (const el of fits) {
      const drawn = parseFloat(getComputedStyle(el).getPropertyValue("--dw"));
      if (drawn > 0 && el.clientWidth > 0) el.style.setProperty("--k", Math.min(1, el.clientWidth / drawn).toFixed(4));
    }
  };
  if (fits.length) {
    fit();
    if ("ResizeObserver" in window) new ResizeObserver(fit).observe(document.body);
    else addEventListener("resize", fit);
  }

  // The visitor's system, as far as the browser says. An iPad and Android are none of the cards: nothing is marked.
  const ua = navigator.userAgent;
  const touch = navigator.maxTouchPoints > 1;
  const system = /iPhone|iPod/.test(ua) ? "iphone"
    : /Android/.test(ua) ? null
    : /Win/.test(navigator.platform || ua) ? "windows"
    : /Mac/.test(navigator.platform || ua) ? (touch ? null : "mac")
    : /Linux|X11/.test(navigator.platform || ua) ? "linux"
    : null;
  const cards = document.querySelector(".dl-cards");
  if (cards && system) {
    const mine = cards.querySelector(`.dl-card[data-sys="${system}"]`);
    if (mine) {
      mine.classList.add("mine");
      cards.prepend(mine);
    }
  }

  // Copy the commands of a card, where the clipboard can be written.
  if (navigator.clipboard) {
    for (const button of document.querySelectorAll(".dl-copy")) {
      button.hidden = false;
      const label = button.querySelector("span");
      button.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(button.dataset.copy);
          label.textContent = "Copied";
        } catch {
          label.textContent = "Select and copy";
        }
        setTimeout(() => { label.textContent = "Copy"; }, 1800);
      });
    }
  }
})();
