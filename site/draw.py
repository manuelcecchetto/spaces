# What the parts of the site share when they draw: the icons and logos (as one hidden sprite per page), the pavement
# with its painted circle, the sidebar tree and small charts the hero's windows use (personas.py), and the invented
# figures of the examples' tiles (parts/product.py draws them). All of it is fictional (a company called Atlas, its
# product Tern, the people mara-lind, theo-brandt, ines-okafor and jon-vale). Never put real data here.
#
# Icons are the app's own set (Lucide, ISC, icons/LICENSE-LUCIDE). Logos of the AI providers are their real marks in
# one colour (logos/, from the MIT package @lobehub/icons-static-svg), and those of Apple, Windows, Linux and GitHub
# are Simple Icons' (CC0); they belong to their owners and are shown unaltered.
import math, os, random, re

HERE = os.path.dirname(os.path.abspath(__file__))
USED = []  # the icons and logos the page draws, in the order it first draws them: only those are put in the file


def ic(name, size=16, cls="ic"):
    if ("i", name) not in USED:
        USED.append(("i", name))
    return f'<svg class="{cls}" width="{size}" height="{size}" aria-hidden="true"><use href="#i-{name}"/></svg>'


def logo(name, size=22):
    if ("l", name) not in USED:
        USED.append(("l", name))
    return f'<svg class="logo" width="{size}" height="{size}" aria-hidden="true"><use href="#l-{name}"/></svg>'


def symbol(kind, name):
    folder = "icons" if kind == "i" else "logos"
    svg = open(os.path.join(HERE, folder, f"{name}.svg")).read()
    inner = " ".join(re.search(r"<svg[^>]*>(.*)</svg>", svg, re.S).group(1).split())
    inner = re.sub(r"<title>.*?</title>", "", inner)
    paint = ('fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
             if kind == "i" else 'fill="currentColor" fill-rule="evenodd"')
    return f'<symbol id="{kind}-{name}" viewBox="0 0 24 24" {paint}>{inner}</symbol>'


def sprite():
    """The icons and logos drawn since the last call, as the hidden <svg> a page starts with."""
    symbols = "".join(symbol(kind, name) for kind, name in USED)
    USED.clear()
    return f'<svg width="0" height="0" style="position:absolute" aria-hidden="true">{symbols}</svg>'


# ---------------------------------------------------------------------------------------------------------------------
# The window, as the app draws it: the sidebar of spaces and the Atlas space open.

TREE = [  # (depth, icon, name, mark): mark is "", "dot" (news), "ask" (a question waits) or "sel"
    (0, "map", "Atlas", "sel"),
    (1, "chart-line", "Analytics", ""),
    (2, "users", "Signups", ""),
    (1, "lightbulb", "Ideas", ""),
    (1, "mail", "Mail", "dot"),
    (1, "calendar", "Meetings", "dot"),
    (1, "git-pull-request", "PRs", "ask"),
    (1, "rocket", "Release", ""),
    (0, "heart", "Life", ""),
    (1, "footprints", "Running", "dot"),
    (1, "apple", "Diet", ""),
    (1, "wallet", "Money", ""),
    (1, "plane", "Lisbon trip", ""),
]


def continues(tree, i, level):
    """Whether a row at `level` follows row i before the tree climbs above it: the guide line goes on."""
    for depth, *_ in tree[i + 1:]:
        if depth < level:
            return False
        if depth == level:
            return True
    return False


