#!/usr/bin/env python3
"""The artwork of the introduction's example spaces, in seed/assets/onboarding/<scene>/.

The SVGs are drawn here from code (seeded, so every run draws the same picture); they hold no text, since the
window's SVG renderer has no fonts: words are drawn by the scene around them. The bitmaps are made from images
generated once (photos for the diary, avatars for the engineer, the deck art), given as a folder of raw files:

    python3 scripts/onboarding_art.py [raw-folder]

The raw folder holds peonies.png, cake.png, picnic.png, team.png (a 2x2 grid of avatars) and decks.png (six decks
side by side on a transparent background). Without it only the SVGs are written.
"""

import math
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "seed" / "assets" / "onboarding"


def write(scene, name, body, w, h):
    folder = ROOT / scene
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}">{body}</svg>\n')


def walk(seed, n, start, drift, spread):
    rng = random.Random(seed)
    out, v = [], start
    for _ in range(n):
        v += drift + (rng.random() - 0.5) * spread
        out.append(v)
    return out


def smooth(points):
    """A path through points with gentle curves (Catmull-Rom as cubic Béziers)."""
    d = f"M{points[0][0]:.1f},{points[0][1]:.1f}"
    for i in range(len(points) - 1):
        p0 = points[max(i - 1, 0)]
        p1, p2 = points[i], points[i + 1]
        p3 = points[min(i + 2, len(points) - 1)]
        c1 = (p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6)
        c2 = (p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6)
        d += f" C{c1[0]:.1f},{c1[1]:.1f} {c2[0]:.1f},{c2[1]:.1f} {p2[0]:.1f},{p2[1]:.1f}"
    return d


# ---------------------------------------------------------------- trading: a terminal, one neon green

GREEN, RED, GRID = "#3dff9a", "#ff5c7a", "#3dff9a"


