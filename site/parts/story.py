# The look of every page since 2026-12-04: the story. Asphalt black, white paint, Allo, and one painted line that
# underlines each headline and runs down the margins to the ring round Download (story.js draws it from where the
# headlines really are; without script each headline has a plain bar). This part owns what a visitor sees: the bar,
# the first page's chapters, the body of the eight other pages, the last call and the foot. The older parts keep what
# machines read (titles, descriptions, summaries, the questions and every version's notes), and those words are used
# here as they are.
#
# Yellow is for the three painted numerals and the "You" tag alone. The pictures are screenshots of the app with an
# invented person's spaces (site/art/story), never drawings of windows.
from parts import kit, front, download, trust

ART = "/art/story/"
# file: (width, height, what it shows)
SHOTS = {
    "pull-requests.jpg": (1400, 875, "The Spaces window in a dark terminal look: a Pull requests space listing the team's open pull requests with their state."),
    "issue.jpg": (1400, 875, "A space for one GitHub issue: its steps, what the agent found and what it decided."),
    "issue-pc.jpg": (1098, 660, "The same issue's space in a window on Windows."),
    "issue-phone.jpg": (694, 1400, "The same issue's space on an iPhone, in one column."),
    "states.jpg": (1098, 520, "A space that draws the states an order moves through, from cart to delivered, with the failing branch in red."),
    "states-window.jpg": (1400, 875, "The Spaces window showing an order's state machine as a diagram."),
    "wireframes.jpg": (1400, 875, "A Wireframes space: three screens of an onboarding flow drawn as boxes."),
    "wireframes-small.jpg": (1098, 660, "The Wireframes space, the same in every window."),
    "fleet.jpg": (1400, 875, "A Sweep space: seven agents as rows of squares, one square per step, with their state and cost."),
    "fleet-small.jpg": (1098, 700, "Seven agents as rows of squares, one square per step, with their state and cost."),
    "release.jpg": (1400, 875, "A Release 2.4 space: the steps of a release, what was found and what was checked."),
    "release-phone.jpg": (645, 1400, "The Release 2.4 space on an iPhone."),
    "budget.jpg": (1400, 875, "A Budget space: what is left this month, and where the rest went."),
}


def img(name, cls="", lazy=True):
    w, h, alt = SHOTS[name]
    return f'<img class="st-shot {cls}" src="{ART}{name}" width="{w}" height="{h}" alt="{alt}"{" loading=\"lazy\"" if lazy else ""}>'


# The mark: the loop of the app's icon (scripts/icon.py, MARK_CURVES), alone.
MARK = "M 190 600 C 340 680, 560 730, 700 640 C 840 540, 800 330, 620 310 C 440 290, 330 440, 420 600 C 480 710, 640 800, 820 870"
RING = f'<svg class="st-logo" viewBox="150 262 720 650" width="30" height="27" aria-hidden="true"><path d="{MARK}" fill="none" stroke="currentColor" stroke-width="74" stroke-linecap="round" stroke-linejoin="round"/></svg>'
DEFS = ('<svg class="st-defs" width="0" height="0" aria-hidden="true"><defs>'
        '<filter id="st-rough" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="2" seed="11"/>'
        '<feDisplacementMap in="SourceGraphic" scale="7" xChannelSelector="R" yChannelSelector="G"/></filter>'
        '<filter id="st-digit" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="2" seed="3"/>'
        '<feDisplacementMap in="SourceGraphic" scale="3"/></filter></defs></svg>')
DIGITS = ["M 14 28 L 36 8 L 36 86", "M 10 30 C 8 0, 54 0, 52 30 C 51 50, 22 62, 10 86 L 56 86",
          "M 10 18 C 24 0, 54 4, 52 26 C 51 40, 38 45, 26 45 C 42 45, 56 52, 54 68 C 51 92, 16 92, 8 72"]


def get(cls=""):
    """The one action. front.js names the visitor's system on it and points it at that file."""
    return f'<a class="st-btn {cls}" data-get href="/download/"><span>Download</span></a>'


# ---------------------------------------------------------------------------------------------------------------------
# The bar, the last call, the foot.

