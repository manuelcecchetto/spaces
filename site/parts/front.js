// The one action, on every page: each "Download" (a[data-get]) names the visitor's system and points at its file
// ("Download for Windows", the installer). Where the system is not one Spaces is built for, or cannot be told for
// sure (an iPhone, an iPad, Android, ChromeOS, an Intel Mac, a computer on ARM), it stays "Download" and leads to the
// download page, which lists every system. Wrong is worse than plain: when in doubt, nothing changes. The button keeps
// the room of its longest label (front.css), so nothing moves when the words change.
(() => {
  const bar = document.querySelector("[data-builds]");
  if (!bar) return;
  let files;
  try { files = JSON.parse(bar.getAttribute("data-builds")); } catch { return; }
  const NAMES = { mac: "Mac", windows: "Windows", linux: "Linux" };

  const name = (system) => {
    if (!files[system]) return;
    document.querySelectorAll("a[data-get]").forEach((a) => {
      const label = a.querySelector("span");
      if (!label) return;
      // "Download" stays its own word: a narrow bar keeps it and leaves the system out (front.css).
      const words = document.createElement("span");
      const more = document.createElement("span");
      more.className = "fr-for";
      more.textContent = ` for ${NAMES[system]}`;
      words.append("Download", more);
      label.replaceChildren(words);
      a.href = files[system];
      a.setAttribute("download", "");
    });
  };

  // An Apple GPU is what tells an Apple silicon Mac in Safari and Firefox, whose user agent says "Intel" on every Mac:
  // only Apple's own GPUs decode ASTC textures there. No WebGL, or no ASTC, and the button stays as it is.
  const appleGpu = () => {
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      const yes = !!gl && gl.getSupportedExtensions().includes("WEBGL_compressed_texture_astc");
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      return yes;
    } catch { return false; }
  };

  const ua = navigator.userAgent;
  const data = navigator.userAgentData;
  // A phone or a tablet first: an iPad asks for desktop pages with a Mac's user agent, but it has touch.
  if (/iPhone|iPad|iPod|Android|CrOS/i.test(ua) || (data && data.mobile)) return;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return;

  if (data && data.platform && data.getHighEntropyValues) {
    // Chrome, Edge and the browsers built on them say the system and its processor when asked.
    data.getHighEntropyValues(["architecture", "bitness"]).then((v) => {
      const arm = v.architecture === "arm";
      const x64 = v.architecture === "x86" && v.bitness === "64";
      if (data.platform === "macOS" && arm) name("mac");
      else if (data.platform === "Windows" && x64) name("windows");
      else if (data.platform === "Linux" && x64) name("linux");
    }).catch(() => {});
    return;
  }
  if (/Macintosh|Mac OS X/.test(ua)) { if (appleGpu()) name("mac"); return; }
  if (/Windows NT/.test(ua) && /Win64|WOW64|x64/.test(ua) && !/ARM/i.test(ua)) { name("windows"); return; }
  if (/Linux x86_64/.test(ua)) name("linux");
})();
