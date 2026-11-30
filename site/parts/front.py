# The frame of the whole site and its first screen: the bar at the top of every page (nav), the foot, the last call
# every page ends with (call), and the first page's hero and its strip of AI accounts.
#
# The hero is the icon's scene (draw.ground) with the window turning through ten people's spaces (personas.py, the
# loop in site.js). Beside the window stands that person's phone, showing the same space as the app lays it out on an
# iPhone: it is put inside each person's layer of the stage, so it turns with the window and wears the same look.
#
# Every word is in the tables at the top; the markup below them only lays the words out. Facts behind each line:
# README.md, docs/notes/phone.md, seed/connect.js, seed/settings/providers.js ("Add account"), seed/main.js ("Runs on…",
# modelRows), brain/src/providers.ts (an account named after its email, "Max plan"), kit.BUILD (the systems).
import html
import json
import re

import draw
import personas
from parts import kit
from parts.kit import ic, logo

# ---------------------------------------------------------------------------------------------------------------------
# Words

META = {
    "title": "Spaces: your last software. For Mac, Windows and Linux",
    "description": "Spaces is a free, open-source app for Mac, Windows and Linux that starts as an empty window. Ask "
                   "for what you need and its agent builds it, on your own AI plan.",
}

SUMMARY = ("Spaces is a free, open-source desktop app for Mac (Apple silicon), Windows and Linux that starts as an empty "
           "window with a chat. The person asks for what they want to keep or keep an eye on, such as a budget, a "
           "training log or a team's pull requests, and an AI agent inside the app rewrites the app's own scripts to add "
           "each one as a page in the sidebar, called a space. Spaces can keep themselves current on a schedule, run on "
           "the person's own AI account (a ChatGPT, Claude or GitHub Copilot plan, or an API key), and are kept as plain "
           "files with their full history on the person's computer. An iPhone (in TestFlight) or another computer can "
           "pair with that computer and open the same spaces, over the local network or Tailscale, with no server in "
           "between. It is a separate product from the Spaces of macOS Mission Control.")

FACTS = [
    ("What it is", "A desktop app that starts as an empty window with a chat; its agent builds what you ask for into the app as spaces."),
    ("Systems", "Mac with Apple silicon (macOS 13.5 or later), Windows 10 and 11 (64-bit), Linux (x86_64); an iPhone app in TestFlight pairs with a computer."),
    ("Price", "Free. Spaces has no account of its own; the AI provider's own limits and charges apply."),
    ("Licence", "Open source under the Apache License 2.0. The name and the ring icon are not part of the licence."),
]

NAV = [("/how-it-works/", "How it works"), ("/examples/", "Examples"), ("/devices/", "Devices"), ("/privacy/", "Your data"),
       ("/questions/", "Questions")]
NAV_WORDS = {"github": "Spaces on GitHub", "menu": "Menu", "home": "Spaces, home"}

HERO = {
    "headline": "Your last<br>software.",
    "sub": "Spaces starts as an empty window with a chat. Ask for a budget from your bank's exports or a list of your "
           "team's pull requests, and its agent builds each one into the app. Your phone and your other computers open "
           "the same spaces.",
    "second": ("See how it works", "#how"),
    # Under the buttons: the systems, by their marks, then what it costs and what it runs on.
    "systems": [("apple", "logo", "Mac"), ("windows", "logo", "Windows"), ("linux", "logo", "Linux"), ("smartphone", "icon", "iPhone, in TestFlight")],
    "fine": "Free and open source. Runs on your ChatGPT, Claude or Copilot plan, or an API key.",
}