def nav(here="/"):
    links = "".join(f'<a href="{href}"{" aria-current=\"page\"" if href == here else ""}>{label}</a>' for href, label in front.NAV)
    links += f'<a href="{kit.GITHUB}">GitHub</a>'
    return f'''<header class="st-nav" data-builds="{front._builds()}">
  <a class="st-brand" href="/" aria-label="Spaces, home">{RING}<span>{kit.NAME}</span></a>
  <nav class="st-links" aria-label="Main">{links}</nav>
  <div class="st-nav-end">{get("st-small")}
    <details class="st-menu"><summary aria-label="Menu"><i></i><i></i></summary><nav aria-label="Main, on a small screen">{links}</nav></details></div>
</header>'''


END = {"heading": "Start with an empty window.",
       "fine": 'Mac, Windows and Linux. <a href="/testflight">iPhone in TestFlight</a>. Free and open source.'}


def call():
    """How every page but the first ends: the line runs into a ring round Download."""
    return f'''<section class="st-end" id="get">
  <h2>{END["heading"]}</h2>
  <div class="st-ringed" data-ring><i class="st-ring" aria-hidden="true"></i>{get("st-big")}</div>
  <p class="st-fine">{END["fine"]}</p>
</section>'''


FOOT = [("/download/", "Download"), ("/questions/", "Questions"), ("/open-source/", "Open source"), (kit.GITHUB, "GitHub"),
        ("/changelog/", "Changelog"), ("/privacy/", "Privacy")]


def foot(draft=True):
    F = front.FOOT
    links = "".join(f'<a href="{href}">{label}</a>' for href, label in FOOT)
    note = f'{F["draft"]} {F["note"]}' if draft else F["note"]
    version = F["version"].format(version=kit.BUILD["version"], day=download.day(kit.BUILD["date"]))
    return f'''<footer class="st-foot">
  <p>Spaces is free and open source. {version}.</p>
  <nav aria-label="More">{links}</nav>
  <p class="st-note">{note}</p>
</footer>'''


# ---------------------------------------------------------------------------------------------------------------------
# The first page: the problem, then the three things Spaces does about it, then what stays yours.

HERO = {
    "h1": "Your last<br>software.",
    "lede": "Spaces starts as an empty window and a chat. Say what you need and the app becomes it, on every device you "
            "own, without you shipping a thing.",
    "how": "See how it works",
    "fine": "Runs on the ChatGPT, Claude or Copilot plan you already pay for.",
    "points": [("No fork to maintain", "Your opinions live in the app itself. Updates still merge in."),
               ("No build, no deploy", "Ask for it. It is in your sidebar, and on your phone."),
               ("One brain, every window", "Your devices and your colleagues open the same spaces.")],
}
PROBLEM = {
    "h2": "Software is built for the<br> average of everyone.",
    "text": "You are not the average. Until now there were two ways out, and both turn you into a maintainer.",
    "bell": ("Who features are thought for", "You"),
    "ways": [("Fork it", "Bend an open-source app to your taste.",
              ["Rebase on every upstream release", "Resolve the same conflicts again", "Fall behind, then give up"]),
             ("Build your own", "Vibe-code a little app for each need.",
              ["Set up a project, a host, a domain", "Build, test, deploy, repeat", "Make it work on your phone too"])],
}
SAY = {
    "h2": "Say one sentence<br> and the app changes.",
    "text": "No project to open and no template to pick. The agent rewrites the app you are looking at, checks its own "
            "work out of sight, and only then shows you.",
    "prompt": "Show my team's open pull requests.",
    "steps": [("Built", "in a copy of your app"), ("Checked", "drawn and looked at, out of sight"),
              ("Swapped in", "the window you see changes")],
    "caption": "It is there, and Undo is one press.",
}
SHIP = {
    "h2": "Nothing to build or deploy.<br> It is already on your phone.",
    "text": "A new space reaches every device the moment it exists. There is no app to package and no server to run: "
            "each device is a window of the same Spaces. Here, the space the agent made for one GitHub issue.",
    "devices": ["Windows and Linux", "Mac", "iPhone"],
}
ADDS = {
    "h2": "Your agents,<br> the way you like them.",
    "text": "Some people want one chat. Some want a factory: a fleet that sweeps the repository, a judge that checks "
            "what it finds, and a grid to watch them work. How the agent works is files in your app too (its "
            "instructions, its tools, its hooks), so either is a sentence away.",
    "ask": "Why is checkout slow on Android?",
    "answer": "The cart is fetched twice on open. I wrote it up in Issue #413 and linked the trace.",
    "plain": "A plain chat, in any space.",
    "fleet": "Or a fleet: six agents read the code, one judges what they find, and each square is a step.",
}
TEAM = {
    "h2": "One brain, and a window<br> for everyone.",
    "text": "Spaces lives on one computer and every other device is a window of it. Pair a colleague's laptop and you "
            "work in the same spaces, with the same data and the same agent, at the same time.",
    "fine": "Today every paired device can do everything: it is made for a team that trusts each other, not for "
            "permissions.",
    "people": ["Mara", "Jon", "Ines", "You"],
    "brain": "The brain",
}
YOURS = [("A folder you can open", "No account and no server of ours. Your spaces, their data and every change sit in "
                                   "one folder on your computer.", "/privacy/", "What leaves it"),
         ("Your own AI plan", "ChatGPT, Claude, Copilot or an API key. Spaces adds no subscription on top.", "/download/", "What you need"),
         ("Open source", "Apache 2.0, on GitHub. Read the code that runs your spaces, or change it.", "/open-source/", "How it is built")]