def trading():
    # Coins, flat, each in its own colour.
    write("trading", "btc.svg", """
<circle cx="32" cy="32" r="30" fill="#f7931a"/>
<circle cx="32" cy="32" r="30" fill="none" stroke="#ffffff" stroke-opacity=".18" stroke-width="2"/>
<g transform="rotate(14 32 32)" fill="#ffffff">
<rect x="27" y="13" width="3.2" height="7" rx="1"/><rect x="33" y="13" width="3.2" height="7" rx="1"/>
<rect x="27" y="44" width="3.2" height="7" rx="1"/><rect x="33" y="44" width="3.2" height="7" rx="1"/>
<path d="M22 18h13.5c5.2 0 8.5 3 8.5 7.2 0 3-1.7 5.2-4.4 6.1 3.4.8 5.6 3.4 5.6 6.9 0 4.8-3.6 7.8-9.3 7.8H22v-4.4h3V22.4h-3zm8.6 4.3v7.4h4.6c2.4 0 3.8-1.4 3.8-3.7s-1.4-3.7-3.8-3.7zm0 11.6v8h5.2c2.7 0 4.2-1.5 4.2-4s-1.5-4-4.2-4z"/>
</g>""", 64, 64)
    write("trading", "eth.svg", """
<circle cx="32" cy="32" r="30" fill="#627eea"/>
<path d="M32 9 18.5 32.4 32 40.4z" fill="#fff" fill-opacity=".95"/><path d="M32 9 45.5 32.4 32 40.4z" fill="#fff" fill-opacity=".62"/>
<path d="M32 43.2 18.5 35.2 32 55z" fill="#fff" fill-opacity=".95"/><path d="M32 43.2 45.5 35.2 32 55z" fill="#fff" fill-opacity=".62"/>
<path d="M18.5 32.4 32 26.3 45.5 32.4 32 40.4z" fill="#fff" fill-opacity=".35"/>""", 64, 64)
    write("trading", "sol.svg", """
<defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#9945ff"/><stop offset="1" stop-color="#14f195"/></linearGradient></defs>
<circle cx="32" cy="32" r="29" fill="#0b0f14" stroke="url(#g)" stroke-width="2.5"/>
<g fill="url(#g)"><path d="M21 20h25l-4 5H17z"/><path d="M17 30h25l4 5H21z"/><path d="M21 40h25l-4 5H17z"/></g>""", 64, 64)
    write("trading", "usdc.svg", """
<circle cx="32" cy="32" r="30" fill="#2775ca"/>
<path d="M22 14.6A20 20 0 0 0 22 49.4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
<path d="M42 14.6A20 20 0 0 1 42 49.4" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
<path d="M38.5 25.5c-.8-2.6-3.3-4.2-6.5-4.2-3.9 0-6.6 2.1-6.6 5.1 0 7 13.4 3.6 13.4 10.6 0 3.2-2.9 5.4-6.9 5.4-3.5 0-6.2-1.7-7-4.6" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
<path d="M32 16.5v5M32 42.5v5" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>""", 64, 64)

    # The price: a glowing line over its own glow, with volume under it.
    w, h, top, foot = 960, 300, 24, 228
    values = walk(7, 72, 62, 0.55, 7)
    lo, hi = min(values), max(values)
    pts = [(i * w / (len(values) - 1), foot - (v - lo) / (hi - lo) * (foot - top)) for i, v in enumerate(values)]
    line = smooth(pts)
    area = line + f" L{w},{foot} L0,{foot} Z"
    grid = "".join(f'<line x1="0" x2="{w}" y1="{y}" y2="{y}" stroke="{GRID}" stroke-opacity=".10" stroke-dasharray="2 6"/>' for y in (60, 120, 180))
    rng = random.Random(3)
    vol = ""
    for i in range(len(values)):
        up = i == 0 or values[i] >= values[i - 1]
        vh = 10 + rng.random() * 46
        x = i * w / len(values)
        vol += f'<rect x="{x + 2:.1f}" y="{h - vh:.1f}" width="{w / len(values) - 4:.1f}" height="{vh:.1f}" rx="1.5" fill="{GREEN if up else RED}" fill-opacity="{.42 if up else .34}"/>'
    last = pts[-1]
    write("trading", "price.svg", f"""
<defs>
<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{GREEN}" stop-opacity=".34"/><stop offset="1" stop-color="{GREEN}" stop-opacity="0"/></linearGradient>
<filter id="glow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="7"/></filter>
<filter id="halo" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="5"/></filter>
</defs>
{grid}
<path d="{area}" fill="url(#a)"/>
<path d="{line}" fill="none" stroke="{GREEN}" stroke-width="5" stroke-opacity=".7" filter="url(#glow)"/>
<path d="{line}" fill="none" stroke="{GREEN}" stroke-width="2.4" stroke-linejoin="round"/>
<line x1="0" x2="{w}" y1="{last[1]:.1f}" y2="{last[1]:.1f}" stroke="{GREEN}" stroke-opacity=".45" stroke-dasharray="4 5"/>
<circle cx="{last[0] - 3:.1f}" cy="{last[1]:.1f}" r="14" fill="{GREEN}" fill-opacity=".55" filter="url(#halo)"/>
<circle cx="{last[0] - 3:.1f}" cy="{last[1]:.1f}" r="5" fill="#eafff3"/>
{vol}""", w, h)

    # Order book depth: bids climbing to the left, asks to the right.
    w, h = 440, 150
    def side(seed, left):
        rng = random.Random(seed)
        steps, y = [], h - 6
        n = 14
        for i in range(n + 1):
            x = (w / 2) * (1 - i / n) if left else w / 2 + (w / 2) * i / n
            steps.append((x, y))
            y -= 4 + rng.random() * 8
        d = f"M{w / 2},{h}"
        for x, y in steps:
            d += f" L{x:.1f},{d.split()[-1].split(',')[1] if False else y:.1f}"
        return steps
    def stepped(steps, color):
        d = f"M{steps[0][0]:.1f},{h}"
        prev_y = h
        for x, y in steps:
            d += f" L{x:.1f},{prev_y:.1f} L{x:.1f},{y:.1f}"
            prev_y = y
        d += f" L{steps[-1][0]:.1f},{h} Z"
        edge = " ".join(f"{x:.1f},{y:.1f}" for x, y in steps)
        return f'<path d="{d}" fill="{color}" fill-opacity=".16"/><path d="{d}" fill="none" stroke="{color}" stroke-width="1.6" stroke-linejoin="round"/>'
    write("trading", "depth.svg", f"""
{stepped(side(5, True), GREEN)}{stepped(side(9, False), RED)}
<line x1="{w / 2}" x2="{w / 2}" y1="8" y2="{h}" stroke="#dcf7e7" stroke-opacity=".35" stroke-dasharray="3 4"/>""", w, h)

    # A sparkline for each holding.
    for name, seed, drift, color in (("btc", 2, .25, GREEN), ("eth", 4, .4, GREEN), ("sol", 6, -.35, RED), ("usdc", 8, 0, "#84a897")):
        vals = walk(seed, 24, 20, drift, 3 if name != "usdc" else .4)
        lo, hi = min(vals), max(vals) or 1
        span = (hi - lo) or 1
        pts = [(i * 112 / 23, 30 - (v - lo) / span * 24) for i, v in enumerate(vals)]
        d = smooth(pts)
        write("trading", f"spark-{name}.svg", f"""
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{color}" stop-opacity=".28"/><stop offset="1" stop-color="{color}" stop-opacity="0"/></linearGradient></defs>
<path d="{d} L112,34 L0,34 Z" fill="url(#s)"/><path d="{d}" fill="none" stroke="{color}" stroke-width="1.8" stroke-linecap="round"/>""", 112, 34)

    # Fear and greed: five arcs from fear to greed, and the needle at 74.
    cx, cy, r = 120, 116, 92
    colors = ["#ff5c7a", "#ff9f5c", "#ffd166", "#9be36b", "#3dff9a"]
    arcs = ""
    for i, c in enumerate(colors):
        a0 = math.pi + i * math.pi / 5 + 0.04
        a1 = math.pi + (i + 1) * math.pi / 5 - 0.04
        x0, y0 = cx + r * math.cos(a0), cy + r * math.sin(a0)
        x1, y1 = cx + r * math.cos(a1), cy + r * math.sin(a1)
        arcs += f'<path d="M{x0:.1f},{y0:.1f} A{r},{r} 0 0 1 {x1:.1f},{y1:.1f}" fill="none" stroke="{c}" stroke-width="14" stroke-linecap="round" stroke-opacity="{1 if i == 3 else .55}"/>'
    a = math.pi + math.pi * 0.74
    nx, ny = cx + (r - 26) * math.cos(a), cy + (r - 26) * math.sin(a)
    write("trading", "gauge.svg", f"""
<defs><filter id="n" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter></defs>
{arcs}
<line x1="{cx}" y1="{cy}" x2="{nx:.1f}" y2="{ny:.1f}" stroke="#9be36b" stroke-width="7" stroke-linecap="round" filter="url(#n)" stroke-opacity=".7"/>
<line x1="{cx}" y1="{cy}" x2="{nx:.1f}" y2="{ny:.1f}" stroke="#eafff3" stroke-width="3.5" stroke-linecap="round"/>
<circle cx="{cx}" cy="{cy}" r="9" fill="#0e1512" stroke="#eafff3" stroke-width="3"/>""", 240, 128)