AI = {
    "heading": "Runs on the AI plan<br class=\"wide\"> you already pay for",
    "sub": "Spaces has no account and no bill of its own. It signs in to your provider, whose limits and charges apply.",
    "points": [  # (icon, what, how)
        ("key-round", "Sign in, or paste a key",
         "ChatGPT, GitHub Copilot and a Claude plan through Claude Code sign in from the first screen. Anthropic, Gemini, "
         "OpenRouter, Mistral, Grok, Groq and others take an API key."),
        ("users", "Work and personal, side by side",
         "Add a second Claude or ChatGPT account in Settings. Each is named after the email it signed in with, and you "
         "can rename it."),
        ("folder-tree", "A space on its own account",
         "Right-click a space and choose Runs on… to keep the work project on the work plan. The spaces within it follow."),
    ],
    "strip": "Signs in to",
    "providers": [("Claude", "claude"), ("ChatGPT", "openai"), ("GitHub Copilot", "githubcopilot"), ("Gemini", "gemini"),
                  ("OpenRouter", "openrouter"), ("Mistral", "mistral"), ("Grok", "grok"), ("Groq", "groq")],
    "others": "and others, with an API key",
}

# The picture beside the accounts: Settings › Models as the app draws it, and a space's menu turned to "runs on".
SETTINGS = {
    "sections": [("sparkles", "Models"), ("bot", "Agent"), ("refresh-cw", "Updates"), ("bell", "Notifications"),
                 ("monitor-smartphone", "Devices"), ("lock", "Keys"), ("settings", "General")],
    "title": "Models",
    "words": "What Spaces thinks with, and the accounts it signs in to.",
    "accounts": [("claude", "Claude", "Pro plan · 5 models"), ("openai", "ChatGPT", "Signed in with your subscription · 8 models")],
    "more": [("claude", "Work", "Max plan · 5 models")],
    "connect": ("Provider", "With your account where the provider has one, or with an API key.", "Choose one"),
    "labels": {"accounts": "Accounts", "more": "More accounts", "connect": "Connect another", "add": "Add account",
               "out": "Sign out", "back": "Back"},
}
MENU = {
    "tree": [(0, "map", "Atlas"), (1, "rocket", "Tern"), (1, "calendar", "Meetings"), (0, "heart", "Life")],
    "open": "Tern",
    "head": "Tern runs on",
    "items": [("Your model", False), ("Claude", False), ("ChatGPT", False), ("Work", True)],
}

CALL = {
    "heading": "Start with an<br class=\"wide\"> empty window",
    "sub": "Download Spaces, sign in to the AI you already use, and ask for the first thing you would otherwise open "
           "another app for.",
    "systems": [("apple", "Mac with Apple silicon"), ("windows", "Windows 10 and 11"), ("linux", "Linux, x86_64")],
    "after": 'iPhone: <a href="/testflight">join the beta in TestFlight</a>, as a window of your computer. Free and open source.',
}

FOOT = {
    "line": "An app that becomes what you ask it for, on your computer and every device you pair with it. Built in "
            "public by one person.",
    "columns": [
        ("Product", [("/how-it-works/", "How it works"), ("/examples/", "Examples"), ("/devices/", "Devices"), ("/download/", "Download"),
                     ("/changelog/", "What's new")]),
        ("Answers", [("/questions/", "Questions"), ("/privacy/", "Your data")]),
        ("Open", [("/open-source/", "Open source"), ("/github", "GitHub"), ("/github/releases", "Releases"), (None, "Licence: Apache 2.0")]),
    ],
    "version": "Version {version}, released {day}",
    "note": "The data in the pictures is invented. The name Spaces and its ring icon are not part of the licence; "
            "other product names and logos belong to their owners. Not related to the Spaces of macOS.",
    "draft": "Draft, not for sharing.",
}

# ---------------------------------------------------------------------------------------------------------------------
# The phone beside the hero's window: each person's space as an iPhone shows it. The same people, data and looks as
# personas.py; only the layout is the phone's (one column, the agent's round button at the bottom right, as seed/DESIGN.md says).

ART = personas.ART

PHONES = {  # person -> (title, tab glyph, tab name)
    "developer": ("code", "Tern"), "travel": ("plane", "Japan"), "runner": ("footprints", "Training"),
    "kitchen": ("chef-hat", "Recipes"), "trading": ("chart-candlestick", "Trading"), "band": ("music", "Night Owls"),
    "student": ("graduation-cap", "Semester"), "garden": ("sprout", "Garden"), "decks": ("zap", "Decks"),
    "diary": ("notebook-pen", "Diary"),
}
PHONE_TABS = (("message-square", "Chats"), ("ellipsis", "More"))


