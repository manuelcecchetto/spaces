"""Draws the app icon: a circle painted on a city pavement, a space marked out on the ground.

The pavement is drawn flat, from above (slabs, their joints, the painted ring), then seen through a camera that stands
back and looks down at it, so the ring lies on the ground as an ellipse and the joints run away from the eye. Light
falls from the upper left. The tile has the bright rim of an iOS icon: strongest at the upper left, again at the
lower right, almost nothing between.

It writes assets/icon.png (1024 points: the drawing cut to Apple's tile, an 824-point rounded square, over a soft
shadow), assets/icon.icns, and the tile alone for the app's home (seed/assets/spaces.png) and the website
(site/static: the mark in its bar, the icons of a browser tab and of a phone's home screen), and the iPhone app's
icon (ios/AppIcon.png). Needs Pillow.
Usage: python3 scripts/icon.py"""

import math
import random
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
S, TILE, RADIUS = 1024, (100, 100, 924, 924), 185
SIDE = TILE[2] - TILE[0]

# The scene is drawn at twice its size and brought down, which smooths every edge.
D = 2
VIEW = SIDE * D
# The camera: how far it stands from the middle of the ring (in metres, say), how high it looks down from, how far
# it has walked round the ring (so the joints run across the picture, not along it), and how long its lens is.
DISTANCE, ELEVATION, TURN, LENS = 10.0, math.radians(37), math.radians(-27), 2.0 * VIEW
# The ring: its outer and inner edge. The slabs: their side, where a joint falls from the ring's middle, a joint's width.
OUTER, INNER = 1.86, 1.42
SLAB, SHIFT, JOINT = 2.7, (0.95, 1.2), 0.036
# How many pixels of the flat drawing a metre is.
PPM = 300

STONE, GAP, EDGE, PAINT, WORN = (58, 58, 61), (18, 18, 20), (88, 88, 91), (250, 250, 249), (236, 236, 234)


def cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def unit(v):
    length = math.sqrt(sum(c * c for c in v))
    return tuple(c / length for c in v)


def ground(px, py):
    """Where on the ground (x, z) the camera sees the point (px, py) of its picture."""
    eye = (-DISTANCE * math.cos(ELEVATION) * math.sin(TURN), DISTANCE * math.sin(ELEVATION),
           -DISTANCE * math.cos(ELEVATION) * math.cos(TURN))
    forward = unit(tuple(-c for c in eye))
    right = unit(cross((0, 1, 0), forward))
    up = cross(forward, right)
    # The ring's middle is drawn a little under the picture's: the far half of a circle on the ground looks smaller.
    x, y = px - VIEW / 2, VIEW * 0.482 - py
    ray = tuple(forward[i] * LENS + right[i] * x + up[i] * y for i in range(3))
    t = -eye[1] / ray[1]
    return eye[0] + t * ray[0], eye[2] + t * ray[2]


def solve(rows, values):
    """Solves a small linear system by elimination."""
    n = len(values)
    m = [row[:] + [value] for row, value in zip(rows, values)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(m[r][col]))
        m[col], m[pivot] = m[pivot], m[col]
        for r in range(n):
            if r != col:
                f = m[r][col] / m[col][col]
                m[r] = [a - f * b for a, b in zip(m[r], m[col])]
    return [m[i][n] / m[i][i] for i in range(n)]


def camera():
    """The flat drawing's extent on the ground (left, far, width, height in pixels) and the eight numbers with
    which Pillow finds, for a point of the picture, its point in the flat drawing."""
    corners = [(0, 0), (VIEW, 0), (VIEW, VIEW), (0, VIEW)]
    seen = [ground(*corner) for corner in corners]
    left, right = min(p[0] for p in seen) - 0.3, max(p[0] for p in seen) + 0.3
    near, far = min(p[1] for p in seen) - 0.3, max(p[1] for p in seen) + 0.3
    rows, values = [], []
    for (x, y), (gx, gz) in zip(corners, seen):
        u, v = (gx - left) * PPM, (far - gz) * PPM
        rows += [[x, y, 1, 0, 0, 0, -x * u, -y * u], [0, 0, 0, x, y, 1, -x * v, -y * v]]
        values += [u, v]
    return (left, far, round((right - left) * PPM), round((far - near) * PPM)), solve(rows, values)


