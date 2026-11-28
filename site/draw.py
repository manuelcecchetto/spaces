# What the site draws: the app's window, the dashboards, the pavement with its painted circle, and the small pictures
# beside the text. All of it is HTML and SVG made here from fictional data (a product called Atlas, the people
# mara-lind, theo-brandt, ines-okafor and jon-vale). Never put real data here. The words are in words.py and come in
# as arguments; build.py puts the pages together.
#
# Icons are the app's own set (Lucide, ISC, icons/LICENSE-LUCIDE). Logos of the AI providers are their real marks in
# one colour (logos/, from the MIT package @lobehub/icons-static-svg); they belong to their owners and are shown
# unaltered.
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


KPIS = [("People this week", "2,184", "+6%", "good"), ("Signups", "412", "+12%", "good"),
        ("Support tickets", "96", "−8%", "good"), ("Exceptions", "318", "+21%", "bad")]
PRS = [("Failing", "bad", "Sync cursors across shared boards", "Editor", "mara-lind", "4h"),
       ("Changes", "warn", "Group the sidebar by team", "Web", "theo-brandt", "6h"),
       ("Changes", "warn", "Retry webhooks with backoff", "API", "ines-okafor", "2d"),
       ("Approved", "ok", "Faster thumbnails for large files", "Editor", "jon-vale", "1h"),
       ("Draft", "faint", "Onboarding checklist for new workspaces", "Web", "mara-lind", "7d")]
ERRORS = [("Upload timed out after 30 s", "API", "142", "new", "plain"),
          ("Canvas failed to restore", "Editor", "61", "+40%", "bad"),
          ("Export queue stalled", "API", "37", "+18%", "bad")]
BARS = [(52, 14), (58, 16), (63, 17), (49, 15), (18, 6), (20, 7), (60, 16), (64, 17), (61, 16), (66, 18), (47, 14),
        (17, 6), (21, 7), (59, 16)]
IDEAS = [("Pin a board to the top of the sidebar", "Web"), ("Weekly summary email for team owners", "Other"),
         ("Offline mode for the editor", "Editor")]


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


RUNS = [18.2, 22.5, 19.0, 24.8, 21.3, 26.1, 12.4, 27.9, 25.2, 29.6, 31.0, 28.4]


MAILS = [("mara-lind", "Board sync: can you review today?", "ask"), ("Landlord", "Heating check on Thursday at 9", ""),
         ("jon-vale", "Thumbnails are live for everyone", "")]


# ---------------------------------------------------------------------------------------------------------------------
# Tiles: spaces people make, each with the sentence that made it.

def tile(cls, icon, name, said, body):
    return f'''<article class="tile {cls}" data-reveal>
  <div class="t-top">{ic(icon, 15)}<span>{name}</span></div>
  <div class="t-body">{body}</div>
  <p class="said"><span>You said</span>{said}</p></article>'''


DAYS = [9, 31, 18, 12, 44, 27, 8, 22, 38, 15, 61, 19, 24, 11, 35, 17]  # without rent, Nov 1 to 16
MONEY = [("Rent", 820, "c1"), ("Groceries", 214, "c2"), ("Eating out", 126, "c3"), ("Transport", 58, "c4"), ("Other", 66, "c5")]
SLEEP = [6.6, 7.1, 7.4, 6.2, 7.8, 8.1, 7.0, 6.9, 7.3, 7.6, 6.4, 7.2, 7.9, 7.5]
FOCUS = [[0, 1, 3, 4, 2, 1, 3, 4, 3, 1], [1, 2, 4, 4, 1, 0, 2, 3, 2, 0], [0, 3, 4, 3, 2, 1, 4, 4, 2, 1],
         [1, 2, 3, 2, 1, 1, 2, 3, 1, 0], [0, 1, 2, 3, 3, 2, 1, 1, 0, 0]]


def _streak(days):
    return len(days) - len(days.rstrip("1"))