LAST = {"h2": "Your last software.", "sub": "Start with an empty window.",
        "fine": 'Mac, Windows and Linux. <a href="/testflight">iPhone in TestFlight</a>.'}


def home():
    H, P, S, D, A, T = HERO, PROBLEM, SAY, SHIP, ADDS, TEAM
    points = "".join(
        f'<li><svg viewBox="0 0 66 96" width="66" height="96" role="img" aria-label="{i + 1}"><path d="{DIGITS[i]}" filter="url(#st-digit)"/></svg>'
        f'<p><strong>{t}</strong>{d}</p></li>' for i, (t, d) in enumerate(H["points"]))
    ways = "".join(
        f'<div class="st-way"><h3>{t}</h3><p>{d}</p><ul>{"".join(f"<li>{c}</li>" for c in chores)}</ul></div>'
        for t, d, chores in P["ways"])
    steps = "".join(f"<li><b>{a}</b><span>{b}</span></li>" for a, b in S["steps"])
    people = "".join(
        f'<figure class="st-win st-p{i}"><figcaption>{name}</figcaption>{img("wireframes-small.jpg")}</figure>'
        for i, name in enumerate(T["people"]))
    yours = "".join(f'<div><h3>{t}</h3><p>{d}</p><a href="{href}">{label}</a></div>' for t, d, href, label in YOURS)
    return f'''<section class="st-hero">
  <div class="st-hero-l">
    <h1 data-ul="11" data-loop>{H["h1"]}</h1>
    <p class="st-lede">{H["lede"]}</p>
    <div class="st-cta">{get("st-big")}<a class="st-btn st-big st-out" href="/how-it-works/">{H["how"]}</a></div>
    <p class="st-fine">{H["fine"]}</p>
  </div>
  <ol class="st-points">{points}</ol>
</section>

<section class="st-ch st-right">
  <div class="st-bellhead"><h2 class="st-h" data-ul data-bell>{P["h2"]}</h2>
    <div class="st-bell" aria-hidden="true"><span class="st-bell-mid">{P["bell"][0]}</span><span class="st-bell-you">{P["bell"][1]}</span></div></div>
  <div class="st-g3">
    {ways}
    <p class="st-text">{P["text"]}</p>
  </div>
</section>

<section class="st-ch">
  <div class="st-sayhead"><h2 class="st-h">{S["h2"]}</h2>
    <p class="st-prompt" data-ul data-circle><span>{S["prompt"]}</span><i aria-hidden="true"></i></p></div>
  <div class="st-g3 st-say">
    <div><p class="st-text">{S["text"]}</p><ul class="st-steps">{steps}</ul></div>
    <figure class="st-span2">{img("pull-requests.jpg")}<figcaption>{S["caption"]}</figcaption></figure>
  </div>
</section>

<section class="st-ch">
  <h2 class="st-h" data-ul>{D["h2"]}</h2>
  <div class="st-stand" data-ul="9">
    <p class="st-text">{D["text"]}</p>
    <figure class="st-pc"><div class="st-pcwin"><div class="st-pcbar" aria-hidden="true"><span>Spaces</span><i></i></div>{img("issue-pc.jpg")}</div><figcaption>{D["devices"][0]}</figcaption></figure>
    <figure class="st-mac">{img("issue.jpg")}<figcaption>{D["devices"][1]}</figcaption></figure>
    <figure class="st-phone"><div class="st-iphone"><div>{img("issue-phone.jpg")}</div></div><figcaption>{D["devices"][2]}</figcaption></figure>
  </div>
</section>

<section class="st-ch st-right">
  <h2 class="st-h" data-ul>{A["h2"]}</h2>
  <div class="st-agents">
    <div><p class="st-text">{A["text"]}</p>
      <div class="st-ask"><p class="st-q">{A["ask"]}</p><p class="st-a">{A["answer"]}</p><p class="st-fine">{A["plain"]}</p></div></div>
    <figure>{img("fleet-small.jpg")}<figcaption>{A["fleet"]}</figcaption></figure>
  </div>
</section>

<section class="st-ch st-right">
  <h2 class="st-h" data-ul>{T["h2"]}</h2>
  <div class="st-g3">
    <div class="st-team st-span2">
      <svg class="st-spokes" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M50 50L22 22M50 50L78 24M50 50L24 78M50 50L76 79"/></svg>
      {people}
      <div class="st-brain"><i aria-hidden="true"></i><span>{T["brain"]}</span></div>
    </div>
    <div><p class="st-text">{T["text"]}</p><p class="st-fine">{T["fine"]}</p></div>
  </div>
</section>

<section class="st-yours st-g3">{yours}</section>

<section class="st-end st-last" id="get">
  <div class="st-ringed" data-ring><i class="st-ring" aria-hidden="true"></i>
    <h2>{LAST["h2"]}</h2><p class="st-sub">{LAST["sub"]}</p>{get("st-big")}<p class="st-fine">{LAST["fine"]}</p></div>
</section>'''


