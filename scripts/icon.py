"""Draws the app icon: one stroke of white paint on asphalt black that loops once and runs on.

It is the painted line of usespaces.app (site/parts/story.js) where it loops in the first page's hero: the ring the
icon had until 2026-12-04, now with the line running through it. The stroke is thick and smooth so it still reads at
16 points. The tile has the bright rim of an iOS icon: strongest at the upper left, again at the lower right.

It writes assets/icon.png (1024 points: the drawing cut to Apple's tile, an 824-point rounded square, over a soft
shadow), assets/icon.icns, assets/windows/spaces.ico, and the tile alone for the app's home (seed/assets/spaces.png)
and the website (site/static: the icons of a browser tab and of a phone's home screen), and the iPhone app's icon
(ios/AppIcon.png). Needs Pillow.
Usage: python3 scripts/icon.py"""

import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
PNG, ICNS = ROOT / "assets" / "icon.png", ROOT / "assets" / "icon.icns"
SITE = ROOT / "site" / "static"
# Home draws the tile at 44 points: 88 pixels is that on a Retina screen, and an even half on a Windows screen at
# 100%, whose renderer shrinks a picture in one step (192 pixels came out jagged there, 2026-11-22).
MARKS = [(ROOT / "seed" / "assets" / "spaces.png", 88), (SITE / "icon-64.png", 64), (SITE / "icon-192.png", 192),
         (SITE / "apple-touch-icon.png", 180)]
FAVICON = SITE / "favicon.ico"
IOS = ROOT / "ios" / "AppIcon.png"
ICO = ROOT / "assets" / "windows" / "spaces.ico"
WATCH = ROOT / "watch" / "SpacesWatch" / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon.png"
TRAY = ROOT / "assets" / "tray.png"
S, TILE, RADIUS = 1024, (100, 100, 924, 924), 185
SIDE = TILE[2] - TILE[0]

# The scene is drawn at twice its size and brought down, which smooths every edge.
D = 2
VIEW = SIDE * D
# The ground, top and bottom, and the paint.
TOP, BOTTOM, PAINT = (28, 28, 32), (11, 11, 13), (255, 255, 255)
# The stroke, in the 1024 drawing's own points: where it starts, then cubic curves (two handles and an end each).
# It comes in from the left edge, loops once to the upper right and leaves by the lower right corner.
START = (60, 560)
CURVES = [((300, 700), (560, 740), (700, 640)), ((840, 540), (800, 330), (620, 310)),
          ((440, 290), (330, 440), (420, 600)), ((500, 740), (760, 850), (980, 930))]
WIDTH = 62


def times(mask, f):
    return mask.point(lambda v: round(v * f))


# The mark alone, where there is no tile (the menu bar, the site's bar, the deck): the same loop with shorter tails.
# site/parts/story.py and the deck draw this path as SVG; keep them the same.
MARK_START = (190, 600)
MARK_CURVES = [((340, 680), (560, 730), (700, 640)), ((840, 540), (800, 330), (620, 310)),
               ((440, 290), (330, 440), (420, 600)), ((480, 710), (640, 800), (820, 870))]
MARK_BOX = (150, 225, 870, 945)  # a square round it