def _card(head, body, cls="", aside=""):
    top = f'<div class="fr-ch"><span>{head}</span><i>{aside}</i></div>' if head else ""
    return f'<div class="fr-c {cls}">{top}{body}</div>'


def _rows(items):
    """Rows of (lead, title, detail, end)."""
    return "".join(f'<div class="fr-r">{lead}<span class="fr-rt"><b>{t}</b>{f"<i>{d}</i>" if d else ""}</span>{end}</div>'
                   for lead, t, d, end in items)


def _check(done):
    return f'<span class="fr-ck{" on" if done else ""}">{ic("check", 12) if done else ""}</span>'


def _phone_developer():
    stages = [("ok", "Build"), ("ok", "Unit"), ("run", "E2E"), ("wait", "Staging"), ("wait", "Prod")]
    pipe = "".join(f'<span class="fr-st {s}"><i>{ic({"ok": "check", "run": "loader", "wait": "circle-dot"}[s], 12)}</i>{n}</span>' for s, n in stages)
    prs = _rows([(f'<img class="fr-av" src="{ART}{a}.png" alt="">', t, n, f'<span class="fr-tag {k}">{s}</span>')
                 for a, t, n, k, s in [("ines", "Retry webhooks with backoff", "#479 · ines-okafor", "review", "Review"),
                                       ("mara", "Sync cursors across boards", "#482 · mara-lind", "changes", "Changes"),
                                       ("jon", "Faster thumbnails", "#476 · jon-vale", "ok", "Approved")]])
    return (f'<div class="fr-t"><span><span class="fr-dim">~/</span>tern</span><span class="fr-chip">{ic("git-branch", 13)}main</span></div>'
            + _card("Pipeline", f'<div class="fr-pipe">{pipe}</div>', aside="run 1,204")
            + _card("Waiting on you", prs, aside="2")
            + _card("Deploy", '<div class="fr-dep"><div><b>v2.3.0</b><i>12 commits since v2.2.4</i></div><span class="fr-btn">Deploy</span></div>', aside="production")
            + _card("main", "".join(f'<div class="fr-cm"><i class="{"m" if m else ""}"></i><code>{h}</code><span>{t}</span></div>' for h, t, m in
                                    [("a41c9e2", "Merge #476 thumbnails", True), ("9b02f17", "Cache thumbnails per size", False),
                                     ("51d8e0a", "Bump to 2.3.0-beta.4", False), ("e7c2d90", "Retry e2e once on CI", False)]), aside="last commits"))


def _phone_travel():
    flag = '<svg viewBox="0 0 30 20" class="fr-flag"><rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>'
    days = [("1", "Tokyo", "東京", "Haneda, Shibuya at night", "done"), ("3", "Hakone", "箱根", "Ryokan and onsen", "done"),
            ("5", "Kyoto", "京都", "Fushimi Inari at 7", "now"), ("8", "Nara", "奈良", "The deer park", ""),
            ("10", "Osaka", "大阪", "Kuromon market", "")]
    plan = "".join(f'<div class="fr-tl {s}"><span>{d}</span><div><b>{p}<em class="kj">{k}</em></b><i>{t}</i></div></div>' for d, p, k, t, s in days)
    return (f'<div class="fr-t">{flag}<span>Japan</span><span class="fr-kj">日本</span></div>'
            + _card("", '<div class="fr-pass"><div><b>MXP</b><i>Milan</i></div><span>✈</span><div><b>HND</b><i>東京 Haneda</i></div></div>'
                        '<div class="fr-passl"><span>Dec 4</span><span>Seat 32A</span><span>11:35</span></div>', "fr-passc")
            + _card("The plan", plan, aside="23 days to go")
            + _card("Budget", '<div class="fr-bud"><b>¥159,600</b><span>booked of ¥420,000</span></div><div class="fr-meter"><i style="width:38%"></i></div>', aside="38%"))