NIGHTS = [("23:40", 6.6), ("23:05", 7.1), ("22:50", 7.4), ("00:30", 6.2), ("23:00", 7.8), ("22:40", 8.1), ("23:20", 7.0),
          ("23:35", 6.9), ("23:10", 7.3), ("22:55", 7.6), ("00:10", 6.4), ("23:25", 7.2), ("22:45", 7.9), ("23:15", 7.5)]
MEALS = [("08:10", "Oats, berries, yoghurt", 420), ("13:05", "Chicken, rice, greens", 690), ("16:30", "Apple, almonds", 180),
         ("20:15", "Salmon, potatoes", 550)]


def _sleep_chart():
    """Each night a capsule from going to bed to waking, on a clock from 22:00 (top) to 09:00 (bottom)."""
    w, h, top, span = 300, 170, 22.0, 10.0
    step = w / len(NIGHTS)
    out = []
    for hour, label in ((23, "23"), (1, "01"), (3, "03"), (5, "05"), (7, "07")):
        y = ((hour - top) % 24) / span * h
        out.append(f'<line class="sl-grid" x1="0" x2="{w}" y1="{y:.1f}" y2="{y:.1f}"/><text class="sl-hr" x="-6" y="{y + 3.5:.1f}">{label}:00</text>')
    for i, (bed, hours) in enumerate(NIGHTS):
        hh, mm = map(int, bed.split(":"))
        y0 = ((hh + mm / 60 - top) % 24) / span * h
        x = i * step + step / 2
        last = i == len(NIGHTS) - 1
        out.append(f'<rect class="sl-cap{" last" if last else ""}" style="--i:{i}" x="{x - 6:.1f}" y="{y0:.1f}" width="12" height="{hours / span * h:.1f}" rx="6"/>')
    return f'<svg class="sl-chart" viewBox="-34 -4 {w + 36} {h + 8}" preserveAspectRatio="xMidYMid meet">{"".join(out)}</svg>'


def _plate():
    goal = 2100
    parts = [(112 * 4, "pr"), (196 * 4, "cb"), (61 * 9, "ft")]
    scale = 1840 / sum(v for v, _ in parts)
    size, stroke = 128, 13
    r = (size - stroke) / 2
    c = 2 * math.pi * r
    at, arcs = 0.0, []
    for v, cls in parts:
        share = v * scale / goal
        arcs.append(f'<circle class="dt-{cls}" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none" pathLength="1" '
                    f'stroke-dasharray="{share - 4 / c:.4f} 1" stroke-dashoffset="{-at:.4f}" stroke-linecap="round" transform="rotate(-90 {size / 2} {size / 2})"/>')
        at += share
    track = f'<circle class="dt-track" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none"/>'
    return f'<svg class="dt-ring" viewBox="0 0 {size} {size}">{track}{"".join(arcs)}</svg>'


def _chain(days):
    """Fourteen days in a row; days kept in a row are linked, a missed one is an empty ring."""
    w, n = 300, len(days)
    step = (w - 16) / (n - 1)
    xs = [8 + i * step for i in range(n)]
    links = "".join(f'<line x1="{xs[i]:.1f}" x2="{xs[i + 1]:.1f}" y1="9" y2="9"/>' for i in range(n - 1) if days[i] == days[i + 1] == "1")
    dots = "".join(f'<circle style="--i:{i}" class="{"on" if d == "1" else "off"}{" today" if i == n - 1 else ""}" cx="{x:.1f}" cy="9" r="{6.5 if d == "1" else 5.5}"/>'
                   for i, (x, d) in enumerate(zip(xs, days)))
    return f'<svg class="hb-chain" viewBox="0 0 {w} 18"><g class="hb-links">{links}</g>{dots}</svg>'


AZULEJO = ('<svg class="tr-tiles" aria-hidden="true"><defs><pattern id="azulejo" width="28" height="28" patternUnits="userSpaceOnUse">'
           '<rect width="28" height="28" fill="#f7f8fb"/><path d="M14 2 L18 10 L26 14 L18 18 L14 26 L10 18 L2 14 L10 10 Z" fill="#1f4fa1"/>'
           '<circle cx="14" cy="14" r="2.6" fill="#f7f8fb"/><path d="M0 0h5a5 5 0 0 1-5 5zM28 0v5a5 5 0 0 1-5-5zM0 28v-5a5 5 0 0 1 5 5zM28 28h-5a5 5 0 0 1 5-5z" fill="#6f8fca"/>'
           '</pattern></defs><rect width="100%" height="100%" fill="url(#azulejo)"/></svg>')


