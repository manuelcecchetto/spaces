# What every part of the site shares: the facts of the build, the small helpers, and the frame a page other than the
# first opens with. A part (parts/<name>.py with parts/<name>.css and, when it moves, parts/<name>.js) holds its own
# words in tables at its top, draws its own pictures, and gives build.py:
#
#   HOME  = {"<section id>": function returning that <section> of the first page}
#   PAGES = [{"path": "/devices/", "name": "Devices", "title": "...", "description": "...", "summary": "...",
#             "body": function returning the page's <main> content}]
#
# build.py decides the order of the first page's sections and wraps every page (head, nav, foot).
import draw
import words as W
from draw import ic, logo  # noqa: F401  (parts import them from here)

SITE = W.SITE
NAME = W.NAME
TAGLINE = W.TAGLINE
ACCOUNTS = W.ACCOUNTS

# The public build. Every address is one of this site's own (static/_redirects sends it to the file of the GitHub
# release), so no page links to another site.
BUILD = {
    "version": "0.1.37", "date": "2026-12-11",
    "mac": {"url": "/download/Spaces.dmg", "size": "118 MB", "needs": "Apple silicon · macOS 13.5 or later", "notarized": True},
    "windows": {"url": "/download/Spaces-Setup.exe", "size": "68 MB", "needs": "Windows 10 or 11, 64-bit"},
    "linux": {"url": "/download/Spaces-linux-x86_64.tar.gz", "size": "121 MB", "needs": "x86_64, a desktop with Vulkan"},
}
GITHUB = "/github"  # static/_redirects: the public repository
TESTFLIGHT = "/testflight"  # static/_redirects: the public TestFlight link of Spaces for iPhone

# Addresses of files build.py copies under a hashed name; preview.py and build.py set them.
ASSET = {"icon": "/icon-64.png"}


def top(heading, lede, extra=""):
    """The dark tile a page other than the first opens with: its heading on the pavement, the circle's far side below."""
    return f'''<section class="hero page">
  {draw.ground("page-ground", **draw.PAGE_GROUND)}
  <div class="page-head"><h1 class="rise">{heading}</h1><p class="rise">{lede}</p>{extra}</div>
</section>'''


def get(cls="light", size=15):
    """The one action, wherever it stands: it leads to the download page, and the front part's script names the
    visitor's own system on it ("Download for Windows") and points it at that file."""
    return f'<a class="btn {cls}" data-get href="/download/">{ic("download", size)}<span>Download</span></a>'


def more(label, href):
    return f'<a class="more" href="{href}">{label}{ic("arrow-right", 15)}</a>'


def call():
    """The last call, which every page ends with: the front part's."""
    try:
        from parts import front
        return front.call()
    except Exception:  # a part previewed alone, before the front part exists
        return ""