# ---------------------------------------------------------------------------------------------------------------------
# The other pages are written with one small vocabulary: a headline, sections whose headlines alternate sides (so the
# line can snake), and in a section text beside a picture or a list of rows, text in two columns, or a grid.

class Page:
    def __init__(self):
        self.out, self.k = [], 0

    def h1(self, title, sub):
        self.out.append(f'<section class="st-top"><h1 data-ul="14">{title.replace(chr(10), "<br>")}</h1><p class="st-lede">{sub}</p></section>')

    def sec(self, title, id=None):
        right = self.k % 2 == 0
        self.k += 1
        self.close()
        mark = f' id="{id}"' if id else ""
        self.out.append(f'<section class="st-sec{" st-right" if right else ""}"{mark}><h2 class="st-h2" data-ul>{title.replace(chr(10), "<br>")}</h2>')
        self.open = True

    open = False

    def close(self):
        if self.open:
            self.out.append("</section>")
        self.open = False

    def body(self, paras, visual=""):
        text = "".join(f"<p>{p}</p>" for p in paras)
        self.out.append(f'<div class="st-body"><div class="st-prose">{text}</div><div class="st-vis">{visual}</div></div>')

    def wide(self, paras):
        self.out.append('<div class="st-wide">' + "".join(f"<p>{p}</p>" for p in paras) + "</div>")

    def shot(self, name, cls=""):
        return f'<figure class="{cls}">{img(name)}</figure>'

    def rows(self, items):
        return '<div class="st-rows">' + "".join(f"<div><h3>{t}</h3><p>{d}</p></div>" for t, d in items) + "</div>"

    def grid(self, items, cols=2, cls=""):
        cells = []
        for one in items:
            if isinstance(one, str):
                cells.append(f"<li><p>{one}</p></li>")
            else:
                t, d, *more = one
                button = f'<a class="st-btn{"" if more[2] else " st-out"}" href="{more[1]}"{" download" if more[1].startswith("/download/") else ""}>{more[0]}</a>' if more else ""
                cells.append(f"<li><h3>{t}</h3><p>{d}</p>{button}</li>")
        self.out.append(f'<ul class="st-grid st-c{cols} {cls}">{"".join(cells)}</ul>')

    def quote(self, text):
        self.out.append(f'<p class="st-quote">{text}</p>')

    def raw(self, text):
        self.out.append(text)

    def end(self):
        self.close()
        return "\n".join(self.out) + "\n" + call()


