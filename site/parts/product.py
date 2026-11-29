# product: what Spaces is and does, shown. The first page's sections `does` (the six kinds of space, then the look),
# `examples` (spaces with the sentence that made each) and `how` (what happens after you press return), and the pages
# /how-it-works/ and /examples/.
#
# Every line traces to the repository: README.md ("What a space can be", "How it is built"), seed/prompts/app.md
# (spaces, pages and links, web pages, updaters, commands, long tasks, the notch, accounts, adding to the brain),
# seed/DESIGN.md (the notch's states, the published mark, motion), seed/notch.js ("Ask anything", "Working",
# "Needs your answer", "Done"), seed/ui.js (`freshness`: "Updated 5m ago", "Not updating", "Have it fixed"),
# seed/lib/command.js (Running with the time and a Stop), seed/chat.js ("Worked for", "Published", Undo, ⌥⌘Z),
# src/kernel.rs ("Undo Last Change to the App"), seed/settings/app.js (Start over), seed/home.js ("What should we
# build?" and its four ideas), seed/settings/agent.js (Cua Driver), seed/main.js ("Runs on…").
#
# Words first, in named tables; then the data the pictures are drawn from (all invented: the company Atlas, its
# product Tern, the people mara-lind, theo-brandt, ines-okafor and jon-vale); then the markup. Every class is pd-.
import math

import draw
from parts import kit
from parts.kit import ic

# ---------------------------------------------------------------------------------------------------------------------
# Words: the first page, `does`

DOES = {
    "heading": 'Whatever you come back to,<br class="wide"> in one sidebar',
    "sub": "A space is what you asked for, built into the app. These six belong to one person: a list they talk to, a "
           "page that updates itself, a row of buttons, a recipe with pages, a slide deck and a job the agent is doing.",
    "kinds": [  # (scene, what kind of space, the outcome, the mechanism)
        ("groceries", "Something you keep", "A list you keep by talking to it",
         "Say what you bought, ate or read, or drop in a photo. The agent writes it into the space, and the space draws "
         "it. Here it read Thursday's risotto in Recipes and added what was missing, because spaces share one store of data."),
        ("commute", "Something that keeps itself current", "Current before you look",
         "An updater is plain code the agent writes once. It runs on a schedule, from every minute to set times of day, "
         "and calls no model. A dot marks what changed while you were elsewhere, and it can send a notification."),
        ("deploys", "Something that does work", "Your commands, behind a button",
         "A button runs the command you would type in a terminal, with fields for what changes each time. Another hands "
         "the job to the agent without leaving the space."),
        ("recipe", "Something with depth", "Pages, and links between spaces",
         "A recipe gets a page of its own, reached from the list, with a way back above its title. A link can lead to "
         "another space and back again."),
        ("deck", "A web page of its own", "Pixels when it needs them",
         "For a slide deck, a canvas, video or WebGL, a space carries a web page of its own, drawn inside it. The rest of "
         "the space stays the app."),
        ("task", "The page of a long task", "A long job gets a page you can follow",
         "Hand the agent a fix, a piece of research or a release and it makes a space for it, then keeps the steps, what "
         "it found and what it decided current there. The notch above says what it is doing now."),
    ],
}

LOOKS = {
    "heading": "One sentence restyles all of it",
    "sub": "Ask for a look and the agent rewrites the theme, the components and the design rules it follows, so what "
           "it builds afterwards matches. One space can wear a look of its own, and light and dark follow your system.",
    "said": [("soft", "I want it soft and pink"), ("paper", "Like a serious newspaper"), ("comic", "Playful and loud, like a comic")],
}

# Words: the first page, `examples`

EXAMPLES = {
    "heading": 'Each of these started<br class="wide"> as one sentence',
    "sub": "The sentence is on top, and under it the space it became, with where its facts come from. The numbers are "
           "invented; the layouts are the kind the agent builds.",
    "more": ("Fourteen spaces, at work and at home", "/examples/"),
    "you": "You asked",
}

# What each example was asked for, and where its facts come from: (sentence, source).
SAID = {
    "money": ("Read the CSVs my bank exports into Downloads and show where this month went.", "~/Downloads, each new CSV"),
    "sleep": ("Chart my sleep from the Health export, two weeks at a time.", "Health export · each morning"),
    "diet": ("I'll tell you what I eat. Keep count against 2,100 kcal and 130 g of protein.", "What you tell it, or a photo"),
    "reading": ("Keep my reading list and how far I am in each book.", "What you tell it"),
    "trip": ("Count down to Lisbon and keep the checklist next to it.", "What you tell it"),
    "focus": ("From my timer's CSV, show which hours of the week I get deep work done.", "~/Timer/sessions.csv · hourly"),
    "habits": ("Track four habits and show each one's streak.", "Ticked each day"),
    "prs": ("List my team's open pull requests with the gh command, failing checks first.", "gh pr list · every 5 min"),
    "ci": ("Show today's CI runs on main, with a button that reruns a failed one.", "gh run list · every 5 min"),
    "signups": ("Each morning, chart signups from the analytics export against last week.", "analytics export · 08:00"),
    "meetings": ("Show today's meetings from my calendar, with what I promised each person last time.", "Calendar feed · every 15 min"),
    "errors": ("From the error log export, show which errors grew the most this week.", "errors export · 09:00"),
    "release": ("Keep the checklist for the 2.4 release and tick an item when its pull request merges.", "gh · every 15 min"),
    "invoices": ("I'll drop invoices in here. Total them by client and show which are unpaid.", "PDFs you drop in"),
}

# Words: the first page, `how`