def tree_html(tree=None):
    tree = tree or TREE
    rows = []
    for i, (depth, glyph, name, mark) in enumerate(tree):
        lines = [f'<span class="vline" style="left:{level * 20 - 2}px"></span>' for level in range(1, depth) if continues(tree, i, level)]
        if depth > 0:
            lines.append(f'<span class="elbow" style="left:{depth * 20 - 2}px"></span>')
            if continues(tree, i, depth):
                lines.append(f'<span class="vline" style="left:{depth * 20 - 2}px"></span>')
        if i + 1 < len(tree) and tree[i + 1][0] > depth:
            lines.append(f'<span class="down" style="left:{depth * 20 + 18}px"></span>')
        trail = {"dot": '<span class="dot"></span>', "ask": '<span class="dot ask"></span>'}.get(mark, "")
        cls = "row sel" if mark == "sel" else "row"
        rows.append(f'<div class="tr">{"".join(lines)}<div class="{cls}" style="margin-left:{depth * 20}px">'
                    f'{ic(glyph)}<span class="lbl">{name}</span>{trail}</div></div>')
    return "".join(rows)


# ---------------------------------------------------------------------------------------------------------------------
# The ground: the icon's scene at the size of the page. A pavement of square slabs seen from a camera that stands
# back and looks down at it, with one circle painted on it. Straight lines stay straight under such a camera, so a
# joint is four projected corners, and the ring is its two edges walked round.