def how():
    p = Page()
    p.h1("How Spaces\nworks", "Spaces is a desktop app whose own scripts are open to the agent inside it. You ask in a chat, the agent rewrites part of the app, checks the result out of sight, and only then changes the window in front of you.")
    p.sec("It starts as an empty window.")
    p.body(["The first time you open Spaces there is a sidebar with nothing in it, and a chat.", "Then you say what you want to keep, or keep an eye on. Type it, and drop the files or photos it should work from anywhere on the window."],
           p.rows([("ChatGPT", "Sign in with the plan you already pay for."), ("Claude", "Your Claude plan, through Claude Code."), ("GitHub Copilot", "Your Copilot plan."), ("An API key", "From Anthropic, Gemini, OpenRouter, Mistral and others.")]))
    p.sec("Your request becomes an edit to the app.")
    p.body(["Everything the window draws is a script in a git repository on your computer: the sidebar, the chat, the theme, every space.", "The agent works on a copy of those scripts, never on the ones your window is running. Once written, a space opens without calling a model."],
           p.rows([("A view", "The script that draws the space."), ("Its data", "What the space shows, kept in one store all spaces share."), ("An updater", "Only when the space should stay current."), ("A note", "What the space is for and how work is done there.")]))
    p.sec("It is checked before you see it.")
    p.body(["When the agent is done it publishes. Publishing draws every view the change reaches, out of sight. If one fails, nothing reaches your window, and the agent is told why and fixes it.", "Then it looks: the app draws the new space into a picture only the agent sees, and the agent reads it for text that is cut off or a card that is empty before it answers you."], p.shot("issue.jpg"))
    p.sec("A space keeps itself current.")
    p.body(["A space that shows something from outside gets an updater: plain code the agent writes once. It fetches from files, web pages, the command-line tools you use or MCP servers, and writes the space's data.", "A run calls no model, so it costs nothing from your plan."],
           p.rows([("On a schedule", "From every minute to set times of day, while the app is open."), ("At launch", "Once, if its time passed while the app was closed."), ("With a command", "It can follow a log file while a long command runs."), ("When it fails", "The space says so, and one press has the agent fix it.")]))
    p.sec("Buttons run your own commands.")
    p.body(["A space can carry buttons for what you do after reading it. A button runs a command you already use in a terminal, with fields for what changes each time.", "Another kind of button hands the work to the agent without leaving the space. When the agent needs a decision, it asks with a card of answers at the bottom of the window."], p.shot("release.jpg"))
    p.sec("Pages, links, and spaces that work together.")
    p.body(["What has more to it than a row gets a page of its own: a pull request, a customer, a day of a trip. The way back stands above the page's title, and finds the list as you left it.", "All spaces share one store of data, so they work together. A release can tick an item when its pull request merges, and a to-do space can plan your day into the calendar."], p.shot("pull-requests.jpg"))
    p.sec("Spaces hold spaces, and point at folders.")
    p.body(["A space can hold spaces: your job, a project in it, a release of that project. A space can point at a folder on your disk, with notes on how work is done there, so a question asked anywhere reaches the right place.", "Tell it something once and the agent writes it into those notes, or into the skills it reads every time."],
           p.rows([("Atlas", "The web app and its API, in a folder on your disk."), ("Told once", "Tests need Docker running."), ("Told once", "Deploy with ./deploy.sh, staging first."), ("Told once", "Never push on Fridays.")]))
    p.sec("A long task gets a space of its own.")
    p.body(["Hand the agent a fix, a piece of research or a release, and before it starts it makes a space for the job.", "You follow the work there instead of in the chat, and it stays as the record when the job is done."],
           p.rows([("The steps", "Find the cause, reproduce it in a test, fix it, release."), ("What it found", "Each finding in a line, the severe ones first."), ("What it decided", "Each choice, with why."), ("What it checked", "The tests and runs that passed.")]))
    p.sec("Any change can be undone.")
    p.wide(["One sentence can restyle the whole app: the theme, the components and the design rules the agent follows afterwards. One space can have a look of its own.", "Tell the agent what is off and it fixes the space in place. Every change is a commit, and any of them can be taken back, all the way to the empty window."])
    return p.end()