# ---------------------------------------------------------------- diary: stickers and a sprig, in pink

def sticker(shape, w=72, h=72):
    """A die-cut sticker: the shape on a white border, lifted on a soft pink shadow."""
    return f"""
<defs><filter id="sh" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2.5" stdDeviation="2.5" flood-color="#b03060" flood-opacity=".28"/></filter></defs>
<g filter="url(#sh)">{shape}</g>"""


def diary():
    border = 'stroke="#ffffff" stroke-width="6" stroke-linejoin="round" paint-order="stroke"'
    heart = "M36 60C14 46 8 33 12 23c4-9 16-11 24-2 8-9 20-7 24 2 4 10-2 23-24 37z"
    write("diary", "lovely.svg", sticker(f"""
<path d="{heart}" fill="#f2668f" {border}/>
<path d="M20 25c2-5 8-6 11-3" fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="3.5" stroke-linecap="round"/>
<circle cx="47" cy="40" r="2.6" fill="#fff" fill-opacity=".7"/>"""), 72, 72)
    star = "M36 8c2 14 6 20 22 24-16 4-20 10-22 26-2-16-6-22-22-26 16-4 20-10 22-24z"
    write("diary", "sparkly.svg", sticker(f"""
<path d="{star}" fill="#f7c64a" {border}/>
<path d="M57 10c.8 5 2.2 7 7 8-4.8 1-6.2 3-7 8-.8-5-2.2-7-7-8 4.8-1 6.2-3 7-8z" fill="#f7a8c8" {border}/>
<path d="M14 48c.6 4 1.8 5.5 5.5 6.2-3.7.8-4.9 2.2-5.5 6.3-.6-4.1-1.8-5.5-5.5-6.3 3.7-.7 4.9-2.2 5.5-6.2z" fill="#b89be8" {border}/>"""), 72, 72)
    rays = "".join(
        f'<line x1="{36 + 20 * math.cos(a):.1f}" y1="{36 + 20 * math.sin(a):.1f}" x2="{36 + 29 * math.cos(a):.1f}" y2="{36 + 29 * math.sin(a):.1f}" stroke="#f6a531" stroke-width="5" stroke-linecap="round"/>'
        for a in (i * math.pi / 4 for i in range(8)))
    write("diary", "sunny.svg", sticker(f"""
<g stroke="#ffffff" stroke-width="11" stroke-linecap="round">{rays.replace('stroke="#f6a531" stroke-width="5"', '')}</g>{rays}
<circle cx="36" cy="36" r="15" fill="#ffc94a" {border}/>
<circle cx="31" cy="35" r="1.8" fill="#4a2033"/><circle cx="41" cy="35" r="1.8" fill="#4a2033"/>
<path d="M32 40.5c2 2 6 2 8 0" fill="none" stroke="#4a2033" stroke-width="1.8" stroke-linecap="round"/>
<circle cx="28" cy="40" r="2.4" fill="#f2668f" fill-opacity=".55"/><circle cx="44" cy="40" r="2.4" fill="#f2668f" fill-opacity=".55"/>"""), 72, 72)
    cloud = "M22 52c-8 0-13-5-13-11s5-11 12-11c2-8 8-13 16-13 9 0 15 6 16 14 6 0 11 4 11 10s-5 11-12 11z"
    write("diary", "cloudy.svg", sticker(f"""
<path d="{cloud}" fill="#d9ccf5" {border}/>
<path d="M18 38c1-4 4-6 8-6" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-opacity=".9"/>"""), 72, 72)
    small = "M22 42c-7 0-11-4-11-9s4-9 10-9c2-7 7-11 14-11 8 0 13 5 14 12 5 0 9 4 9 9s-4 8-10 8z"
    drops = "".join(f'<path d="M{x} {y}c-3 4-4 6-4 8a4 4 0 0 0 8 0c0-2-1-4-4-8z" fill="#7cb6f2" {border}/>' for x, y in ((24, 48), (37, 52), (50, 48)))
    write("diary", "rainy.svg", sticker(f"""<path d="{small}" fill="#c3d6f2" {border}/>{drops}"""), 72, 72)

    # A sprig: one stem, leaves along it, two blossoms and a bud.
    leaves = ""
    for t, side in ((0.18, 1), (0.32, -1), (0.48, 1), (0.62, -1), (0.76, 1)):
        x, y = 20 + t * 200, 60 - math.sin(t * math.pi) * 22
        ang = -35 * side - 10
        leaves += f'<g transform="translate({x:.1f} {y:.1f}) rotate({ang})"><path d="M0 0c6-10 18-12 26-8-6 9-18 12-26 8z" fill="#9fd4bd" stroke="#5fae8c" stroke-width="1.4"/><path d="M2 -.5c8-3 14-4.5 22-7" fill="none" stroke="#5fae8c" stroke-width="1"/></g>'
    def blossom(x, y, r, fill):
        petals = "".join(
            f'<ellipse cx="{x + r * .62 * math.cos(a):.1f}" cy="{y + r * .62 * math.sin(a):.1f}" rx="{r * .55:.1f}" ry="{r * .4:.1f}" transform="rotate({math.degrees(a):.0f} {x + r * .62 * math.cos(a):.1f} {y + r * .62 * math.sin(a):.1f})" fill="{fill}" stroke="#e0457f" stroke-width="1.2"/>'
            for a in (i * 2 * math.pi / 5 - math.pi / 2 for i in range(5)))
        return petals + f'<circle cx="{x}" cy="{y}" r="{r * .28:.1f}" fill="#f7c64a" stroke="#e0457f" stroke-width="1"/>'
    write("diary", "sprig.svg", f"""
<path d="M14 64C70 22 160 18 236 50" fill="none" stroke="#5fae8c" stroke-width="2.2" stroke-linecap="round"/>
{leaves}{blossom(236, 48, 15, "#fbd0df")}{blossom(128, 30, 12, "#f7a8c8")}
<circle cx="66" cy="40" r="6" fill="#f7a8c8" stroke="#e0457f" stroke-width="1.2"/><path d="M62 44c2-2 6-2 8 0" fill="none" stroke="#5fae8c" stroke-width="1.6"/>
<circle cx="180" cy="16" r="2" fill="#e0457f" fill-opacity=".5"/><circle cx="196" cy="24" r="1.4" fill="#e0457f" fill-opacity=".5"/><circle cx="40" cy="30" r="1.6" fill="#e0457f" fill-opacity=".5"/>""", 256, 76)