HOW = {
    "heading": 'What happens after<br class="wide"> you press return',
    "sub": "The agent edits the app's own scripts in a copy, checks the result out of sight, and only then changes the "
           "window you are looking at. Every change can be taken back.",
    "more": ("The whole loop, chapter by chapter", "/how-it-works/"),
    "steps": [
        ("You say what you want", "Type it, and drop in the files or photos it should work from. The agent may ask a "
                                  "question or two back."),
        ("It is built and checked out of sight", "The agent writes the space in a copy of the app. Publishing draws "
                                                 "every changed view where you cannot see it, and the agent looks at a "
                                                 "picture of its own work before it answers."),
        ("It moves into your sidebar", "A change that passed is in your window at once, marked for a moment in green. "
                                       "Undo is under the answer, and any change can be taken back."),
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Words: /how-it-works/

WORKS = {
    "title": "How Spaces works: ask, check out of sight, publish, undo",
    "description": "How Spaces turns a sentence into part of the app: its agent edits the app's own scripts, checks "
                   "every view out of sight, then publishes. Any change undoes.",
    "summary": "The loop from a sentence to a published space, and everything a space can be: updaters, buttons, pages, "
               "nesting, long tasks, the notch, undo, looks, the agent's reach and your AI accounts.",
    "heading": "How Spaces works",
    "lede": "Spaces is a desktop app whose own scripts are open to the agent inside it. You ask in a chat, the agent "
            "rewrites part of the app, checks the result out of sight, and only then changes the window in front of you.",
    "chapters": [  # (id, heading, paragraphs, picture)
        ("empty", "It starts as an empty window", [
            "The first time you open Spaces there is a sidebar with nothing in it, and a chat. You connect one AI "
            "account: a ChatGPT plan, GitHub Copilot, a Claude plan through Claude Code, or an API key.",
            "Then you say what you want to keep, or keep an eye on. Type it, and drop the files or photos it should work "
            "from anywhere on the window.",
        ], "empty"),
        ("edit", "Your request becomes an edit to the app", [
            "Everything the window draws is a script in a git repository on your computer: the sidebar, the chat, the "
            "theme, every space. The agent works on a copy of those scripts, never on the ones your window is running.",
            "A space is a few files: a view that draws it, the data it shows, and when it should stay current, an "
            "updater. A note says what it is for and how work is done there. Once written, a space opens without "
            "calling a model.",
        ], "files"),
        ("checked", "It is checked before you see it", [
            "When the agent is done it publishes. Publishing draws every view the change reaches, out of sight. If one "
            "fails, nothing reaches your window, and the agent is told why and fixes it.",
            "Then it looks: the app draws the new space into a picture that only the agent sees, and the agent reads it "
            "for text that is cut off or a card that is empty before it answers you.",
        ], "checked"),
        ("current", "A space keeps itself current", [
            "A space that shows something from outside gets an updater: plain code the agent writes once, which fetches "
            "from files, web pages, the command-line tools you use, or MCP servers, and writes the space's data.",
            "It runs on the schedule you asked for, from every minute to set times of day, while the app is open, and "
            "once at launch if its time passed while the app was closed. It can also follow a log file while a long "
            "command runs. A run calls no model, so it uses none of your AI plan.",
            "A dot marks a space whose data changed while you were elsewhere, and a space can send a notification. If "
            "an update fails, the space says so, and one press has the agent fix it.",
        ], "commute"),
        ("buttons", "Buttons run your own commands", [
            "A space can carry buttons for what you do after reading it. A button runs a command you already use in a "
            "terminal, with fields for what changes each time: the branch to deploy, the message of a commit.",
            "Another kind of button hands the work to the agent without leaving the space. When the agent needs a "
            "decision, it asks with a card of answers at the bottom of the window.",
        ], "deploys"),
        ("depth", "Pages, links, and spaces that work together", [
            "What has more to it than a row gets a page of its own: a recipe, a day of a trip, a project. The way back "
            "stands above the page's title, and finds the list as you left it.",
            "All spaces share one store of data, so they work together. A recipe can add what is missing to the "
            "groceries, and a to-do space can plan your day into the calendar space.",
        ], "recipe"),
        ("nest", "Spaces hold spaces, and point at folders", [
            "A space can hold spaces: your job, a project in it, a release of that project. A space can point at a "
            "folder on your disk, with notes on how work is done there, so a question asked anywhere reaches the right "
            "place and works in the right folder.",
            "Tell it something once (tests need Docker, never push on Fridays) and the agent writes it into those notes, "
            "or into the skills it reads every time.",
        ], "nest"),
        ("task", "A long task gets a space of its own", [
            "Hand the agent a fix, a piece of research or a release, and before it starts it makes a space for the job. "
            "There it keeps the steps, what it found, what it decided and what it checked, as the work goes.",
            "You follow the work there instead of in the chat, and it stays as the record when the job is done.",
        ], "task"),
        ("notch", "The notch: the agent, from inside any space", [
            "From the top of every space hangs the notch. Closed, it says what the agent is doing there: ready to be "
            "asked, working and for how long, waiting on your answer, or done. Under the pointer it opens to the "
            "space's own conversation.",
            "On a Mac the app's ring also sits in the menu bar, and opens a small chat from anywhere.",
        ], "notch"),
        ("undo", "Every change can be undone", [
            "Each publish is a step in the app's history. The answer that made a change ends with an Undo, and Undo Last "
            "Change in the Edit menu (⌥⌘Z) takes back the newest step from anywhere. An older change can be taken back "
            "on its own.",
            "Settings has Start over, which returns the app to how it shipped. A new version of Spaces is merged into "
            "your copy, so what you and the agent changed stays.",
        ], "history"),
        ("look", "The look is yours", [
            "One sentence restyles the whole app: the agent rewrites the theme, the components and the design rules it "
            "follows, so the spaces built afterwards match.",
            "One space can wear a look of its own, even a moving background, and the app follows your system's light or "
            "dark setting.",
        ], "looks"),
        ("reach", "The agent reaches further, and you can extend it", [
            "The agent can search the web, use the MCP servers you add, and on a Mac work in your other apps through "
            "Cua Driver, a free open-source tool Spaces offers to install the first time it is needed.",
            "The agent itself is part of the app, so it changes by asking too: a tool of its own, a standing "
            "instruction, a check before or after any step. Ask for an approval before every git push, a move to "
            "another account when one runs out, or a second model that reads every answer. None of these ship built in.",
        ], "reach"),
        ("accounts", "Your AI account, or several", [
            "Spaces runs on the account you already have: a ChatGPT plan, GitHub Copilot, a Claude plan through Claude "
            "Code, or an API key from Anthropic, Google Gemini, OpenRouter, Mistral, xAI Grok, Groq and others. Spaces "
            "has no account of its own and costs nothing; the provider's limits and charges apply.",
            "More than one Claude and ChatGPT account can be signed in at once, such as a work plan and a personal one, "
            "and a space can be set to run on one of them.",
        ], "accounts"),
        ("devices", "On your other devices too", [
            "The computer that holds your Spaces can be opened from an iPhone, another Mac, a Windows PC or a Linux "
            "machine, paired directly with it. Each becomes a window of the same spaces.",
        ], "phone"),
    ],
    "devices_link": ("How devices and sharing work", "/devices/"),
    "glance_heading": "Spaces at a glance",
}

# The facts, one per line, for people who skim and for machines that quote.
FACTS = [
    ("What it is", "A desktop app that starts as an empty window with a chat. An agent inside it rewrites the app's own "
                   "scripts to add what you ask for, as pages in the sidebar called spaces."),
    ("Runs on", "Mac with Apple silicon (macOS 13.5 or later), Windows 10 and 11 (64-bit), and Linux (x86_64). An iPhone "
                "app in TestFlight pairs with a computer as a window of it."),
    ("AI", "Your own account: a ChatGPT plan, GitHub Copilot, a Claude plan through Claude Code, or an API key from "
           "Anthropic, Google Gemini, OpenRouter, Mistral, xAI Grok, Groq and others. Several Claude and ChatGPT accounts "
           "can be signed in at once."),
    ("Price", "Free, with no account of its own. The AI provider's limits and charges apply."),
    ("What a space can be", "A list or log you keep, a page that updates itself, buttons that run your commands, pages "
                            "for records with links between spaces, a web page of its own, or the page of a long task."),
    ("Staying current", "Each space's updater runs on a schedule while the app is open, or follows a log file, as plain "
                        "code that calls no model."),
    ("Sources", "Files and folders, web pages, command-line tools, MCP servers, and on a Mac, other apps through Cua Driver."),
    ("Safety net", "Every change is checked out of sight before it is shown, and any change can be undone, back to the "
                   "app as it shipped."),
    ("Where things live", "A folder on the computer that holds your Spaces: the app's scripts with their full history, "
                          "and a local database for data and conversations."),
    ("Interface", "Native, drawn on the GPU with GPUI from a small Rust kernel. A space can still hold a web page of its own."),
    ("Licence", "Open source, under the Apache License 2.0."),
]

# Words: /examples/

SHOWN = {
    "title": "Examples: 14 spaces and the sentence that made each",
    "description": "Fourteen things to ask Spaces for, with the sentence you would type: pull requests, CI and a release "
                   "at work; money, sleep, diet and a trip at home.",
    "summary": "Fourteen spaces with the sentence that asks for each, seven for work and seven for the rest of the day, "
               "and how to write a first sentence that works.",
    "heading": "What a sentence turns into",
    "lede": "Fourteen spaces, each under the sentence that asked for it: seven for work and seven for the rest of the "
            "day. The numbers are invented; the layouts are the kind the agent builds.",
    "work": ("At work", "Spaces that read from what a team already has: the gh command, a calendar, an export, a folder."),
    "life": ("The rest of the day", "Spaces that read from your own files, or from what you tell them."),
    "tips_heading": "A first sentence that works",
    "tips_sub": "You can always ask for a change afterwards. These three get you closer on the first try.",
    "tips_said": "Read the CSVs my bank exports into Downloads every morning at 08:00, and put what is left of the budget first.",
    "tips": [  # (what to do, why, the words of the sentence above it marks)
        ("Name the source", "The agent builds from what it can read. Say which folder, export, command or site holds the facts.",
         "the CSVs my bank exports into Downloads"),
        ("Say how often", "A space with a schedule keeps itself current. One without is filled once, or when you tell it.",
         "every morning at 08:00"),
        ("Say what comes first", "A page has one thing at the top. Tell it what you look for when you open it.",
         "what is left of the budget first"),
    ],
}


# ---------------------------------------------------------------------------------------------------------------------
# Data the pictures are drawn from. All of it is invented.

# One person's sidebar, which every picture of `does` shares: (depth, icon, name, id). The id is the scene that
# selects it.
TREE = [
    (0, "heart", "Life", "life"),
    (1, "shopping-cart", "Groceries", "groceries"),
    (1, "chef-hat", "Recipes", "recipe"),
    (1, "sunrise", "Morning", "commute"),
    (0, "map", "Atlas", "atlas"),
    (1, "rocket", "Tern", "deploys"),
    (2, "wrench", "Fix board sync", "task"),
    (1, "presentation", "Quarterly review", "deck"),
]
CHATS = [("Add what Thursday's risotto needs", "2m"), ("Why is the S5 always late?", "1h"), ("Draft the 2.4 notes", "3h")]
MARKS = {"commute": "dot", "task": "run"}  # the ends of rows: a dot (news) or the spinner (the agent is working there)

GROCERIES = [  # (aisle, [(item, amount, new from a recipe, in the basket)])
    ("Produce", [("Lemons", "3", True, False), ("Thyme", "1 bunch", True, False), ("Spinach", "1 bag", False, False),
                 ("Tomatoes", "500 g", False, False), ("Bananas", "6", False, False), ("Apples", "6", False, True),
                 ("Garlic", "1 head", False, True)]),
    ("Dairy and eggs", [("Parmesan", "200 g", True, False), ("Oat milk", "2 l", False, False), ("Greek yoghurt", "500 g", False, False),
                        ("Butter", "250 g", False, False), ("Eggs", "12", False, True), ("Mozzarella", "2", False, True)]),
    ("Pantry", [("Arborio rice", "500 g", True, False), ("Coffee beans", "1 kg", False, False), ("Chickpeas", "2 tins", False, False),
                ("Olive oil", "1 l", False, False), ("Rye bread", "1 loaf", False, True), ("Oats", "1 kg", False, True),
                ("Honey", "1 jar", False, True)]),
]

DEPARTURES = [("S5", "Central", "08:19", "+4 min", "warn", "2"), ("Bus 31", "Old Town", "08:22", "on time", "ok", "B"),
              ("S5", "Central", "08:34", "on time", "ok", "2"), ("S7", "Harbour", "08:41", "cancelled", "bad", "3")]
RAIN = [0, 0, 5, 5, 10, 10, 10, 20, 30, 60, 80, 85, 70, 40, 20, 10]  # 07:00 to 22:00, the chance of rain each hour

RUNS = [("Deploy", "production", "main", "jon-vale", "09:20", "ok", "48 s"),
        ("Tests", "", "main", "you", "09:12", "ok", "3 min"),
        ("Deploy", "staging", "cursor-sync", "mara-lind", "08:51", "bad", "health check"),
        ("Tests", "", "cursor-sync", "mara-lind", "08:44", "ok", "3 min"),
        ("Deploy", "production", "main", "theo-brandt", "Tue", "ok", "51 s")]
LOG = ["Building tern-web from main at a41c9e2", "Built in 31 s", "Uploading 214 files to staging", "Waiting for /api/status"]

RECIPE = {
    "ingredients": [("Arborio rice", "320 g", False), ("Parmesan", "80 g", False), ("Lemons", "2", False),
                    ("Thyme", "4 sprigs", False), ("Butter", "40 g", True), ("Vegetable stock", "1.2 l", True),
                    ("Shallots", "2", True), ("White wine", "1 glass", True)],
    "method": ["Soften the shallots in half the butter, then toast the rice for two minutes.",
               "Add the wine, then the hot stock a ladle at a time, stirring, for about 18 minutes.",
               "Off the heat, beat in the rest of the butter, the parmesan, and the zest and juice of a lemon.",
               "Rest it for two minutes. Serve with thyme and more zest."],
}

SLIDES = ["Tern this quarter", "People", "Boards", "What shipped", "What broke", "Next"]

TASK = {
    "steps": [("Find the cause", "done"), ("Reproduce it in a test", "done"), ("Fix the order of updates", "now"),
              ("Run the tests", ""), ("Open the pull request", "")],
    "found": [("high", "A late cursor overwrites a newer one", "Sync"), ("medium", "The board's version is sent after the cursor", "Sync"),
              ("low", "Reconnect resends every cursor at once", "Socket")],
    "decided": [("Send the version with each cursor", "One message, so they cannot arrive apart"),
                ("Keep the old order behind a flag", "Rolls back without a deploy")],
}

LOOK_WEEK = [("M", 8), ("T", 11), ("W", 6), ("T", 12), ("F", 0), ("S", 5), ("S", 6)]
LOOK_RUNS = [("Thursday", "Tempo, 12 km", "4:31"), ("Tuesday", "Intervals, 11 km", "4:20"), ("Monday", "Easy, 8 km", "5:12")]

# ---------------------------------------------------------------------------------------------------------------------
# The window, as the app draws it: the sidebar of areas and spaces, the sheet, the notch hanging from its top. It is
# real HTML laid out by its own width (a container query), as the app lays a space out by the sheet's: wide, the
# sidebar; narrower, the rail of icons; as narrow as a phone, the sheet alone with the notch at its foot.

def spin(size=12):
    return f'<i class="pd-spin" style="width:{size}px;height:{size}px"></i>'


def side(tree, sel, chats=CHATS, marks=None, new=None):
    marks = MARKS if marks is None else marks
    rows = []
    for i, (depth, glyph, name, key) in enumerate(tree):
        nxt = tree[i + 1][0] if i + 1 < len(tree) else -1
        end = {"dot": '<i class="pd-dot"></i>', "run": spin(11), "new": '<i class="pd-dot ok"></i>'}.get(marks.get(key, ""), "")
        cls = "pd-row" + (" sel" if key == sel else "") + (" new" if key == new else "") + (" parent" if nxt > depth else "")
        rows.append(f'<div class="{cls}" style="--d:{depth}">{ic(glyph, 15)}<span>{name}</span>{end}</div>')
    talk = "".join(f'<div class="pd-chatrow"><span>{t}</span><i>{w}</i></div>' for t, w in chats)
    today = f'<div class="pd-label pd-chats">Today</div>{talk}' if chats else ""
    return f'''<aside class="pd-side">
  <div class="pd-lights"><i></i><i></i><i></i>{ic("panel-left", 15)}</div>
  <div class="pd-row pd-newchat">{ic("square-pen", 15)}<span>New chat</span><kbd>⌘N</kbd></div>
  <div class="pd-label">Spaces</div>{"".join(rows)}{today}
  <div class="pd-grow"></div>
  <div class="pd-row">{ic("settings", 15)}<span>Settings</span><kbd>⌘,</kbd></div>
</aside>'''


def notch(state="ask", words=None):
    """The notch closed, as notch.js draws it for each state."""
    if state == "work":
        inner = f'{spin(11)}<span>Working</span><span class="pd-faint">{words or "1:12"}</span>'
    elif state == "done":
        inner = f'<i class="pd-ok-dot">{ic("check", 9)}</i><span>Done</span>'
    elif state == "wait":
        inner = '<i class="pd-dot warn"></i><span>Needs your answer</span>'
    else:
        inner = f'{ic("sparkles", 12, "ic pd-accent")}<span class="pd-muted">Ask anything</span>'
    return f'<div class="pd-notch">{inner}</div>'


def phonebar(home="heart"):
    """What a phone draws instead of the sidebar and the hanging notch: the round button that
    opens the agent, both floating over the foot of the sheet (seed/DESIGN.md, Layout)."""
    return f'<div class="pd-phonebar"><span class="pd-ask">{ic("sparkles", 15)}</span></div>'


def frame(inner, cls="", label=""):
    """A picture drawn at its design size (--pd-w in product.css) and scaled to the column by product.js."""
    aria = f' role="img" aria-label="{label}"' if label else ' aria-hidden="true"'
    return f'<div class="pd-frame {cls}"{aria}><div class="pd-scale">{inner}</div></div>'


def win(sheet, sel=None, tree=TREE, top=None, cls="", over="", chats=CHATS, marks=None, new=None, label="", home="heart"):
    """A window: `sheet` is what the sheet holds, `top` what hangs from its top (the notch), `over` what lies over the
    whole picture (a notification)."""
    top = notch() if top is None else top
    inner = f'''<div class="pd-win">
  {side(tree, sel, chats, marks, new)}
  <div class="pd-sheet">{top}<div class="pd-sheet-in">{sheet}</div>{phonebar(home)}</div>
</div>{over}'''
    return frame(inner, f"pd-winframe {cls}", label)


def head(title, sub="", right="", back=None):
    trail = f'<div class="pd-back">{ic("chevron-left", 13)}{back}</div>' if back else ""
    return (f'<div class="pd-head">{trail}<div class="pd-titlerow"><h4>{title}</h4>{right}</div>'
            + (f'<p>{sub}</p>' if sub else "") + "</div>")


def fresh(when):
    return f'<span class="pd-fresh">{ic("refresh-cw", 11)}Updated {when}</span>'


def btn(label, glyph=None, kind="", extra=""):
    return f'<span class="pd-btn {kind}">{ic(glyph, 13) if glyph else ""}{label}{extra}</span>'


def face(who, size=20):
    art = {"mara-lind": "mara", "theo-brandt": "theo", "ines-okafor": "ines", "jon-vale": "jon"}.get(who)
    if art:
        return f'<img class="pd-face" src="/art/{art}.png" alt="" width="{size}" height="{size}" loading="lazy">'
    return f'<span class="pd-face pd-you" style="width:{size}px;height:{size}px">Y</span>'


# ---------------------------------------------------------------------------------------------------------------------
# The six spaces of `does`, each its own layout.

def sc_groceries():
    left = sum(1 for _, items in GROCERIES for *_, got in items if not got)
    got = sum(1 for _, items in GROCERIES for *_, g in items if g)
    aisles = []
    for aisle, items in GROCERIES:
        rows = "".join(
            f'<div class="pd-item{" got" if g else ""}{" fresh" if new else ""}"><span class="pd-box">{ic("check", 10) if g else ""}</span>'
            f'<b>{name}</b>{f"""<span class="pd-from">{ic("chef-hat", 11)}Lemon risotto</span>""" if new else ""}<em>{amount}</em></div>'
            for name, amount, new, g in items)
        aisles.append(f'<div class="pd-aisle"><div class="pd-aisle-h">{aisle}</div>{rows}</div>')
    return (head("Groceries", f"{left} to buy · {got} in the basket · 4 added from Recipes", btn("From a photo", "camera"))
            + f'<div class="pd-gro">{"".join(aisles)}</div>'
            + f'<div class="pd-addrow">{ic("plus", 14)}<span>Add something, or say what you bought</span></div>')


def sc_commute():
    hours = "".join(f'<i class="{"wet" if p >= 50 else ""}" style="height:{max(6, p)}%"></i>' for p in RAIN)
    deps = "".join(f'<div class="pd-dep"><span class="pd-line">{line}</span><span class="pd-to">{to}</span><b>{at}</b>'
                   f'<span class="pd-state {kind}">{state}</span><span class="pd-plat">{plat}</span></div>'
                   for line, to, at, state, kind, plat in DEPARTURES)
    walk = [("07:58", "now"), ("08:12", "leave"), ("08:19", "S5"), ("08:46", "desk")]
    marks = "".join(f'<span style="left:{x}%"><b>{t}</b>{w}</span>' for x, (t, w) in zip((0, 29, 43, 100), walk))
    return (head("Morning", "Elm Street to the office, every weekday", fresh("07:58"))
            + f'''<div class="pd-morning">
  <div class="pd-card pd-leave"><div class="pd-cap">{ic("train-front", 13)}Your train</div>
    <div class="pd-leave-big">Leave by 08:12</div>
    <p>The S5 to Central is running 4 minutes late. Six minutes' walk to platform 2.</p>
    <div class="pd-path"><i class="pd-path-now"></i>{marks}</div></div>
  <div class="pd-card pd-sky"><div class="pd-cap">{ic("umbrella", 13)}Today</div>
    <div class="pd-sky-big">9°<span>Rain from 17:00</span></div><div class="pd-rain">{hours}</div>
    <div class="pd-axis"><span>07</span><span>12</span><span>17</span><span>22</span></div></div>
  <div class="pd-card pd-deps"><div class="pd-cap">{ic("clock", 13)}From Elm Street</div>{deps}</div>
</div>''')


def notification():
    return f'''<div class="pd-toast" aria-hidden="true"><img src="{kit.ASSET["icon"]}" alt="" width="30" height="30">
  <div><b>Morning</b><span>Leave by 08:12: the S5 is running 4 minutes late.</span></div><i>now</i></div>'''


def sc_deploys():
    log = "".join(f'<div>{ic("chevron-right", 11)}{line}</div>' for line in LOG)
    runs = "".join(
        f'<div class="pd-run"><span class="pd-sd {kind}"></span><div class="pd-run-w"><b>{what}{f" to {where}" if where else ""}</b>'
        f'<i>{branch} · {who if who != "you" else "you"}</i></div><span class="pd-run-t {kind}">{took}</span><span class="pd-faint">{when}</span></div>'
        for what, where, branch, who, when, kind, took in RUNS)
    return (head("Tern", "atlas/tern · main at a41c9e2", btn("Open in editor", "code"))
            + f'''<div class="pd-deploy">
  <div class="pd-col">
    <div class="pd-card pd-cmd"><div class="pd-cap">{ic("rocket", 13)}Deploy</div>
      <div class="pd-fields"><div class="pd-field"><span>Branch</span><b>main</b>{ic("chevrons-up-down", 12)}</div>
        <div class="pd-seg"><i class="on">Staging</i><i>Production</i></div></div>
      <div class="pd-going">{btn("Deploying", None, "busy", '<span class="pd-faint">0:42</span>')}{btn("Stop", "circle-stop", "quiet")}</div>
      <div class="pd-log">{log}<div class="pd-log-now">{spin(10)}health check, 2 of 3</div></div></div>
    <div class="pd-twins">
      <div class="pd-card"><div class="pd-cap">{ic("flask-conical", 13)}Tests</div>{btn("Run tests", "play", "quiet")}<p class="pd-small"><i class="pd-sd ok"></i>1,284 passed · 09:12</p></div>
      <div class="pd-card"><div class="pd-cap">{ic("sparkles", 13)}Ask the agent</div>{btn("Draft the release notes", "sparkles", "quiet")}<p class="pd-small">From what merged since 2.3</p></div>
    </div>
  </div>
  <div class="pd-card pd-runs"><div class="pd-cap">{ic("history", 13)}Recent runs</div>{runs}</div>
</div>''')


def sc_recipe():
    ing = "".join(f'<div class="pd-ing{" have" if have else ""}"><span class="pd-box">{ic("check", 10) if have else ""}</span>'
                  f'<b>{name}</b><em>{amount}</em></div>' for name, amount, have in RECIPE["ingredients"])
    missing = sum(1 for *_, have in RECIPE["ingredients"] if not have)
    method = "".join(f'<li><span>{i + 1}</span>{step}</li>' for i, step in enumerate(RECIPE["method"]))
    return (head("Lemon risotto", "Thursday · serves 4 · 35 minutes", btn("Cook mode", "chef-hat"), back="Recipes")
            + f'''<div class="pd-recipe">
  <div class="pd-col"><div class="pd-photo"><img src="/art/product/risotto.jpg" alt="" loading="lazy"></div>
    <ol class="pd-method">{method}</ol></div>
  <div class="pd-card pd-ings"><div class="pd-cap-row"><div class="pd-cap">{ic("list-checks", 13)}What it needs</div>
    <span class="pd-stepper">{ic("minus", 11)}<b>4</b>{ic("plus", 11)}</span></div>{ing}
    <div class="pd-sent">{ic("check", 12)}<span>{missing} added to Groceries</span><span class="pd-link">Open Groceries{ic("chevron-right", 12)}</span></div></div>
</div>''')


def sc_deck():
    thumbs = "".join(f'<div class="pd-thumb{" on" if i == 0 else ""}"><span>{i + 1}</span><i><b>{t}</b></i></div>' for i, t in enumerate(SLIDES))
    bars = [41, 48, 52, 50, 58, 63, 61, 70, 74, 79, 83, 88]
    cols = "".join(f'<i style="height:{v}%"{" class=hot" if i == len(bars) - 1 else ""}></i>' for i, v in enumerate(bars))
    return f'''<div class="pd-deck">
  <div class="pd-thumbs">{thumbs}</div>
  <div class="pd-stage-d"><div class="pd-slide">
    <span class="pd-slide-k">Tern · quarterly review</span>
    <h5>People who open a board each week</h5>
    <div class="pd-slide-fig">2,184<em>+38% on last quarter</em></div>
    <div class="pd-slide-bars">{cols}</div>
    <div class="pd-slide-axis"><span>12 weeks ago</span><span>this week</span></div>
  </div></div>
  <div class="pd-deck-bar"><span>{ic("chevron-left", 14)}<b>1 / 12</b>{ic("chevron-right", 14)}</span>{btn("Present", "play", "main")}</div>
</div>'''


def open_notch():
    return f'''<div class="pd-onotch">
  <div class="pd-on-head">{ic("message-square", 13)}<b>Fix board sync</b><span class="pd-faint">{ic("history", 13)}{ic("square-pen", 13)}{ic("maximize-2", 13)}</span></div>
  <div class="pd-bubble">Cursors jump when two people edit one board. Find out why and fix it.</div>
  <p class="pd-on-say">A cursor can arrive before the board's version it belongs to, so a late one wins. I am sending the version with each cursor.</p>
  <div class="pd-on-step">{spin(11)}<span>Editing</span><code>sync/cursors.ts</code><span class="pd-faint">6:12</span></div>
  <div class="pd-on-field"><span>Ask anything</span><i class="pd-stopb">{ic("square", 9)}</i></div>
</div>'''


def sc_task():
    steps = "".join(f'<li class="{state}"><span>{ic("check", 10) if state == "done" else (spin(10) if state == "now" else i + 1)}</span>{t}</li>'
                    for i, (t, state) in enumerate(TASK["steps"]))
    found = "".join(f'<div class="pd-find"><i class="pd-sev {sev}"></i><span class="pd-sevw">{sev.title()}</span><b>{what}</b><em>{part}</em></div>'
                    for sev, what, part in TASK["found"])
    decided = "".join(f'<div class="pd-dec"><b>{what}</b><span>{why}</span></div>' for what, why in TASK["decided"])
    done = sum(1 for _, s in TASK["steps"] if s == "done")
    kpis = [(f"{done} of {len(TASK['steps'])}", "steps done"), (str(len(TASK["found"])), "findings"), ("1", "severe"), ("2", "checks passed")]
    # The open notch hangs over the middle column, as it does over a real space; what stands beside it stays whole.
    return (head("Fix board sync", "Tern", '<span class="pd-chip run">Working</span>')
            + f'''<div class="pd-task">
  <div class="pd-card pd-steps"><div class="pd-cap">Steps</div><ol>{steps}</ol></div>
  <div class="pd-kpis">{"".join(f"<div><b>{v}</b><span>{k}</span></div>" for v, k in kpis)}</div>
  <div class="pd-card pd-prcard"><div class="pd-cap">{ic("git-pull-request", 13)}Pull request</div><b>#482, a draft</b>
    <span class="pd-small"><i class="pd-sd run"></i>branch cursor-sync</span><span class="pd-small"><i class="pd-sd ok"></i>2 checks passed</span></div>
  <div class="pd-card pd-found"><div class="pd-cap">Found</div>{found}</div>
  <div class="pd-card pd-decided"><div class="pd-cap">Decided</div>{decided}</div>
</div>''')


SCENES = {
    "groceries": (sc_groceries, "groceries", lambda: notch("done"), ""),
    "commute": (sc_commute, "commute", notch, "notify"),
    "deploys": (sc_deploys, "deploys", notch, ""),
    "recipe": (sc_recipe, "recipe", notch, ""),
    "deck": (sc_deck, "deck", notch, ""),
    "task": (sc_task, "task", lambda: notch("work", "6:12") + open_notch(), ""),
}


def scene(key, cls="", label=""):
    make, sel, top, extra = SCENES[key]
    marks = dict(MARKS)
    marks.pop(sel, None)
    home = "map" if key in ("deploys", "deck", "task") else "heart"
    return win(make(), sel, top=top(), cls=f"pd-sc-{key} {cls}", over=notification() if extra == "notify" else "",
               marks=marks, label=label, home=home)


# ---------------------------------------------------------------------------------------------------------------------
# The look, three times: one Running space as three people would have asked for it.

def sc_running():
    top = max(k for _, k in LOOK_WEEK)
    week = "".join(f'<div class="pd-day{" today" if i == 3 else ""}"><span class="pd-dbar"><i style="height:{max(4, k / top * 100):.0f}%"></i></span>'
                   f'<b>{k or "·"}</b><em>{d}</em></div>' for i, (d, k) in enumerate(LOOK_WEEK))
    runs = "".join(f'<div class="pd-lrun"><span class="pd-lrun-ic">{ic("footprints", 13)}</span><div><b>{what}</b><i>{day}</i></div><em>{pace}<small> /km</small></em></div>'
                   for day, what, pace in LOOK_RUNS)
    return (head("Running", "Week 9 of 14 · Valencia half in 26 days", btn("Log a run", "plus", "main"))
            + f'''<div class="pd-lk">
  <div class="pd-card pd-lk-week"><div class="pd-cap-row"><div class="pd-cap">This week</div><span class="pd-lk-chip">48 km</span></div>
    <div class="pd-lk-days">{week}</div></div>
  <div class="pd-card pd-lk-runs"><div class="pd-cap">Last runs</div>{runs}</div>
</div>''')


LOOK_TREE = [(0, "footprints", "Running", "run"), (0, "apple", "Diet", "diet"), (0, "moon", "Sleep", "sleep"), (0, "book-open", "Reading", "read")]


def looks():
    cards = []
    for key, said in LOOKS["said"]:
        cards.append(f'''<figure class="pd-look pd-look-{key}" data-reveal>
  <figcaption class="pd-said"><span>{EXAMPLES["you"]}</span>{said}</figcaption>
  {win(sc_running(), "run", tree=LOOK_TREE, cls="pd-lookwin", chats=[], marks={}, top="")}
</figure>''')
    return f'<div class="pd-looks">{"".join(cards)}</div>'


# ---------------------------------------------------------------------------------------------------------------------
# Examples: a tile is the sentence (what caused it) over the space it became.

def ex_tile(key, name, glyph, body, cls=""):
    said, source = SAID[key]
    return f'''<article class="pd-ex {cls}" data-reveal>
  <div class="pd-ex-ask"><span class="pd-ex-you">{EXAMPLES["you"]}</span><p>{said}</p></div>
  <div class="pd-ex-space pd-ex-{key}"><div class="pd-ex-top">{ic(glyph, 14)}<b>{name}</b><span>{source}</span></div>
    <div class="pd-ex-body">{body}</div></div>
</article>'''


# ---------------------------------------------------------------------------------------------------------------------
# The rest of the day: the tiles the draft drew well (draw.life_tiles), kept, with classes of their own.

def _streak(days):
    return len(days) - len(days.rstrip("1"))


def _sleep_chart():
    """Each night a capsule from going to bed to waking, on a clock from 22:00 (top) to 09:00 (bottom)."""
    w, h, top, span = 300, 170, 22.0, 10.0
    step = w / len(draw.NIGHTS)
    out = []
    for hour, label in ((23, "23"), (1, "01"), (3, "03"), (5, "05"), (7, "07")):
        y = ((hour - top) % 24) / span * h
        out.append(f'<line class="pd-sl-grid" x1="0" x2="{w}" y1="{y:.1f}" y2="{y:.1f}"/><text class="pd-sl-hr" x="-6" y="{y + 3.5:.1f}">{label}:00</text>')
    for i, (bed, hours) in enumerate(draw.NIGHTS):
        hh, mm = map(int, bed.split(":"))
        y0 = ((hh + mm / 60 - top) % 24) / span * h
        x = i * step + step / 2
        last = i == len(draw.NIGHTS) - 1
        out.append(f'<rect class="pd-sl-cap{" last" if last else ""}" style="--i:{i}" x="{x - 6:.1f}" y="{y0:.1f}" width="12" height="{hours / span * h:.1f}" rx="6"/>')
    return f'<svg class="pd-sl-chart" viewBox="-34 -4 {w + 36} {h + 8}" preserveAspectRatio="xMidYMid meet">{"".join(out)}</svg>'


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
        arcs.append(f'<circle class="pd-dt-{cls}" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none" pathLength="1" '
                    f'stroke-dasharray="{share - 4 / c:.4f} 1" stroke-dashoffset="{-at:.4f}" stroke-linecap="round" transform="rotate(-90 {size / 2} {size / 2})"/>')
        at += share
    track = f'<circle class="pd-dt-track" cx="{size / 2}" cy="{size / 2}" r="{r}" stroke-width="{stroke}" fill="none"/>'
    return f'<svg class="pd-dt-ring" viewBox="0 0 {size} {size}">{track}{"".join(arcs)}</svg>'


def _chain(days):
    """Fourteen days in a row; days kept in a row are linked, a missed one is an empty ring."""
    w, n = 300, len(days)
    step = (w - 16) / (n - 1)
    xs = [8 + i * step for i in range(n)]
    links = "".join(f'<line x1="{xs[i]:.1f}" x2="{xs[i + 1]:.1f}" y1="9" y2="9"/>' for i in range(n - 1) if days[i] == days[i + 1] == "1")
    dots = "".join(f'<circle style="--i:{i}" class="{"on" if d == "1" else "off"}{" today" if i == n - 1 else ""}" cx="{x:.1f}" cy="9" r="{6.5 if d == "1" else 5.5}"/>'
                   for i, (x, d) in enumerate(zip(xs, days)))
    return f'<svg class="pd-hb-chain" viewBox="0 0 {w} 18"><g class="pd-hb-links">{links}</g>{dots}</svg>'


def life_bodies():

    spent, budget = sum(v for _, v, _ in draw.MONEY), 1800
    bar = "".join(f'<i class="pd-mn-{c}" style="width:{v / budget * 100:.2f}%"></i>' for _, v, c in draw.MONEY)
    rows = "".join(f'<div class="pd-mn-row"><i class="pd-mn-{c}"></i><span>{n}</span><em></em><b>€{v:,}</b><small>{v / spent:.0%}</small></div>'
                   for n, v, c in draw.MONEY)
    money = (f'<div class="pd-mn-head"><div><div class="pd-mn-big">€{spent:,}<sup>.40</sup></div>'
             f'<div class="pd-mn-sub">of €{budget:,} for November</div></div>'
             f'<div class="pd-mn-left"><b>€{budget - spent}</b><span>left, about €37 a day<br>for the last 14 days</span></div></div>'
             f'<div class="pd-mn-bar">{bar}<span class="pd-mn-today" style="left:{16 / 30 * 100:.1f}%"><span>day 16</span></span></div>'
             f'<div class="pd-mn-scale"><span>€0</span><span>€{budget:,}</span></div>'
             f'<div class="pd-mn-rows">{rows}</div>'
             f'<div class="pd-mn-days"><span>Each day, rent aside</span>{draw.columns(draw.DAYS, 420, 34, gap=3, cls="pd-mn-col", hot=len(draw.DAYS) - 1, radius=2)}'
             f'<span>€17 today</span></div>')
    sleep = (f'<div class="pd-sl-head"><div class="pd-sl-big">7<small>h</small> 12<small>min</small></div><span>a night, the last two weeks</span></div>'
             f'{_sleep_chart()}<div class="pd-sl-foot"><span>Nov 4</span><span>bed 23:15 · up 06:45</span><span>last night</span></div>')
    macros = [("pr", "Protein", 112, 130), ("cb", "Carbs", 196, 240), ("ft", "Fat", 61, 70)]
    diet = (f'<div class="pd-dt-top"><div class="pd-dt-plate">{_plate()}<div class="pd-dt-mid"><b>1,840</b><span>of 2,100 kcal</span></div></div>'
            f'<div class="pd-dt-macros">' + "".join(f'<div><span><i class="pd-dt-{k}"></i>{n}</span><b>{v}<small> / {g} g</small></b></div>' for k, n, v, g in macros)
            + '</div></div><div class="pd-dt-meals">' + "".join(f'<div><time>{t}</time><span>{what}</span><b>{k}</b></div>' for t, what, k in draw.MEALS) + '</div>'
            '<div class="pd-dt-note"><b>18 g of protein to go.</b> A yoghurt and a handful of nuts would close it.</div>')
    books = [("The Overstory", "Powers", 0.72, "ov", 168, 38), ("Thinking in Systems", "Meadows", 0.35, "ts", 138, 30),
             ("Piranesi", "Clarke", 1.0, "pi", 150, 32), ("Middlemarch", "Eliot", 0.0, "mm", 176, 44),
             ("Stoner", "Williams", 1.0, "st", 142, 28), ("The Dispossessed", "Le Guin", 1.0, "di", 160, 34), ("Klara and the Sun", "Ishiguro", 1.0, "kl", 154, 30)]
    shelf = "".join(f'<div class="pd-rd-spine pd-rd-{k}" style="height:{h}px;width:{w}px"><span>{t}</span>'
                    + (f'<i class="pd-rd-mark" style="bottom:{p * 100:.0f}%"></i>' if 0 < p < 1 else "") + '</div>'
                    for t, _, p, k, h, w in books)
    reading = (f'<div class="pd-rd-shelf">{shelf}</div><div class="pd-rd-plank"></div>'
               '<div class="pd-rd-now"><span>Now reading</span><b>The Overstory</b><div class="pd-rd-line"><i style="width:72%"></i></div>'
               '<div class="pd-rd-meta"><span>p. 361 of 502</span><span>about 4 hours left</span></div></div>'
               '<div class="pd-rd-next"><span>Then</span>Thinking in Systems, 35% · Middlemarch</div>')
    trip_items = [("Flights", "TP 1803 · seats 14A, 14B", True), ("Apartment in Alfama", "Rua de São Miguel, 4 nights", True),
                  ("Tram 28 tickets", "day passes, from the kiosk", False), ("Dinner on Friday", "Taberna da Rua das Flores?", False)]
    trip = (f'<div class="pd-tr-band">{draw.AZULEJO.replace('id="azulejo"','id="pd-azulejo"').replace('url(#azulejo)','url(#pd-azulejo)')}</div><div class="pd-tr-count"><b>12</b><div><span>days to Lisbon</span><i>Thu 4 to Mon 8 December</i></div></div>'
            + '<div class="pd-tr-list">' + "".join(f'<div class="pd-tr-item{" done" if d else ""}"><span class="pd-tr-box">{ic("check", 11) if d else ""}</span>'
                                                f'<span class="what"><b>{t}</b><i>{n}</i></span></div>' for t, n, d in trip_items) + '</div>')
    hours = ["8", "9", "10", "11", "12", "13", "14", "15", "16", "17"]
    totals = [sum(row[c] for row in draw.FOCUS) for c in range(10)]
    focus_rows = "".join(f'<span class="pd-fc-d">{d}</span>' + "".join(f'<i class="pd-fc-{v}" style="--i:{r + c}"></i>' for c, v in enumerate(row))
                         for r, (d, row) in enumerate(zip(["Mon", "Tue", "Wed", "Thu", "Fri"], draw.FOCUS)))
    focus = (f'<div class="pd-fc-head"><div class="pd-fc-big">21<small>h</small><span>of deep work this week</span><em>+3 h</em></div>'
             f'<div class="pd-fc-best"><span>Your best hours</span><b>10 to 12, and 2 to 4</b></div></div>'
             f'<div class="pd-fc-grid"><span></span>{"".join(f"<span class=pd-fc-h>{h}</span>" for h in hours)}{focus_rows}'
             f'<span class="pd-fc-d">all</span>' + "".join(f'<span class="pd-fc-t"><i style="height:{t / max(totals) * 100:.0f}%"></i></span>' for t in totals)
             + '</div><div class="pd-fc-key"><span>less</span>' + "".join(f'<i class="pd-fc-{v}"></i>' for v in range(5)) + '<span>more</span></div>')
    habits = "".join(f'<div class="pd-hb-row"><div class="pd-hb-name"><span>{n}</span><b>{_streak(d)}<small> days</small></b></div>{_chain(d[-14:])}</div>'
                     for n, d in draw.HABITS)
    habits += '<div class="pd-hb-axis"><span>two weeks ago</span><span>today</span></div>'
    return {"money": money, "sleep": sleep, "diet": diet, "reading": reading, "trip": trip, "focus": focus, "habits": habits}


# ---------------------------------------------------------------------------------------------------------------------
# At work: seven spaces that read from what a team already has, each drawn the way such a space would be laid out.

PRS = [("bad", "Sync cursors across shared boards", "#482", "mara-lind", "4h", "2 checks failing"),
       ("bad", "Faster thumbnails for large files", "#486", "jon-vale", "1h", "e2e Safari failing"),
       ("warn", "Group the sidebar by team", "#468", "theo-brandt", "6h", "changes requested"),
       ("warn", "Retry webhooks with backoff", "#471", "ines-okafor", "2d", "waiting on you"),
       ("ok", "Comment threads on boards", "#458", "mara-lind", "1d", "approved")]
CI = [  # (workflow, branch, start hour, minutes, state)
    ("Build and test", "main", 9.0, 6, "ok"), ("End to end, Safari", "main", 9.2, 11, "bad"), ("Deploy to staging", "main", 10.4, 3, "ok"),
    ("Build and test", "release/2.4", 11.1, 6, "ok"), ("Build and test", "main", 13.6, 6, "ok"), ("End to end, Safari", "main", 13.8, 12, "ok"),
    ("Build and test", "cursor-sync", 14.5, 7, "run")]
SIGNUPS = ([48, 61, 57, 66, 72, 39, 69], [44, 52, 55, 58, 61, 41, 57])
MEETINGS = [("09:30", 0.5, "Standup", "theo-brandt, ines-okafor", ""),
            ("11:00", 1.0, "Pricing with mara-lind", "You owe her the draft of the new tiers", "owe"),
            ("14:00", 0.5, "One to one with jon-vale", "Last time: thumbnails, and hiring a designer", ""),
            ("16:30", 0.5, "Release check", "3 of 6 merged", "")]
ERRORS = [("Upload timed out after 30 s", "API", 142, [2, 3, 2, 8, 14, 31, 82], "new"),
          ("Canvas failed to restore", "Editor", 61, [6, 7, 5, 8, 9, 11, 15], "+40%"),
          ("Export queue stalled", "API", 37, [4, 3, 5, 4, 6, 7, 8], "+18%"),
          ("Font failed to load", "Web", 22, [5, 4, 3, 3, 3, 2, 2], "−30%")]
RELEASE = [("Comment threads on boards", "#458", "mara-lind"), ("Export a board as PDF", "#461", "theo-brandt"),
           ("Workspace roles migration", "#465", "ines-okafor"), ("Retry webhooks with backoff", "#471", ""),
           ("Group the sidebar by team", "#468", ""), ("Write the release notes", "", "")]
INVOICES = [("Halden Studio", "INV-0412", 4200, "paid"), ("Brightwell", "INV-0415", 2850, "due in 6 days"),
            ("Okafor & Lind", "INV-0409", 1600, "12 days late"), ("Halden Studio", "INV-0417", 3100, "due in 21 days")]


MERGED = [("Mon", 0.04, "#458", "mara-lind"), ("Tue", 0.21, "#461", "theo-brandt"), ("Tue", 0.33, "#465", "ines-okafor")]


def merged_rows():
    """The week as a line, Monday to Friday, with each merge where it landed and today marked."""
    marks = "".join(f'<span class="pd-mg" style="left:{x * 100:.0f}%">{face(who, 22)}<i>{n}</i></span>' for _, x, n, who in MERGED)
    days = "".join(f"<span>{d}</span>" for d in ("Mon", "Tue", "Wed", "Thu", "Fri"))
    return (f'<div class="pd-week"><div class="pd-week-line">{marks}<span class="pd-today" style="left:50%"><b>now</b></span>'
            f'<span class="pd-ship" style="left:75%">{ic("rocket", 12)}<b>ships</b></span></div><div class="pd-week-days">{days}</div></div>')


def spark(values, w=90, h=22, cls="pd-spark"):
    top, step = max(values), w / (len(values) - 1)
    pts = " ".join(f"{i * step:.1f},{h - v / top * (h - 3) - 1.5:.1f}" for i, v in enumerate(values))
    return f'<svg class="{cls}" viewBox="0 0 {w} {h}" width="{w}" height="{h}"><polyline points="{pts}"/></svg>'


def work_bodies():
    failing = sum(1 for k, *_ in PRS if k == "bad")
    prs = (f'<div class="pd-w-big">{len(PRS)}<small>open</small><span class="pd-chip bad">{failing} failing</span></div>'
           + "".join(f'<div class="pd-pr"><span class="pd-sd {k}"></span>{face(who, 22)}<div class="pd-pr-w"><b>{t}</b>'
                     f'<i>{n} · {who} · {age}</i></div><span class="pd-pr-s {k}">{state}</span></div>'
                     for k, t, n, who, age, state in PRS))
    lanes = []
    for name, branch, start, mins, state in CI:
        left = (start - 8) / 8 * 100
        lanes.append(f'<div class="pd-ci-row"><span class="pd-ci-n"><b>{name}</b><i>{branch}</i></span><span class="pd-ci-lane">'
                     f'<i class="{state}" style="left:{left:.1f}%;width:{max(2.4, mins / 480 * 100 * 3):.1f}%"></i></span>'
                     + (f'<span class="pd-tbtn">{ic("refresh-cw", 11)}Rerun</span>' if state == "bad" else
                        f'<span class="pd-ci-t">{spin(10) if state == "run" else f"{mins} min"}</span>') + '</div>')
    ci = (f'<div class="pd-w-big">5 of 6<small>runs passed today</small></div><div class="pd-ci">{"".join(lanes)}'
          f'<div class="pd-ci-axis"><span>08:00</span><span>12:00</span><span>16:00</span></div></div>')
    now, before = SIGNUPS
    signups = (f'<div class="pd-w-big">{sum(now)}<small>this week</small><span class="pd-chip good">+{sum(now) / sum(before) - 1:.0%}</span></div>'
               f'{draw.two_lines(now, before, 300, 92)}'
               f'<div class="pd-days7">' + "".join(f'<span><b>{n}</b><i>{d}</i><em class="{"up" if n >= b else "down"}">{"+" if n >= b else "−"}{abs(n - b)}</em></span>'
                                                  for d, n, b in zip("MTWTFSS", now, before)) + '</div>'
               f'<div class="pd-legend"><span><i class="ln"></i>This week</span><span><i class="ln before"></i>Last week</span><span class="pd-legend-r">Best day Friday, 72</span></div>')
    meets = "".join(f'<div class="pd-mt{" " + k if k else ""}" style="--len:{d}"><time>{t}</time><div class="pd-mt-b"><b>{w}</b><i>{n}</i></div></div>'
                    for t, d, w, n, k in MEETINGS)
    meetings = f'<div class="pd-w-big">4<small>meetings today · next at 11:00</small></div><div class="pd-mts">{meets}<i class="pd-mt-now"><span>10:42</span></i></div>'
    errors = "".join(f'<div class="pd-err"><div class="pd-err-w"><b>{e}</b><i>{part} · {n} this week</i></div>{spark(v)}'
                     f'<span class="pd-chip {"bad" if d.startswith("+") or d == "new" else "good"}">{d}</span></div>'
                     for e, part, n, v, d in ERRORS)
    errors = f'<div class="pd-w-big">318<small>exceptions in 7 days</small><span class="pd-chip bad">+21%</span></div>{errors}'
    merged = sum(1 for *_, who in RELEASE if who)
    rel_rows = "".join(f'<div class="pd-rel{" done" if who else ""}"><span class="pd-box">{ic("check", 10) if who else ""}</span><b>{w}</b>'
                       f'<span class="pd-faint">{n}</span>{face(who, 18) if who else ""}</div>' for w, n, who in RELEASE)
    release = (f'<div class="pd-rel-top">{draw.ring(merged / len(RELEASE), 76, 8)}<div><div class="pd-w-big">{merged} of {len(RELEASE)}'
               f'<small>done for 2.4</small></div><p class="pd-small">Ships Thursday. Ticked when the pull request merges.</p></div></div>'
               f'<div class="pd-rels">{rel_rows}</div>'
               f'<div class="pd-merged"><div class="pd-merged-h">Merged this week</div>{merged_rows()}</div>')
    total = sum(v for *_, v, _ in INVOICES)
    unpaid = sum(v for *_, v, s in INVOICES if s != "paid")
    inv_rows = "".join(f'<div class="pd-inv"><span class="pd-inv-f">{ic("file-text", 13)}</span><div class="pd-inv-w"><b>{c}</b><i>{n}</i></div>'
                       f'<b class="pd-inv-v">€{v:,}</b><span class="pd-inv-s {"ok" if s == "paid" else ("bad" if "late" in s else "")}">{s}</span></div>'
                       for c, n, v, s in INVOICES)
    invoices = (f'<div class="pd-inv-top"><div><span>Unpaid</span><b>€{unpaid:,}</b></div><div><span>This quarter</span><b>€{total:,}</b></div>'
                f'<div><span>Late</span><b class="bad">1</b></div></div>{inv_rows}'
                f'<div class="pd-drop">{ic("paperclip", 13)}Drop invoices here</div>')
    return {"prs": prs, "ci": ci, "signups": signups, "meetings": meetings, "errors": errors, "release": release, "invoices": invoices}


WORK = [("prs", "Pull requests", "git-pull-request", "wide"), ("ci", "CI", "refresh-cw", ""), ("signups", "Signups", "users", ""),
        ("meetings", "Meetings", "calendar", ""), ("errors", "Errors", "bug", ""), ("release", "Release 2.4", "rocket", "wide"),
        ("invoices", "Invoices", "receipt", "")]
LIFE = [("money", "Money", "wallet", "wide"), ("sleep", "Sleep", "moon", ""), ("diet", "Diet", "apple", ""),
        ("reading", "Reading", "book-open", ""), ("trip", "Lisbon trip", "plane", ""), ("focus", "Focus", "timer", "wide"),
        ("habits", "Habits", "flame", "")]


def tiles(which):
    bodies = work_bodies() if which == "work" else life_bodies()
    order = WORK if which == "work" else LIFE
    return "".join(ex_tile(key, name, glyph, bodies[key], cls) for key, name, glyph, cls in order)


# ---------------------------------------------------------------------------------------------------------------------
# How: three pictures, one window in three moments.

def chat_sheet(state):
    """The conversation the Running space is asked for in: `state` is "ask", "work" or "done"."""
    ask = "Track my runs from the GPX files in ~/Runs and show each week's distance."
    if state == "ask":
        return f'''<div class="pd-home"><h5>What should we build?</h5><p>Ask anything, or describe a tool and it becomes part of this app.</p>
  <div class="pd-composer"><div class="pd-typed">{ask}<i class="pd-caret"></i></div>
    <div class="pd-comp-row">{ic("plus", 14)}<span class="pd-model">Claude Opus 5.5 <span class="pd-faint">Medium</span>{ic("chevron-down", 11)}</span><span class="pd-send">{ic("arrow-up", 13)}</span></div></div>
  <div class="pd-drops"><span class="pd-file">{ic("file", 13)}214 GPX files</span><span class="pd-faint">from ~/Runs</span></div></div>'''
    steps = [("file-text", "Read", "214 runs from ~/Runs", "ok"), ("file-pen", "Wrote", "the Running space", "ok"),
             ("rocket", "Published", "3 views checked out of sight", "ok"), ("scan-eye", "Looked", "at the space, as you will see it", "ok")]
    if state == "work":
        steps = steps[:2] + [("rocket", "Publishing", "drawing 3 views out of sight", "run")]
    lines = "".join(f'<div class="pd-st {k}">{spin(11) if k == "run" else ic(g, 13)}<b>{d}</b><span>{w}</span></div>' for g, d, w, k in steps)
    took = "Working for 1:48" if state == "work" else "Worked for 2m 06s"
    answer = ("" if state == "work" else
              f'<p class="pd-answer">Running is in your sidebar under Life. It reads new GPX files from ~/Runs every 15 minutes and shows each week\'s distance, with this week first.</p>'
              f'<div class="pd-published">{ic("circle-check", 14)}<b>Published</b><span>Add the Running space</span>{btn("Undo", "undo-2", "quiet")}</div>')
    return f'''<div class="pd-convo"><div class="pd-ubub">{ask}</div>
  <div class="pd-worked">{spin(11) if state == "work" else ""}<span>{took}</span>{ic("chevron-down", 12)}</div>
  <div class="pd-steps-l">{lines}</div>{answer}
  <div class="pd-composer small"><span class="pd-faint">Ask anything, or describe something to build</span><span class="pd-send">{ic("arrow-up", 13)}</span></div></div>'''


HOW_TREE = [(0, "heart", "Life", "life"), (1, "footprints", "Running", "run"), (1, "apple", "Diet", "diet"), (1, "wallet", "Money", "money"),
            (0, "map", "Atlas", "atlas"), (1, "git-pull-request", "Pull requests", "prs")]


def how_picture(i):
    if i == 0:
        return win(chat_sheet("ask"), None, tree=HOW_TREE[:1] + HOW_TREE[2:], top="", chats=[("Plan Thursday's dinner", "1d")], marks={}, cls="pd-howwin pd-crop")
    if i == 1:
        stage = f'''<div class="pd-offstage">{ic("eye-off", 12)}Drawn out of sight · 3 views</div>'''
        card = (f'<div class="pd-look-card">{stage}<div class="pd-look-pic">{sc_running_small()}</div>'
                f'<div class="pd-look-cap">{ic("scan-eye", 12)}What the agent sees before it answers</div></div>')
        return win(chat_sheet("work"), None, tree=HOW_TREE[:1] + HOW_TREE[2:], top="", chats=[("Track my runs from the GPX…", "now")],
                   marks={}, cls="pd-howwin pd-crop", over=card)
    return win(chat_sheet("done"), None, tree=HOW_TREE, top="", chats=[("Track my runs from the GPX…", "now")], marks={"run": "new"}, new="run", cls="pd-howwin")


def sc_running_small():
    weeks = [22, 31, 28, 36, 30, 41, 38, 48]
    cols = "".join(f'<i style="height:{v / 48 * 100:.0f}%"{" class=hot" if i == len(weeks) - 1 else ""}></i>' for i, v in enumerate(weeks))
    return f'<b>Running</b><span>48 km this week</span><div class="pd-mini-bars">{cols}</div>'


# ---------------------------------------------------------------------------------------------------------------------
# The pictures of /how-it-works/ that are not a space of `does`.

def pic_empty():
    ideas = [("shopping-cart", "Shopping list"), ("list-checks", "To-dos"), ("chart-line", "Habit tracker"), ("package", "Inventory")]
    sheet = f'''<div class="pd-home pd-home-empty"><h5>What should we build?</h5><p>Ask anything, or describe a tool and it becomes part of this app.</p>
  <div class="pd-composer"><div class="pd-typed pd-ph">Ask anything, or describe something to build</div>
    <div class="pd-comp-row">{ic("plus", 14)}<span class="pd-model">ChatGPT <span class="pd-faint">Medium</span>{ic("chevron-down", 11)}</span><span class="pd-send off">{ic("arrow-up", 13)}</span></div></div>
  <div class="pd-ideas"><span class="pd-faint">Build</span>{"".join(f'<span class="pd-idea">{ic(g, 13)}{n}</span>' for g, n in ideas)}</div></div>'''
    return win(sheet, None, tree=[], top="", chats=[], marks={}, cls="pd-empty pd-midwin")


def pic_files():
    files = [("folder", "spaces/running/", "", 0), ("file-code", "main.js", "the view that draws it", 1),
             ("refresh-cw", "update.js", "reads ~/Runs every 15 min", 1), ("square-terminal", "commands.json", "its buttons", 1),
             ("file-text", "SPACE.md", "what it is for, and where it works", 1), ("folder", "pages/", "", 1), ("file-code", "week.js", "a page for one week", 2)]
    rows = "".join(f'<div class="pd-f" style="--d:{d}">{ic(g, 14)}<code>{n}</code><span>{w}</span></div>' for g, n, w, d in files)
    diff = [("+", "export const every = \"15m\";"), ("+", "export default async function update({ data, files }) {"),
            ("+", "  const runs = await readRuns(\"~/Runs\");"), ("+", "  await data.set(\"running/weeks\", byWeek(runs));"), ("+", "}")]
    code = "".join(f'<div><i>{k}</i><code>{c}</code></div>' for k, c in diff)
    return frame(f'''<div class="pd-panel pd-files"><div class="pd-files-h">{ic("git-branch", 13)}<span>A copy of your app</span><span class="pd-faint">not what your window runs</span></div>
  {rows}<div class="pd-diff"><div class="pd-diff-h">update.js</div>{code}</div></div>''', "pd-panelframe")


def pic_checked():
    views = [("Running", "ok"), ("Running › Week", "ok"), ("Life", "ok")]
    vs = "".join(f'<div class="pd-v {k}"><span class="pd-v-pic"><i></i><i></i><i></i></span><b>{n}</b>{ic("check", 12)}</div>' for n, k in views)
    return frame(f'''<div class="pd-panel pd-check">
  <div class="pd-check-h">{ic("eye-off", 13)}Out of sight, before your window changes</div>
  <div class="pd-vs">{vs}</div>
  <div class="pd-check-lines">
    <div class="pd-st ok">{ic("rocket", 13)}<b>Published</b><span>3 views drew, nothing failed</span></div>
    <div class="pd-st ok">{ic("scan-eye", 13)}<b>Looked</b><span>at Running, as you will see it</span></div>
    <div class="pd-st bad">{ic("triangle-alert", 13)}<b>Fixed</b><span>a week's label was cut off; drawn again</span></div>
  </div></div>''', "pd-panelframe")


def pic_nest():
    tree = [(0, "briefcase", "Work", "", "~/Work"), (1, "rocket", "Tern", "", "~/Work/tern"), (2, "smartphone", "Tern for iOS", "", "~/Work/tern/ios"),
            (2, "flag", "Release 2.4", "sel", ""), (2, "wrench", "Fix board sync", "", ""), (1, "presentation", "Quarterly review", "", ""),
            (0, "heart", "Life", "", ""), (1, "chef-hat", "Recipes", "", ""), (2, "soup", "Lemon risotto", "", "")]
    rows = "".join(f'<div class="pd-row{" sel" if m else ""}{" parent" if i + 1 < len(tree) and tree[i + 1][0] > d else ""}" style="--d:{d}">{ic(g, 15)}<span>{n}</span>'
                   + (f'<code>{f}</code>' if f else "") + '</div>' for i, (d, g, n, m, f) in enumerate(tree))
    notes = f'''<div class="pd-notes"><div class="pd-notes-h">{ic("file-text", 13)}<b>Tern</b><code>SPACE.md</code></div>
  <p class="pd-notes-d">The Tern web app and its API</p><code class="pd-notes-f">folder: ~/Work/tern</code>
  <ul><li>Tests need Docker running.</li><li>Deploy with <code>./deploy.sh</code>, staging first.</li><li>Never push on Fridays.</li></ul>
  <div class="pd-notes-new">{ic("sparkles", 12)}Added after you said it once</div></div>'''
    return frame(f'<div class="pd-panel pd-nest"><div class="pd-nest-tree">{rows}</div>{notes}</div>', "pd-panelframe")


def pic_notch():
    states = [("ask", "Ready to be asked"), ("work", "Working, and for how long"), ("wait", "Waiting on your answer"), ("done", "Done, until you look")]
    rows = "".join(f'<div class="pd-ns">{notch(k, "2:41")}<span>{w}</span></div>' for k, w in states)
    tray = f'''<div class="pd-tray"><div class="pd-menubar"><span class="pd-mb-ring"></span>{ic("wifi", 12)}<span>Thu 10:42</span></div>
  <div class="pd-tray-panel"><div class="pd-bubble">Is the S5 on time?</div><p>Running 4 minutes late. Leave by 08:12 for platform 2.</p>
  <div class="pd-on-field"><span>Ask anything</span><i class="pd-stopb">{ic("arrow-up", 10)}</i></div></div></div>'''
    return frame(f'<div class="pd-panel pd-notchs"><div class="pd-ns-list">{rows}</div>{tray}</div>', "pd-panelframe")


def pic_history():
    steps = [("Running: show each week's distance", "now", True), ("Nest Diet under Life", "09:12", False), ("A quieter sidebar", "yesterday", False),
             ("Spaces 0.1.27, merged into your copy", "Nov 28", False), ("Add the Money space", "Nov 24", False), ("The app as it shipped", "Nov 2", False)]
    rows = "".join(f'<div class="pd-h{" top" if top else ""}"><i></i><b>{w}</b>' + (btn("Undo", "undo-2", "quiet") if top else f'<span class="pd-faint">{t}</span>') + '</div>'
                   for w, t, top in steps)
    return frame(f'''<div class="pd-panel pd-hist"><div class="pd-hist-h"><span class="pd-menu">Edit</span><div class="pd-menu-list">
  <div><span>Undo</span><kbd>⌘Z</kbd></div><div class="pd-faint"><span>Redo</span><kbd>⇧⌘Z</kbd></div><hr>
  <div class="on"><span>Undo Last Change to the App</span><kbd>⌥⌘Z</kbd></div></div></div><div class="pd-hist-l">{rows}</div></div>''', "pd-panelframe")


def pic_reach():
    rows = [("search", "Searched the web", "S5 timetable change December"), ("plug", "Used an MCP server", "your notes server · search"),
            ("mouse-pointer-2", "Worked in Numbers", "filled 14 rows of Budget.numbers"), ("hand", "Held for your yes", "git push origin main")]
    lines = "".join(f'<div class="pd-st2 {"wait" if g == "hand" else ""}"><span class="pd-st2-ic">{ic(g, 14)}</span><div><b>{d}</b><span>{w}</span></div></div>' for g, d, w in rows)
    hook = f'''<div class="pd-gate"><div class="pd-gate-h">{ic("hand", 13)}<b>Push to main?</b></div><p>You asked to approve every git push.</p>
  <div class="pd-gate-b">{btn("Push", None, "main")}{btn("Not now", None, "quiet")}</div></div>'''
    return frame(f'<div class="pd-panel pd-reach"><div class="pd-reach-l">{lines}</div>{hook}</div>', "pd-panelframe")


def pic_accounts():
    from parts.kit import logo
    accts = [("claude", "Claude", "work", "Max plan"), ("claude", "Claude", "personal", "Pro plan"), ("openai", "ChatGPT", "personal", ""),
             ("githubcopilot", "GitHub Copilot", "", ""), ("openrouter", "OpenRouter", "API key", "")]
    rows = "".join(f'<div class="pd-acct">{logo(l, 16)}<b>{n}</b><span>{w}</span>' + (f'<em>{p}</em>' if p else "") + f'{ic("check", 13)}</div>'
                   for l, n, w, p in accts)
    menu = f'''<div class="pd-runs-on"><div class="pd-ro-h">{ic("briefcase", 13)}<b>Work</b><span>Runs on</span></div>
  <div class="on">{logo("claude", 13)}Claude, work plan{ic("check", 12)}</div><div>{logo("claude", 13)}Claude, personal</div><div>{logo("openai", 13)}ChatGPT, personal</div></div>'''
    return frame(f'<div class="pd-panel pd-accts"><div class="pd-accts-l"><div class="pd-cap">Signed in</div>{rows}</div>{menu}</div>', "pd-panelframe")


def inline_win(sheet, sel):
    """A window drawn inside another picture, already at that picture's scale."""
    return f'<div class="pd-win pd-inline">{side(TREE, sel, CHATS, {})}<div class="pd-sheet">{notch()}<div class="pd-sheet-in">{sheet}</div></div></div>'


def pic_phone():
    items = [(name, got) for _, aisle in GROCERIES[:1] for name, _, _, got in aisle]
    rows = "".join(f'<div class="pd-item{" got" if g else ""}"><span class="pd-box">{ic("check", 10) if g else ""}</span><b>{n}</b></div>' for n, g in items)
    left = sum(1 for _, g in items if not g)
    phone = f'''<div class="pd-phone"><div class="pd-island"></div><div class="pd-ph-top"><span>{ic("chevron-left", 13)}Life</span></div>
  <h4>Groceries</h4><p class="pd-faint">Produce · {left} to buy</p><div class="pd-ph-list">{rows}</div>
  <div class="pd-ph-ask">{ic("sparkles", 15)}</div></div>'''
    tags = (f'<div class="pd-ph-tags"><span>{ic("smartphone", 13)}Mara\'s iPhone, a window</span>'
            f'<span>{ic("laptop", 13)}The Mac that holds the spaces</span></div>')
    return frame(f'''<div class="pd-panel pd-phonepic">{phone}<div class="pd-ph-mac">{inline_win(sc_groceries(), "groceries")}</div>{tags}</div>''', "pd-panelframe")


PICTURES = {
    "empty": pic_empty, "files": pic_files, "checked": pic_checked, "nest": pic_nest, "task": lambda: scene("task"),
    "notch": pic_notch, "history": pic_history, "looks": lambda: looks_strip(), "reach": pic_reach, "accounts": pic_accounts,
    "phone": pic_phone, "commute": lambda: scene("commute"), "deploys": lambda: scene("deploys"), "recipe": lambda: scene("recipe"),
}


def looks_strip():
    return looks()


# ---------------------------------------------------------------------------------------------------------------------
# Sections of the first page.

KIND_ICON = {"groceries": "shopping-cart", "commute": "sunrise", "deploys": "square-terminal", "recipe": "chef-hat",
             "deck": "presentation", "task": "list-checks"}


def does():
    D = DOES
    tabs = "".join(
        f'<button class="pd-tab" type="button" role="tab" id="pd-tab-{key}" aria-controls="pd-pane-{key}" aria-selected="{"true" if i == 0 else "false"}"'
        f'{"" if i == 0 else " tabindex=\"-1\""}><span class="pd-tab-ic">{ic(KIND_ICON[key], 17)}</span><b>{kind}</b><i class="pd-tab-bar"></i></button>'
        for i, (key, kind, _, _) in enumerate(D["kinds"]))
    panes = "".join(
        f'<div class="pd-pane{" on" if i == 0 else ""}" role="tabpanel" id="pd-pane-{key}" aria-labelledby="pd-tab-{key}">'
        f'{scene(key, label=outcome)}<div class="pd-pane-words"><h3><span>{kind}</span>{outcome}</h3><p>{text}</p></div></div>'
        for i, (key, kind, outcome, text) in enumerate(D["kinds"]))
    L = LOOKS
    return f'''<section class="band black" id="does">
  <div class="wrap">
    <h2 class="title center" data-reveal>{D["heading"]}</h2>
    <p class="sub center" data-reveal>{D["sub"]}</p>
    <div class="pd-does" data-reveal><div class="pd-tabs" role="tablist" aria-label="Kinds of space">{tabs}</div>{panes}</div>
    <div class="pd-lookband" id="looks">
      <div class="pd-lookhead" data-reveal><h3>{L["heading"]}</h3><p>{L["sub"]}</p></div>
      {looks()}
    </div>
  </div>
</section>'''


def examples():
    E = EXAMPLES
    return f'''<section class="band" id="examples">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{E["heading"]}</h2><p class="sub">{E["sub"]}</p></div>
    <div class="pd-tiles">{tiles("life")}</div>
    <p class="pd-after" data-reveal>{kit.more(*E["more"])}</p>
  </div>
</section>'''


def how():
    H = HOW
    steps = "".join(f'''<li class="pd-how-step" data-reveal><div class="pd-how-pic">{how_picture(i)}</div>
  <div class="pd-how-words"><span class="pd-num">{i + 1:02d}</span><h3>{title}</h3><p>{text}</p></div></li>'''
                    for i, (title, text) in enumerate(H["steps"]))
    return f'''<section class="band" id="how">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{H["heading"]}</h2><p class="sub">{H["sub"]}</p></div>
    <ol class="pd-how">{steps}</ol>
    <p class="pd-after" data-reveal>{kit.more(*H["more"])}</p>
  </div>
</section>'''


# ---------------------------------------------------------------------------------------------------------------------
# The pages.

def works_body():
    P = WORKS
    chapters = []
    for i, (cid, heading, paragraphs, pic) in enumerate(P["chapters"]):
        text = "".join(f"<p>{p}</p>" for p in paragraphs)
        if cid == "devices":
            text += f'<p class="pd-more">{kit.more(*P["devices_link"])}</p>'
        wide = pic in ("commute", "deploys", "recipe", "task", "looks", "phone")
        words = (f'<div class="pd-ch-text"><div class="pd-ch-h"><span class="pd-num">{i + 1:02d}</span><h2>{heading}</h2></div>'
                 f'<div class="pd-ch-p">{text}</div></div>')
        chapters.append(f'''<article class="pd-ch{" pd-ch-wide" if wide else ""}" id="{cid}" data-reveal>
  {words}
  <div class="pd-ch-pic">{PICTURES[pic]()}</div>
</article>''')
    glance = "".join(f"<div><dt>{name}</dt><dd>{fact}</dd></div>" for name, fact in FACTS)
    return f'''{kit.top(P["heading"], P["lede"])}
<section class="band tight pd-chapters"><div class="wrap">{"".join(chapters)}</div></section>
<section class="band" id="glance"><div class="wrap two">
  <h2 class="title small" data-reveal>{P["glance_heading"]}</h2>
  <dl class="pd-glance" data-reveal>{glance}</dl>
</div></section>
{kit.call()}'''


def first_sentence():
    S = SHOWN
    said = S["tips_said"]
    for n, (_, _, part) in enumerate(S["tips"]):
        said = said.replace(part, f'<mark class="pd-m{n}">{part}<sup>{n + 1}</sup></mark>')
    tips = "".join(f'<li class="pd-tip"><span class="pd-tipn pd-m{n}">{n + 1}</span><div><h3>{title}</h3><p>{why}</p></div></li>'
                   for n, (title, why, _) in enumerate(S["tips"]))
    return f'''<div class="pd-first" data-reveal><div class="pd-first-said"><span>{EXAMPLES["you"]}</span><p>{said}</p></div><ol class="pd-tips">{tips}</ol></div>'''


def shown_body():
    S = SHOWN
    return f'''{kit.top(S["heading"], S["lede"])}
<section class="band tight" id="work"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{S["work"][0]}</h2><p class="sub">{S["work"][1]}</p></div>
  <div class="pd-tiles">{tiles("work")}</div>
</div></section>
<section class="band" id="life"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{S["life"][0]}</h2><p class="sub">{S["life"][1]}</p></div>
  <div class="pd-tiles">{tiles("life")}</div>
</div></section>
<section class="band" id="first"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{S["tips_heading"]}</h2><p class="sub">{S["tips_sub"]}</p></div>
  {first_sentence()}
</div></section>
{kit.call()}'''


HOME = {"does": does, "examples": examples, "how": how}
PAGES = [
    {"path": "/how-it-works/", "name": "How it works", "title": WORKS["title"], "description": WORKS["description"],
     "summary": WORKS["summary"], "body": works_body},
    {"path": "/examples/", "name": "Examples", "title": SHOWN["title"], "description": SHOWN["description"],
     "summary": SHOWN["summary"], "body": shown_body},
]