def ground(name, box, ring_at, elevation=30.0, distance=7.0, inner=0.9, slab=0.42, turn=-27.0, fade=None, shadow=None,
           light=(0.2, 0.1), painted=False, anchor="xMidYMid"):
    """An <svg> of the pavement. `box` is its extent (left, top, right, bottom) in the units of what it lies under;
    `ring_at` is where the ring's middle is across, and where its far and its near edge are drawn. The ring's radius
    is 1 on the ground, `inner` the radius its paint starts at, `slab` a slab's side. `fade` (from, to) is where the
    far ground goes dark, top down; `shadow` (x, y, rx, ry) is what stands on it. A `painted` ring is laid when the
    page opens (style.css): its mask is a line along it, drawn from the left over the far side. `anchor` is the part of
    the box that stays in sight where the picture is cut to fill a shape of other proportions."""
    left, top, right, bottom = box
    cx, far_y, near_y = ring_at
    sin, cos = math.sin(math.radians(elevation)), math.cos(math.radians(elevation))
    lens = (near_y - far_y) / (sin * (1 / (distance - cos) + 1 / (distance + cos)))
    cy = far_y + lens * sin / (distance + cos)

    def see(x, z):
        depth = distance + z * cos
        return f"{cx + lens * x / depth:.1f} {cy - lens * z * sin / depth:.1f}"

    def circle(radius, steps=160):
        # From the left, over the far side: the order the paint is laid in when the page opens.
        return [see(-radius * math.cos(2 * math.pi * i / steps), radius * math.sin(2 * math.pi * i / steps)) for i in range(steps)]

    # How far the ground is seen: to the top of the box, or to where it has gone dark, and a little nearer than its bottom.
    seen = top if fade is None else fade[1]
    reach = (cy - seen) * distance / (lens * sin - (cy - seen) * cos)
    near = -(bottom - cy) * distance / (lens * sin + (bottom - cy) * cos) - 0.2
    wide = (right - left) * (distance + reach * cos) / lens
    angle = math.radians(turn)
    rnd = random.Random(7)

    def strip(axis, offset, width):
        """A band of the ground `width` wide along a joint, as the corners of what is seen of it."""
        nx, nz = (math.cos(angle), math.sin(angle)) if axis == 0 else (-math.sin(angle), math.cos(angle))
        dx, dz = -nz, nx
        if abs(dz) < 1e-6:
            return None
        t0, t1 = sorted(((near - offset * nz) / dz, (reach - offset * nz) / dz))
        corners = [(offset, t0), (offset, t1), (offset + width, t1), (offset + width, t0)]
        return "M" + "L".join(see(o * nx + t * dx, o * nz + t * dz) for o, t in corners) + "Z"

    count = math.ceil((wide + reach) / slab) + 2
    joints, edges = [], []
    for axis in (0, 1):
        for k in range(-count, count):
            joints.append(strip(axis, k * slab + 0.11, 0.0075))
            edges.append(strip(axis, k * slab + 0.11 + 0.0075, 0.004))
    # A slab in ten is a shade lighter or darker than its neighbours.
    odd = {True: [], False: []}
    for i in range(-count, count):
        for j in range(-count, count):
            if rnd.random() > 0.1:
                continue
            u, v = i * slab + 0.11, j * slab + 0.11
            corners = [(u, v), (u + slab, v), (u + slab, v + slab), (u, v + slab)]
            points = [(a * math.cos(angle) - b * math.sin(angle), a * math.sin(angle) + b * math.cos(angle)) for a, b in corners]
            across = [cx + lens * x / (distance + z * cos) for x, z in points]
            if all(near < z < reach for _, z in points) and max(across) > left and min(across) < right:
                odd[rnd.random() < 0.5].append("M" + "L".join(see(x, z) for x, z in points) + "Z")

    band = "M" + "L".join(circle(1)) + "ZM" + "L".join(reversed(circle(inner))) + "Z"
    middle = "M" + "L".join(circle((1 + inner) / 2)) + "Z"
    thick = lens * (1 - inner) / (distance - cos) * 2.2
    w, h = right - left, bottom - top
    # The line is a little longer than the ring, so no seam shows where its end meets its start.
    mask = "" if not painted else (
        f'<mask id="{name}-paint" maskUnits="userSpaceOnUse" x="{left}" y="{top}" width="{w}" height="{h}"><path class="paint" d="{middle}" '
        f'fill="none" stroke="#fff" stroke-width="{thick:.0f}" pathLength="1" stroke-dasharray="1.02 1"/></mask>')
    fading = "" if fade is None else (
        f'<linearGradient id="{name}-far" gradientUnits="userSpaceOnUse" x1="0" y1="{fade[1]}" x2="0" y2="{fade[0]}">'
        f'<stop offset="0" stop-color="#0f0f11"/><stop offset="1" stop-color="#0f0f11" stop-opacity="0"/></linearGradient>')
    stands = "" if shadow is None else (
        f'<ellipse cx="{shadow[0]}" cy="{shadow[1]}" rx="{shadow[2]}" ry="{shadow[3]}" fill="#000" opacity=".6" filter="url(#{name}-soft)"/>')
    return f"""<svg class="ground" id="{name}" viewBox="{left} {top} {w} {h}" width="{w}" height="{h}" preserveAspectRatio="{anchor} slice" aria-hidden="true">
<defs>
<radialGradient id="{name}-light" cx="{light[0]}" cy="{light[1]}" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".2"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<radialGradient id="{name}-dark" cx="{light[0]}" cy="{light[1]}" r="1.25"><stop offset=".35" stop-opacity="0"/><stop offset="1" stop-opacity=".34"/></radialGradient>
{fading}<filter id="{name}-soft" x="-30%" y="-200%" width="160%" height="500%"><feGaussianBlur stdDeviation="26"/></filter>
<filter id="{name}-under" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="9"/></filter>
{mask}</defs>
<rect x="{left}" y="{top}" width="{w}" height="{h}" fill="#303033"/>
<path d="{"".join(odd[True])}" fill="#fff" opacity=".035"/><path d="{"".join(odd[False])}" fill="#000" opacity=".13"/>
<path d="{"".join(j for j in joints if j)}" fill="#111113"/><path d="{"".join(e for e in edges if e)}" fill="#4b4b4f"/>
{stands}<g{' mask="url(#' + name + '-paint)"' if painted else ""}><path d="{band}" fill-rule="evenodd" fill="#000" opacity=".55" transform="translate(7 11)" filter="url(#{name}-under)"/>
<path d="{band}" fill-rule="evenodd" fill="#f6f6f4"/></g>
<rect x="{left}" y="{top}" width="{w}" height="{h}" fill="url(#{name}-light)"/><rect x="{left}" y="{top}" width="{w}" height="{h}" fill="url(#{name}-dark)"/>
{"" if fade is None else f'<rect x="{left}" y="{top}" width="{w}" height="{h}" fill="url(#{name}-far)"/>'}
</svg>"""