def _phone_runner():
    week = [("M", 8, "done"), ("T", 11, "done"), ("W", 6, "done"), ("T", 12, "now"), ("F", 0, ""), ("S", 5, ""), ("S", 24, "")]
    bars = "".join(f'<span class="fr-wd {s}"><i><b style="height:{max(5, k / 24 * 100):.0f}%"></b></i>{d}</span>' for d, k, s in week)
    return ('<div class="fr-t"><span>TRAINING</span><span class="fr-wk">WEEK 9/14</span></div>'
            + f'<div class="fr-c fr-dark"><div class="fr-km">48<small>KM</small></div><div class="fr-soft">this week · +8% on last</div><div class="fr-week">{bars}</div></div>'
            + _card("Today", '<div class="fr-today"><b>Tempo</b><span>12 km · 8 at 4:15 /km</span></div>', aside="Thursday")
            + _card("Valencia half", '<div class="fr-bibrow"><b>4127</b><span>Dec 14 · 26 days<br>goal 1:29:00</span></div>', aside="race")
            + _card("Last run", "".join(f'<div class="fr-split"><span>{i + 1}</span><i><b style="width:{w}%"></b></i><em>{p}</em></div>' for i, (p, w) in
                                        enumerate([("4:31", 72), ("4:24", 80), ("4:20", 84), ("4:18", 86), ("4:22", 82), ("4:09", 96)])), aside="6 × 1 km"))


def _phone_kitchen():
    items = [("Cavolo nero", "1 bunch", True), ("Cannellini beans", "2 tins", True), ("Stale bread", "300 g", True),
             ("Carrots", "2", False), ("Celery", "2 sticks", False), ("Parmesan rind", "1", False)]
    rows = _rows([(_check(d), n, "", f'<em>{q}</em>') for n, q, d in items])
    return ('<div class="fr-t"><span>Ribollita</span></div><div class="fr-sub">from Nonna Pia\'s card · serves 4</div>'
            + _card("Simmer", '<div class="fr-timer"><b>18:40</b><span>then the cavolo nero</span></div>', aside="pot 1")
            + _card("Ingredients", rows, aside="3 to buy")
            + _card("Method", "".join(f'<div class="fr-step{" now" if i == 1 else ""}"><b>{i + 1}</b><p>{t}</p></div>' for i, t in
                                     enumerate(["Soften onion, carrot and celery in oil, slowly.", "Add the beans, the rind and a litre of water. Simmer 30 min.",
                                                "Stir in the cavolo nero, then the torn bread."]))))


def _phone_trading():
    holds = [("btc", "Bitcoin", "0.842 BTC", "81,204", "+1.8%", "up"), ("eth", "Ether", "9.5 ETH", "31,160", "+4.2%", "up"),
             ("sol", "Solana", "61 SOL", "11,346", "−2.1%", "dn")]
    rows = _rows([(f'<img class="fr-coin" src="{ART}{t}.svg" alt="">', n, a, f'<span class="fr-hv"><b>{v}</b><i class="{k}">{d}</i></span>')
                  for t, n, a, v, d, k in holds])
    chart = draw.line([60, 63, 61, 66, 64, 69, 68, 72, 70, 75, 78, 77, 82], 330, 92, 56, 86)
    return ('<div class="fr-t"><span><span class="fr-live"></span>Portfolio</span><span class="fr-chip">6W</span></div>'
            + _card("Total value", f'<div class="fr-tv">128,430<small> USD</small></div><span class="fr-gain">+2.41% today</span>{chart}')
            + _card("Holdings", rows, aside="4 assets")
            + _card("Open orders", _rows([(f'<span class="fr-side {k}">{side}</span>', what, how, f'<em>{f}%</em>') for side, k, what, how, f in
                                          [("BUY", "up", "0.05 BTC", "limit 78,000", 0), ("SELL", "dn", "20 SOL", "limit 205.0", 35)]]), aside="4 waiting"))


