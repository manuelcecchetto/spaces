# Builds usespaces.app into site/dist: python3 site/build.py [--live]
#
# The site is made of parts (parts/<name>.py, each with its words in tables at its top, its drawings, its .css and
# its .js): front (the nav, the hero, the AI accounts, the last call, the foot), product (what a space can be,
# examples, how it works), devices (other devices and shared Spaces), download (every system, what is new) and trust
# (your data, open source, the questions). A part gives sections of the first page (HOME) and pages (PAGES); this file
# orders them, wraps each page, and writes what search engines and language models read beside them (sitemap.xml,
# robots.txt, llms.txt, llms-full.txt, JSON-LD in each page). style.css is the look every part shares, draw.py the
# pavement, the icons and the examples' tiles, personas.py the hero's ten windows. static/ is copied as it is: the
# icons scripts/icon.py draws, the share picture og.py draws, Cloudflare's _headers and _redirects.
#
# Without --live the build is a draft: every page says noindex and robots.txt turns crawlers away. A build is checked
# before it is kept (see check()): a title or description too long for a result page, a link to a page that does not
# exist, or anything loaded from another site stops it.
import datetime, hashlib, html, json, os, re, shutil, sys
from html.parser import HTMLParser

import draw
import words as W
from parts import kit, front, product, devices, download, trust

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
# The first page's sections, top to bottom, each from the part that owns it; and which parts' styles a page needs.

PARTS = {"front": front, "product": product, "devices": devices, "download": download, "trust": trust}
HOME_ORDER = [("front", "hero"), ("front", "ai"), ("product", "does"), ("product", "examples"), ("product", "how"),
              ("devices", "devices"), ("download", "platforms"), ("trust", "yours"), ("trust", "questions")]
# trust's questions page shows what the other parts draw nothing of; a part's page needs front (the frame) and itself.


def schema_software():
    return {
        "@context": "https://schema.org", "@type": "SoftwareApplication", "name": W.NAME,
        "url": W.SITE + "/", "description": plain(front.META["description"]), "slogan": W.TAGLINE,
        "applicationCategory": "ProductivityApplication",
        "operatingSystem": "macOS 13.5 or later (Apple silicon), Windows 10 or 11 (64-bit), Linux (x86_64)",
        "image": W.SITE + "/og.jpg", "license": "https://www.apache.org/licenses/LICENSE-2.0",
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
        "softwareVersion": kit.BUILD["version"], "downloadUrl": W.SITE + "/download/", "datePublished": kit.BUILD["date"],
    }


def schema_site():
    return {"@context": "https://schema.org", "@type": "WebSite", "name": W.NAME, "url": W.SITE + "/", "description": plain(front.SUMMARY)}


def schema_trail(path, name):
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": W.NAME, "item": W.SITE + "/"},
        {"@type": "ListItem", "position": 2, "name": name, "item": W.SITE + path}]}


def schema_questions(items):
    return {"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": plain(q), "acceptedAnswer": {"@type": "Answer", "text": plain(a)}} for q, a in items]}


def write(path, meta, body, schemas=(), index=True, parts=("front",)):
    """One page: `path` is its address ("/", "/examples/"), `meta` its title and description, `parts` whose styles
    and scripts it loads."""
    address = W.SITE + path
    bar, end = front.nav(path), front.foot(draft=not LIVE)
    sprite = draw.sprite()  # last: by now the body, the bar and the foot have named the icons they draw
    robots = "" if LIVE and index else '<meta name="robots" content="noindex">\n'
    canonical = f'<link rel="canonical" href="{address}">' if index else ""  # the 404 has no address of its own
    data = "".join(f'<script type="application/ld+json">{json.dumps(s, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")}</script>\n' for s in schemas)
    styles = [ASSET["style"]] + ([ASSET["personas"]] if path == "/" else []) + [CSS[p] for p in parts if p in CSS]
    scripts = [ASSET["script"]] + [JS[p] for p in parts if p in JS]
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
{"".join(f'<link rel="stylesheet" href="{href}">' for href in styles)}
<script>{FIT}</script>
{"".join(f'<script src="{src}" defer></script>' for src in scripts)}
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
    return "\n\n".join(PARTS[part].HOME[section]() for part, section in HOME_ORDER) + "\n" + front.call()


