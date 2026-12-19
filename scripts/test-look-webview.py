"""macOS: after cargo build and npm --prefix brain ci, run with Python 3 + Pillow."""
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

from PIL import Image, ImageStat

root = Path(__file__).resolve().parents[1]
binary = root / "target/debug/spaces"
assert binary.is_file() and (root / "brain/node_modules").is_dir()
out = Path(tempfile.mkdtemp(prefix="look-", dir=root / "target"))
print(out, flush=True)
# Keep the Unix socket path short even in a long worktree. Never reuse a home.
home = root / "h"
assert len(os.fsencode(home / "brain.sock")) < 104
shutil.copytree(root / "seed", out / "seed")
shutil.copytree(root / "brain/src", out / "brain/src")
(out / "brain/node_modules").symlink_to(root / "brain/node_modules")
shutil.copy(root / "brain/package.json", out / "brain")
web = out / "seed/spaces/probe/web"
web.mkdir(parents=True)
(web / "index.html").write_text("""<!doctype html>
<style>body {background:#1644ce; margin:0} header {background:#28baa0;height:12vh}</style>
<header></header>""")
(out / "seed/main.js").write_text('export { default } from "./spaces/probe/main.js";')
(web.parent / "main.js").write_text("""
import { View, div } from "gpui-kit";
import { Popup } from "gpui-base";
import { ready } from "host";
import { data } from "../../lib/brain.js";
import { Page } from "../../lib/page.js";
export const fill = true;
export default class Probe extends View {
  init(_, cx) {
    this.page = cx.new(Page, {space:"probe"});
    this.count = 0;
    data.follow(cx, "probe/count", (n,cx) => { this.count = n; });
  }
  render(cx) {
    ready("window");
    const layer = (id, x, color) => div().absolute().left(x).top(100)
      .child(Popup.new(id, div().w(1).h(0)).anchor("top_center")
        .content(div().w(200).h(140).rounded(24).bg(color)));
    const frame = div().relative().size_full().bg("#222222").child(div().absolute().top(160).left(0).right(0).bottom(0).child(this.page));
    if (this.count >= 1) frame.child(layer("first", 320, "#ef3520"));
    if (this.count >= 2) frame.child(layer("second", 460, "#f7de19"));
    return frame;
  }
}
""")

env = dict(os.environ, SPACES_HOME=str(home), SPACES_BRAIN_DIR=str(out / "brain"),
           PI_CODING_AGENT_DIR=str(home / "pi"))


def call(method, **params):
    reply = subprocess.check_output(["node", "brain/bin/call.ts", method, json.dumps(params)],
                                    cwd=root, env=env, timeout=20)
    return json.loads(reply)


def run():
    with (out / "run.log").open("w") as log:
        proc = subprocess.Popen([binary], cwd=root, env=env, stdout=log, stderr=log)
        try:
            deadline = time.monotonic() + 30
            while not (home / "brain.sock").is_socket():
                assert proc.poll() is None and time.monotonic() < deadline, "see run.log"
                time.sleep(.1)
            for n in [0, 1, 2, "stage"]:
                if n == "stage":
                    answer = call("app.look", space="probe", width=800)
                else:
                    call("data.set", key="probe/count", value=n)
                    time.sleep(.5)
                    answer = call("app.look")
                jpeg = answer.get("value", answer)["jpeg"]
                buf = base64.b64decode(jpeg.split(",")[-1])
                (out / f"{n}.jpg").write_bytes(buf)

        finally:
            proc.terminate()
            proc.wait(timeout=10)


home.mkdir()
try:
    (home / "pi").mkdir()
    (home / "config.json").write_text('{"onboarded":true}')
    run()
finally:
    home.rename(out / "home")

# Measure the page edge in the control: app.look scales the whole desktop to fit.
control = Image.open(out / "0.jpg")
scale = next(y for y in range(control.height) if control.getpixel((40, y))[1] > 120) / 160
colors = {"page": (39, 186, 160), "red": (239, 53, 32), "yellow": (247, 222, 25)}
failures = []
for name in [0, 1, 2, "stage"]:
    image = Image.open(out / f"{name}.jpg")
    n = 2 if name == "stage" else name
    if name == "stage":
        scale = image.width / 800
    # Top strip and page overlap, including where both popups overlap each other.
    for x, expected in [(260, "red" if n else "page"), (390, "yellow" if n == 2 else "red" if n else "page"),
                        (500, "yellow" if n == 2 else "page"), (600, "page")]:
        for y in ([125, 185] if expected != "page" else [185]):
            u, v = round(x * scale), round(y * scale)
            patch = image.crop((u - 4, v - 4, u + 5, v + 5))
            actual = tuple(round(c) for c in ImageStat.Stat(patch).mean)
            print(name, x, y, expected, actual)
            if any(abs(a - b) > 10 for a, b in zip(actual, colors[expected])):
                failures.append((name, x, y))
assert not failures, failures