def pavement(extent):
    """The ground from above: the slabs, each a shade of its own, their joints, and the ring painted over them.
    Returns the drawing and the ring alone."""
    left, far, width, height = extent
    at = lambda gx, gz: ((gx - left) * PPM, (far - gz) * PPM)
    rnd = random.Random(4)
    flat = Image.new("RGB", (width, height), STONE)
    joints = Image.new("L", (width, height), 0)
    draw, cut = ImageDraw.Draw(flat), ImageDraw.Draw(joints)
    columns = range(math.floor((left - SHIFT[0]) / SLAB), math.ceil((left + width / PPM - SHIFT[0]) / SLAB) + 1)
    rows = range(math.floor((far - height / PPM - SHIFT[1]) / SLAB), math.ceil((far - SHIFT[1]) / SLAB) + 1)
    for i in columns:
        for j in rows:
            shade = rnd.randint(-7, 7)
            x0, y1 = at(SHIFT[0] + i * SLAB, SHIFT[1] + j * SLAB)
            x1, y0 = at(SHIFT[0] + (i + 1) * SLAB, SHIFT[1] + (j + 1) * SLAB)
            draw.rectangle((x0, y0, x1, y1), tuple(c + shade for c in STONE))
    half = JOINT * PPM / 2
    for i in columns:
        x = at(SHIFT[0] + i * SLAB, 0)[0]
        draw.rectangle((x - half, 0, x + half * 2.2, height), EDGE)  # the next slab's edge catches the light
        draw.rectangle((x - half, 0, x + half, height), GAP)
        cut.rectangle((x - half, 0, x + half, height), 255)
    for j in rows:
        y = at(0, SHIFT[1] + j * SLAB)[1]
        draw.rectangle((0, y - half, width, y + half * 2.2), EDGE)
        draw.rectangle((0, y - half, width, y + half), GAP)
        cut.rectangle((0, y - half, width, y + half), 255)
    ring = Image.new("L", (width, height), 0)
    stroke = ImageDraw.Draw(ring)
    cx, cy = at(0, 0)
    stroke.ellipse((cx - OUTER * PPM, cy - OUTER * PPM, cx + OUTER * PPM, cy + OUTER * PPM), 255)
    stroke.ellipse((cx - INNER * PPM, cy - INNER * PPM, cx + INNER * PPM, cy + INNER * PPM), 0)
    # The paint sinks a little into the joints it crosses.
    paint = Image.composite(Image.new("RGB", (width, height), WORN), Image.new("RGB", (width, height), PAINT), joints)
    flat.paste(paint, (0, 0), ring)
    return flat, ring


def times(mask, f):
    return mask.point(lambda v: round(v * f))


def pool(cx, cy, radius, size=VIEW):
    """A round pool of light as a mask: white in its middle at (cx, cy), black from `radius` outwards."""
    # Pillow's gradient reaches black only in its corners: at the middle of an edge it is still 74.
    spot = ImageChops.invert(Image.radial_gradient("L")).point(lambda v: max(0, round((v - 74) * 255 / 181)))
    spot = spot.resize((round(radius * 2),) * 2, Image.BICUBIC)
    out = Image.new("L", (size, size), 0)
    out.paste(spot, (round(cx - radius), round(cy - radius)))
    return out


def scene():
    """The pavement as the camera sees it, lit, at the tile's size."""
    extent, numbers = camera()
    flat, ring = pavement(extent)
    seen = flat.transform((VIEW, VIEW), Image.PERSPECTIVE, numbers, Image.BICUBIC)
    mark = ring.transform((VIEW, VIEW), Image.PERSPECTIVE, numbers, Image.BICUBIC)
    # The paint has a thickness: it shades the ground under its lower right, and its upper edge catches the light.
    shade = ImageChops.offset(mark, 5 * D, 8 * D).filter(ImageFilter.GaussianBlur(6 * D))
    seen.paste((0, 0, 0), (0, 0), times(ImageChops.subtract(shade, mark), 0.5))
    seen.paste((255, 255, 255), (0, 0), times(ImageChops.subtract(mark, ImageChops.offset(mark, 2 * D, 3 * D)), 0.9))
    seen.paste((176, 176, 178), (0, 0), times(ImageChops.subtract(mark, ImageChops.offset(mark, -2 * D, -3 * D)), 0.6))
    # Morning light from the upper left, falling off towards the lower right. The paint stays white in the shade,
    # where the stone goes dark, so it is lit apart: a little of the same fall, none of the glow.
    dark = Image.new("RGB", (VIEW, VIEW), (0, 0, 0))
    fall = pool(VIEW * 0.2, VIEW * 0.1, VIEW * 1.75)
    paint = Image.composite(seen, dark, fall.point(lambda v: 208 + round(v * 0.185)))
    seen = Image.composite(seen, dark, fall.point(lambda v: 96 + round(v * 0.62)))
    seen = ImageChops.screen(seen, Image.merge("RGB", [times(pool(VIEW * 0.1, VIEW * 0.02, VIEW * 0.8), 0.22)] * 3))
    seen.paste(paint, (0, 0), mark)
    # A grain too fine to see as dots.
    grain = Image.effect_noise((VIEW, VIEW), 6).convert("RGB")
    seen = ImageChops.add(seen, grain, 1, -128)
    return seen.resize((SIDE, SIDE), Image.LANCZOS)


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
    # The iPhone's icon is the scene alone, square and opaque: iOS cuts its corners and draws no rim of ours. The App
    # Store takes one picture of 1024 pixels, from which actool makes every size (scripts/ipa.sh).
    scene().resize((1024, 1024), Image.LANCZOS).save(IOS, optimize=True)
    print(*(p.relative_to(ROOT) for p in [PNG, ICNS, FAVICON, IOS, *(path for path, _ in MARKS)]))