def _phone_band():
    gigs = [("21.11", "BERLIN", "Lido", "SOLD OUT"), ("23.11", "HAMBURG", "Molotow", "86%"), ("26.11", "COPENHAGEN", "Loppen", "64%")]
    poster = "".join(f'<div class="fr-gig"><b>{d}</b><span>{c}<i>{v}</i></span><em class="{"so" if s == "SOLD OUT" else ""}">{s}</em></div>' for d, c, v, s in gigs)
    van = _rows([(_check(d), t, "", "") for t, d in [("Merch, 4 boxes", True), ("Spare snare head", True), ("In-ear packs", False)]])
    return ('<div class="fr-t"><span>NIGHT OWLS</span></div>'
            + f'<div class="fr-poster"><div class="fr-ptop"><span>AUTUMN TOUR</span><span>2026</span></div>{poster}</div>'
            + _card("Van", van, aside="load-in 16:00")
            + _card("Setlist", "".join(f'<div class="fr-song"><span>{i + 1:02d}</span><b>{t}</b><i>{d}</i></div>' for i, (t, d) in
                                      enumerate([("Static Bloom", "3:42"), ("Night Owls", "4:10"), ("Paper Moon Motel", "3:58"), ("Kerosene", "2:51")])), aside="34:27"))


def _phone_student():
    today = "".join(f'<div class="fr-lec {c}"><time>{t}</time><div><b>{n}</b><i>{r}</i></div></div>' for t, n, r, c in
                    [("10:00", "Linear algebra", "Room B12 · until 12:00", "c1"), ("14:00", "Coding", "Lab 3 · until 16:00", "c2")])
    exams = _rows([(f'<span class="fr-sq {c}"></span>', n, d, f'<em class="fr-left">{left}</em>') for n, d, left, c in
                   [("Statistics", "Dec 3", "15 days", "c4"), ("Linear algebra", "Dec 10", "22 days", "c1")]])
    due = _rows([(_check(d), t, "", "") for t, d in [("Problem set 7", True), ("Essay draft, 1,500 words", False)]])
    return ('<div class="fr-t"><span>Semester</span><span class="fr-chip">Week 9 of 14</span></div>'
            + _card("Today", today, aside="Wednesday") + _card("Exams", exams) + _card("Due this week", due, "fr-sticky")
            + _card("Library", _rows([(f'<span class="fr-spine" style="background:{c}"></span>', t, d, "") for t, d, c in
                                      [("Linear Algebra Done Right", "due Friday", "#2f5bea"), ("Think Stats", "Dec 9", "#b04ad8")]]), aside="3 books out"))


def _phone_garden():
    ready = _rows([(f'<span class="fr-sq g"></span>', n, d, "") for n, d in [("Mint", "ready now"), ("Strawberry", "in 2 days"), ("Basil", "in 3 days")]])
    jobs = _rows([(_check(d), t, "", "") for t, d in [("Mulch the strawberries", True), ("Net the kale", False), ("Lift the last carrots", False)]])
    return ('<div class="fr-t"><span>The garden</span></div><div class="fr-sub">a kitchen garden, 6 × 4 m</div>'
            + _card("", f'<div class="fr-wx">{ic("cloud-rain", 34)}<div><b>14°</b><span>Rain tonight, 6 mm. Watering skipped.</span></div></div>')
            + _card("Ready soon", ready) + _card("Jobs", jobs, aside="this weekend")
            + _card("Rain", draw.columns([0, 2, 6, 0, 0, 1, 9, 12, 3, 0, 0, 0, 4, 6], 330, 70, gap=6, hot=13, radius=4), aside="mm, 14 days"))


def _phone_decks():
    wall = "".join(f'<img src="{ART}{f}.png" alt="">' for f in ["curb-dog", "no-curfew", "mall-rat"])
    want = _rows([(f'<span class="fr-q">{ic("search", 12)}</span>', t, s, "") for t, s in
                  [("Bad Tuesday “Pit Bull”", "1991 · flea market, 140"), ("No Curfew team deck", "1987 · no reissues")]])
    return (f'<div class="fr-t"><span>DECKS</span><span class="fr-chip"><i class="fr-red"></i>23 on the wall</span></div>'
            + _card("The wall", f'<div class="fr-wall">{wall}</div>', aside="newest first")
            + _card("Wanted", want, aside="3 out there")
            + _card("Setup", _rows([("", n, "", f"<em>{v}</em>") for n, v in [("Wheels", "54 mm, 99a"), ("Trucks", "149, loose"), ("Bearings", "need oil")]]), aside="daily"))