# Under the hero, in the stage's own units: the window (250 to 1350 across, 24 to 784 down) stands in the circle, whose
# far edge shows above it and whose near edge closes the hero. It reaches far up and to both sides, for the headline
# above the stage and for screens wider than it.
HERO_GROUND = dict(box=(-1600, -1900, 3200, 1000), ring_at=(800, -92, 946), inner=0.915, fade=(-120, -1050), shadow=(800, 800, 640, 46), painted=True)
# Under the last call: the circle alone, the call standing in it.
CALL_GROUND = dict(box=(0, 0, 1240, 640), ring_at=(620, 56, 590), elevation=29, inner=0.92, slab=0.5, light=(0.5, 0.0))
# Under the heading of every other page: the far side of the circle alone, rising over the lower edge like a horizon.
PAGE_GROUND = dict(box=(-400, 0, 2000, 560), ring_at=(800, 392, 1500), inner=0.915, fade=(330, 60), light=(0.5, 1.0), anchor="xMidYMax")

# ---------------------------------------------------------------------------------------------------------------------
# Small charts, shared by the widgets around the window and the tiles further down.

def columns(values, w, h, gap=4, cls="cbar", hot=None, radius=3):
    """A column chart in an SVG of w by h; `hot` is the index drawn in the accent."""
    top = max(values)
    width = (w - gap * (len(values) - 1)) / len(values)
    out = []
    for i, v in enumerate(values):
        bh = max(3, v / top * h)
        x = i * (width + gap)
        out.append(f'<rect style="--i:{i}" class="{cls}{" hot" if i == hot else ""}" x="{x:.1f}" y="{h - bh:.1f}" width="{width:.1f}" height="{bh:.1f}" rx="{radius}"/>')
    return f'<svg class="chart" viewBox="0 0 {w} {h}" width="{w}" height="{h}">{"".join(out)}</svg>'


def line(values, w, h, lo, hi, cls="cline", fill=True):
    """A line through the values, with a soft area under it; lo and hi are the bottom and top of the scale."""
    step = w / (len(values) - 1)
    pts = [(i * step, h - (v - lo) / (hi - lo) * h) for i, v in enumerate(values)]
    path = "M" + " L".join(f"{x:.1f} {y:.1f}" for x, y in pts)
    area = f'<path class="{cls}-area" d="{path} L{w} {h} L0 {h} Z"/>' if fill else ""
    end = pts[-1]
    return (f'<svg class="chart" viewBox="0 0 {w} {h}" width="{w}" height="{h}" preserveAspectRatio="none">{area}'
            f'<path class="{cls}" pathLength="1" d="{path}"/><circle class="{cls}-dot" cx="{end[0]:.1f}" cy="{end[1]:.1f}" r="3.5"/></svg>')


def ring(share, size, stroke, cls="ring"):
    r = (size - stroke) / 2
    c = 2 * math.pi * r
    return (f'<svg class="chart" viewBox="0 0 {size} {size}" width="{size}" height="{size}">'
            f'<circle class="{cls}-track" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none"/>'
            f'<circle class="{cls}" style="--s:{share:.4f}" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none" pathLength="1" '
            f'stroke-dasharray="{share:.4f} 1" transform="rotate(-90 {size / 2} {size / 2})" stroke-linecap="round"/></svg>')


def donut(parts, size, stroke):
    """Segments (share, css class) around a ring, with a small gap between them."""
    r = (size - stroke) / 2
    c = 2 * math.pi * r
    at, out = 0.0, []
    for i, (share, cls) in enumerate(parts):
        length = share - 3 / c
        out.append(f'<circle style="--i:{i}" class="{cls}" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none" pathLength="1" '
                   f'stroke-dasharray="{length:.4f} 1" stroke-dashoffset="{-at:.4f}" transform="rotate(-90 {size / 2} {size / 2})"/>')
        at += share
    return f'<svg class="chart" viewBox="0 0 {size} {size}" width="{size}" height="{size}">{"".join(out)}</svg>'


