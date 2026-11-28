# The hero's window as ten different people would have it. Spaces are made by asking, so no two look alike: each
# person here has their own sidebar, their own space in a look of its own (colours, type, corners, artwork), and the
# four small windows around it. Like the introduction the app opens with (seed/onboarding/), a space is whatever its
# owner needs: a diary is a page, a garden is a plan of beds, a band is a tour. All of it is invented.
#
# Each person is drawn by one function returning (sidebar tree, chats, the space, four floating cards); its look is
# the CSS of `.p-<id>` in personas.css. site.js turns through them.

import json
import math
import os

import re

from draw import ic, columns, line, ring, donut, tree_html

JAPAN = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "japan.json")))
ART = "/art/"  # site/art, copied as it is: the polaroids and decks of the introduction


def _rnd(seed):
    """A repeatable stream of numbers between 0 and 1."""
    state = [seed * 9301 + 49297]

    def next_():
        state[0] = (state[0] * 9301 + 49297) % 233280
        return state[0] / 233280
    return next_


def side(tree, chats):
    """The sidebar's spaces and the conversations of today, as the app lists them."""
    talk = "".join(f'<div class="row chat">{ic(glyph)}<span class="lbl">{title}</span><span class="kbd">{when}</span></div>'
                   for glyph, title, when in chats)
    return f'<div class="tree">{tree_html(tree)}</div><div class="label">Today</div>{talk}'


def wid(slot, glyph, name, aside, body, cls=""):
    return (f'<div class="pwid s{slot} {cls}"><div class="wh">{ic(glyph, 14)}<span>{name}</span>'
            f'<span class="wa">{aside}</span></div>{body}</div>')


# ---------------------------------------------------------------------------------------------------------------------
# 1. A diary, soft and pink: today's page with its photos, the month in moods.