def _phone_diary():
    moods = "".join(f'<span class="{"on" if n == "sparkly" else ""}"><img class="stk" src="{ART}{n}.svg" alt=""></span>' for n in ["lovely", "sparkly", "sunny", "cloudy", "rainy"])
    return ('<div class="fr-t"><span class="fr-script">Dear diary</span></div><div class="fr-sub">Monday, 16 November</div>'
            + _card("", '<p class="fr-entry">Rain all morning, so I stayed in and finished the last chapter with a pot of '
                        'tea. Ines came by with peonies and we planned the birthday picnic.</p>'
                        f'<div class="fr-polas"><img src="{ART}peonies.png" alt=""><img src="{ART}cake.png" alt=""></div>')
            + _card("Today's mood", f'<div class="fr-moods">{moods}</div>', aside="16 days in a row")
            + _card("Three good things", "".join(f'<div class="fr-hand">♡ {t}</div>' for t in ["Peonies from Ines", "The last chapter, finally", "A plan for the lemon cake"])))


SCREENS = {"developer": _phone_developer, "travel": _phone_travel, "runner": _phone_runner, "kitchen": _phone_kitchen,
           "trading": _phone_trading, "band": _phone_band, "student": _phone_student, "garden": _phone_garden,
           "decks": _phone_decks, "diary": _phone_diary}


def _status():
    """The phone's status bar: the time, and the signal, the network and the battery drawn small."""
    signal = "".join(f'<rect x="{i * 5}" y="{9 - i * 2.4:.1f}" width="3.4" height="{3 + i * 2.4:.1f}" rx="1"/>' for i in range(4))
    return (f'<div class="fr-status"><b>9:41</b><span><svg viewBox="0 0 19 12" width="19" height="12">{signal}</svg>'
            '<svg viewBox="0 0 16 12" width="16" height="12"><path d="M8 11.5 5.6 9a3.4 3.4 0 0 1 4.8 0Z"/><path d="M3.2 6.6a6.8 6.8 0 0 1 9.6 0l-1.4 1.4a4.8 4.8 0 0 0-6.8 0Z"/>'
            '<path d="M.8 4.2a10.2 10.2 0 0 1 14.4 0l-1.4 1.4a8.2 8.2 0 0 0-11.6 0Z"/></svg>'
            '<svg viewBox="0 0 27 12" width="27" height="12"><rect x=".5" y=".5" width="23" height="11" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/>'
            '<rect x="2" y="2" width="17" height="8" rx="2"/><path d="M25 4v4a2 2 0 0 0 0-4Z" opacity=".4"/></svg></span></div>')


def phone(pid):
    glyph, tab = PHONES[pid]
    return (f'<div class="fr-phone" aria-hidden="true"><div class="fr-scr">{_status()}<div class="fr-isl"></div>'
            f'<div class="fr-sheet">{SCREENS[pid]()}</div>'
            f'<div class="fr-dock"><span class="fr-ask">{ic("sparkles", 24)}</span></div>'
            '<div class="fr-home"></div></div></div>')


def stage():
    """personas.stage_html(), with each person's phone put inside their layer, so it is shown, repainted and hidden
    with their window. A layer starts with '<div class="persona ' and the last is followed by the sweep."""
    out = personas.stage_html()
    head, *layers = out.split('<div class="persona ')
    assert len(layers) == len(SCREENS), "a person of the hero has no phone"
    joined = [head]
    for i, layer in enumerate(layers):
        tail = ""
        if i == len(layers) - 1:
            cut = layer.index('<div class="sweep"')
            layer, tail = layer[:cut], layer[cut:]
        pid = re.match(r"p-([a-z]+)", layer).group(1)
        end = layer.rfind("</div>")
        joined.append('<div class="persona ' + layer[:end] + phone(pid) + layer[end:] + tail)
    return "".join(joined)


