"""Draws the picture behind the disk image's window: the icon's pavement seen from straight above, with a ring
painted where the Applications folder stands and a painted arrow leading to it from the app. A space marked out on
the ground, as the icon is, and the place the app goes.

The window's size and the icons' spots are scripts/dmg_layout.py, which scripts/dmg_settings.py places them by. It writes
assets/dmg/background.png and background@2x.png, which dmgbuild joins into one picture for both kinds of screen.
The words are set in the system font, so it needs a Mac, and Pillow.
Usage: python3 scripts/dmg_art.py"""

import random
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

from dmg_layout import APP, BLEED, FOLDER, ICON, W, WORDS
from dmg_layout import H as SEEN

H = SEEN + BLEED

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "dmg"
# The ring holds the folder and its name under it, so its middle is a little lower than the icon's.
RING, BAND, DROP = 112, 13, 12
# The joints are laid so that none runs through the words or a name under an icon.
SLAB, SHIFT = 240, (90, 108)
# Finder writes the icons' names in black on a light Mac and in white on a dark one, and a picture cannot know
# which: the stone is the grey on which both read equally well (about 4.5 to 1).
STONE, GAP, EDGE, PAINT = (121, 121, 123), (58, 58, 60), (150, 150, 152), (250, 250, 248)
FONT = "/System/Library/Fonts/SFNS.ttf"
# The system font's width, optical size, grade and weight.
AXES = [100, 28, 400, 560]
# Drawn at this many times its size and brought down, which smooths every edge.
OVER = 2


def pool(size, cx, cy, radius):
    """A round pool of light as a mask: white in its middle, black from `radius` outwards."""
    spot = ImageChops.invert(Image.radial_gradient("L")).point(lambda v: max(0, round((v - 74) * 255 / 181)))
    spot = spot.resize((round(radius * 2),) * 2, Image.BICUBIC)
    out = Image.new("L", size, 0)
    out.paste(spot, (round(cx - radius), round(cy - radius)))
    return out


def times(mask, f):
    return mask.point(lambda v: round(v * f))


def draw(scale):
    k = scale * OVER
    size = (W * k, H * k)
    rnd = random.Random(7)
    ground = Image.new("RGB", size, STONE)
    pen = ImageDraw.Draw(ground)
    columns, rows = range(-1, W // SLAB + 2), range(-1, H // SLAB + 2)
    for i in columns:
        for j in rows:
            shade = rnd.randint(-4, 4)
            x, y = (SHIFT[0] + i * SLAB) * k, (SHIFT[1] + j * SLAB) * k
            pen.rectangle((x, y, x + SLAB * k, y + SLAB * k), tuple(c + shade for c in STONE))
    half = 1.1 * k
    for i in columns:
        x = (SHIFT[0] + i * SLAB) * k
        pen.rectangle((x - half, 0, x + half * 2.2, size[1]), EDGE)  # the next slab's edge catches the light
        pen.rectangle((x - half, 0, x + half, size[1]), GAP)
    for j in rows:
        y = (SHIFT[1] + j * SLAB) * k
        pen.rectangle((0, y - half, size[0], y + half * 2.2), EDGE)
        pen.rectangle((0, y - half, size[0], y + half), GAP)

    # What is painted on the ground: the ring, the arrow's dashes and head, and the words.
    paint = Image.new("L", size, 0)
    brush = ImageDraw.Draw(paint)
    cx, cy = FOLDER[0] * k, (FOLDER[1] + DROP) * k
    brush.ellipse((cx - RING * k, cy - RING * k, cx + RING * k, cy + RING * k), 255)
    inner = (RING - BAND) * k
    brush.ellipse((cx - inner, cy - inner, cx + inner, cy + inner), 0)
    y = APP[1] * k
    start, end = (APP[0] + ICON / 2 + 22) * k, (FOLDER[0] - RING - 20) * k
    head, dash, gap, thick = 15 * k, 13 * k, 9 * k, 3.5 * k
    x = start
    while x + dash <= end - head - gap / 2:
        brush.rounded_rectangle((x, y - thick, x + dash, y + thick), thick, fill=255)
        x += dash + gap
    brush.polygon([(end, y), (end - head, y - head * 0.62), (end - head, y + head * 0.62)], 255)
    words = ImageDraw.Draw(paint)
    font = ImageFont.truetype(FONT, 15 * k)
    font.set_variation_by_axes(AXES)
    text = "Drag Spaces to Applications"
    words.text((W * k / 2, WORDS * k), text, 235, font, anchor="mm")

    # The paint has a thickness: it shades the ground under its lower right.
    shade = ImageChops.offset(paint, 2 * k, 3 * k).filter(ImageFilter.GaussianBlur(3 * k))
    ground.paste((0, 0, 0), (0, 0), times(ImageChops.subtract(shade, paint), 0.4))
    # Light from the upper left, falling off towards the lower right; the paint keeps most of its white in the shade.
    dark = Image.new("RGB", size, (0, 0, 0))
    fall = pool(size, size[0] * 0.18, size[1] * 0.05, size[0] * 1.25)
    lit = Image.composite(ground, dark, fall.point(lambda v: 222 + round(v * 0.13)))
    white = Image.composite(Image.new("RGB", size, PAINT), dark, fall.point(lambda v: 240 + round(v * 0.06)))
    lit.paste(white, (0, 0), paint)
    grain = Image.effect_noise(size, 5).convert("RGB")
    lit = ImageChops.add(lit, grain, 1, -128)
    return lit.resize((W * scale, H * scale), Image.LANCZOS)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    draw(1).save(OUT / "background.png", optimize=True)
    draw(2).save(OUT / "background@2x.png", optimize=True)
    print(*(p.relative_to(ROOT) for p in sorted(OUT.glob("background*.png"))))
