# Builds usespaces.app into site/dist: python3 site/build.py [--live]
#
# Six pages, a 404, and what search engines and language models read beside them (sitemap.xml, robots.txt, llms.txt,
# llms-full.txt, JSON-LD in each page). The words are in words.py, the drawings in draw.py, the look in style.css and
# the little motion in site.js. static/ is copied as it is: the icons scripts/icon.py draws, the share picture og.py
# draws, and Cloudflare's _headers.
#
# Without --live the build is a draft: every page says noindex and robots.txt turns crawlers away. A build is checked
# before it is kept (see check()): a title or description too long for a result page, a link to a page that does not
# exist, or anything loaded from another site stops it.
import datetime, hashlib, html, json, os, re, shutil, sys

import draw
import personas
import words as W
from draw import ic, logo

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "dist")
LIVE = "--live" in sys.argv
TODAY = datetime.date.today().isoformat()
WRITTEN = {}  # path in dist -> text, for the checks


def hashed(source, folder=HERE):
    """Copies a file into dist/assets under a name that changes when it does, and returns its address. Such a file
    is kept by browsers for a year (static/_headers), so a new page never meets an old stylesheet."""
    data = open(os.path.join(folder, source), "rb").read()
    stem, ext = os.path.splitext(os.path.basename(source))
    name = f"{stem}.{hashlib.sha1(data).hexdigest()[:8]}{ext}"
    os.makedirs(os.path.join(OUT, "assets"), exist_ok=True)
    with open(os.path.join(OUT, "assets", name), "wb") as out:
        out.write(data)
    return f"/assets/{name}"


def plain(text):
    """The words alone: for a title, a description, structured data."""
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", text.replace("<br>", " "))).strip()).replace(" ,", ",")


def markdown(text):
    """The same words for llms-full.txt: code, bold and links kept as Markdown."""
    text = re.sub(r"<code>(.*?)</code>", r"`\1`", text)
    text = re.sub(r"<b>(.*?)</b>", r"**\1**", text)
    text = re.sub(r'<a href="(/[^"]*)">(.*?)</a>', lambda m: f"[{m.group(2)}]({W.SITE}{m.group(1)})", text)
    return plain(text)


def attr(text):
    return html.escape(plain(text), quote=True)


# ---------------------------------------------------------------------------------------------------------------------
# What every page has: the head, the bar at the top, the last call, the foot.

def schema_software():
    data = {
        "@context": "https://schema.org", "@type": "SoftwareApplication", "name": W.NAME, "alternateName": "Spaces for Mac",
        "url": W.SITE + "/", "description": plain(W.HOME["description"]), "slogan": W.TAGLINE,
        "applicationCategory": "ProductivityApplication", "operatingSystem": "macOS 13.5 or later", "processorRequirements": "Apple silicon",
        "image": W.SITE + "/og.jpg",
        "featureList": [plain(title) for _, title, _ in W.DOES["cards"]],
    }
    if W.BUILD:
        data["softwareVersion"] = W.BUILD["version"]
        data["downloadUrl"] = W.SITE + W.BUILD["url"]
        data["datePublished"] = W.BUILD["date"]
    return data


def schema_site():
    return {"@context": "https://schema.org", "@type": "WebSite", "name": W.NAME, "url": W.SITE + "/", "description": plain(W.SUMMARY)}


def schema_trail(path, name):
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": W.NAME, "item": W.SITE + "/"},
        {"@type": "ListItem", "position": 2, "name": name, "item": W.SITE + path}]}


