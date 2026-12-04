# Draws static/og.jpg, the picture a link to usespaces.app is shown with (1200 by 630): python3 site/og.py
#
# It is the first page's hero at the size of a card: the tagline in Allo with the painted line under it. Chrome takes
# the picture. Needs Google Chrome and Pillow.
import os, subprocess, tempfile

from PIL import Image

import words as W

HERE = os.path.dirname(os.path.abspath(__file__))
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

# The story look at the size of a card: asphalt black, Allo, the headline, and the painted line under it that loops
# off to the right as it does in the first page's hero.
PAGE = f'''<!doctype html><html><head><meta charset="utf-8">
<style>
  @font-face {{ font-family: "Allo"; font-weight: 100 900; src: url("file://{HERE}/fonts/Allo.woff2") format("woff2"); }}
  * {{ margin: 0; box-sizing: border-box; }}
  html, body {{ width: 1200px; height: 630px; overflow: hidden; background: #0e0e10; color: #fff; font-family: "Allo"; -webkit-font-smoothing: antialiased; }}
  .brand {{ position: absolute; left: 64px; top: 52px; display: flex; align-items: center; gap: 12px; font-size: 30px; font-weight: 600; letter-spacing: -.02em; }}
  h1 {{ position: absolute; left: 56px; top: 150px; font-size: 176px; line-height: .88; font-weight: 700; letter-spacing: -.036em; }}
  p {{ position: absolute; left: 64px; bottom: 50px; font-size: 26px; color: #ffffff9c; }}
  svg.line {{ position: absolute; inset: 0; }}
</style></head><body>
<div class="brand"><svg viewBox="150 262 720 650" width="46" height="42"><path d="M 190 600 C 340 680, 560 730, 700 640 C 840 540, 800 330, 620 310 C 440 290, 330 440, 420 600 C 480 710, 640 800, 820 870" fill="none" stroke="#fff" stroke-width="74" stroke-linecap="round" stroke-linejoin="round"/></svg>{W.NAME}</div>
<h1>Your last<br>software.</h1>
<p>{W.SITE.removeprefix("https://")}</p>
<svg class="line" viewBox="0 0 1200 630" width="1200" height="630"><defs><filter id="r" x="-5%" y="-5%" width="110%" height="110%">
<feTurbulence type="fractalNoise" baseFrequency="0.01" numOctaves="2" seed="11"/><feDisplacementMap in="SourceGraphic" scale="8" xChannelSelector="R" yChannelSelector="G"/></filter></defs>
<path filter="url(#r)" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"
 d="M 66 478 L 730 478 C 830 478, 850 520, 930 545 C 1040 580, 1150 560, 1140 480 C 1132 415, 1010 425, 1020 510 C 1028 580, 1130 600, 1230 660"/></svg>
</body></html>'''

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