def pages():
    """Every page but the first, in the order the sitemap and llms.txt list them: (part, its record)."""
    order = ["/how-it-works/", "/examples/", "/devices/", "/download/", "/privacy/", "/open-source/", "/questions/", "/changelog/"]
    found = {one["path"]: (name, one) for name, part in PARTS.items() for one in getattr(part, "PAGES", [])}
    return [found[path] for path in order if path in found] + [found[path] for path in found if path not in order]


def missing():
    links = "".join(f'<li><a href="{one["path"]}"><b>{one["name"]}</b><span>{one["summary"]}</span></a></li>' for _, one in pages())
    return f'''{kit.top(MISSING["heading"], MISSING["lede"])}
<section class="band tight"><div class="wrap"><ul class="facts links-list">{links}</ul></div></section>'''


MISSING = {
    "title": "Page not found: Spaces",
    "description": "There is no page at this address on usespaces.app.",
    "heading": "Nothing here",
    "lede": "There is no page at this address. The ones that exist are below.",
}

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


def facts():
    """What a machine should quote: each part's own, once."""
    seen, out = set(), []
    for part in PARTS.values():
        for what, fact in getattr(part, "FACTS", []):
            if what not in seen:
                seen.add(what)
                out.append((what, fact))
    return out


def llms():
    listed = "\n".join(f"- [{one['name']}]({W.SITE}{one['path']}): {one['summary']}" for _, one in pages())
    return f"""# {W.NAME}

> {plain(front.SUMMARY)}

Version {kit.BUILD['version']} ({kit.BUILD['date']}) can be downloaded from {W.SITE}/download/ for Mac, Windows and Linux.

{chr(10).join(f"- {what}: {markdown(fact)}" for what, fact in facts())}

## Pages

- [Home]({W.SITE}/): what Spaces is, what a space can be, devices, downloads and the first questions.
{listed}

## Optional

- [Full text]({W.SITE}/llms-full.txt): every page of this site as one Markdown file.
"""


# The wrappers of what is drawn of the product in each part: a window, a phone, a diagram. Their words are a picture's.
DRAWN = re.compile(r"(?:^| )(?:stage|persona|dv-(?:stage|scene|pic|diagram|mac|pc|phone|winask)|dl-(?:stage|shot|win|phone)"
                   r"|ts-(?:fig|net|pic|win)|fr-(?:phone|pic|win)|pd-(?:pic|win|stage|art|shot|phone|fig))(?: |$)")


class Reader(HTMLParser):
    """A page's words as Markdown, for llms-full.txt: its headings, paragraphs, lists, tables and answers. What is
    drawn (a window, a phone, a diagram: anything marked aria-hidden or role="img", and every svg) is left out."""
    BLOCKS = {"h1": "# ", "h2": "## ", "h3": "### ", "h4": "#### ", "p": "", "li": "- ", "dt": "**", "dd": "", "summary": "**", "td": "", "th": ""}
    VOID = {"br", "img", "input", "hr", "meta", "link", "use", "path", "rect", "circle", "line", "polyline", "polygon", "ellipse", "stop"}

    def __init__(self):
        super().__init__()
        self.out, self.stack, self.hidden, self.text, self.row, self.href = [], [], 0, None, None, []

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in self.VOID:
            if tag == "br" and self.text is not None:
                self.text.append(" ")
            return
        off = (self.hidden or a.get("aria-hidden") == "true" or a.get("role") == "img" or tag in ("svg", "script", "style", "figure")
               or bool(DRAWN.search(a.get("class") or "")))
        self.stack.append((tag, off))
        self.hidden += 1 if off else 0
        if self.hidden:
            return
        if tag == "tr":
            self.row = []
        if tag in self.BLOCKS and self.text is None:
            self.text, self.block = [], tag
        elif self.text is not None:
            if tag in ("b", "strong") and self.block not in ("dt", "summary", "h1", "h2", "h3", "h4"):
                self.text.append("**")
            if tag == "code":
                self.text.append("`")
            if tag == "a":
                self.href.append(a.get("href", ""))
                self.text.append("[")

    def handle_endtag(self, tag):
        if tag in self.VOID or not self.stack:
            return
        while self.stack:
            open_, off = self.stack.pop()
            self.hidden -= 1 if off else 0
            if open_ == tag:
                break
        if self.hidden or off:
            return
        if self.text is not None and tag != self.block:
            if tag in ("b", "strong") and self.block not in ("dt", "summary", "h1", "h2", "h3", "h4"):
                self.text.append("**")
            if tag == "code":
                self.text.append("`")
            if tag == "a" and self.href:
                href = self.href.pop()
                self.text.append(f"]({W.SITE + href if href.startswith('/') else href})")
            if tag in ("span", "b", "i", "em", "strong", "div"):
                self.text.append(" ")
        if self.text is not None and tag == self.block:
            words = re.sub(r"\s+", " ", "".join(self.text)).strip().replace(" ,", ",").replace(" .", ".").replace("** **", " ")
            words = re.sub(r"\[\s+", "[", re.sub(r"\s+\]", "]", words))
            self.text = None
            if not words:
                return
            if tag in ("td", "th") and self.row is not None:
                self.row.append(words)
            elif tag in ("dt", "summary"):
                self.out.append(f"**{words}**")
            else:
                self.out.append(self.BLOCKS[tag] + words)
        if tag == "tr" and self.row:
            self.out.append("| " + " | ".join(self.row) + " |")
            self.row = None

    def handle_data(self, data):
        if not self.hidden and self.text is not None:
            self.text.append(data)