def life_tiles(said):
    spent, budget = sum(v for _, v, _ in MONEY), 1800
    bar = "".join(f'<i class="mn-{c}" style="width:{v / budget * 100:.2f}%"></i>' for _, v, c in MONEY)
    rows = "".join(f'<div class="mn-row"><i class="mn-{c}"></i><span>{n}</span><em></em><b>€{v:,}</b><small>{v / spent:.0%}</small></div>'
                   for n, v, c in MONEY)
    money = (f'<div class="mn-head"><div><div class="mn-big">€{spent:,}<sup>.40</sup></div>'
             f'<div class="mn-sub">of €{budget:,} for November</div></div>'
             f'<div class="mn-left"><b>€{budget - spent}</b><span>left, about €37 a day<br>for the last 14 days</span></div></div>'
             f'<div class="mn-bar">{bar}<span class="mn-today" style="left:{16 / 30 * 100:.1f}%"><span>day 16</span></span></div>'
             f'<div class="mn-scale"><span>€0</span><span>€{budget:,}</span></div>'
             f'<div class="mn-rows">{rows}</div>'
             f'<div class="mn-days"><span>Each day, rent aside</span>{columns(DAYS, 420, 34, gap=3, cls="mn-col", hot=len(DAYS) - 1, radius=2)}'
             f'<span>€17 today</span></div>')
    sleep = (f'<div class="sl-head"><div class="sl-big">7<small>h</small> 12<small>min</small></div><span>a night, the last two weeks</span></div>'
             f'{_sleep_chart()}<div class="sl-foot"><span>Nov 4</span><span>bed 23:15 · up 06:45</span><span>last night</span></div>')
    macros = [("pr", "Protein", 112, 130), ("cb", "Carbs", 196, 240), ("ft", "Fat", 61, 70)]
    diet = (f'<div class="dt-top"><div class="dt-plate">{_plate()}<div class="dt-mid"><b>1,840</b><span>of 2,100 kcal</span></div></div>'
            f'<div class="dt-macros">' + "".join(f'<div><span><i class="dt-{k}"></i>{n}</span><b>{v}<small> / {g} g</small></b></div>' for k, n, v, g in macros)
            + '</div></div><div class="dt-meals">' + "".join(f'<div><time>{t}</time><span>{what}</span><b>{k}</b></div>' for t, what, k in MEALS) + '</div>'
            '<div class="dt-note"><b>18 g of protein to go.</b> A yoghurt and a handful of nuts would close it.</div>')
    books = [("The Overstory", "Powers", 0.72, "ov", 168, 38), ("Thinking in Systems", "Meadows", 0.35, "ts", 138, 30),
             ("Piranesi", "Clarke", 1.0, "pi", 150, 32), ("Middlemarch", "Eliot", 0.0, "mm", 176, 44),
             ("Stoner", "Williams", 1.0, "st", 142, 28), ("The Dispossessed", "Le Guin", 1.0, "di", 160, 34), ("Klara and the Sun", "Ishiguro", 1.0, "kl", 154, 30)]
    shelf = "".join(f'<div class="rd-spine rd-{k}" style="height:{h}px;width:{w}px"><span>{t}</span>'
                    + (f'<i class="rd-mark" style="bottom:{p * 100:.0f}%"></i>' if 0 < p < 1 else "") + '</div>'
                    for t, _, p, k, h, w in books)
    reading = (f'<div class="rd-shelf">{shelf}</div><div class="rd-plank"></div>'
               '<div class="rd-now"><span>Now reading</span><b>The Overstory</b><div class="rd-line"><i style="width:72%"></i></div>'
               '<div class="rd-meta"><span>p. 361 of 502</span><span>about 4 hours left</span></div></div>'
               '<div class="rd-next"><span>Then</span>Thinking in Systems, 35% · Middlemarch</div>')
    trip_items = [("Flights", "TP 1803 · seats 14A, 14B", True), ("Apartment in Alfama", "Rua de São Miguel, 4 nights", True),
                  ("Tram 28 tickets", "day passes, from the kiosk", False), ("Dinner on Friday", "Taberna da Rua das Flores?", False)]
    trip = (f'<div class="tr-band">{AZULEJO}</div><div class="tr-count"><b>12</b><div><span>days to Lisbon</span><i>Thu 4 to Mon 8 December</i></div></div>'
            + '<div class="tr-list">' + "".join(f'<div class="tr-item{" done" if d else ""}"><span class="tr-box">{ic("check", 11) if d else ""}</span>'
                                                f'<span class="what"><b>{t}</b><i>{n}</i></span></div>' for t, n, d in trip_items) + '</div>')
    hours = ["8", "9", "10", "11", "12", "13", "14", "15", "16", "17"]
    totals = [sum(row[c] for row in FOCUS) for c in range(10)]
    focus_rows = "".join(f'<span class="fc-d">{d}</span>' + "".join(f'<i class="fc-{v}" style="--i:{r + c}"></i>' for c, v in enumerate(row))
                         for r, (d, row) in enumerate(zip(["Mon", "Tue", "Wed", "Thu", "Fri"], FOCUS)))
    focus = (f'<div class="fc-head"><div class="fc-big">21<small>h</small><span>of deep work this week</span><em>+3 h</em></div>'
             f'<div class="fc-best"><span>Your best hours</span><b>10 to 12, and 2 to 4</b></div></div>'
             f'<div class="fc-grid"><span></span>{"".join(f"<span class=fc-h>{h}</span>" for h in hours)}{focus_rows}'
             f'<span class="fc-d">all</span>' + "".join(f'<span class="fc-t"><i style="height:{t / max(totals) * 100:.0f}%"></i></span>' for t in totals)
             + '</div><div class="fc-key"><span>less</span>' + "".join(f'<i class="fc-{v}"></i>' for v in range(5)) + '<span>more</span></div>')
    habits = "".join(f'<div class="hb-row"><div class="hb-name"><span>{n}</span><b>{_streak(d)}<small> days</small></b></div>{_chain(d[-14:])}</div>'
                     for n, d in HABITS)
    habits += '<div class="hb-axis"><span>two weeks ago</span><span>today</span></div>'
    return "".join([
        tile("wide t-money", "wallet", "Money", said["money"], money),
        tile("t-sleep", "moon", "Sleep", said["sleep"], sleep),
        tile("t-diet", "apple", "Diet", said["diet"], diet),
        tile("t-reading", "book-open", "Reading", said["reading"], reading),
        tile("t-trip", "plane", "Lisbon trip", said["trip"], trip),
        tile("wide t-focus", "timer", "Focus", said["focus"], focus),
        tile("t-habits", "flame", "Habits", said["habits"], habits),
    ])


