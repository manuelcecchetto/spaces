"""The app's picture of a space beside the browser's: compare.py <name> <space> [--page P --id ID] [--clicks x,y ...]
Exports the share afresh (so both draw the same data), takes the app's own `look` of it (the brain's app.look, 1000
points wide, as the agent sees it) and a headless Chrome's of the served share at the same width and scale, then
writes shots/<name>-app.png, shots/<name>-web.png, shots/<name>-side.png (side by side, the same height) and prints
how far apart they are: the share of pixels whose colour differs by more than 24 of 255 on any channel.
Needs the share server on 127.0.0.1:8477 serving out/ (`python3 -m http.server 8477 --bind 127.0.0.1 -d out`)."""
import argparse, base64, io, json, os, subprocess, sys
from PIL import Image, ImageChops, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
HOME = os.path.expanduser("~/Library/Application Support/Spaces")
ap = argparse.ArgumentParser()
ap.add_argument("name"); ap.add_argument("space"); ap.add_argument("--page"); ap.add_argument("--id")
ap.add_argument("--clicks", nargs="*", default=[]); ap.add_argument("--width", type=int, default=1000)
ap.add_argument("--height", type=int, default=1400)
a = ap.parse_args()
shots = os.path.join(HERE, "shots"); os.makedirs(shots, exist_ok=True)

subprocess.run([sys.executable, os.path.join(HERE, "share.py"), a.space], check=True, stdout=subprocess.DEVNULL)
params = {"space": a.space, "width": a.width, **({"page": a.page} if a.page else {}), **({"id": a.id} if a.id else {})}
got = subprocess.run(["node", os.path.join(REPO, "brain", "bin", "call.ts"), "app.look", json.dumps(params)], capture_output=True, text=True, env=dict(os.environ, SPACES_HOME=HOME), check=True)
pages = [Image.open(io.BytesIO(base64.b64decode(p.split(",", 1)[-1]))).convert("RGB") for p in json.loads(got.stdout)["pages"]]
app = Image.new("RGB", (pages[0].width, sum(p.height for p in pages)))
y = 0
for p in pages: app.paste(p, (0, y)); y += p.height
scale = app.width / a.width
web_png = os.path.join(shots, f"{a.name}-web.png")
run = subprocess.run(["node", os.path.join(HERE, "shot.mjs"), f"http://127.0.0.1:8477/{a.space}/", web_png, str(a.width), str(a.height), str(scale), *a.clicks],
                     capture_output=True, text=True, env=dict(os.environ, PROFILE_DIR=HERE), timeout=150)
report = json.loads(run.stdout.strip().splitlines()[-1])
web = Image.open(web_png).convert("RGB")
# The browser shows a window's height; the app's picture is the whole space. Compare the part both have.
h = min(app.height, web.height)
app = app.crop((0, 0, app.width, h)); app.save(os.path.join(shots, f"{a.name}-app.png"))
web = web.crop((0, 0, web.width, h)); web.save(web_png)
diff = ImageChops.difference(app, web).point(lambda v: 255 if v > 24 else 0).convert("L")
changed = sum(1 for v in diff.get_flattened_data() if v) / (diff.width * diff.height)
side = Image.new("RGB", (app.width * 2 + 24, h + 40), (60, 60, 60))
side.paste(app, (0, 40)); side.paste(web, (app.width + 24, 40))
draw = ImageDraw.Draw(side)
draw.text((12, 12), "Spaces app (look)", fill=(255, 255, 255)); draw.text((app.width + 36, 12), "Browser (shared link)", fill=(255, 255, 255))
side.save(os.path.join(shots, f"{a.name}-side.png"))
out = {"name": a.name, "space": a.space, "page": a.page, "compared_px": [app.width, h], "differs": round(changed, 4), "times": report["times"], "logs": report["logs"]}
with open(os.path.join(shots, f"{a.name}.json"), "w") as f: json.dump(out, f)
print(json.dumps(out))
