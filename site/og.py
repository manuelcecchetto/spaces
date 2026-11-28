# Draws static/og.jpg, the picture a link to usespaces.app is shown with (1200 by 630): python3 site/og.py
#
# It is the last call of a page without its button: the circle on the pavement, the app's icon and the tagline in it.
# The page is put together here from the site's own drawing and stylesheet, and Chrome takes the picture, so the
# picture changes when they do. Needs Google Chrome and Pillow.
import os, subprocess, tempfile

from PIL import Image

import draw
import words as W

HERE = os.path.dirname(os.path.abspath(__file__))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
GROUND = dict(draw.CALL_GROUND, box=(0, 0, 1200, 630), ring_at=(600, 70, 580))

PAGE = f'''<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="file://{HERE}/style.css">
<style>
  html, body {{ width: 1200px; height: 630px; overflow: hidden; background: #0f0f11; }}
  .og {{ position: relative; width: 1200px; height: 630px; display: grid; place-items: center; text-align: center; color: #fff; isolation: isolate; }}
  .og > .ground {{ z-index: -1; inset: 0; width: 100%; height: 100%; }}
  .og .brand {{ justify-content: center; font-size: 30px; gap: 14px; margin-bottom: 26px; }}
  .og h1 {{ font-size: 112px; line-height: .95; font-weight: 700; letter-spacing: -.05em; }}
  .og p {{ margin-top: 28px; font-size: 26px; color: #ffffffb3; }}
</style></head><body>
<div class="og">{draw.ground("og-ground", **GROUND)}
  <div><div class="brand"><img src="file://{HERE}/static/icon-192.png" width="52" height="52" alt=""><span>{W.NAME}</span></div>
  <h1>{W.HERO["headline"]}</h1><p>{W.SITE.removeprefix("https://")}</p></div>
</div></body></html>'''

with tempfile.TemporaryDirectory() as temp:
    page, shot = os.path.join(temp, "og.html"), os.path.join(temp, "og.png")
    with open(page, "w") as out:
        out.write(PAGE)
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                    f"--user-data-dir={os.path.join(temp, 'profile')}", "--window-size=1200,630", f"--screenshot={shot}",
                    f"file://{page}"], check=True, capture_output=True, timeout=60)
    picture = Image.open(shot).convert("RGB")
    assert picture.size == (1200, 630), picture.size
    target = os.path.join(HERE, "static", "og.jpg")
    picture.save(target, quality=86, optimize=True, progressive=True)
    print(f"static/og.jpg ({os.path.getsize(target):,} bytes)")