# ---------------------------------------------------------------------------------------------------------------------

# The same for work: spaces that read from the tools a team already has.

CI = [("ok", "Build and test", "main", "6 min"), ("bad", "End to end, Safari", "main", "11 min"),
      ("ok", "Deploy to staging", "main", "3 min"), ("ok", "Build and test", "release/2.4", "6 min")]
SIGNUPS = ([48, 61, 57, 66, 72, 39, 69], [44, 52, 55, 58, 61, 41, 57])  # this week (412) and the one before (368)
MEETINGS = [("09:30", "Standup", "theo-brandt, ines-okafor"), ("11:00", "Pricing with mara-lind", "You owe her the draft of the new tiers"),
            ("14:00", "One to one with jon-vale", "Last time: thumbnails, hiring"), ("16:30", "Release check", "3 of 6 merged")]
RELEASE = [("Comment threads on boards", "#458", True), ("Export a board as PDF", "#461", True),
           ("Workspace roles migration", "#465", True), ("Retry webhooks with backoff", "#471", False),
           ("Group the sidebar by team", "#468", False), ("Write the release notes", "", False)]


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


def work_tiles(said):
    failing = sum(1 for _, kind, *_ in PRS if kind == "bad")
    prs = (f'<div class="big">{len(PRS)}<small> open pull requests</small><span class="chip bad">{failing} failing</span></div>' + "".join(
        f'<div class="prow"><span class="sd {kind}"></span><span class="pst">{state}</span><b>{title}</b><i>{who}</i><span class="faint">{age}</span></div>'
        for state, kind, title, _, who, age in PRS[:4]))
    passed = sum(1 for kind, *_ in CI if kind == "ok")
    ci = (f'<div class="big">{passed} of {len(CI)}<small> runs passed today</small></div>' + "".join(
        f'<div class="prow"><span class="sd {kind}"></span><b>{name}</b>'
        + (f'<span class="tbtn">{ic("refresh-cw", 11)}Rerun</span>' if kind == "bad" else f'<span class="faint">{took}</span>') + "</div>"
        for kind, name, _, took in CI))
    now, before = SIGNUPS
    signups = (f'<div class="big">{sum(now)}<small> this week</small><span class="chip good">+{sum(now) / sum(before) - 1:.0%}</span></div>'
               f'{two_lines(now, before, 300, 84)}<div class="axis"><span>Mon</span><span>Sun</span></div>'
               f'<div class="tlegend"><span><i class="ln"></i>This week</span><span><i class="ln before"></i>Last week</span></div>')
    meetings = "".join(f'<div class="ev"><span class="t">{at}</span><span class="what"><b>{what}</b><i>{note}</i></span></div>'
                       for at, what, note in MEETINGS)
    errors = "".join(f'<div class="prow"><b>{error}</b><span class="faint">{count}</span><span class="chip {kind}">{delta}</span></div>'
                     for error, _, count, delta, kind in ERRORS)
    merged = sum(1 for *_, done in RELEASE if done)
    release = (f'<div class="trip">{ring(merged / len(RELEASE), 84, 9)}<div><div class="big">{merged}<small> of {len(RELEASE)} done for 2.4</small></div>'
               f'<div class="faint">checked against the merged pull requests every 15 minutes</div></div></div><div class="todos">' + "".join(
        f'<div class="todo{" done" if done else ""}"><span class="box">{ic("check", 11) if done else ""}</span><span>{what}</span>'
        f'<span class="faint">{number}</span></div>' for what, number, done in RELEASE) + "</div>")
    mail = "".join(f'<div class="mail"><span class="av{"" if kind else " alt"}">{who[0].upper()}</span><span class="what"><b>{who}</b><i>{subject}</i></span>'
                   f'{"<span class=\"dot ask\"></span>" if kind else ""}</div>' for who, subject, kind in MAILS)
    return "".join([
        tile("wide", "git-pull-request", "Pull requests", said["prs"], prs),
        tile("", "refresh-cw", "CI", said["ci"], ci),
        tile("", "users", "Signups", said["signups"], signups),
        tile("", "calendar", "Meetings", said["meetings"], meetings),
        tile("", "bug", "Errors", said["errors"], f'<div class="big">318<small> exceptions in 7 days</small><span class="chip bad">+21%</span></div>{errors}'),
        tile("wide", "rocket", "Release", said["release"], release),
        tile("", "mail", "Mail", said["mail"], f'<div class="big">1<small> waiting on you</small></div>{mail}'),
    ])