def diary():
    moods = ["Lovely", "Sparkly", "Sunny", "Cloudy", "Rainy"]
    sticker = lambda n, cls="": f'<img src="{ART}{n.lower()}.svg" alt="" class="stk {cls}">'
    mood_row = "".join(f'<div class="mood{" on" if n == "Sparkly" else ""}"><span>{sticker(n)}</span><i>{n}</i></div>' for n in moods)
    roll = _rnd(5)
    days = "".join(f'<i class="{"x" if d > 16 else "s"}{" today" if d == 16 else ""}">'
                   f'{sticker(moods[1 if d == 16 else [0, 0, 1, 1, 2, 2, 3, 4][int(roll() * 8)]]) if d <= 16 else d}</i>' for d in range(1, 31))
    photos = "".join(f'<img src="{ART}{f}.png" alt="" loading="lazy" decoding="async" class="pola r{i}">' for i, f in enumerate(["peonies", "cake", "picnic"]))
    good = "".join(f'<div class="hand">♡ {t}</div>' for t in ["Peonies from Ines", "The last chapter, finally", "A plan for the lemon cake"])
    body = f'''<div class="pt"><span class="ttl"><span class="script">Dear diary</span><img src="{ART}sprig.svg" alt="" class="sprig"></span><span class="chipx">{ic("calendar-heart", 13)}Monday, 16 November</span></div>
  <div class="book">
    <div class="page">
      <div class="pday">Today<small>written at 21:40 · 3 photos</small></div>
      <p class="entry">Rain all morning, so I stayed in and finished the last chapter with a pot of tea. Ines came by with
      peonies and we planned the birthday picnic: lemon cake, the blue blanket, everyone in white. I want to remember how the kitchen smelled.</p>
      <div class="polas">{photos}</div><div class="moods">{mood_row}</div>
    </div>
    <div class="page">
      <div class="pday">November<small>16 of 30 pages written</small></div>
      <div class="wk">{"".join(f"<b>{d}</b>" for d in "MTWTFSS")}</div><div class="month">{"<i class=m-></i>" * 6}{days}</div>
      <div class="pday sm">Three good things</div>{good}
      <div class="streak">{ring(16 / 30, 64, 8)}<div><div class="big">16<small> days in a row</small></div><div class="soft">Longest 23 · 4,180 words</div></div></div>
    </div>
    <span class="wax">{ic("heart", 14)}</span>
  </div>'''
    widgets = [
        wid(1, "camera", "Saturday", "", f'<img src="{ART}picnic.png" alt="" loading="lazy" decoding="async" class="wpola"><div class="script small">the picnic, finally</div>', "tilt-l"),
        wid(2, "list-checks", "Three good things", "", "".join(f'<div class="good"><span class="tick">{ic("check", 11)}</span>{t}</div>' for t in ["Peonies from Ines", "The last chapter", "A plan for the cake"])),
        wid(3, "sparkles", "Today's mood", "", f'<div class="bigmood">{sticker("Sparkly", "xl")}<div><b>Sparkly</b><i>5 sparkly days this month</i></div></div>'),
        wid(4, "gift", "Birthday picnic", "Saturday", '<div class="note-h">lemon cake ♡<br>the blue blanket<br>everyone in white<br><s>fairy lights</s> candles!</div>', "lined"),
    ]
    tree = [(0, "notebook-pen", "Dear diary", "sel"), (1, "camera", "Photos", ""), (1, "heart", "Moods", ""), (0, "sparkles", "Wishlist", "dot"),
            (0, "cake", "Birthdays", ""), (0, "book-open", "Reading", "")]
    return tree, [("notebook-pen", "Plan the birthday picnic", "3h"), ("sparkles", "A softer pink for the diary", "2d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 2. A trading desk at night: green on black, every figure in a monospace.

def trading():
    roll = _rnd(11)
    price, out = 100.0, []
    for i in range(44):
        o = price
        c = o + (roll() - 0.47) * 9
        hi, lo = max(o, c) + roll() * 4, min(o, c) - roll() * 4
        out.append((o, c, hi, lo))
        price = c
    top = max(h for *_, h, _ in out) + 2
    bottom = min(l for *_, l in out) - 2
    y = lambda v: 220 - (v - bottom) / (top - bottom) * 220
    candles = "".join(
        f'<line x1="{i * 17.4 + 7:.1f}" x2="{i * 17.4 + 7:.1f}" y1="{y(h):.1f}" y2="{y(l):.1f}" class="{"up" if c >= o else "dn"}"/>'
        f'<rect x="{i * 17.4 + 2:.1f}" width="10" y="{y(max(o, c)):.1f}" height="{max(2, abs(y(o) - y(c))):.1f}" rx="1.5" class="{"up" if c >= o else "dn"}"/>'
        for i, (o, c, h, l) in enumerate(out))
    last = y(out[-1][1])
    chart = (f'<div class="cwrap"><svg class="chart" viewBox="0 0 766 220" preserveAspectRatio="none"><line x1="0" x2="766" y1="73" y2="73" class="grid"/>'
             f'<line x1="0" x2="766" y1="146" y2="146" class="grid"/><line x1="0" x2="766" y1="{last:.1f}" y2="{last:.1f}" class="lastp"/>{candles}</svg>'
             f'<span class="ptag" style="top:{last / 220 * 100:.1f}%">128,430</span></div>')
    tape = "".join(f'<span><b>{t}</b> {p} <i class="{k}">{d}</i></span>' for t, p, d, k in
                   [("BTC", "81,204", "▲ 1.8%", "up"), ("ETH", "3,280", "▲ 4.2%", "up"), ("SOL", "186.0", "▼ 2.1%", "dn"), ("DOGE", "0.412", "▲ 9.6%", "up"),
                    ("LINK", "24.10", "▼ 0.8%", "dn"), ("AVAX", "41.32", "▲ 2.4%", "up")])
    holds = [("btc", "Bitcoin", "0.842 BTC", "81,204", "+1.8%", "up", "#f7a531"), ("eth", "Ether", "9.5 ETH", "31,160", "+4.2%", "up", "#8f8cf5"),
             ("sol", "Solana", "61 SOL", "11,346", "−2.1%", "dn", "#3ef08f"), ("usdc", "Cash", "USDC", "4,720", "0.0%", "", "#7d8c84")]
    alloc = "".join(f'<i style="flex:{v.replace(",", "")};background:{col}"></i>' for *_, v, _, _, col in holds)
    rows = "".join(f'<div class="hold"><img class="coin" src="{ART}{t}.svg" alt=""><span class="hn"><b>{n}</b><i>{amt}</i></span>'
                   f'<span class="hv"><b>{v}</b><i class="{k}">{d}</i></span></div>' for t, n, amt, v, d, k, col in holds)
    orders = "".join(f'<div class="ord"><span class="side {k}">{side}</span><b>{what}</b><i>{how}</i><span class="fillb"><b style="width:{f}%"></b></span><em>{f}%</em></div>'
                     for side, k, what, how, f in [("BUY", "up", "0.05 BTC", "limit 78,000", 0), ("SELL", "dn", "20 SOL", "limit 205.0", 35),
                                                    ("BUY", "up", "1.5 ETH", "stop 3,100", 0), ("SELL", "dn", "0.1 BTC", "take profit 95,000", 0)])
    body = f'''<div class="tape"><div>{tape}{tape}</div></div>
  <div class="pt"><span><span class="live"></span>Portfolio</span><span class="seg"><i>1D</i><i>1W</i><i class="on">6W</i><i>1Y</i></span></div>
  <div class="tg">
    <div class="pc fl chartc"><div class="ph">Total value</div><div class="tv">128,430<small> USD</small><span class="gain">+2.41% today</span></div>{chart}
      <div class="tiles">{"".join(f"<div><b class='{k}'>{v}</b><i>{n}</i></div>" for v, n, k in [("+3,028", "Today", "up"), ("4", "Open orders", ""), ("61%", "Win rate", ""), ("38.20", "Fees this month", "")])}</div></div>
    <div class="pc fl holdc"><div class="ph">Holdings<small>4 assets</small></div><div class="alloc">{alloc}</div>{rows}
      <div class="tgt"><b>Target</b> 60 / 25 / 10 / 5<br><i>rebalance in 3 days</i></div></div>
    <div class="pc ordc"><div class="ph">Open orders<small>4 waiting</small></div>{orders}</div>
  </div>'''
    book = "".join(f'<div class="ob"><span class="{k}">{p}</span><i class="{k}" style="width:{w}%"></i><span>{q}</span></div>'
                   for p, q, w, k in [("81,262", "0.42", 38, "dn"), ("81,240", "1.10", 74, "dn"), ("81,221", "0.25", 22, "dn"),
                                      ("81,204", "0.80", 56, "up"), ("81,190", "1.64", 92, "up"), ("81,171", "0.31", 28, "up")])
    gauge = ('<svg viewBox="0 0 200 110" class="gauge"><path d="M20 100 A80 80 0 0 1 180 100" class="gt"/>'
             '<path d="M20 100 A80 80 0 0 1 152 44" class="gv"/><circle cx="152" cy="44" r="6" class="gd"/></svg>')
    widgets = [
        wid(1, "bitcoin", "BTC / USD", "live", f'<div class="tv sm"><img class="coin sm" src="{ART}btc.svg" alt="">81,204<span class="gain">+1.8%</span></div>{line([62, 64, 63, 67, 66, 70, 69, 73, 72, 76, 79, 78, 82], 212, 56, 58, 84)}'),
        wid(2, "layers", "Order book", "BTC", book),
        wid(3, "bell", "Alerts", "3 set", "".join(f'<div class="alert"><i></i>{t}</div>' for t in ["BTC above 100,000", "ETH under 3,000", "SOL moves 5% in a day"])),
        wid(4, "gauge", "Fear and greed", "today", f'{gauge}<div class="gnum">72<small> greed</small></div>'),
    ]
    tree = [(0, "chart-candlestick", "Trading", "sel"), (1, "wallet", "Holdings", ""), (1, "bell", "Alerts", "dot"), (1, "receipt", "Fees", ""),
            (0, "newspaper", "Crypto news", "dot"), (0, "calculator", "Taxes 2026", "")]
    return tree, [("chart-candlestick", "Rebalance to 60% Bitcoin", "2h"), ("receipt", "What did fees cost me?", "1d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 3. A garden in beds: what grows where, what needs water, what is nearly ready.

def garden():
    beds = [("Tomatoes", "sprout", 12, "ok"), ("Basil", "leaf", 3, "dry"), ("Courgette", "sprout", 20, "ok"), ("Lettuce", "leaf", 6, "dry"),
            ("Beans", "sprout", 9, "ok"), ("Chard", "leaf", 15, "ok"), ("Strawberry", "flower", 2, "ok"), ("Kale", "leaf", 31, "ok"),
            ("Carrots", "sprout", 27, "ok"), ("Peas", "sprout", 4, "dry"), ("Garlic", "sprout", 90, "ok"), ("Mint", "leaf", 0, "ok")]
    drop = f'<span class="drop">{ic("droplet", 12)}</span>'
    # Each bed is drawn as what grows in it, in a 100 x 110 picture that sits on a strip of soil: a plant someone who
    # gardens would know at a glance, with its fruit where it bears one. How far it has come is the bar under it.
    LEAF, DARK, STEM = "#7da23e", "#4a6224", "#5d7a2e"
    def leaf(x, y, ang, s=1.0, col=LEAF):
        return (f'<path transform="translate({x} {y}) rotate({ang}) scale({s})" d="M0 0 C6 -4 14 -4 20 0 C14 4 6 4 0 0Z" '
                f'fill="{col}" stroke="{DARK}" stroke-width=".8"/>')
    def stem(d, w=2.2):
        return f'<path d="{d}" fill="none" stroke="{STEM}" stroke-width="{w}" stroke-linecap="round"/>'
    def berry(x, y, r, col, hi=True):
        shine = f'<circle cx="{x - r * .35:.1f}" cy="{y - r * .35:.1f}" r="{r * .28:.1f}" fill="#fff" opacity=".45"/>' if hi else ""
        return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{col}" stroke="#00000026" stroke-width=".8"/>{shine}'
    stake = '<rect x="68" y="14" width="3" height="84" rx="1.5" fill="#a07a4c"/>'
    art = {
        "Tomatoes": stake + stem("M50 98 C50 70 54 50 52 22") + stem("M52 70 C60 64 66 62 70 60", 1.6) + stem("M51 50 C42 44 36 42 30 42", 1.6)
                    + leaf(52, 30, -150, 1.1) + leaf(52, 40, -30, 1.1) + leaf(51, 62, -160) + leaf(50, 80, -20)
                    + berry(64, 70, 7, "#d9452b") + berry(72, 78, 6, "#e0622f") + berry(34, 50, 6.5, "#d9452b") + berry(40, 58, 5, "#f08a4b"),
        "Basil": "".join(stem(f"M{x} 98 C{x} 80 {x} 70 {x + d} 54", 2) + leaf(x + d, 54, -120, 1.2) + leaf(x + d, 54, -60, 1.2)
                         + leaf(x, 74, -150, 1.1) + leaf(x, 74, -30, 1.1) + leaf(x + d / 2, 64, -100, .9) for x, d in [(34, -4), (50, 0), (66, 4)]),
        "Courgette": stem("M50 98 C50 88 50 84 50 78") + "".join(f'<path transform="translate(50 80) rotate({r})" d="M0 0 C10 -10 30 -12 40 -2 C30 4 12 6 0 0Z" fill="{c}" stroke="{DARK}" stroke-width=".8"/>'
                     for r, c in [(-160, LEAF), (-110, "#8db04a"), (-60, LEAF), (-20, "#8db04a")])
                     + '<path d="M54 92 C66 90 84 88 92 84 C94 88 88 96 70 98 C62 99 56 97 54 92Z" fill="#3f6b25" stroke="#2c4a1a" stroke-width=".8"/>'
                     + '<path d="M86 84 L94 80 L90 88Z" fill="#f2c13a"/>' + '<circle cx="34" cy="52" r="6" fill="#f2c13a"/><circle cx="34" cy="52" r="2.4" fill="#e09a1f"/>',
        "Lettuce": "".join(f'<path transform="translate(50 92) rotate({r}) scale({sc})" d="M0 0 C-14 -10 -16 -34 0 -40 C16 -34 14 -10 0 0Z" fill="{c}" stroke="{DARK}" stroke-width=".8"/>'
                           for r, sc, c in [(-60, 1, "#9cc45a"), (60, 1, "#9cc45a"), (-30, 1.05, "#8db04a"), (30, 1.05, "#8db04a"), (0, 1.1, "#b5d672")]),
        "Beans": '<path d="M30 98 L50 8 L70 98" fill="none" stroke="#a07a4c" stroke-width="2.4"/>' + stem("M36 96 C30 80 44 70 38 54 C32 40 46 30 44 16", 1.8)
                 + stem("M64 96 C70 80 56 70 62 54 C68 40 54 30 56 16", 1.8) + leaf(38, 54, -160) + leaf(44, 30, -10) + leaf(62, 54, -20) + leaf(56, 30, -170) + leaf(36, 78, 170) + leaf(64, 78, 10)
                 + "".join(f'<path d="M{x} {y} q3 12 -1 22" fill="none" stroke="#5d8a2e" stroke-width="3.2" stroke-linecap="round"/>' for x, y in [(42, 60), (60, 40), (58, 66)]),
        "Chard": "".join(stem(f"M50 98 C{50 + d} 80 {50 + d * 1.6} 60 {50 + d * 2} {44 - abs(d)}", 3) .replace(STEM, c)
                         + f'<path transform="translate({50 + d * 2} {44 - abs(d)}) rotate({-90 + d * 3})" d="M0 0 C8 -12 30 -12 36 0 C30 12 8 12 0 0Z" fill="#4f7d2c" stroke="#2c4a1a" stroke-width=".8"/>'
                         for d, c in [(-10, "#e2364f"), (0, "#f2c13a"), (10, "#e8822a"), (-4, "#d92f8a")]),
        "Strawberry": "".join(f'<path transform="translate(50 84) rotate({r})" d="M0 0 C6 -8 18 -10 24 -4 C20 4 8 6 0 0Z" fill="{LEAF}" stroke="{DARK}" stroke-width=".8"/>' for r in (-150, -100, -60, -20))
                      + "".join(f'<path d="M{x} {y} C{x - 7} {y} {x - 7} {y + 9} {x} {y + 14} C{x + 7} {y + 9} {x + 7} {y} {x} {y}Z" fill="#e2364f" stroke="#a5172f" stroke-width=".7"/>'
                                f'<path d="M{x - 4} {y} L{x} {y - 4} L{x + 4} {y}Z" fill="{STEM}"/>' for x, y in [(28, 82), (70, 80), (44, 88)]),
        "Kale": "".join(stem(f"M50 98 C50 80 {50 + d} 60 {50 + d * 1.4} 30", 2.2)
                        + f'<path transform="translate({50 + d * 1.4} 30) rotate({-90 + d * 2.5})" d="M0 0 C4 -8 10 -6 14 -12 C18 -6 26 -10 30 -4 C28 2 32 6 28 10 C20 10 18 6 12 10 C8 6 2 6 0 0Z" fill="#3f6b25" stroke="#2c4a1a" stroke-width=".8"/>'
                        for d in (-16, -6, 6, 16)),
        "Carrots": "".join(f'<path d="M{x} 96 L{x - 3} 76 L{x + 3} 76Z" fill="none"/>' + stem(f"M{x} 88 C{x - 6} 70 {x - 10} 56 {x - 12} 44", 1.4) + stem(f"M{x} 88 C{x} 66 {x} 54 {x + 1} 40", 1.4)
                           + stem(f"M{x} 88 C{x + 6} 70 {x + 10} 56 {x + 12} 46", 1.4) + f'<path d="M{x - 5} 90 L{x + 5} 90 L{x} 106Z" fill="#e8822a" stroke="#b55a14" stroke-width=".7"/>'
                           for x in (32, 52, 72)),
        "Peas": '<path d="M20 98 V20 M50 98 V20 M80 98 V20 M20 40 H80 M20 64 H80" stroke="#a07a4c" stroke-width="1.4" fill="none" opacity=".7"/>'
                + stem("M40 98 C34 80 46 66 40 50 C34 36 46 26 42 14", 1.8) + stem("M60 98 C66 80 54 66 60 50 C66 36 54 26 58 14", 1.8)
                + "".join(leaf(x, y, a, .8) for x, y, a in [(40, 50, -160), (42, 26, -20), (60, 50, -20), (58, 30, -170), (38, 78, 160)])
                + "".join(f'<path d="M{x} {y} q8 2 12 10 q-8 2 -12 -10Z" fill="#8fbf4a" stroke="#4a6224" stroke-width=".7"/>' for x, y in [(44, 58), (56, 36), (62, 70)]),
        "Garlic": "".join(stem(f"M{x} 92 C{x} 70 {x + d} 50 {x + d * 2} 28", 2.4) .replace(STEM, "#7da23e") for x, d in [(40, -3), (50, 1), (60, 4)])
                  + '<ellipse cx="50" cy="96" rx="20" ry="6" fill="#efe6d2" stroke="#b9a988" stroke-width=".8"/>',
        "Mint": "".join(stem(f"M{x} 98 V{t}", 1.8) + "".join(leaf(x, y, a, .75, "#6fb86a") for y in range(t + 8, 96, 14) for a in (-150, -30)) for x, t in [(30, 46), (50, 30), (70, 44)]),
    }
    def plant(n):
        return f'<svg viewBox="0 0 100 110" class="pl" preserveAspectRatio="xMidYMax meet">{art[n]}</svg>'
    grown = {"Tomatoes": 80, "Basil": 70, "Courgette": 65, "Lettuce": 75, "Beans": 85, "Chard": 60, "Strawberry": 90, "Kale": 45, "Carrots": 50, "Peas": 72, "Garlic": 12, "Mint": 100}
    plots = "".join(f'<div class="plot {state}"><span class="pi">{plant(n)}</span><span class="soil"></span>'
                    f'<div class="pmeta"><b>{n}</b><i>{"ready now" if d == 0 else f"in {d} days"}</i><span class="gbar"><i style="width:{grown[n]}%"></i></span></div>'
                    f'{drop if state == "dry" else ""}</div>' for n, g, d, state in beds)
    week = "".join(f'<div class="wd{" on" if i == 2 else ""}"><b>{d}</b>{ic(g, 16)}<i>{t}</i></div>'
                   for i, (d, g, t) in enumerate([("Mon", "sun", "19°"), ("Tue", "cloud-sun", "17°"), ("Wed", "cloud-rain", "14°"),
                                                  ("Thu", "cloud-rain", "13°"), ("Fri", "sun", "18°"), ("Sat", "sun", "21°"), ("Sun", "cloud", "16°")]))
    moon = '<svg viewBox="0 0 20 20" class="moonph"><circle cx="10" cy="10" r="8" class="mf"/><path d="M10 2 A8 8 0 0 1 10 18 A4.5 8 0 0 0 10 2Z" class="ml"/></svg>'
    jobs = "".join(f'<div class="good"><span class="box sm{" on" if d else ""}">{ic("check", 10) if d else ""}</span>{t}</div>' for t, d in
                   [("Mulch the strawberries", True), ("Net the kale against pigeons", False), ("Lift the last carrots", False), ("Turn the compost", False)])
    body = f'''<div class="pt"><span class="ttl">The garden<span class="lat">a kitchen garden, 6 × 4 m</span></span><span class="chipx">{moon}Waxing moon · sow leaves</span></div>
  <div class="gg">
    <div class="pc beds fl"><div class="ph">Raised beds<small>12 plants · 2 ready this week · the shed is north</small></div><div class="plots">{plots}</div></div>
    <div class="gcol">
      <div class="pc"><div class="ph">This week</div><div class="wds">{week}</div></div>
      <div class="pc"><div class="ph">Rain<small>mm, last 14 days</small></div>{columns([0, 2, 6, 0, 0, 1, 9, 12, 3, 0, 0, 0, 4, 6], 260, 64, gap=5, hot=13, radius=4)}
        <div class="soft">Next watering skipped: rain on Wednesday</div></div>
      <div class="pc grow"><div class="ph">Jobs<small>this weekend</small></div>{jobs}</div>
    </div>
  </div>'''
    widgets = [
        wid(1, "cloud-rain", "Weather", "Wednesday", f'<div class="wx">{ic("cloud-rain", 40)}<div><div class="big">14°</div><div class="soft">Rain tonight, 6 mm</div></div></div>'),
        wid(2, "sprout", "Seedlings", "tray 2, sown Oct 30", '<div class="tray">' + "".join(f'<i class="{"up" if c == "1" else ""}"></i>' for c in "110111011101111101110111") + '</div><div class="soft">18 of 24 came up</div>'),
        wid(3, "package", "Seeds to sow", "November", '<div class="packets">' + "".join(f'<div class="packet"><i style="background:{c}"></i><b>{n}</b><em>{w}</em></div>' for n, w, c in
                                                          [("Garlic", "now", "#e9dcc0"), ("Broad beans", "now", "#a7b88a"), ("Sweet peas", "Dec", "#e7a3b8")]) + '</div>'),
        wid(4, "apple", "Harvest", "this year", f'<div class="big">23.6<small> kg</small></div>{donut([(0.46, "c1"), (0.22, "c2"), (0.18, "c3"), (0.14, "c4")], 74, 12)}<div class="soft">Tomatoes, courgettes, beans, berries</div>', "har"),
    ]
    tree = [(0, "sprout", "The garden", "sel"), (1, "droplet", "Watering", "dot"), (1, "calendar", "Sowing", ""), (1, "apple", "Harvest", ""),
            (0, "house", "Home", ""), (1, "receipt", "Bills", "")]
    return tree, [("sprout", "When do I plant garlic?", "1h"), ("cloud-rain", "Skip watering when it rains", "3d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 4. A developer's project: the pipeline as a graph, the pull requests, the deploys.

def developer():
    stages = [("Build", "1m 12s", "ok"), ("Unit tests", "2m 40s", "ok"), ("End to end", "6m 03s", "run"), ("Staging", "", "wait"), ("Production", "", "wait")]
    nodes = "".join(f'<div class="node {s}"><span class="nd">{ic({"ok": "check", "run": "loader", "wait": "circle-dot"}[s], 13)}</span><b>{n}</b><i>{t or "waiting"}</i></div>'
                    + ('<span class="edge"></span>' if i < len(stages) - 1 else "") for i, (n, t, s) in enumerate(stages))
    prs = [("Sync cursors across shared boards", "#482", "mara-lind", "mara", "changes", "Changes requested"),
           ("Retry webhooks with backoff", "#479", "ines-okafor", "ines", "review", "Review requested"),
           ("Faster thumbnails for large files", "#476", "jon-vale", "jon", "ok", "Approved"),
           ("Group the sidebar by team", "#471", "theo-brandt", "theo", "draft", "Draft")]
    rows = "".join(f'<div class="pr"><img class="av" src="{ART}{a}.png" alt=""><span class="prt"><b>{t}</b><i>{n} · {who}</i></span><span class="prs {k}">{s}</span></div>'
                   for t, n, who, a, k, s in prs)
    commits = "".join(f'<div class="cm"><span class="cg{" m" if m else ""}"></span><code>{h}</code><span>{t}</span></div>' for h, t, m in
                      [("a41c9e2", "Merge #476 thumbnails", True), ("9b02f17", "Cache thumbnails per size", False), ("51d8e0a", "Bump to 2.3.0-beta.4", False)])
    import html as _h
    code = [(12, "test('two cursors stay in sync', async ({ page, peer }) => {", ""),
            (13, "  await page.goto('/board/demo');", ""), (14, "  await peer.goto('/board/demo');", ""),
            (15, "  await peer.mouse.move(420, 260);", ""), (16, "", ""),
            (17, "  const cursor = page.getByTestId('cursor-ines');", ""), (18, "  await expect(cursor).toBeVisible();", ""),
            (19, "  await expect(cursor).toHaveCSS('left', '420px');", "bad"), (20, "});", ""), (21, "", ""),
            (22, "test('a cursor leaves with its peer', async ({ page, peer }) => {", ""),
            (23, "  await peer.close();", ""), (24, "  await expect(page.getByTestId('cursor-ines')).toBeHidden();", ""), (25, "});", "")]
    def paint(text):
        t = _h.escape(text, quote=False)
        t = re.sub(r"'[^']*'", lambda m: f'<span class="s">{m.group(0)}</span>', t)
        return re.sub(r"\b(await|const|async|test|expect)\b", r'<span class="k">\1</span>', t)
    lines = "".join(f'<div class="cl {k}"><span class="ln">{n}</span><code>{paint(t) or " "}</code></div>' for n, t, k in code)
    body = f'''<div class="pt"><span><span class="mono dim">~/</span>tern</span><span class="chipx mono">{ic("git-branch", 13)}main · a41c9e2</span></div>
  <div class="pc"><div class="ph">Pipeline<small>run 1,204 · started 9 min ago</small></div><div class="graph">{nodes}</div></div>
  <div class="dvg">
    <div class="dleft">
      <div class="pc fl grow"><div class="ph">Pull requests<small>4 open · 1 waiting on you</small></div>{rows}</div>
      <div class="pc"><div class="ph">main<small>last 3 commits</small></div>{commits}</div>
    </div>
    <div class="editor"><div class="tabs"><span class="on">{ic("code", 12)}board-share.spec.ts</span><span>cursors.ts</span></div>
      <div class="lines">{lines}</div>
      <div class="err"><b>✕ expect(cursor).toHaveCSS</b><span>Expected "420px" · Received "396px"</span><i>chromium · retry 1 of 2 · line 19</i></div></div>
  </div>'''
    log = "".join(f'<div class="ll">{m}</div>' for m in
                  ['<span class="ok">✓</span> 1,284 unit tests', '<span class="dim">›</span> e2e chromium <b>18</b>/24', '<span class="warn">↻</span> cursor-sync, retry 1',
                   '<span class="pmt">$</span> <span class="cur"></span>'])
    widgets = [
        wid(1, "terminal", "End to end", "running", f'<div class="log mono">{log}</div>'),
        wid(2, "siren", "On call", "this week", '<div class="oncall"><span class="av big">Y</span><div><b>You</b><i>until Friday 09:00</i></div></div><div class="soft">0 pages since Monday</div>'),
        wid(3, "git-pull-request", "Waiting on you", "2", "".join(f'<div class="pr sm"><img class="av" src="{ART}{a}.png" alt=""><span class="prt"><b>{t}</b><i>{n}</i></span></div>'
                                                             for a, t, n in [("ines", "Retry webhooks", "#479 · 2h"), ("mara", "Cursor sync", "#482 · 4h")])),
        wid(4, "rocket", "Deploy", "production", '<div class="dep"><div><b class="mono">v2.3.0</b><i>12 commits since v2.2.4</i></div><span class="btnx">Deploy</span></div>'),
    ]
    tree = [(0, "rocket", "Tern", "sel"), (1, "git-pull-request", "Pull requests", "ask"), (1, "refresh-cw", "CI", "dot"), (1, "bug", "Crashes", ""),
            (1, "package", "Releases", ""), (0, "book-open", "Reading list", "")]
    return tree, [("bug", "Why did e2e fail on main?", "40m"), ("package", "Draft the 2.3 release notes", "1d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 5. A home cook's kitchen: tonight's recipe on paper, the week's meals, what runs out.

def kitchen():
    ingredients = [("Cavolo nero", "1 bunch", True), ("Cannellini beans", "2 tins", True), ("Stale bread", "300 g", True), ("Carrots", "2", False),
                   ("Celery", "2 sticks", False), ("Onion", "1", True), ("Parmesan rind", "1", False), ("Olive oil", "plenty", True)]
    ing = "".join(f'<div class="ing{" done" if d else ""}"><span class="box">{ic("check", 10) if d else ""}</span><b>{n}</b><i>{q}</i></div>' for n, q, d in ingredients)
    steps = ["Soften onion, carrot and celery in oil, slowly.", "Add the beans, the rind and a litre of water. Simmer 30 min.",
             "Stir in the cavolo nero, then the torn bread.", "Rest it overnight. Reheat, and pour over good oil."]
    st = "".join(f'<div class="step-r{" now" if i == 1 else ""}"><span class="sn">{i + 1}</span><p>{s}</p></div>' for i, s in enumerate(steps))
    pot = ('<svg viewBox="0 0 220 120" class="pot"><path d="M74 32 C78 20 68 16 72 4" class="steam"/><path d="M110 30 C114 18 104 14 108 2" class="steam"/>'
           '<path d="M146 32 C150 20 140 16 144 4" class="steam"/><rect x="36" y="44" width="148" height="11" rx="5.5" class="lid"/>'
           '<rect x="100" y="36" width="20" height="10" rx="4" class="lid"/><path d="M44 58 H176 V94 C176 106 166 114 154 114 H66 C54 114 44 106 44 94Z" class="pbody"/>'
           '<rect x="18" y="64" width="28" height="9" rx="4.5" class="handle"/><rect x="174" y="64" width="28" height="9" rx="4.5" class="handle"/></svg>')
    timing = "".join(f'<div style="flex:{w}"><i></i><b>{n}</b><em>{t}</em></div>' for n, t, w in
                     [("Soffritto", "15 min", 15), ("Simmer", "30 min", 30), ("Bread", "10 min", 12), ("Rest", "overnight", 22)])
    body = f'''<div class="pt"><span class="ttl">Ribollita<span class="from">from Nonna Pia's card, Tuscany</span></span><span class="chipx">{ic("users", 13)}serves 4 · 1 h 20</span></div>
  <div class="kg">
    <div class="pc fl"><div class="potw">{pot}</div><div class="ph">Ingredients<small>5 of 8 in the cupboard</small></div>{ing}
      <div class="wine">{ic("wine", 14)}With it: a young Chianti, a little cool</div></div>
    <div class="pc fl meth"><span class="stain"></span><div class="ph">Method</div>{st}<div class="note">“Nonna adds a spoon of tomato paste. Try it.”</div>
      <div class="timing"><div class="ph">Timing</div><div class="tbar">{timing}</div></div></div>
  </div>'''
    widgets = [
        wid(1, "calendar", "This week", "", "".join(f'<div class="meal{" on" if d == "Thu" else ""}"><b>{d}</b><span>{m}</span></div>' for d, m in
                                                   [("Mon", "Leftover risotto"), ("Tue", "Fish tacos"), ("Wed", "Lentil soup"), ("Thu", "Ribollita"), ("Fri", "Pizza night")])),
        wid(2, "package", "Running low", "", "".join(f'<div class="lvl"><span>{n}</span><i><b style="width:{w}%"></b></i></div>' for n, w in [("Olive oil", 18), ("Rice", 30), ("Coffee", 12), ("Flour", 64)])),
        wid(3, "timer", "Simmer", "pot 1", '<div class="egg"><svg viewBox="0 0 100 100" class="dial">' + "".join(f'<line x1="50" y1="6" x2="50" y2="{12 if i % 5 else 16}" transform="rotate({i * 6} 50 50)"/>' for i in range(60)) +
                                             '<path d="M50 50 L50 14 A36 36 0 1 1 22.6 73.4 Z" class="left"/><circle cx="50" cy="50" r="6" class="knob"/></svg><div><div class="big">18:40</div><div class="soft">then the cavolo nero</div></div></div>'),
        wid(4, "shopping-cart", "To buy", "for Thursday", "".join(f'<div class="good"><span class="box sm"></span>{t}</div>' for t in ["Carrots", "Celery", "Parmesan rind"])),
    ]
    tree = [(0, "chef-hat", "Recipes", "sel"), (1, "soup", "Soups", ""), (1, "cake", "Baking", ""), (0, "calendar", "Meal plan", "dot"),
            (0, "shopping-cart", "Shopping", "dot"), (0, "wine", "Cellar", "")]
    return tree, [("chef-hat", "Scale it for eight people", "1h"), ("shopping-cart", "Add what's missing to shopping", "2h")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 6. A band on tour: the dates, the setlist, what still has to fit in the van.

def band():
    dates = [("NOV", "21", "Berlin", "Lido", 100), ("NOV", "23", "Hamburg", "Molotow", 86), ("NOV", "26", "Copenhagen", "Loppen", 64),
             ("NOV", "28", "Oslo", "Blå", 41), ("DEC", "02", "Amsterdam", "Paradiso Noord", 92)]
    rows = "".join(f'<div class="gig"><span class="cal"><i>{m}</i><b>{d}</b></span><span class="gn"><b>{c}</b><i>{v}</i></span>'
                   f'<span class="sold"><i><b style="width:{p}%"></b></i><em>{"sold out" if p == 100 else f"{p}% sold"}</em></span></div>' for m, d, c, v, p in dates)
    songs = [("Static Bloom", "3:42"), ("Night Owls", "4:10"), ("Paper Moon Motel", "3:58"), ("Kerosene", "2:51"), ("Low Tide", "5:24"),
             ("Glass Hearts", "3:33"), ("Northbound", "4:47"), ("Encore: Satellite", "6:02")]
    setlist = "".join(f'<div class="song"><span class="sn">{i + 1:02d}</span><b>{t}</b><i>{d}</i></div>' for i, (t, d) in enumerate(songs))
    vinyl = ('<svg viewBox="0 0 100 100" class="vinyl"><circle cx="50" cy="50" r="48" class="vr"/>'
             + "".join(f'<circle cx="50" cy="50" r="{r}" class="vg"/>' for r in range(20, 46, 4)) +
             '<circle cx="50" cy="50" r="16" class="vl"/><circle cx="50" cy="50" r="2.4" class="vh"/></svg>')
    poster = "".join(f'<div class="gp"><b>{d}.{ {"NOV": "11", "DEC": "12"}[m]}</b><span>{c.upper()}</span><i>{v}</i><em class="{"so" if p == 100 else ""}">{"SOLD OUT" if p == 100 else f"{p}%"}</em></div>'
                     for m, d, c, v, p in dates)
    shirt = lambda col: (f'<svg viewBox="0 0 100 90" class="shirt"><path d="M30 8 L44 2 Q50 12 56 2 L70 8 L90 26 L76 36 L72 30 L72 86 L28 86 L28 30 L24 36 L10 26 Z" fill="{col}"/>'
                         '<circle cx="50" cy="44" r="10" fill="none" stroke="#111" stroke-width="3"/></svg>')
    merch = "".join(f'<div class="mi">{shirt(c)}<b>{n}</b><i>{sold}</i></div>' for n, c, sold in [("Owl tee", "#e9ff3b", "42 left"), ("Tour tee", "#f4f1e8", "18 left"), ("Black hoodie", "#2a2a2a", "6 left")])
    body = f'''<div class="pt"><span class="ttl">Night Owls<span class="tourst">LIVE<br>2026</span></span><span class="chipx">{ic("ticket", 13)}Autumn tour · 5 dates</span></div>
  <div class="bg2">
    <div class="poster"><div class="ptop"><span>AUTUMN TOUR</span><span>2026</span></div>{poster}<div class="pfoot">+ special guests · doors 20:00 · all ages</div></div>
    <div class="bcol">
      <div class="pc set fl grow"><div class="ph">Setlist<small>34:27 · written on the back of a flyer</small></div>{setlist}</div>
      <div class="pc"><div class="ph">Merch table<small>Berlin, Friday</small></div><div class="merch">{merch}</div></div>
    </div>
  </div>'''
    widgets = [
        wid(1, "ticket", "Next show", "Friday", '<div class="stub"><b>BERLIN</b><i>Lido · doors 20:00</i><span>SOLD OUT</span></div>', "stubw"),
        wid(2, "guitar", "Practice", "this week", f'<div class="big">11 h<small> 20 min</small></div>{columns([60, 95, 0, 120, 140, 90, 175], 204, 50, gap=6, hot=6)}'),
        wid(3, "disc-3", "New single", "out Friday", f'<div class="single">{vinyl}<div><b>Low Tide</b><i>pre-saves 2,140</i></div></div><div class="big">48.2k<small> streams, 28 days</small><span class="gain">+31%</span></div>{line([20, 22, 21, 26, 25, 31, 30, 36, 41, 39, 44, 48], 240, 58, 15, 50)}'),
        wid(4, "list-checks", "Van", "load-in 16:00", "".join(f'<div class="good"><span class="tick{"" if d else " no"}">{ic("check", 11) if d else ""}</span>{t}</div>'
                                                                for t, d in [("Merch, 4 boxes", True), ("Spare snare head", True), ("In-ear packs", False), ("Ferry tickets", False)])),
    ]
    tree = [(0, "music", "Night Owls", "sel"), (1, "ticket", "Tour", "dot"), (1, "mic", "Setlists", ""), (1, "disc-3", "Releases", ""),
            (1, "shirt", "Merch", "ask"), (0, "guitar", "Practice", "")]
    return tree, [("ticket", "Route Oslo to Amsterdam", "5h"), ("shirt", "How much merch to bring?", "2d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 7. A student's semester: the week as a timetable, exams counting down.

def student():
    courses = {"la": ("Linear algebra", "c1"), "pr": ("Coding", "c2"), "hi": ("History of science", "c3"), "st": ("Statistics", "c4")}
    blocks = [(0, 1, 2, "la", "B12"), (0, 4, 2, "pr", "Lab 3"), (1, 0, 2, "st", "A1"), (1, 3, 3, "hi", "Aula"), (2, 1, 2, "la", "B12"),
              (2, 5, 2, "pr", "Lab 3"), (3, 0, 2, "st", "A1"), (3, 2, 2, "hi", "Aula"), (4, 1, 3, "pr", "Lab 3")]
    cells = "".join(f'<div class="blk {courses[c][1]}" style="grid-column:{d + 2};grid-row:{h + 2}/span {n}"><b>{courses[c][0]}</b><i>{room}</i></div>'
                    for d, h, n, c, room in blocks)
    hours = "".join(f'<span class="hr" style="grid-row:{i + 2}">{9 + i}:00</span>' for i in range(8))
    days = "".join(f'<span class="dh{" on" if i == 2 else ""}" style="grid-column:{i + 2}">{d}</span>' for i, d in enumerate(["Mon", "Tue", "Wed", "Thu", "Fri"]))
    exams = "".join(f'<div class="exam"><span class="dot2 {k}"></span><b>{n}</b><i>{d}</i><em>{left}</em></div>' for n, d, left, k in
                    [("Statistics", "Dec 3", "15 days", "c4"), ("Linear algebra", "Dec 10", "22 days", "c1"), ("Programming project", "Dec 19", "31 days", "c2")])
    body = f'''<div class="pt"><span class="ttl">Semester <mark>autumn</mark></span><span class="chipx">{ic("graduation-cap", 13)}Week 9 of 14</span></div>
  <div class="sg">
    <div class="pc"><div class="tt">{days}{hours}{cells}<div class="nowl" style="grid-column:2/7;grid-row:4"><i></i></div></div></div>
    <div class="scol"><div class="pc"><div class="ph">Exams</div>{exams}</div>
      <div class="pc sticky"><div class="ph">Due this week</div>{"".join(f'<div class="good"><span class="box sm{" on" if d else ""}">{ic("check", 10) if d else ""}</span>{t}</div>' for t, d in [("Problem set 7", True), ("Essay draft, 1,500 words", False), ("Lab report", False)])}</div>
      <div class="pc grow"><div class="ph">Library<small>3 books out</small></div>{"".join(f'<div class="bk"><span class="spine" style="background:{c}"></span><b>{t}</b><em class="{k}">{d}</em></div>' for t, d, c, k in [("Linear Algebra Done Right", "due Fri", "#2f5bea", "due"), ("The Structure of Scientific Revolutions", "Dec 2", "#e0882a", ""), ("Think Stats", "Dec 9", "#b04ad8", "")])}</div></div>
  </div>'''
    widgets = [
        wid(1, "layers", "Flashcards", "32 due", '<div class="flash"><i>Statistics</i><b>What does a p-value of 0.03 mean?</b><span>Show answer</span></div>'),
        wid(2, "timer", "Focus", "pomodoro 3 of 4", f'<div class="tmr">{ring(0.4, 86, 8)}<div class="big">14:52</div></div>'),
        wid(3, "graduation-cap", "Grades", "average", '<div class="big">27.4<small> of 30</small></div>' + "".join(f'<div class="grade"><span>{n}</span><b>{g}</b></div>' for n, g in [("Calculus", "30"), ("Physics I", "26"), ("Chemistry", "27")])),
        wid(4, "map-pin", "Next lecture", "in 40 min", '<div class="next"><b>Linear algebra</b><i>Room B12 · 10:15</i><span class="soft">Bring: problem set 7</span></div>'),
    ]
    tree = [(0, "graduation-cap", "Semester", "sel"), (1, "sigma", "Linear algebra", ""), (1, "code", "Programming", "dot"), (1, "chart-line", "Statistics", "ask"),
            (1, "landmark", "History", ""), (0, "layers", "Flashcards", "dot")]
    return tree, [("chart-line", "Quiz me on chapter 4", "1h"), ("graduation-cap", "Plan revision until December", "1d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 8. A skater's wall of decks: the boards, the ones still out there, the hours on a board.

def decks():
    boards = [("curb-dog", "Curb Dog", "1991"), ("no-curfew", "No Curfew", "1989"), ("mall-rat", "Mall Rat", "1988"), ("barbed", "Barbed", "1993"),
              ("glue-trap", "Glue Trap", "1994"), ("bad-tuesday", "Bad Tuesday", "1990")]
    wall = "".join(f'<div class="deck"><img src="{ART}{f}.png" alt="" loading="lazy" decoding="async"><b>{n}</b><i>{y}</i></div>' for f, n, y in boards)
    body = f'''<div class="pt"><span class="ttl">DECKS<img src="{ART}scribble.svg" alt="" class="scrib"><img src="{ART}bolt.svg" alt="" class="bolt"></span><span class="chipx"><i class="sq"></i>23 on the wall</span></div>
  <div class="kg2">
    <div class="pc wallc"><img src="{ART}tape.svg" alt="" class="tp"><div class="ph">The wall<small>six of 23, newest find first</small></div><div class="wall">{wall}</div></div>
    <div class="drow">
      <div class="tiles t2">{"".join(f"<div><b>{v}</b><i>{n}</i></div>" for v, n in [("23", "Decks"), ("9", "Still ridden"), ("4", "Never gripped"), ("1986", "Oldest")])}</div>
      <div class="pc"><div class="ph">Wanted<small>3 still out there</small></div>
        {"".join(f'<div class="want"><span class="wq">{ic("search", 13)}</span><b>{t}</b><i>{s}</i></div>' for t, s in [("Bad Tuesday “Pit Bull”", "1991 · flea market, 140"), ("No Curfew team deck", "1987 · no reissues"), ("Glue Trap “Dumpster”", "1994 · any condition")])}</div>
      <div class="pc fl"><div class="ph">Sessions<small>hours on a board</small></div>{columns([0.6, 0, 1.2, 0.9, 0.2, 2.5, 1.8], 250, 70, gap=8, hot=5, radius=0)}<div class="axis2"><span>Mon</span><span>Sun</span></div></div>
    </div>
  </div>'''
    widgets = [
        wid(1, "zap", "Found", "eBay, 2h ago", f'<div class="found"><img src="{ART}bad-tuesday.png" alt="" loading="lazy" decoding="async"><div><b>Bad Tuesday</b><i>1990, original</i></div><span class="burstw"><b>€140</b></span></div>'),
        wid(2, "map-pin", "Skate jam", "Saturday", '<div class="next"><b>Under the bridge</b><i>14:00 · bring the old Curb Dog</i></div>'),
        wid(3, "wrench", "Setup", "daily", "".join(f'<div class="grade"><span>{n}</span><b>{g}</b></div>' for n, g in [("Wheels", "54 mm, 99a"), ("Trucks", "149, loose"), ("Bearings", "need oil")])),
        wid(4, "flame", "Streak", "", '<div class="big">5<small> days on a board</small></div><div class="soft">Kickflip landed 7 of 10</div>'),
    ]
    tree = [(0, "zap", "Decks", "sel"), (1, "search", "Wanted", "ask"), (1, "flame", "Sessions", ""), (0, "map-pin", "Spots", "dot"),
            (0, "camera", "Clips", ""), (0, "wallet", "Money", "")]
    return tree, [("search", "Find a '91 Pit Bull under 150", "1h"), ("wallet", "What is my wall worth?", "4d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 9. A trip to Japan: the days in order, the route on a map, what is booked.

def travel():
    """Japan as someone who loves it would dress the space: the flag, red ink on rice paper, the names in kanji, Fuji
    and a torii drawn in, a wave pattern, and a stamp for every place visited (the eki stamps of Japanese stations)."""
    flag = '<svg viewBox="0 0 30 20" class="flag"><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>'
    days = [("1", "Tokyo", "東京", "Land at Haneda, Shibuya crossing at night"), ("3", "Hakone", "箱根", "Ryokan and onsen, Fuji if it is clear"),
            ("5", "Kyoto", "京都", "Fushimi Inari at 7, before the crowds"), ("8", "Nara", "奈良", "The deer park, Tōdai-ji"),
            ("10", "Osaka", "大阪", "Dōtonbori, takoyaki at Kuromon market"), ("12", "Tokyo", "東京", "Home from Narita")]
    tl = "".join(f'<div class="tl{" now" if i == 2 else ""}{" done" if i < 2 else ""}"><span class="tld">{d}</span><div><b>{p}<span class="kj">{k}</span></b><i>{t}</i></div></div>'
                 for i, (d, p, k, t) in enumerate(days))
    # Japan's coast from Natural Earth (japan.json, public domain), in Mercator; the stops are placed by the same projection.
    # (name, kanji, x, y, where its label goes: r, l, u)
    stops = [("Tokyo", "東京", 463.8, 439.1, "r"), ("Hakone", "箱根", 437.2, 464.5, "r"), ("Kyoto", "京都", 287.1, 476.6, "u"),
             ("Nara", "奈良", 288.5, 494.2, "r"), ("Osaka", "大阪", 274.9, 494.2, "l")]
    route = "M" + " L".join(f"{x} {y}" for _, _, x, y, _ in stops)
    at = {"r": (12, 7, "start"), "l": (-12, 7, "end"), "u": (-6, -13, "end")}
    marks = "".join(f'<circle cx="{x}" cy="{y}" r="4.5" class="stop"/><text x="{x + at[side][0]}" y="{y + at[side][1]}" '
                    f'text-anchor="{at[side][2]}">{n}<tspan class="kj"> {k}</tspan></text>' for n, k, x, y, side in stops)
    # Fuji, as a small drawing on the map beside Hakone: a snowcap over a slope.
    fuji = ('<g class="fuji" transform="translate(386 404)"><path d="M0 34 L22 6 Q26 1 30 6 L52 34 Z" class="fb"/>'
            '<path d="M14 16 L22 6 Q26 1 30 6 L38 16 L33 13 L29 18 L25 13 L20 18 Z" class="fs"/></g>')
    sun = '<circle cx="545" cy="590" r="48" class="hinomaru"/>'
    mp = (f'<svg viewBox="20 90 600 600" class="map">{sun}<path d="{JAPAN["d"]}" class="land"/>{fuji}'
          f'<path d="{route}" class="route"/>{marks}<text x="70" y="160" class="vert">日本</text></svg>')
    torii = ('<svg viewBox="0 0 64 48" class="torii"><path d="M2 6 Q32 0 62 6 L60 11 Q32 6 4 11 Z"/><rect x="8" y="15" width="48" height="4"/>'
             '<rect x="14" y="10" width="5" height="38"/><rect x="45" y="10" width="5" height="38"/><rect x="29" y="15" width="6" height="7"/></svg>')
    stamp = lambda k, n, on: f'<div class="stamp{" on" if on else ""}"><b>{k}</b><i>{n}</i></div>'
    stamps = "".join(stamp(k, n, i < 2) for i, (_, n, k, _) in enumerate(days[:5]))
    body = f'''<div class="pt"><span class="ttl">{flag}Japan<span class="kjt">日本</span></span><span class="chipx">{ic("plane", 13)}23 days to go</span></div>
  <div class="trg">
    <div class="pc mapc">{mp}</div>
    <div class="pc plan"><div class="ph">The plan<small>twelve days, five cities</small></div>{tl}{torii}</div>
  </div>'''
    widgets = [
        wid(1, "plane", "Boarding pass", "Dec 4", '<div class="pass"><div><b>MXP</b><i>Milan</i></div><span>✈</span><div><b>HND</b><i>東京 Haneda</i></div></div><div class="passl"><span>Seat 32A</span><span>Gate B14</span><span>11:35</span></div>', "passw"),
        wid(2, "stamp", "Stamp book", "2 of 5", f'<div class="stamps">{stamps}</div>'),
        wid(3, "mountain-snow", "Fuji from Hakone", "Day 3", '<div class="wx"><span class="fujiw">' + fuji.replace('class="fuji" transform="translate(386 404)"', 'class="fuji"').replace("<g", '<svg viewBox="-2 0 56 36"><g').replace("</g>", "</g></svg>") + '</span><div><div class="big">72%</div><div class="soft">chance it is clear at sunrise</div></div></div>'),
        wid(4, "japanese-yen", "Budget", "38%", f'<div class="tmr">{ring(0.38, 80, 9)}<div><div class="big">¥159,600</div><div class="soft">booked of ¥420,000</div><div class="soft">Hotels, the JR Pass, the ryokan</div></div></div>'),
    ]
    tree = [(0, "plane", "Japan", "sel"), (1, "train-front", "Shinkansen", ""), (1, "bed", "Ryokan", "dot"), (1, "fish", "Food to try", ""),
            (1, "languages", "Phrases", ""), (0, "luggage", "Packing", "ask")]
    return tree, [("train-front", "Is the JR Pass worth it?", "2h"), ("fish", "Ramen near the Kyoto hotel", "1d")], body, widgets


# ---------------------------------------------------------------------------------------------------------------------
# 10. A runner's training: the week in kilometres, the plan, the race it builds to.

def runner():
    week = [("M", 8, "Easy", "done"), ("T", 11, "Intervals", "done"), ("W", 6, "Recovery", "done"), ("T", 12, "Tempo", "now"),
            ("F", 0, "Rest", ""), ("S", 5, "Shake-out", ""), ("S", 24, "Long run", "")]
    cols = "".join(f'<div class="day {s}"><span class="bar"><i style="height:{max(4, k / 24 * 100):.0f}%"></i></span><b>{k or "–"}</b><em>{t}</em><i class="dl">{d}</i></div>' for d, k, t, s in week)
    splits = "".join(f'<div class="split"><span>{i + 1}</span><i><b style="width:{w}%"></b></i><em>{p}</em></div>' for i, (p, w) in enumerate(
        [("4:31", 72), ("4:24", 80), ("4:20", 84), ("4:18", 86), ("4:22", 82), ("4:09", 96)]))
    block = columns([30, 34, 36, 28, 40, 44, 46, 38, 48, 52, 55, 44, 36, 21], 240, 120, gap=5, hot=8, radius=3)
    route = ('<svg viewBox="0 0 240 170" class="routem"><path d="M-10 120 C40 100 70 140 110 116 C150 92 170 60 250 50" class="river"/>'
             '<path d="M20 132 C50 112 80 150 116 126 C152 102 176 72 214 64" class="run"/>'
             '<circle cx="20" cy="132" r="6" class="start"/><circle cx="214" cy="64" r="6" class="turn"/>'
             '<text x="30" y="156">Home</text><text x="208" y="48" text-anchor="end">turn at 12 km</text></svg>')
    body = f'''<div class="pt"><span>TRAINING<span class="wk9">WEEK 9/14</span></span><span class="chipx">{ic("flag", 13)}Valencia · 26 days</span></div>
  <div class="rg">
    <div class="pc hero2"><div class="kmw"><div class="kms">48<small>KM</small></div><div class="soft">this week · +8% on last</div></div><div class="days7">{cols}</div></div>
    <div class="rrow">
      <div class="pc fl"><div class="ph">Last run<small>Tuesday · 6 × 1 km</small></div>{splits}<div class="pace"><b>4:20</b><i>/km average</i></div></div>
      <div class="pc fl"><div class="ph">Sunday's long run<small>24 km, the river and back</small></div>{route}
        <div class="lr"><div><b>1:52</b><i>planned</i></div><div><b>4:40</b><i>/km easy</i></div><div><b>+40 m</b><i>climb</i></div></div></div>
      <div class="pc fl"><div class="ph">The block<small>km a week, 14 weeks</small></div><div class="blk2">{block}</div><div class="axis2"><span>Sep 8</span><span>race, Dec 14</span></div></div>
    </div>
  </div>'''
    widgets = [
        wid(1, "heart-pulse", "Heart", "Tuesday", '<div class="zones">' + "".join(f'<div class="zone"><span>Z{z}</span><i><b style="width:{w}%"></b></i><em>{m}</em></div>' for z, w, m in [(1, 30, "8′"), (2, 70, "22′"), (3, 45, "14′"), (4, 60, "18′"), (5, 15, "4′")]) + "</div>"),
        wid(2, "footprints", "Shoes", "", '<div class="shoe"><b>Endorphin, 2nd pair</b><i>612 of 800 km</i><span class="meter"><b style="width:76%"></b></span></div>'),
        wid(3, "flag", "Valencia half", "Dec 14", '<div class="bib"><span class="pin"></span><span class="pin r"></span><i>MEDIO MARATÓN VALENCIA</i><b>4127</b><em>goal 1:29:00 · 4:13 /km</em></div>', "bibw"),
        wid(4, "moon", "Sleep", "last night", f'<div class="big">7 h 40</div>{columns([6.8, 7.2, 6.1, 7.9, 7.4, 8.1, 7.7], 220, 44, gap=6, hot=6, radius=3)}'),
    ]
    tree = [(0, "footprints", "Training", "sel"), (1, "timer", "Intervals", ""), (1, "flag", "Races", "dot"), (1, "heart-pulse", "Heart", ""),
            (0, "apple", "Diet", ""), (0, "moon", "Sleep", "")]
    return tree, [("timer", "Build my plan to 1:29", "3h"), ("footprints", "Read the runs from my watch", "1d")], body, widgets


# The order they come in: the first is what most visitors see, so it opens with work and keeps neighbours unalike.
PEOPLE = [("developer", developer, "a developer"), ("travel", travel, "a traveller"), ("runner", runner, "a runner"),
          ("kitchen", kitchen, "a home cook"), ("trading", trading, "a trader"), ("band", band, "a band"),
          ("student", student, "a student"), ("garden", garden, "a gardener"), ("decks", decks, "a skater"),
          ("diary", diary, "a diarist")]


def stage_html():
    """Every person's window and floating cards, stacked in the hero's stage; the first is shown."""
    out = []
    for i, (pid, make, _) in enumerate(PEOPLE):
        tree, chats, body, widgets = make()
        window = f'''<div class="win-wrap"><div class="window">
  <aside class="side">
    <div class="lights"><i></i><i></i><i></i>{ic("panel-left", 17, "ic plt")}</div>
    <div class="row newchat">{ic("square-pen")}<span class="lbl">New chat</span><span class="kbd">⌘N</span></div>
    <div class="label">Spaces</div>{side(tree, chats)}<div class="grow"></div>
    <div class="row">{ic("settings")}<span class="lbl">Settings</span><span class="kbd">⌘,</span></div>
  </aside>
  <main class="sheet">{body}</main>
</div></div>'''
        out.append(f'<div class="persona p-{pid}{" on" if i == 0 else ""}" data-p="{i}"{"" if i == 0 else " aria-hidden=\"true\""}>{window}{"".join(widgets)}</div>')
    # What says it will change: whose space it is, and a bar per person that fills while theirs is shown.
    bars = "".join(f'<i class="{"on" if i == 0 else ""}"><b></b></i>' for i in range(len(PEOPLE)))
    names = "".join(f'<span class="{"on" if i == 0 else ""}">{who}</span>' for i, (_, _, who) in enumerate(PEOPLE))
    out.append('<div class="sweep" aria-hidden="true"></div>')
    out.append(f'<div class="whose" aria-hidden="true"><div class="whose-l">A space for <span class="whose-n">{names}</span></div>'
               f'<div class="whose-b">{bars}</div></div>')
    return "".join(out)