def along(start, curves):
    points, at = [], start
    for one, two, end in curves:
        for i in range(200):
            t = i / 200
            points.append(tuple((1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
                                for a, b, c, d in zip(at, one, two, end)))
        at = end
    return points + [at]


def tray(size=36, width=78):
    """The menu bar's mark: the loop in black on nothing, which macOS tints (a template picture)."""
    big = size * 8
    mask = Image.new("L", (big, big), 0)
    k = big / (MARK_BOX[2] - MARK_BOX[0])
    draw, r = ImageDraw.Draw(mask), width * k / 2
    for x, y in along(MARK_START, MARK_CURVES):
        x, y = (x - MARK_BOX[0]) * k, (y - MARK_BOX[1]) * k
        draw.ellipse((x - r, y - r, x + r, y + r), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.putalpha(mask.resize((size, size), Image.LANCZOS))
    return out


def scene():
    """The square drawing: the ground and the stroke on it."""
    out = Image.new("RGB", (1, 256))
    out.putdata([tuple(round(a + (b - a) * y / 255) for a, b in zip(TOP, BOTTOM)) for y in range(256)])
    out = out.resize((VIEW, VIEW), Image.BILINEAR)
    k = VIEW / SIDE
    place = lambda p: ((p[0] - TILE[0]) * k, (p[1] - TILE[1]) * k)
    points = [place(p) for p in along(START, CURVES)]
    draw, r = ImageDraw.Draw(out), WIDTH * k / 2
    for x, y in points:  # discs along the path: round ends and joins, and no seams where the curve turns
        draw.ellipse((x - r, y - r, x + r, y + r), fill=PAINT)
    return out.resize((SIDE, SIDE), Image.LANCZOS)


def rounded(inset=0.0, size=SIDE):
    """The tile's shape as a mask, drawn `inset` points inside its edge."""
    mask = Image.new("L", (size * 4, size * 4), 0)
    box = (inset * 4, inset * 4, (size - inset) * 4 - 1, (size - inset) * 4 - 1)
    ImageDraw.Draw(mask).rounded_rectangle(box, (RADIUS - inset) * 4, fill=255)
    return mask.resize((size, size), Image.LANCZOS)


def rim(tile):
    """The edge of an iOS icon: a thin line of light inside the tile's edge, bright at the upper left, less at the
    lower right, nearly gone at the two other corners, with a wider, softer glow behind the brightest part."""
    along = Image.new("L", (256, 256))
    along.putdata([round(255 * (0.07 + (0.93 if d < 0 else 0.5) * abs(d) ** 1.6))
                   for y in range(256) for x in range(256) for d in [(x + y) / 255 - 1]])
    along = along.resize((SIDE, SIDE), Image.BICUBIC)
    line = ImageChops.multiply(ImageChops.subtract(rounded(), rounded(3.2)), along)
    glow = ImageChops.multiply(ImageChops.subtract(rounded(), rounded(16)).filter(ImageFilter.GaussianBlur(9)), along)
    tile.paste((255, 255, 255), (0, 0), times(glow, 0.26))
    tile.paste((255, 255, 255), (0, 0), line)
    return tile


def tile():
    """The drawing in the tile's shape, alone."""
    out = rim(scene()).convert("RGBA")
    out.putalpha(rounded())
    return out


def icon(mark):
    out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shadow = Image.new("L", (S, S), 0)
    shadow.paste(times(mark.getchannel("A"), 0.32), (TILE[0], TILE[1] + 10))
    out.putalpha(shadow.filter(ImageFilter.GaussianBlur(14)))
    out.alpha_composite(mark, TILE[:2])
    return out


def icns(png):
    with tempfile.TemporaryDirectory() as temp:
        iconset = Path(temp) / "icon.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            for scale in (1, 2):
                name = f"icon_{size}x{size}{'@2x' if scale == 2 else ''}.png"
                png.resize((size * scale,) * 2, Image.LANCZOS).save(iconset / name)
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(ICNS)], check=True)


if __name__ == "__main__":
    mark = tile()
    made = icon(mark)
    made.save(PNG, optimize=True)
    icns(made)
    for path, size in MARKS:
        mark.resize((size, size), Image.LANCZOS).save(path, optimize=True)
    mark.resize((48, 48), Image.LANCZOS).save(FAVICON, sizes=[(16, 16), (32, 32), (48, 48)])
    made.resize((256, 256), Image.LANCZOS).save(ICO, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    # The iPhone's icon is the scene alone, square and opaque: iOS cuts its corners and draws no rim of ours. The App
    # Store takes one picture of 1024 pixels, from which actool makes every size (scripts/ipa.sh).
    scene().resize((1024, 1024), Image.LANCZOS).save(IOS, optimize=True)
    scene().resize((1024, 1024), Image.LANCZOS).save(WATCH, optimize=True)
    tray().save(TRAY, optimize=True)
    print(*(p.relative_to(ROOT) for p in [PNG, ICNS, ICO, FAVICON, IOS, *(path for path, _ in MARKS)]))