# ---------------------------------------------------------------- engineer: a pipeline and a latency chart

INDIGO, TEAL, OK, WARN = "#8b9cff", "#4fd1c5", "#3ddc97", "#ffb454"


def engineer():
    # Fan-out and fan-in between a single stage and three parallel ones, 150 high (centres at 25, 75, 125).
    def fan(out):
        paths = ""
        for y in (25, 75, 125):
            d = f"M0,75 C28,75 28,{y} 56,{y}" if out else f"M0,{y} C28,{y} 28,75 56,75"
            paths += f'<path d="{d}" fill="none" stroke="{OK}" stroke-opacity=".55" stroke-width="2"/>'
        return paths
    write("engineer", "fan-out.svg", fan(True), 56, 150)
    write("engineer", "fan-in.svg", fan(False), 56, 150)
    write("engineer", "link.svg", f'<path d="M0,75 H56" stroke="{OK}" stroke-opacity=".55" stroke-width="2"/>', 56, 150)
    write("engineer", "link-wait.svg", f'<path d="M0,75 H56" stroke="{INDIGO}" stroke-opacity=".7" stroke-width="2" stroke-dasharray="4 5"/>', 56, 150)

    # p95 latency over two weeks: it creeps up, a deploy brings it down.
    w, h, top, foot = 960, 220, 20, 196
    rng = random.Random(21)
    vals = []
    for i in range(84):
        base = 180 + i * 1.6 if i < 52 else 118 + (i - 52) * .2
        vals.append(base + (rng.random() - .5) * 26 + (40 if i in (31, 32) else 0))
    lo, hi = 80, 300
    pts = [(i * w / (len(vals) - 1), foot - (v - lo) / (hi - lo) * (foot - top)) for i, v in enumerate(vals)]
    line = smooth(pts)
    limit_y = foot - (250 - lo) / (hi - lo) * (foot - top)
    deploys = ""
    for i in (18, 52, 70):
        x = i * w / (len(vals) - 1)
        deploys += f'<line x1="{x:.1f}" x2="{x:.1f}" y1="10" y2="{foot}" stroke="{INDIGO}" stroke-opacity=".5" stroke-dasharray="3 4"/><path d="M{x:.1f},4 l6,6 -6,6 -6,-6z" fill="{INDIGO}"/>'
    write("engineer", "latency.svg", f"""
<defs>
<linearGradient id="a" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{TEAL}" stop-opacity=".30"/><stop offset="1" stop-color="{TEAL}" stop-opacity="0"/></linearGradient>
<filter id="glow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
</defs>
{''.join(f'<line x1="0" x2="{w}" y1="{y}" y2="{y}" stroke="#ffffff" stroke-opacity=".06"/>' for y in (60, 110, 160))}
<line x1="0" x2="{w}" y1="{limit_y:.1f}" y2="{limit_y:.1f}" stroke="{WARN}" stroke-opacity=".75" stroke-dasharray="6 5"/>
{deploys}
<path d="{line} L{w},{foot} L0,{foot} Z" fill="url(#a)"/>
<path d="{line}" fill="none" stroke="{TEAL}" stroke-width="4" stroke-opacity=".55" filter="url(#glow)"/>
<path d="{line}" fill="none" stroke="{TEAL}" stroke-width="2.2" stroke-linejoin="round"/>""", w, h)