# ---------------------------------------------------------------------------------------------------------------------
# The dashboards floating beside the window: the life half of the same sidebar.


HABITS = [("Read 20 minutes", "1111011111111101111111"), ("No phone after 22:00", "1101101111011011111111"),
          ("Stretch", "0111011101111111011111"), ("Water, 2 litres", "1111111011111111111111")]


# ---------------------------------------------------------------------------------------------------------------------
# Tiles: spaces people make, each with the sentence that made it.


DAYS = [9, 31, 18, 12, 44, 27, 8, 22, 38, 15, 61, 19, 24, 11, 35, 17]  # without rent, Nov 1 to 16
MONEY = [("Rent", 820, "c1"), ("Groceries", 214, "c2"), ("Eating out", 126, "c3"), ("Transport", 58, "c4"), ("Other", 66, "c5")]
FOCUS = [[0, 1, 3, 4, 2, 1, 3, 4, 3, 1], [1, 2, 4, 4, 1, 0, 2, 3, 2, 0], [0, 3, 4, 3, 2, 1, 4, 4, 2, 1],
         [1, 2, 3, 2, 1, 1, 2, 3, 1, 0], [0, 1, 2, 3, 3, 2, 1, 1, 0, 0]]


NIGHTS = [("23:40", 6.6), ("23:05", 7.1), ("22:50", 7.4), ("00:30", 6.2), ("23:00", 7.8), ("22:40", 8.1), ("23:20", 7.0),
          ("23:35", 6.9), ("23:10", 7.3), ("22:55", 7.6), ("00:10", 6.4), ("23:25", 7.2), ("22:45", 7.9), ("23:15", 7.5)]
MEALS = [("08:10", "Oats, berries, yoghurt", 420), ("13:05", "Chicken, rice, greens", 690), ("16:30", "Apple, almonds", 180),
         ("20:15", "Salmon, potatoes", 550)]


AZULEJO = ('<svg class="tr-tiles" aria-hidden="true"><defs><pattern id="azulejo" width="28" height="28" patternUnits="userSpaceOnUse">'
           '<rect width="28" height="28" fill="#f7f8fb"/><path d="M14 2 L18 10 L26 14 L18 18 L14 26 L10 18 L2 14 L10 10 Z" fill="#1f4fa1"/>'
           '<circle cx="14" cy="14" r="2.6" fill="#f7f8fb"/><path d="M0 0h5a5 5 0 0 1-5 5zM28 0v5a5 5 0 0 1-5-5zM0 28v-5a5 5 0 0 1 5 5zM28 28h-5a5 5 0 0 1 5-5z" fill="#6f8fca"/>'
           '</pattern></defs><rect width="100%" height="100%" fill="url(#azulejo)"/></svg>')


# ---------------------------------------------------------------------------------------------------------------------

# The same for work: spaces that read from the tools a team already has.


def two_lines(now, before, w, h):
    """This week's line over last week's, on one scale."""
    lo, hi = min(now + before) - 6, max(now + before) + 4
    step = w / (len(now) - 1)

    def path(values):
        return "M" + " L".join(f"{i * step:.1f} {h - (v - lo) / (hi - lo) * h:.1f}" for i, v in enumerate(values))

    end = h - (now[-1] - lo) / (hi - lo) * h
    return (f'<svg class="chart" viewBox="0 0 {w} {h}" width="{w}" height="{h}" preserveAspectRatio="none">'
            f'<path class="cline before" d="{path(before)}"/><path class="cline-area" d="{path(now)} L{w} {h} L0 {h} Z"/>'
            f'<path class="cline" pathLength="1" d="{path(now)}"/><circle class="cline-dot" cx="{w}" cy="{end:.1f}" r="3.5"/></svg>')