def schema_questions(items):
    return {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": plain(q), "acceptedAnswer": {"@type": "Answer", "text": plain(a)}} for q, a in items]}


def nav(here):
    links = "".join(f'<a href="{href}"{" aria-current=\"page\"" if href == here else ""}>{label}</a>' for href, label in W.NAV)
    return f'''<header class="nav">
  <a class="brand" href="/"><img class="appicon" src="{ASSET["icon"]}" alt="" width="30" height="30"><span>{W.NAME}</span></a>
  <nav class="links" aria-label="Main">{links}</nav>
  <a class="btn light small" href="/download/">{ic("download", 14)}Download</a>
  <details class="menu"><summary aria-label="Menu">{ic("menu", 18)}</summary><nav aria-label="Main, on a small screen">{links}</nav></details>
</header>'''


def call():
    """The last call of a page: the circle alone, the call standing in it."""
    return f'''<section class="get" id="get">
  <div class="get-in" data-reveal>
    {draw.ground("call-ground", **draw.CALL_GROUND)}
    <div class="get-copy">
      <h2 class="title center">{W.FINAL["heading"]}</h2>
      <p class="sub center">{W.FINAL["sub"]}</p>
      <div class="cta"><a class="btn light" href="/download/">{ic("download", 15)}{W.DOWNLOAD}</a></div>
      <p class="fine">{W.FINAL["fine"]}</p>
    </div>
  </div>
</section>'''


def foot():
    columns = "".join(f'<div class="f-col"><b>{title}</b>{"".join(f"""<a href="{href}">{label}</a>""" for href, label in links)}</div>'
                      for title, links in W.FOOT["columns"])
    note = W.FOOT["note"] if LIVE else f'{W.FOOT["draft"]} {W.FOOT["note"]}'
    return f'''<footer class="foot">
  <div class="f-brand"><a class="brand" href="/"><img class="appicon" src="{ASSET["icon"]}" alt="" width="26" height="26" loading="lazy"><span>{W.NAME}</span></a><p>{W.FOOT["line"]}</p></div>
  {columns}
  <p class="f-note">{note}</p>
</footer>'''


def top(heading, lede, extra=""):
    """The dark tile a page other than the first opens with: its heading on the pavement, the circle's far side below."""
    return f'''<section class="hero page">
  {draw.ground("page-ground", **draw.PAGE_GROUND)}
  <div class="page-head"><h1 class="rise">{heading}</h1><p class="rise">{lede}</p>{extra}</div>
</section>'''


def more(link):
    label, href = link
    return f'<a class="more" href="{href}">{label}{ic("arrow-right", 15)}</a>'


def write(path, meta, body, schemas=(), index=True):
    """One page: `path` is its address ("/", "/examples/"), `meta` its title and description."""
    address = W.SITE + path
    bar, end = nav(path), foot()
    sprite = draw.sprite()  # last: by now the body, the bar and the foot have named the icons they draw
    robots = "" if LIVE and index else '<meta name="robots" content="noindex">\n'
    canonical = f'<link rel="canonical" href="{address}">' if index else ""  # the 404 has no address of its own
    data = "".join(f'<script type="application/ld+json">{json.dumps(s, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")}</script>\n' for s in schemas)
    page = f'''<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(meta["title"])}</title>
<meta name="description" content="{attr(meta["description"])}">
{robots}{canonical}
<meta property="og:type" content="website"><meta property="og:site_name" content="{W.NAME}">
<meta property="og:title" content="{attr(meta["title"])}"><meta property="og:description" content="{attr(meta["description"])}">
{f'<meta property="og:url" content="{address}">' if index else ""}<meta property="og:image" content="{W.SITE}/og.jpg">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="A white circle painted on a dark pavement, with the words: {W.TAGLINE}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="32x32"><link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="{ASSET["style"]}">{f'<link rel="stylesheet" href="{ASSET["personas"]}">' if path == "/" else ""}
<script>{FIT}</script>
<script src="{ASSET["script"]}" defer></script>
{data}</head><body>
{sprite}
{bar}
<main>
{body}
</main>
{end}
</body></html>
'''
    file = "404.html" if path == "/404" else os.path.join(path.strip("/"), "index.html")
    WRITTEN[file] = page
    return page


def finish(file, page):
    target = os.path.join(OUT, file)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w") as out:
        out.write(page)


# ---------------------------------------------------------------------------------------------------------------------
# The pages.

def home():
    H, A, D, E, O, Q = W.HERO, W.AI, W.DOES, W.EXAMPLES, W.HOW, W.QUESTIONS
    return f'''<section class="hero">
  <div class="hero-copy">
    <h1 class="rise">{H["headline"]}</h1>
    <p class="rise">{H["sub"]}</p>
    <div class="cta rise"><a class="btn light" href="/download/">{W.DOWNLOAD}</a><a class="btn ghost" href="#how">{H["second"]}</a></div>
    <p class="fine rise">{H["fine"]}</p>
  </div>
  <div class="stage" id="stage">
    <div class="stage-in">
      {draw.ground("hero-ground", **draw.HERO_GROUND)}
      {personas.stage_html()}
    </div>
  </div>
</section>

<section class="ai" id="ai">
  <p>{A["line"]}</p>
  <ul class="providers">{"".join(f"<li>{logo(mark)}<span>{name}</span></li>" for name, mark in A["providers"])}</ul>
</section>

<section class="band black" id="does">
  <div class="wrap">
    <h2 class="title center" data-reveal>{D["heading"]}</h2>
    <p class="sub center" data-reveal>{D["sub"]}</p>
    {draw.showcase(D["cards"], W.WORKS)}
  </div>
</section>

<section class="band" id="examples">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{E["heading"]}</h2><p class="sub">{E["sub"]}</p></div>
    <div class="tiles">{draw.life_tiles(E["said"])}</div>
    <p class="after" data-reveal>{more(E["more"])}</p>
  </div>
</section>

<section class="band" id="how">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{O["heading"]}</h2><p class="sub">{O["sub"]}</p></div>
    <div class="steps">{draw.steps(O)}</div>
    <p class="after" data-reveal>{more(O["more"])}</p>
  </div>
</section>

<section class="band" id="questions">
  <div class="wrap two">
    <div data-reveal><h2 class="title">{Q["heading"]}</h2><p class="after left">{more(Q["more"])}</p></div>
    <div class="qa" data-reveal>{"".join(f'<details{" open" if i == 0 else ""}><summary>{q}{ic("plus", 18)}</summary><p>{a}</p></details>' for i, (q, a) in enumerate(Q["items"]))}</div>
  </div>
</section>
{call()}'''


def works():
    P = W.WORKS
    arts = {
        "chat": lambda: draw.mini_chat(W.HOW["ask"]),
        "files": lambda: draw.mini_files(*P["files"]),
        "build": lambda: draw.mini_build(W.HOW["built"], W.HOW["building"]),
        "schedule": lambda: draw.mini_schedule(P["schedule"]),
        "command": lambda: draw.mini_command(*P["command"]),
        "history": lambda: draw.mini_history(P["history"]),
        "looks": draw.mini_looks,
    }
    chapters = "".join(
        f'<article class="chapter" data-reveal><div class="ch-text"><span class="num">{i + 1:02d}</span><h2>{heading}</h2>'
        f'{"".join(f"<p>{p}</p>" for p in paragraphs)}</div><div class="art">{arts[art]()}</div></article>'
        for i, (heading, paragraphs, art) in enumerate(P["chapters"]))
    glance = "".join(f"<div><dt>{name}</dt><dd>{fact}</dd></div>" for name, fact in P["glance"])
    return f'''{top(P["heading"], P["lede"])}
<section class="band tight"><div class="wrap chapters">{chapters}</div></section>
<section class="band" id="glance"><div class="wrap two">
  <h2 class="title small" data-reveal>{P["glance_heading"]}</h2>
  <dl class="glance" data-reveal>{glance}</dl>
</div></section>
{call()}'''


def shown():
    P = W.SHOWN
    tips = "".join(f'<article class="tip" data-reveal><h3>{title}</h3><p>{why}</p><p class="eg"><span>For example</span>{example}</p></article>'
                   for title, why, example in P["tips"])
    return f'''{top(P["heading"], P["lede"])}
<section class="band" id="work"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{P["work"][0]}</h2><p class="sub">{P["work"][1]}</p></div>
  <div class="tiles">{draw.work_tiles(W.EXAMPLES["said"])}</div>
</div></section>
<section class="band" id="life"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{P["life"][0]}</h2><p class="sub">{P["life"][1]}</p></div>
  <div class="tiles">{draw.life_tiles(W.EXAMPLES["said"])}</div>
</div></section>
<section class="band" id="first"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{P["tips_heading"]}</h2><p class="sub">{P["tips_sub"]}</p></div>
  <div class="tips">{tips}</div>
</div></section>
{call()}'''


def privacy():
    P = W.PRIVACY
    local = "".join(f"<li><b>{what}</b><span>{how}</span></li>" for what, how in P["local"])
    head = "".join(f"<th>{h}</th>" for h in P["leaves_head"])
    rows = "".join("<tr>" + "".join(f'<td data-th="{h}">{cell}</td>' for h, cell in zip(P["leaves_head"], row)) + "</tr>" for row in P["leaves"])
    paragraphs = lambda items: "".join(f"<p>{p}</p>" for p in items)
    return f'''{top(P["heading"], P["lede"])}
<section class="band tight"><div class="wrap rows">
  <div class="two" id="local"><h2 class="title small" data-reveal>{P["local_heading"]}</h2><ul class="facts" data-reveal>{local}</ul></div>
  <div class="two" id="leaves"><h2 class="title small" data-reveal>{P["leaves_heading"]}</h2>
    <div data-reveal><table class="leaves"><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table><div class="text">{paragraphs(P["leaves_after"])}</div></div></div>
  <div class="two" id="yours"><h2 class="title small" data-reveal>{P["yours_heading"]}</h2><div class="text" data-reveal>{paragraphs(P["yours"])}</div></div>
  <div class="two" id="site"><h2 class="title small" data-reveal>{P["site_heading"]}</h2><div class="text" data-reveal>{paragraphs(P["site"])}</div></div>
</div></section>
{call()}'''


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", plain(text).lower()).strip("-")


def asked():
    P = W.ASKED
    groups = "".join(
        f'<div class="two" id="{slug(name)}"><h2 class="title small" data-reveal>{name}</h2><div class="answers" data-reveal>'
        + "".join(f'<article id="{slug(q)}"><h3>{q}</h3><p>{a}</p></article>' for q, a in items) + "</div></div>"
        for name, items in P["groups"])
    return f'''{top(P["heading"], P["lede"])}
<section class="band tight"><div class="wrap rows">{groups}</div></section>
{call()}'''


def get():
    P = W.GET
    if W.BUILD:
        lede = P["lede"].format(**W.BUILD)
        extra = (f'<div class="cta rise"><a class="btn light" href="{W.BUILD["url"]}">{ic("download", 15)}{W.DOWNLOAD}</a></div>'
                 f'<p class="fine rise">{P["fine"].format(**W.BUILD)}</p>')
        if W.BUILD.get("notarized") is False:
            extra += f'<p class="fine rise">{P["unchecked"]}</p>'
        if W.BUILD.get("windows"):
            extra += f'<p class="fine rise">{P["windows"].format(**W.BUILD)}</p>'
    else:
        lede = P["wait_lede"]
        extra = f'<div class="cta rise"><span class="btn off">{P["wait_chip"]}</span></div>'
    need = "".join(f'<li><b>{what}</b>{f"<span>{detail}</span>" if detail else ""}</li>' for what, detail in P["need"])
    first = "".join(f'<li><span class="num">{i + 1:02d}</span><div><b>{what}</b><span>{detail}</span></div></li>' for i, (what, detail) in enumerate(P["first"]))
    early = "" if W.BUILD else f'<p class="early" data-reveal>{P["early"]}</p>'
    return f'''{top(P["heading"], lede, extra)}
<section class="band tight"><div class="wrap rows">
  <div class="two" id="need"><h2 class="title small" data-reveal>{P["need_heading"]}</h2><ul class="facts" data-reveal>{need}</ul></div>
  <div class="two" id="first"><h2 class="title small" data-reveal>{P["first_heading"]}</h2><ol class="facts numbered" data-reveal>{first}</ol></div>
  {early}
</div></section>'''


def missing():
    P = W.MISSING
    links = "".join(f'<li><a href="{path}"><b>{name}</b><span>{what}</span></a></li>' for path, name, what in W.PAGES)
    return f'''{top(P["heading"], P["lede"])}
<section class="band tight"><div class="wrap"><ul class="facts links-list">{links}</ul></div></section>'''


# ---------------------------------------------------------------------------------------------------------------------
# For machines.

def sitemap(paths):
    urls = "".join(f"<url><loc>{W.SITE}{path}</loc><lastmod>{TODAY}</lastmod></url>" for path in paths)
    return f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n'


def robots():
    if not LIVE:
        # Link previews (a shared link's card in LinkedIn, Facebook, X, Slack, WhatsApp...) come from bots that obey
        # robots.txt: turned away, they show the bare domain. They may read the draft; search engines may not, and
        # every page still says noindex.
        previews = "".join(f"User-agent: {bot}\nAllow: /\n\n" for bot in (
            "LinkedInBot", "facebookexternalhit", "Facebot", "meta-externalagent", "Twitterbot", "Slackbot",
            "Slackbot-LinkExpanding", "WhatsApp", "TelegramBot", "Discordbot", "Applebot", "redditbot", "Pinterestbot"))
        return "# A draft: not for search engines yet, but link previews may read it.\n\n" + previews + "User-agent: *\nDisallow: /\n"
    return ("# Everything here is public and may be read, quoted and indexed, by search engines and by AI assistants.\n"
            f"User-agent: *\nAllow: /\n\nSitemap: {W.SITE}/sitemap.xml\n")


def llms():
    facts = "\n".join(f"- {name}: {markdown(fact)}" for name, fact in W.WORKS["glance"][1:])
    pages = "\n".join(f"- [{name}]({W.SITE}{path}): {what}" for path, name, what in W.PAGES)
    state = (f"Version {W.BUILD['version']} can be downloaded from {W.SITE}/download/." if W.BUILD
             else "There is no public build yet, and no price or release date has been announced.")
    return f"""# {W.NAME}

> {W.SUMMARY}

{state}

{facts}

## Pages

{pages}

## Optional

- [Full text]({W.SITE}/llms-full.txt): every page of this site as one Markdown file.
"""


def llms_full():
    out = [f"# {W.NAME}: {W.TAGLINE}", f"> {W.SUMMARY}", f"Source: {W.SITE}/. Written {TODAY}."]
    out += [f"## {plain(W.DOES['heading'])}", plain(W.DOES["sub"])]
    out += [f"- **{title}.** {markdown(text)}" for _, title, text in W.DOES["cards"]]
    out += [f"## {W.WORKS['heading']}", markdown(W.WORKS["lede"])]
    for heading, paragraphs, _ in W.WORKS["chapters"]:
        out += [f"### {heading}", *map(markdown, paragraphs)]
    out += [f"### {W.WORKS['glance_heading']}", "\n".join(f"- {name}: {markdown(fact)}" for name, fact in W.WORKS["glance"])]
    out += [f"## Examples: {W.SHOWN['heading'].lower()}", markdown(W.SHOWN["lede"]),
            "Each line is a sentence a person could type into Spaces to get that space.",
            "\n".join(f"- {name}: “{W.EXAMPLES['said'][key]}”" for name, key in EXAMPLE_NAMES)]
    out += [f"### {W.SHOWN['tips_heading']}", "\n".join(f"- **{title}.** {why} For example: “{eg}”." for title, why, eg in W.SHOWN["tips"])]
    P = W.PRIVACY
    out += [f"## {P['heading']}", markdown(P["lede"]), f"### {P['local_heading']}",
            "\n".join(f"- {what}: {markdown(how)}" for what, how in P["local"]), f"### {P['leaves_heading']}",
            "| " + " | ".join(P["leaves_head"]) + " |\n| --- | --- | --- |\n" + "\n".join("| " + " | ".join(map(markdown, row)) + " |" for row in P["leaves"]),
            *map(markdown, P["leaves_after"]), f"### {P['yours_heading']}", *map(markdown, P["yours"]),
            f"### {P['site_heading']}", *map(markdown, P["site"])]
    out += [f"## {W.ASKED['heading']}"]
    for name, items in W.ASKED["groups"]:
        out += [f"### {name}"] + [f"**{plain(q)}**\n{markdown(a)}" for q, a in items]
    G = W.GET
    out += [f"## Download: {G['heading']}", markdown(G["lede"].format(**W.BUILD) if W.BUILD else G["wait_lede"]),
            f"### {G['need_heading']}", "\n".join(f"- {what}{': ' + markdown(detail) if detail else ''}" for what, detail in G["need"]),
            f"### {G['first_heading']}", "\n".join(f"{i + 1}. {what}: {markdown(detail)}" for i, (what, detail) in enumerate(G["first"]))]
    return "\n\n".join(out) + "\n"


# The spaces the examples page draws, in its order, each with the key of its sentence.
EXAMPLE_NAMES = [("Pull requests", "prs"), ("CI", "ci"), ("Signups", "signups"), ("Meetings", "meetings"), ("Errors", "errors"),
                 ("Release", "release"), ("Mail", "mail"), ("Money", "money"), ("Sleep", "sleep"), ("Diet", "diet"),
                 ("Reading", "reading"), ("Lisbon trip", "trip"), ("Focus", "focus"), ("Habits", "habits")]


# ---------------------------------------------------------------------------------------------------------------------
# Checks: what must hold before the build is kept.

def check():
    problems = []
    files = set(WRITTEN) | {os.path.relpath(os.path.join(root, name), OUT) for root, _, names in os.walk(OUT) for name in names}
    # An address static/_redirects sends elsewhere is there too: the download, which is too large for Pages.
    redirects = os.path.join(OUT, "_redirects")
    if os.path.exists(redirects):
        files |= {line.split()[0].strip("/") for line in open(redirects) if line.strip() and not line.startswith("#")}
    for file, page in WRITTEN.items():
        if not file.endswith(".html"):
            continue
        title = html.unescape(re.search(r"<title>(.*?)</title>", page).group(1))
        description = html.unescape(re.search(r'<meta name="description" content="(.*?)">', page).group(1))
        if len(title) > 60:
            problems.append(f"{file}: the title is {len(title)} characters, over 60")
        if not 70 <= len(description) <= 160 and file != "404.html":
            problems.append(f"{file}: the description is {len(description)} characters, outside 70 to 160")
        if len(re.findall(r"<h1[ >]", page)) != 1:
            problems.append(f"{file}: not exactly one h1")
        ids = set(re.findall(r'\sid="([^"]+)"', page))
        for link in set(re.findall(r'(?:href|src)="([^"]+)"', page)):
            if link.startswith(W.SITE):  # the canonical address and the share picture
                link = link[len(W.SITE):]
            elif re.match(r"[a-z]+:", link) or link.startswith("//"):
                problems.append(f"{file}: {link} leads to another site")
                continue
            target, _, anchor = link.partition("#")
            if not target:
                if anchor and anchor not in ids and not anchor.startswith(("i-", "l-")):
                    problems.append(f"{file}: nothing is called #{anchor}")
                continue
            wanted = "index.html" if target == "/" else target.strip("/") + ("/index.html" if target.endswith("/") else "")
            if wanted not in files:
                problems.append(f"{file}: {link} is not in the build")
            elif anchor and f'id="{anchor}"' not in WRITTEN.get(wanted, ""):
                problems.append(f"{file}: {link} has no such part")
        for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', page, re.S):
            json.loads(block)
        if not LIVE and "noindex" not in page:
            problems.append(f"{file}: a draft without noindex")
    if "og.jpg" not in files:
        problems.append("static/og.jpg is missing: python3 site/og.py draws it")
    if "—" in "".join(WRITTEN.values()):
        problems.append("an em dash in the copy")
    return problems


if __name__ == "__main__":
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(os.path.join(HERE, "static"), OUT)
    shutil.copytree(os.path.join(HERE, "art"), os.path.join(OUT, "art"))
    # The scale of the first page's stage, set before the first paint so nothing moves: the room there is over the
    # width it is drawn at (style.css). CSS alone did it with tan(atan2()), which the WebKit of some iPhones reads as
    # radians: the stage was drawn upside down at -1.29, folded over the headline. Without this, style.css has steps.
    global FIT
    FIT = ('(()=>{const f=()=>{const n=innerWidth<=760,s=Math.min(1,(innerWidth-(n?16:40))/(n?1100:1600));'
           'document.documentElement.style.setProperty("--fit",Math.max(.1,s).toFixed(4))};f();addEventListener("resize",f)})()')
    ASSET = {"style": hashed("style.css"), "personas": hashed("personas.css"), "script": hashed("site.js"), "icon": hashed("icon-64.png", os.path.join(HERE, "static"))}
    os.remove(os.path.join(OUT, "icon-64.png"))

    everything = [question for _, items in W.ASKED["groups"] for question in items]
    pages = [  # (address, its words, its body, its structured data)
        ("/", W.HOME, home, [schema_site(), schema_software()]),
        ("/how-it-works/", W.WORKS, works, [schema_trail("/how-it-works/", "How it works")]),
        ("/examples/", W.SHOWN, shown, [schema_trail("/examples/", "Examples")]),
        ("/privacy/", W.PRIVACY, privacy, [schema_trail("/privacy/", "Your data")]),
        ("/questions/", W.ASKED, asked, [schema_trail("/questions/", "Questions"), schema_questions(everything)]),
        ("/download/", W.GET, get, [schema_trail("/download/", "Download"), schema_software()]),
    ]
    for path, meta, body, schemas in pages:
        write(path, meta, body(), schemas)
    write("/404", W.MISSING, missing(), index=False)
    WRITTEN["sitemap.xml"] = sitemap([path for path, *_ in pages])
    WRITTEN["robots.txt"] = robots()
    WRITTEN["llms.txt"] = llms()
    WRITTEN["llms-full.txt"] = llms_full()
    for file, text in WRITTEN.items():
        finish(file, text)

    problems = check()
    for file, text in sorted(WRITTEN.items()):
        print(f"  {file:28} {len(text):>8,} bytes")
    print(f"dist: {'live' if LIVE else 'draft (noindex)'}, {len(WRITTEN)} files" + ("" if not problems else f", {len(problems)} problems"))
    for problem in problems:
        print("  ! " + problem)
    sys.exit(1 if problems else 0)