# ---------------------------------------------------------------- decks: stickers, halftone and a marker

INK, PUNK_RED, YELLOW = "#111111", "#ff2e4d", "#ffd400"


def decks():
    burst = []
    for i in range(24):
        a = i * math.pi / 12
        r = 46 if i % 2 == 0 else 30
        burst.append(f"{60 + r * math.cos(a):.1f},{60 + r * math.sin(a):.1f}")
    write("decks", "burst.svg", f"""
<polygon points="{' '.join(burst)}" transform="translate(4 4)" fill="{INK}"/>
<polygon points="{' '.join(burst)}" fill="{YELLOW}" stroke="{INK}" stroke-width="3" stroke-linejoin="round"/>""", 124, 124)
    write("decks", "bolt.svg", f"""
<path d="M38 4 12 50h18L22 88l38-50H40L52 4z" transform="translate(4 4)" fill="{INK}"/>
<path d="M38 4 12 50h18L22 88l38-50H40L52 4z" fill="{PUNK_RED}" stroke="{INK}" stroke-width="3" stroke-linejoin="round"/>""", 68, 96)
    rng = random.Random(4)
    top = [(x, 5 + (rng.random() - .5) * 5) for x in range(2, 121, 7)]
    foot = [(x, 31 + (rng.random() - .5) * 5) for x in range(118, 1, -7)]
    torn = "M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in top + foot) + " Z"
    write("decks", "tape.svg", f"""
<path d="{torn}" fill="#e8dfc4" fill-opacity=".88" stroke="#c9bd9a" stroke-width="1"/>
<path d="M10,12 L110,12 M10,24 L110,24" stroke="#ffffff" stroke-opacity=".35" stroke-width="3"/>""", 122, 36)
    # Halftone: dots that grow toward one corner.
    dots = ""
    for y in range(0, 220, 10):
        for x in range(0, 360, 10):
            r = max(0, (x / 360 * .6 + y / 220 * .4) * 4.2 - .6)
            if r > .2:
                dots += f'<circle cx="{x + (5 if (y // 10) % 2 else 0)}" cy="{y}" r="{r:.2f}" fill="{INK}"/>'
    write("decks", "halftone.svg", dots, 360, 220)
    # Hours on a board this week, as marker strokes with cross-hatching.
    hours = [1.0, 0.0, 2.5, 1.5, 0.5, 4.0, 3.0]
    w, h, foot = 420, 112, 104
    bars = ""
    for i, v in enumerate(hours):
        x = 16 + i * 58
        top = foot - v * 22
        if v == 0:
            bars += f'<path d="M{x + 4},{foot - 3} l30,-1" stroke="{INK}" stroke-width="3" stroke-linecap="round"/>'
            continue
        jitter = lambda: (rng.random() - .5) * 3
        body = f"M{x + jitter():.1f},{foot} L{x + jitter():.1f},{top + jitter():.1f} L{x + 38 + jitter():.1f},{top + jitter():.1f} L{x + 38 + jitter():.1f},{foot} Z"
        hatch = "".join(f'<line x1="{x + 2}" y1="{yy + 8:.1f}" x2="{x + 36}" y2="{yy:.1f}" stroke="{INK}" stroke-opacity=".55" stroke-width="1.6"/>' for yy in range(int(top) + 3, foot - 5, 7))
        color = PUNK_RED if v >= 3 else "#ffffff"
        bars += f'<path d="{body}" fill="{color}" stroke="{INK}" stroke-width="3" stroke-linejoin="round"/>{hatch if v < 3 else ""}'
    bars += f'<path d="M4,{foot} C120,{foot + 2} 300,{foot - 2} 416,{foot + 1}" fill="none" stroke="{INK}" stroke-width="3.5" stroke-linecap="round"/>'
    # The best day, circled by hand.
    cx, cy = 16 + 5 * 58 + 19, foot - 4 * 22 - 4
    bars += f'<path d="M{cx - 28},{cy + 4} C{cx - 30},{cy - 22} {cx + 30},{cy - 24} {cx + 28},{cy + 2} C{cx + 26},{cy + 22} {cx - 22},{cy + 20} {cx - 30},{cy - 2}" fill="none" stroke="{PUNK_RED}" stroke-width="3" stroke-linecap="round"/>'
    write("decks", "sessions.svg", f'<g transform="translate(0 22)">{bars}</g>', w, h + 26)
    # A scribbled underline for the title.
    write("decks", "scribble.svg", f'<path d="M4,14 C60,4 140,18 196,8 M20,20 C80,12 150,22 190,16" fill="none" stroke="{PUNK_RED}" stroke-width="5" stroke-linecap="round"/>', 200, 26)