def examples():
    p = Page()
    p.h1("What a sentence\nturns into", "Fourteen spaces, each as the sentence that asked for it: seven for work and seven for the rest of the day.")
    p.sec("At work, from what the team already has.")
    p.body(["Spaces that read from the gh command, a calendar, an export or a folder."], p.shot("fleet.jpg"))
    p.grid(["List my team's open pull requests with the gh command, failing checks first.", "Show today's CI runs on main, with a button that reruns a failed one.", "Each morning, chart signups from the analytics export against last week.", "Show today's meetings from my calendar, with what I promised each person last time.", "From the error log export, show which errors grew the most this week.", "Keep the checklist for the 2.4 release and tick an item when its pull request merges.", "I'll drop invoices in here. Total them by client and show which are unpaid."], 2, "st-said")
    p.sec("The rest of the day, from your own files.")
    p.body(["Spaces that read from your own files, or from what you tell them."], p.shot("budget.jpg"))
    p.grid(["Read the CSVs my bank exports into Downloads and show where this month went.", "Chart my sleep from the Health export, two weeks at a time.", "I'll tell you what I eat. Keep count against 2,100 kcal and 130 g of protein.", "Keep my reading list and how far I am in each book.", "Count down to Lisbon and keep the checklist next to it.", "From my timer's CSV, show which hours of the week I get deep work done.", "Track four habits and show each one's streak."], 2, "st-said")
    p.sec("A first sentence that works.")
    p.quote("Read the CSVs my bank exports into Downloads every morning at 08:00, and put what is left of the budget first.")
    p.grid([("Name the source", "The agent builds from what it can read. Say which folder, export, command or site holds the facts."), ("Say how often", "A space with a schedule keeps itself current. One without is filled once, or when you tell it."), ("Say what comes first", "A page has one thing at the top. Tell it what you look for when you open it.")], 3)
    return p.end()


def devices():
    p = Page()
    p.h1("Your Spaces on\nevery device", "Your spaces live on one computer. Pair an iPhone, another Mac, a Windows PC or a Linux machine, and each becomes a window of it, connected directly over your network or Tailscale.")
    p.sec("One computer holds your Spaces.")
    p.body(["Every computer running Spaces has a brain: the part that keeps your spaces, their data and your conversations, and runs the agent and the updaters.", "Pair another device and it becomes one more window of that same brain. A question typed on the phone is answered by the agent on your Mac, with that computer's AI account, folders and commands."], p.shot("states-window.jpg"))
    p.sec("What you press happens\nwhere you press it.")
    p.body(["A paired device is not a remote control. The brain holds the state, and the window you press in does the act.", "Open a file from the phone and it opens on the phone. A download lands in that device's Downloads, and a link opens in its own browser. Nothing pressed on one screen pops up on another.", "What is shared is what the spaces hold: a ticked item, a message to the agent, a new space. It is on every window within about a second."], p.shot("release-phone.jpg", "st-tall"))
    p.sec("Pairing takes a minute.")
    p.body(["Both ways start in Settings, under Devices, on the computer that holds your Spaces.", "Each device can be renamed, and forgotten in the same place. A forgotten device is cut off at once."],
           p.rows([("An iPhone", "Show the code, point the iPhone's Camera at it, and tap the Spaces link that shows over it."), ("Another computer", "Copy a link, open it on the other computer, and press Connect."), ("Both, one menu away", "That window keeps its own spaces too. The sidebar switches between them."), ("On your wrist", "Every space has a glance on the Apple Watch, and you can talk to the agent by voice.")]))
    p.sec("What travels, and what stays put.")
    p.body(["A paired device talks to the computer directly. There is no relay and no server of anyone's in between, so the computer must be on with Spaces open."],
           p.rows([("Kept on the device", "A copy of the app's scripts, so it can draw your spaces, and the pictures among your uploads."), ("Stays on the computer", "The database, the conversations and your keys."), ("Sealed", "Every message is encrypted with a key only the two of them hold."), ("No roles", "A paired device can do nearly everything the computer's own window can. Pair only devices, and people, you trust.")]))
    return p.end()