# ---------------------------------------------------------------------------------------------------------------------
# The frame of every page.

def _builds():
    """Where each system's file is, for front.js, which names the visitor's system on every Download."""
    return html.escape(json.dumps({k: kit.BUILD[k]["url"] for k in ("mac", "windows", "linux")}, separators=(",", ":")), quote=True)


def nav(here="/"):
    links = "".join(f'<a href="{href}"{" aria-current=\"page\"" if href == here else ""}>{label}</a>' for href, label in NAV)
    return f'''<header class="fr-nav" data-builds="{_builds()}">
  <a class="fr-brand" href="/" aria-label="{NAV_WORDS["home"]}"><img src="{kit.ASSET["icon"]}" alt="" width="30" height="30"><span>{kit.NAME}</span></a>
  <nav class="fr-links" aria-label="Main">{links}</nav>
  <div class="fr-end">
    <a class="fr-gh" href="{kit.GITHUB}" aria-label="{NAV_WORDS["github"]}" title="{NAV_WORDS["github"]}">{logo("github", 18)}</a>
    {kit.get("light small", 14)}
    <details class="fr-menu"><summary aria-label="{NAV_WORDS["menu"]}">{ic("menu", 18)}</summary>
      <nav aria-label="Main, on a small screen">{links}<a href="{kit.GITHUB}">{logo("github", 16)}GitHub</a></nav></details>
  </div>
</header>'''


def call():
    """The last call of every page: the circle alone, the call standing in it."""
    C = CALL
    systems = "".join(f"<span>{logo(mark, 14)}{name}</span>" for mark, name in C["systems"])
    return f'''<section class="fr-call" id="get">
  <div class="fr-call-in" data-reveal>
    {draw.ground("call-ground", **draw.CALL_GROUND)}
    <div class="fr-call-copy">
      <h2 class="title center">{C["heading"]}</h2>
      <p class="sub center">{C["sub"]}</p>
      <div class="fr-cta">{kit.get("light")}</div>
      <p class="fr-sys">{systems}</p>
      <p class="fr-after">{C["after"]}</p>
    </div>
  </div>
</section>'''


def foot(draft=True):
    F = FOOT
    cols = "".join(
        f'<div class="fr-col"><b>{title}</b>' + "".join(f'<a href="{href}">{label}</a>' if href else f"<span>{label}</span>" for href, label in links) + "</div>"
        for title, links in F["columns"])
    day = _day(kit.BUILD["date"])
    note = f'{F["draft"]} {F["note"]}' if draft else F["note"]
    return f'''<footer class="fr-foot">
  <div class="fr-fbrand"><a class="fr-brand" href="/"><img src="{kit.ASSET["icon"]}" alt="" width="26" height="26" loading="lazy"><span>{kit.NAME}</span></a>
    <p>{F["line"]}</p><p class="fr-ver">{F["version"].format(version=kit.BUILD["version"], day=day)}</p></div>
  {cols}
  <p class="fr-note">{note}</p>
</footer>'''


def _day(iso):
    months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    y, m, d = (int(x) for x in iso.split("-"))
    return f"{d} {months[m - 1]} {y}"


# ---------------------------------------------------------------------------------------------------------------------
# The first page's sections.

def hero():
    H = HERO
    marks = "".join(f'<span>{logo(name, 14) if kind == "logo" else ic(name, 14)}{label}</span>' for name, kind, label in H["systems"])
    label, href = H["second"]
    return f'''<section class="hero fr-hero" id="hero">
  <div class="fr-copy">
    <h1 class="rise">{H["headline"]}</h1>
    <p class="fr-lede rise">{H["sub"]}</p>
    <div class="fr-cta rise">{kit.get("light")}<a class="btn ghost" href="{href}">{label}</a></div>
    <p class="fr-marks rise">{marks}</p>
    <p class="fr-fine rise">{H["fine"]}</p>
  </div>
  <div class="stage" id="stage">
    <div class="stage-in">
      {draw.ground("hero-ground", **draw.HERO_GROUND)}
      {stage()}
    </div>
  </div>
</section>'''