# ---------------------------------------------------------------- bitmaps

def bitmaps(raw: Path):
    from PIL import Image, ImageDraw, ImageFilter, ImageOps

    def polaroid(src, out, angle, tape_angle, size=440):
        photo = ImageOps.fit(Image.open(src).convert("RGB"), (size, size), Image.LANCZOS)
        side, top, bottom = 22, 22, 92
        frame = Image.new("RGB", (size + 2 * side, size + top + bottom), "#fffdfb")
        frame.paste(photo, (side, top))
        card = frame.convert("RGBA")
        # The tape across the top: translucent pink with white stripes.
        tape = Image.new("RGBA", (170, 44), (247, 168, 200, 170))
        draw = ImageDraw.Draw(tape)
        for x in range(-44, 170, 18):
            draw.polygon([(x, 44), (x + 8, 44), (x + 52, 0), (x + 44, 0)], fill=(255, 255, 255, 70))
        tape = tape.rotate(tape_angle, expand=True, resample=Image.BICUBIC)
        pad = 60
        canvas = Image.new("RGBA", (card.width + 2 * pad, card.height + 2 * pad), (0, 0, 0, 0))
        canvas.paste(card, (pad, pad))
        canvas.alpha_composite(tape, (pad + card.width // 2 - tape.width // 2, pad - tape.height // 2 + 4))
        canvas = canvas.rotate(angle, expand=True, resample=Image.BICUBIC)
        shadow = Image.new("RGBA", canvas.size, (176, 48, 96, 0))
        alpha = canvas.getchannel("A").point(lambda a: int(a * .32))
        shadow.putalpha(alpha.filter(ImageFilter.GaussianBlur(14)))
        result = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        result.alpha_composite(shadow, (0, 10))
        result.alpha_composite(canvas)
        result = result.crop(result.getbbox())
        result.thumbnail((460, 540), Image.LANCZOS)
        result.save(out, optimize=True)

    folder = ROOT / "diary"
    polaroid(raw / "peonies.png", folder / "peonies.png", 4, -7)
    polaroid(raw / "cake.png", folder / "cake.png", -3, 5)
    polaroid(raw / "picnic.png", folder / "picnic.png", 2.5, -4)

    team = Image.open(raw / "team.png").convert("RGB")
    half = team.width // 2
    folder = ROOT / "engineer"
    folder.mkdir(parents=True, exist_ok=True)
    for i, name in enumerate(("mara", "theo", "ines", "jon")):
        cell = team.crop(((i % 2) * half, (i // 2) * half, (i % 2 + 1) * half, (i // 2 + 1) * half))
        face = cell.crop((int(half * .1), int(half * .02), int(half * .9), int(half * .82))).resize((192, 192), Image.LANCZOS)
        mask = Image.new("L", (768, 768), 0)
        ImageDraw.Draw(mask).ellipse((0, 0, 767, 767), fill=255)
        face.putalpha(mask.resize((192, 192), Image.LANCZOS))
        face.save(folder / f"{name}.png", optimize=True)

    sheet = Image.open(raw / "decks.png").convert("RGBA")
    alpha = sheet.getchannel("A")
    cols = [any(alpha.getpixel((x, y)) > 40 for y in range(0, sheet.height, 6)) for x in range(sheet.width)]
    spans, start = [], None
    for x, on in enumerate(cols + [False]):
        if on and start is None:
            start = x
        elif not on and start is not None:
            if x - start > 80:
                spans.append((start, x))
            start = None
    folder = ROOT / "decks"
    names = ("curb-dog", "no-curfew", "mall-rat", "glue-trap", "barbed", "bad-tuesday")
    for (x0, x1), name in zip(spans, names):
        deck = sheet.crop((x0, 0, x1, sheet.height))
        deck = deck.crop(deck.getbbox())
        deck.thumbnail((240, 640), Image.LANCZOS)
        deck.quantize(256, method=Image.Quantize.FASTOCTREE).save(folder / f"{name}.png", optimize=True)
    print("decks found:", len(spans))


if __name__ == "__main__":
    trading()
    diary()
    engineer()
    decks()
    if len(sys.argv) > 1:
        bitmaps(Path(sys.argv[1]).expanduser())
    for path in sorted(ROOT.rglob("*")):
        if path.is_file():
            print(f"{path.relative_to(ROOT)}  {path.stat().st_size // 1024} KB")