def data():
    p = Page()
    p.h1("Your data", "Spaces has no account and no server of its own. Your spaces live in a folder on the computer that holds them, and this page lists everything that leaves it, with who receives it.")
    p.sec("Everything is in one folder.")
    p.body(["The folder belongs to the computer that holds your Spaces. Read it in any editor, and include it in your own backups."],
           p.rows([("The app and every space", "Plain files in a git repository, with the full history of every change."), ("Data and conversations", "A local database in the same folder."), ("Keys", "You type a key into a card that hides it. It is kept outside the history, and the agent is told only that it is there."), ("Files and photos", "The app keeps its own copy of each one you attach."), ("Logs and crash reports", "Text files. They are not sent anywhere.")]))
    p.sec("What leaves the computer.", id="leaves")
    p.body(["Each line is something Spaces sends, or something you or the agent set it to send.", "What a provider does with what it receives is set by your agreement with that provider, not by Spaces."],
           p.rows([("What you ask the agent", "Goes to the AI provider you connected."), ("What a space fetches", "Its updater calls the sites and services you asked it to read."), ("A web search", "Goes to the search service, without your private data in the query."), ("The update check", "On a Mac, a request to usespaces.app for a signed file that says which version is newest.")]))
    p.sec("What the project receives.")
    p.wide(["Nothing you build, type or store. Spaces has no account and no analytics, and its crash reports stay on your computer.", "The update check carries the app's version and nothing about you. This website sets no cookies and loads nothing from other sites."])
    p.sec("Take it with you, or remove it.")
    p.wide(["Your spaces are plain files and a database. The app's history is a git repository you can open with git, and a space can be exported as a PDF.", "Uninstalling the app leaves your spaces where they are, so you can come back. To remove them too, delete the folder."])
    return p.end()


def source():
    p = Page()
    p.h1("Open source", 'Spaces is under the Apache License 2.0. The window, the brain and the app that run on your computer are in <a href="/github">one public repository</a> you can read, build and change.')
    p.sec("Why it is open.")
    p.wide(["Software is made for the middle of a bell curve. A product team decides what most people need, ships it, and everyone else lives with features they never touch while the one thing they need is missing.", "Spaces turns that around. Building now costs a sentence, so the opinions in your software can be yours: the sidebar, the chat, the theme and every space are files the agent changes when you ask."])
    p.sec("Three parts in one repository.")
    p.body(["The app in your folder begins as the repository's seed. Each change you ask for is a commit on top of it, and each new version of Spaces is merged in, keeping yours."],
           p.rows([("The kernel, in Rust", "Opens the window, runs the scripts, starts the brain and finds the way back when a script breaks. The only part scripts cannot change."), ("The brain, in TypeScript", "Holds the conversations and the data of your spaces, runs the agent, the updaters and the commands, and pairs other devices."), ("The app, in JavaScript", "The window, the chat, the theme and every space, drawn as native elements. Copied into your folder at the first start; from then on that copy is yours.")]))
    p.sec("Use it, change it, ship it, sell it.")
    p.wide(["The licence also gives you a patent licence from those who contribute, and asks that you keep the licence and the notices with what you share.", "The name Spaces, the address usespaces.app and the ring icon are not part of the licence. A changed build you hand to other people gets another name and another icon."])
    p.sec("Where it stands.")
    p.body(["Spaces is early software, built in public by one person, on two young runtimes.", "Issues and pull requests are welcome. For anything larger than a fix, open an issue first. Report a security flaw privately, on the repository's page under Security."],
           p.rows([("Mac", "Signed and notarized by Apple, and updates itself."), ("Windows", "An early build."), ("Linux", "Tried on Fedora. It does not update itself yet."), ("iPhone", "In TestFlight.")]))
    return p.end()


