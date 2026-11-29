# One part alone, to look at while it is made: python3 site/parts/preview.py <part>
# Writes ~/Code/.worktrees/_scratch/product-page/preview/<part>/index.html (its sections of the first page, in the
# order its HOME names them) and one file per page it has, each whole (styles and scripts inline), served at
# http://127.0.0.1:8798/<part>/ . build.py is what makes the real site; this never touches site/dist.
import html, importlib, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.dirname(HERE)
sys.path.insert(0, SITE)
import draw  # noqa: E402
from parts import kit  # noqa: E402

OUT = os.path.expanduser("~/Code/.worktrees/_scratch/product-page/preview")
FIT = ('(()=>{const f=()=>{const n=innerWidth<=760,s=Math.min(1,(innerWidth-(n?16:40))/(n?1100:1600));'
       'document.documentElement.style.setProperty("--fit",Math.max(.1,s).toFixed(4))};f();addEventListener("resize",f)})()')


def read(*path):
    full = os.path.join(SITE, *path)
    return open(full).read() if os.path.exists(full) else ""


def page(name, title, body):
    part = importlib.import_module(f"parts.{name}")
    try:
        from parts import front
        bar, end = front.nav("/"), front.foot()
    except Exception:
        bar, end = '<header class="nav"><a class="brand" href="/"><span>Spaces</span></a></header>', ""
    if name == "front":
        bar, end = part.nav("/"), part.foot()
    css = read("style.css") + read("personas.css") + "".join(read("parts", f) for f in sorted(os.listdir(HERE)) if f.endswith(".css") and f[:-4] in (name, "front"))
    js = read("site.js") + "".join(read("parts", f) for f in sorted(os.listdir(HERE)) if f.endswith(".js") and f[:-3] in (name, "front"))
    return f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)}</title><meta name="robots" content="noindex">
<style>{css}</style><script>{FIT}</script>
</head><body>
{draw.sprite()}
{bar}
<main>
{body}
</main>
{end}
<script>{js}</script>
</body></html>
'''


if __name__ == "__main__":
    name = sys.argv[1]
    part = importlib.import_module(f"parts.{name}")
    out = os.path.join(OUT, name)
    os.makedirs(out, exist_ok=True)
    home = None
    files = [("index.html", f"{name}: its sections of the first page", lambda: home)]
    for one in getattr(part, "PAGES", []):
        files.append((one["path"].strip("/").replace("/", "-") + ".html", one["title"], one["body"]))
    for i, (file, title, body) in enumerate(files):
        # A page's icons are those drawn since the last sprite: make each body just before its own page.
        text = page(name, title, "\n".join(make() for make in getattr(part, "HOME", {}).values()) if i == 0 else body())
        if "—" in text:
            print(f"  ! an em dash in {file}")
        with open(os.path.join(out, file), "w") as f:
            f.write(text)
        print(f"  http://127.0.0.1:8798/{name}/{file}  {len(text):,} bytes")