def mini_chat(ask):
    return f'''<div class="mini chat"><div class="bubble">{ask}</div>
    <div class="composer">{ic("paperclip", 14)}<span>Ask for a change</span><span class="send">{ic("arrow-up", 13)}</span></div></div>'''


def mini_build(built, building):
    done = "".join(f'<div class="bline ok">{ic("check", 12)}{step}</div>' for step in built)
    return f'<div class="mini build">{done}<div class="bline run"><span class="spin"></span>{building}</div></div>'


def mini_sidebar():
    return f'''<div class="mini sbar"><div class="srow">{ic("heart", 13)}Life</div><div class="srow sub new">{ic("footprints", 13)}Running<span class="dot"></span></div>
    <div class="srow sub">{ic("apple", 13)}Diet</div><div class="srow sub">{ic("wallet", 13)}Money</div>
    <div class="undo">{ic("undo-2", 12)}Undo</div></div>'''


def mini_files(folder, files):
    rows = "".join(f'<div class="frow"><code>{name}</code><span>{what}</span></div>' for name, what in files)
    return f'<div class="mini files"><div class="fpath">{ic("folder", 13)}{folder}</div>{rows}</div>'


def mini_schedule(rows):
    """rows: (icon, space, cadence, state, kind); kind is "new" (a dot), "" or "bad" (the update failed)."""
    out = []
    for icon, space, cadence, state, kind in rows:
        end = {"new": f'<span class="when">{state}</span><span class="dot"></span>',
               "bad": f'<span class="when bad">{state}</span><span class="fix">Fix</span>'}.get(kind, f'<span class="when">{state}</span>')
        out.append(f'<div class="urow">{ic(icon, 13)}<b>{space}</b><span class="cad">{cadence}</span>{end}</div>')
    return f'<div class="mini sched">{"".join(out)}</div>'