def get_page():
    B = kit.BUILD
    p = Page()
    p.h1("Download\nSpaces", f'Free for Mac, Windows and Linux, with an iPhone app in TestFlight. Version {B["version"]}, {download.day(B["date"])}.')
    p.sec("Pick your system.")
    p.grid([("Mac", f'Apple silicon, macOS 13.5 or later. A {B["mac"]["size"]} disk image, signed and notarized by Apple. It looks for new versions by itself. It does not run on Intel Macs.', "Download for Mac", B["mac"]["url"], True),
            ("Windows", f'Windows 10 or 11, 64-bit. A {B["windows"]["size"]} installer that asks for no administrator. An early build: SmartScreen may stop it once.', "Download for Windows", B["windows"]["url"], False),
            ("Linux", f'x86_64 with Vulkan, GTK 3 and WebKitGTK 4.1. A {B["linux"]["size"]} tarball, tried on Fedora. It does not update itself yet.', "Download for Linux", B["linux"]["url"], False),
            ("iPhone", "iOS 17 or later, through TestFlight. A window of your computer's Spaces, paired with a code its camera scans.", "Join the beta", kit.TESTFLIGHT, False)], 4, "st-systems")
    p.sec("Bring the AI you already pay for.")
    p.body(["Besides the computer you need one AI account. Spaces has no account of its own and costs nothing; your provider's limits and charges apply.", "You can sign in to more than one Claude or ChatGPT account, a work plan and a personal one, and set a space to run on either."],
           p.rows([("ChatGPT", "Your ChatGPT plan."), ("Claude", "Your Claude plan, through Claude Code."), ("GitHub Copilot", "Your Copilot plan."), ("An API key", "From Anthropic, Gemini, OpenRouter, Mistral, Grok, Groq or others.")]))
    p.sec("What changed lately.")
    p.wide([f'Version {B["version"]} came out on {download.day(B["date"])}. A Mac finds a new version by itself; on Windows and Linux, download it again from this page.',
            'Every version\'s notes are in <a href="/changelog/">What\'s new</a>, and the files of each version are on <a href="/github/releases">GitHub</a>.'])
    return p.end()


def questions():
    p = Page()
    p.h1("Questions,\nanswered", "What you need, what it costs, where your work is kept, and what happens when something goes wrong.")
    for name, items in trust.groups():
        p.sec(name + ".")
        p.grid([(q, a) for q, a in items], 2)
    return p.end()


SYSTEMS = {"m": "Mac", "w": "Windows", "l": "Linux"}


def changes():
    C = download.CHANGES
    p = Page()
    p.h1(C["heading"], C["lede"])
    rows = "".join(
        f'<article><div><h2>{version}</h2><p>{download.day(date)}</p><p>{", ".join(SYSTEMS[s] for s in systems)}</p></div><p>{notes}</p></article>'
        for version, date, systems, notes in C["versions"])
    p.raw(f'<section class="st-versions">{rows}<p class="st-files">{C["files"]}</p></section>')
    return p.end()


def missing(pages):
    p = Page()
    p.h1("Nothing here", "There is no page at this address. The ones that exist are below.")
    p.raw('<section class="st-sec">')
    p.grid([(f'<a href="{one["path"]}">{one["name"]}</a>', one["summary"]) for one in pages], 2)
    p.raw("</section>")
    return p.end()


BODY = {"/how-it-works/": how, "/examples/": examples, "/devices/": devices, "/download/": get_page, "/privacy/": data,
        "/open-source/": source, "/questions/": questions, "/changelog/": changes}