def _settings_picture():
    S, M = SETTINGS, MENU
    L = S["labels"]
    side = "".join(f'<div class="fr-sr{" on" if i == 0 else ""}">{ic(g, 15)}<span>{n}</span></div>' for i, (g, n) in enumerate(S["sections"]))
    btn = lambda t: f'<span class="fr-sb">{t}</span>'
    acc = "".join(f'<div class="fr-set"><span class="fr-mk">{logo(m, 16)}</span><div class="fr-sw"><b>{n}</b><i>{w}</i></div>'
                  f'<div class="fr-sc">{btn(L["add"])}{btn(L["out"])}</div></div>' for m, n, w in S["accounts"])
    more = "".join(f'<div class="fr-set"><span class="fr-mk">{logo(m, 16)}</span><div class="fr-sw"><b>{n}</b><i>{w}</i></div>'
                   f'<div class="fr-sc"><span class="fr-sib">{ic("pencil", 13)}</span>{btn(L["out"])}<span class="fr-sib">{ic("x", 13)}</span></div></div>'
                   for m, n, w in S["more"])
    t, w, pick = S["connect"]
    connect = (f'<div class="fr-set"><div class="fr-sw"><b>{t}</b><i>{w}</i></div>'
               f'<div class="fr-sc"><span class="fr-pick">{pick}{ic("chevron-down", 13)}</span></div></div>')
    tree = "".join(f'<div class="fr-mr{" on" if n == M["open"] else ""}" style="padding-left:{10 + d * 18}px">{ic(g, 14)}<span>{n}</span></div>' for d, g, n in M["tree"])
    items = "".join(f'<div class="fr-mi{" on" if chosen else ""}"><span>{n}</span>{ic("check", 13) if chosen else ""}</div>' for n, chosen in M["items"])
    return f'''<div class="fr-pic" aria-hidden="true">
  <div class="fr-win">
    <aside class="fr-wside"><div class="fr-lights"><i></i><i></i><i></i></div>
      <div class="fr-back">{ic("arrow-left", 15)}<span>{L["back"]}</span></div>{side}</aside>
    <div class="fr-wsheet">
      <div class="fr-wt">{S["title"]}</div><div class="fr-ww">{S["words"]}</div>
      <div class="fr-gl">{L["accounts"]}</div><div class="fr-grp">{acc}</div>
      <div class="fr-gl">{L["more"]}</div><div class="fr-grp">{more}</div>
      <div class="fr-gl">{L["connect"]}</div><div class="fr-grp">{connect}</div>
    </div>
  </div>
  <div class="fr-side2"><div class="fr-tree">{tree}</div>
    <div class="fr-menu2"><div class="fr-mh">{ic("chevron-left", 13)}<span>{M["head"]}</span></div>{items}</div></div>
</div>'''


def ai():
    A = AI
    points = "".join(f'<li><span class="fr-pi">{ic(g, 17)}</span><div><b>{t}</b><p>{w}</p></div></li>' for g, t, w in A["points"])
    strip = "".join(f"<li>{logo(mark, 22)}<span>{name}</span></li>" for name, mark in A["providers"])
    return f'''<section class="fr-ai" id="ai">
  <div class="wrap">
    <div class="fr-ai-grid">
      <div class="fr-ai-text" data-reveal>
        <h2 class="title small">{A["heading"]}</h2>
        <p class="sub">{A["sub"]}</p>
        <ul class="fr-points">{points}</ul>
      </div>
      <div data-reveal>{_settings_picture()}</div>
    </div>
    <div class="fr-strip" data-reveal><p>{A["strip"]}</p><ul>{strip}</ul><p class="fr-others">{A["others"]}</p></div>
  </div>
</section>'''


HOME = {"hero": hero, "ai": ai}
PAGES = []