def read(body):
    reader = Reader()
    reader.feed(body)
    lines, out = reader.out, []
    for i, line in enumerate(lines):  # list items and table rows stay together; everything else gets air
        tight = out and line[:2] in ("- ", "| ") and lines[i - 1][:2] == line[:2]
        out.append(("\n" if tight else "\n\n") + line)
    return "".join(out).strip()


def llms_full(bodies):
    out = [f"# {W.NAME}: {W.TAGLINE}", f"> {plain(front.SUMMARY)}", f"Source: {W.SITE}/. Written {TODAY}."]
    for path, name, body in bodies:
        out += [f"<!-- {W.SITE}{path} -->", read(body)]
    return "\n\n".join(out) + "\n"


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
    FIT = ('(()=>{const f=()=>{const n=innerWidth<=760,s=Math.min(1,(innerWidth-(n?16:40))/(n?1100:1600));'
           'document.documentElement.style.setProperty("--fit",Math.max(.1,s).toFixed(4))};f();addEventListener("resize",f)})()')
    ASSET = {"style": hashed("style.css"), "personas": hashed("personas.css"), "script": hashed("site.js"), "icon": hashed("icon-64.png", os.path.join(HERE, "static"))}
    kit.ASSET["icon"] = ASSET["icon"]
    os.remove(os.path.join(OUT, "icon-64.png"))
    here = os.path.join(HERE, "parts")
    CSS = {name: hashed(f"{name}.css", here) for name in PARTS if os.path.exists(os.path.join(here, f"{name}.css"))}
    JS = {name: hashed(f"{name}.js", here) for name in PARTS if os.path.exists(os.path.join(here, f"{name}.js"))}

    bodies = [("/", "Home", home())]
    write("/", front.META, bodies[0][2], [schema_site(), schema_software()], parts=tuple(PARTS))
    for part, one in pages():
        body = one["body"]()
        schemas = [schema_trail(one["path"], one["name"])]
        if one["path"] == "/questions/":
            schemas.append(schema_questions(trust.QUESTIONS))
        if one["path"] == "/download/":
            schemas.append(schema_software())
        # The questions page shows the devices part's own questions, drawn by trust; every page ends with front's call.
        write(one["path"], one, body, schemas, parts=("front", part) if part != "front" else ("front",))
        bodies.append((one["path"], one["name"], body))
    write("/404", MISSING, missing(), index=False)
    WRITTEN["sitemap.xml"] = sitemap([path for path, *_ in bodies])
    WRITTEN["robots.txt"] = robots()
    WRITTEN["llms.txt"] = llms()
    WRITTEN["llms-full.txt"] = llms_full(bodies)
    for file, text in WRITTEN.items():
        finish(file, text)

    problems = check()
    for file, text in sorted(WRITTEN.items()):
        print(f"  {file:28} {len(text):>8,} bytes")
    print(f"dist: {'live' if LIVE else 'draft (noindex)'}, {len(WRITTEN)} files" + ("" if not problems else f", {len(problems)} problems"))
    for problem in problems:
        print("  ! " + problem)
    sys.exit(1 if problems else 0)
