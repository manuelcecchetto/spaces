"""Exports one published space as a read-only web page anyone can open: share.py <space> [--page P --id ID --title T]
       [--out DIR] [--home HOME]

What it writes to DIR (default spike/out/<space>) is static: serve it with any file server. It holds
  - the browser build of the app's renderer (`web/dist/spaces_web*`, made once by build.sh and the same for every space);
  - share.json: the scripts the space needs (its folder, and every file they import, followed from the entry), the
    Lucide icons they name, the space's data as it is now, and the little the brain says that they read;
  - files/: the pictures (assets/, uploads/) the scripts and data name, and the app's fonts.
It only reads: the scripts from the published copy (<home>/live), the data from the running brain (`watch`).
Nothing else of the home goes in: no other space's data, no settings beyond the appearance and model names.
"""
import argparse, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
ap = argparse.ArgumentParser()
ap.add_argument("space")
ap.add_argument("--page"); ap.add_argument("--id"); ap.add_argument("--title")
ap.add_argument("--out")
ap.add_argument("--home", default=os.path.expanduser("~/Library/Application Support/Spaces"))
ap.add_argument("--icons", default=None, help="the Lucide icons (gpui-kit-assets' assets/icons)")
args = ap.parse_args()
live = os.path.join(args.home, "live")
space = args.space
if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", space) or not os.path.isfile(os.path.join(live, "spaces", space, "main.js")):
    sys.exit(f"no published space {space!r} in {live}")
out = args.out or os.path.join(HERE, "out", space)
icons = args.icons or next(
    (os.path.join(root, name, "assets", "icons") for root in [os.path.expanduser("~/.cargo/registry/src")] for sub in os.listdir(root)
     for name in [os.path.join(sub, n) for n in sorted(os.listdir(os.path.join(root, sub))) if n.startswith("gpui-kit-assets-")]), None)

def brain(method, params):
    got = subprocess.run(["node", os.path.join(REPO, "brain", "bin", "call.ts"), method, json.dumps(params)],
                         capture_output=True, text=True, env=dict(os.environ, SPACES_HOME=args.home))
    if got.returncode != 0: raise RuntimeError(f"{method}: {got.stderr.strip()}")
    return json.loads(got.stdout)

def topic(name):
    return brain("watch", {"topic": name, "rev": 0}).get("value")

# The spaces it is within, outermost first: their looks lie under its own, as in the window.
hints = topic("space-hints") or {}
within, at = [], (hints.get(space) or {}).get("within")
while at and at not in within and len(within) < 8:
    within.insert(0, at); at = (hints.get(at) or {}).get("within")

# The scripts: from the entry, the space's own files and its looks, every relative import, followed.
IMPORT = re.compile(r'''(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"'`]+)["']''')
files, todo, own = {}, [], set()
def want(rel):
    rel = os.path.normpath(rel)
    if rel in files or rel.startswith(".."): return
    path = os.path.join(live, rel)
    if not os.path.isfile(path): return
    with open(path, encoding="utf-8") as f: files[rel] = f.read()
    if rel.endswith(".js"): todo.append(rel)
entry = open(os.path.join(HERE, "web", "src", "entry.js"), encoding="utf-8").read()
for spec in IMPORT.findall(entry):
    if spec.startswith("."): want(spec)
want("gpui-shell.json")
want(f"spaces/{space}/main.js")
pages = os.path.join(live, "spaces", space, "pages")
if os.path.isdir(pages):
    for name in sorted(os.listdir(pages)):
        if name.endswith(".js"): want(f"spaces/{space}/pages/{name}")
def follow():
    while todo:
        rel = todo.pop()
        for spec in IMPORT.findall(files[rel]):
            if spec.startswith("."): want(os.path.join(os.path.dirname(rel), spec.split("?")[0]))
follow()
# What the space itself runs: only these name the data that goes in. The spaces it is within are loaded for their
# look alone, and their data (Home reads Meals', Workouts'…) stays home.
own = set(files)
for one in within: want(f"spaces/{one}/main.js")
follow()

# The data: every key of the store a script names, as it is now. Keys of other spaces a space reads (Home reads
# Meals') come along; nothing a script does not name does.
text = "\n".join(source for rel, source in files.items() if rel in own)
stored = {row["key"] for row in brain("data.keys", {})}
named = set(re.findall(r'["\']([a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9/-]*)["\']', text))
topics = {f"data/{key}": topic(f"data/{key}") for key in sorted(named & stored)}
# What the brain says that spaces read: the appearance and the models' names, nothing private of the settings.
settings = topic("settings") or {}
topics["settings"] = {"appearance": settings.get("appearance"), "model": settings.get("model"),
                      "models": [{"id": m.get("id"), "provider": m.get("provider"), "name": m.get("name")} for m in settings.get("models") or []]}