def mini_command(title, field, value, button, result):
    return f'''<div class="mini cmd"><div class="ctitle">{ic("square-terminal", 13)}{title}</div>
    <div class="cfield"><span>{field}</span><b>{value}</b></div>
    <div class="crun"><span class="tbtn">{ic("play", 11)}{button}</span></div>
    <div class="cout">{ic("check", 12)}{result}</div></div>'''


def mini_history(steps):
    rows = "".join(f'<div class="hrow{" first" if i == 0 else ""}"><span class="hdot"></span><span class="hwhat">{what}</span>'
                   f'{f"""<span class="tbtn">{ic("undo-2", 11)}Undo</span>""" if i == 0 else f"""<span class="when">{when}</span>"""}</div>'
                   for i, (what, when) in enumerate(steps))
    return f'<div class="mini hist">{rows}</div>'


def mini_looks():
    def card(cls, name):
        return (f'<div class="look {cls}"><div class="lk-top">{ic("footprints", 12)}Running<span>{name}</span></div>'
                f'<div class="lk-big">28.4<small> km</small></div>{columns(RUNS[-8:], 120, 34, gap=4, hot=7, radius=2)}</div>')
    return f'<div class="mini looks">{card("day", "Light")}{card("night", "Dark")}</div>'


def steps(how):
    arts = [mini_chat(how["ask"]), mini_build(how["built"], how["building"]), mini_sidebar()]
    return "".join(f'<article class="step" data-reveal><div class="art">{art}</div><span class="num">{i + 1:02d}</span><h3>{title}</h3><p>{text}</p></article>'
                   for i, ((title, text), art) in enumerate(zip(how["steps"], arts)))


# ---------------------------------------------------------------------------------------------------------------------
# What it does: the four cards as one switcher. The list on the left picks, the stage on the right shows that card at
# work; site.js moves it on by itself. Without the script the first is shown, and every one is a link to the next.

def showcase(cards, works):
    arts = [mini_schedule(works["schedule"]), mini_command(*works["command"]), mini_looks(), mini_history(works["history"])]
    tabs = "".join(
        f'<button class="sc-tab{" on" if i == 0 else ""}" type="button" role="tab" id="sc-tab-{i}" aria-controls="sc-art-{i}" '
        f'aria-selected="{"true" if i == 0 else "false"}"><span class="f-ic">{ic(icon, 18)}</span>'
        f'<span class="sc-words"><b>{title}</b><span class="sc-text"><span>{text}</span></span></span><i class="sc-bar"></i></button>'
        for i, (icon, title, text) in enumerate(cards))
    panes = "".join(
        f'<div class="sc-art{" on" if i == 0 else ""}" role="tabpanel" id="sc-art-{i}" aria-labelledby="sc-tab-{i}">'
        f'<div class="sc-mini">{art}</div></div>' for i, art in enumerate(arts))
    return (f'<div class="showcase" data-reveal><div class="sc-tabs" role="tablist">{tabs}</div>'
            f'<div class="sc-stage">{panes}</div></div>')