topics["window"] = topic("window")
topics["space-hints"] = {one: hints.get(one) for one in within + [space] if one in hints}
topics["updates"] = {one: v for one, v in (topic("updates") or {}).items() if one == space}

# Pictures: what the scripts and the data name under assets/ and uploads/, and the icons.
data_text = json.dumps(topics)
text = "\n".join(files.values())
binary = {}
for ref in sorted(set(re.findall(r'["\'`]((?:assets|uploads)/[^"\'`$\s]+\.(?:png|jpe?g|webp|gif|svg))', text + data_text))):
    src = os.path.join(args.home if ref.startswith("uploads/") else live, ref)
    if os.path.isfile(src):
        if ref.endswith(".svg"): files[ref] = open(src, encoding="utf-8").read()
        else: binary[f"/app/{ref}"] = src
# Pictures named by a pattern (`assets/groceries/${slug}.png`, `assets/logos/${file}.svg`) are in no string: take the
# folder the pattern is in, and the space's own assets folder.
folders = {os.path.join(live, d) for d in re.findall(r'`((?:assets)/[a-z0-9/-]+)/\$\{', text)} | {os.path.join(live, "assets", space)}
for root in sorted(folders):
    for base, _, names in os.walk(root):
        for name in names:
            rel = os.path.relpath(os.path.join(base, name), live)
            if name.endswith(".svg"): files[rel] = open(os.path.join(base, name), encoding="utf-8").read()
            elif name.endswith((".png", ".jpg", ".jpeg", ".webp")): binary[f"/app/{rel}"] = os.path.join(base, name)
words = set(re.findall(r'["\'`]([a-z][a-z0-9-]*)["\'`]', text + data_text))
if icons and os.path.isdir(icons):
    for name in os.listdir(icons):
        if name[:-4] in words:
            with open(os.path.join(icons, name), encoding="utf-8") as f: files["icons/" + name] = f.read()
fonts = os.path.join(live, "fonts")
for name in sorted(os.listdir(fonts)):
    if name.endswith((".ttf", ".otf")): binary[f"/fonts/{name}"] = os.path.join(fonts, name)

# Write it out: the build beside the share.
dist = os.path.join(HERE, "web", "dist")
if os.path.isdir(out): shutil.rmtree(out)
os.makedirs(os.path.join(out, "files"))
for name in ("index.html", "boot.js", "spaces_web.js", "spaces_web_bg.wasm"):
    shutil.copyfile(os.path.join(dist, name), os.path.join(out, name))
listing = {}
for n, (path, src) in enumerate(sorted(binary.items())):
    name = f"{n}{os.path.splitext(src)[1]}"
    shutil.copyfile(src, os.path.join(out, "files", name))
    listing[path] = f"files/{name}"
name = (hints.get(space) or {}).get("description", "").split(":")[0] or space
share = {"space": space, "within": within, "name": args.title if args.page is None and args.title else name,
         "page": args.page, "id": args.id, "title": args.title, "files": files, "binary": listing, "topics": topics}
with open(os.path.join(out, "share.json"), "w", encoding="utf-8") as f: json.dump(share, f, separators=(",", ":"))
# What a host sends compressed, compressed once here (`serve.mjs` sends the `.br`; a CDN would compress it itself).
if shutil.which("brotli"):
    for name in ("spaces_web_bg.wasm", "spaces_web.js", "share.json"):
        subprocess.run(["brotli", "-q", "9", "-f", "-o", os.path.join(out, name + ".br"), os.path.join(out, name)], check=True)
size = lambda p: os.path.getsize(p)
total = sum(size(os.path.join(base, n)) for base, _, ns in os.walk(out) for n in ns)
print(json.dumps({"out": out, "space": space, "within": within, "scripts": sum(1 for k in files if k.endswith(".js")),
                  "icons": sum(1 for k in files if k.startswith("icons/")), "pictures": len(listing),
                  "keys": [k for k in topics if k.startswith("data/")], "share.json": size(os.path.join(out, "share.json")), "total": total,
                  "sent_compressed": sum(size(os.path.join(out, n + (".br" if os.path.exists(os.path.join(out, n + ".br")) else ""))) for n in ("index.html", "boot.js", "spaces_web.js", "spaces_web_bg.wasm", "share.json")) + sum(size(os.path.join(out, "files", n)) for n in os.listdir(os.path.join(out, "files")))}))
