# Every word a visitor, a search engine or a language model reads on usespaces.app. A rewrite never touches markup:
# build.py lays these out, draw.py draws what stands beside them.
#
# Rules. Each line names a thing the repository does (see "The landing page" in AGENTS.md), and nothing that is not
# decided: no price, no release date, no download address. Sentence case; headings and buttons end without a period,
# except the tagline. No customers, counts or quotes that do not exist. A body may hold <code>, <b> and <a href>;
# llms-full.txt is made from the same text with those turned into Markdown.

SITE = "https://usespaces.app"
NAME = "Spaces"
TAGLINE = "Your last software."

# The public build, once there is one: {"version": "0.1.0", "url": "/download/Spaces.dmg", "size": "91 MB",
# "date": "2027-01-12", "notarized": False}. The file lives where it can be large (a GitHub release): `url` is an
# address of this site that static/_redirects sends there, so every link stays on usespaces.app. While `notarized`
# is False the page says how to open an app Apple has not checked. While BUILD is None the download page says the
# app is not out, and no page links to a file.
BUILD = {"version": "0.1.26", "url": "/download/Spaces.dmg", "size": "115 MB", "date": "2026-11-28", "notarized": True,
         "windows": "/download/Spaces-Setup.exe"}

DOWNLOAD = "Download for Mac"  # the one action; the same words wherever it appears
NAV = [("/how-it-works/", "How it works"), ("/examples/", "Examples"), ("/privacy/", "Your data"), ("/questions/", "Questions")]

# What one account of each kind is, said the same way on every page.
ACCOUNTS = ("Connect ChatGPT, GitHub Copilot or a Claude plan through Claude Code. You can also use an API key "
            "from a provider such as Anthropic, Google or OpenRouter.")

# ---------------------------------------------------------------------------------------------------------------------
# Home

HOME = {
    "title": "Spaces: your last software. A Mac app you shape by asking",
    "description": "Spaces is a Mac app that starts as an empty window. Ask for a budget, a training log or a team's "
                   "pull requests: each becomes a page that keeps itself current.",
}

HERO = {
    "headline": "Your last<br>software.",
    "sub": "Ask Spaces to turn your bank exports into a budget or your running logs into a training diary. "
           "Each gets its own page in Spaces, ready for the next export.",
    "second": "See how it works",
    "fine": "Free for Apple silicon Macs. Bring your ChatGPT or Claude plan, or an API key.",
}

# The accounts the app signs in to or takes a key for (seed/connect.js and pi's providers): the name people know, the logo.
AI = {
    "line": "Sign in with the AI plan you already have, or paste an API key",
    "providers": [("Claude", "claude"), ("ChatGPT", "openai"), ("Gemini", "gemini"), ("GitHub Copilot", "githubcopilot"),
                  ("OpenRouter", "openrouter"), ("Mistral", "mistral"), ("Grok", "grok"), ("Groq", "groq")],
}

DOES = {
    "heading": 'Everything you check in the morning,<br class="wide"> in one sidebar',
    "sub": "Work sits next to life: the release beside the grocery list, the inbox beside the training log. Each one was "
           "made for you from a sentence, and changes when you ask.",
    "cards": [  # icon, the outcome, the mechanism; what happens after a space exists (HOW covers making one)
        ("refresh-cw", "Current when you open it",
         "A space fetches on its own schedule, every few minutes or at set times, from files, web pages and the "
         "command-line tools you already use. A dot marks what changed."),
        ("square-terminal", "Buttons that do the work",
         "Put your own commands behind a button: run the tests, send the export, file the expense. When a job lives in "
         "another Mac app, the agent can work in that app for you."),
        ("moon", "A look of your own",
         "Ask for another font, a quieter sidebar or a different character altogether. One space can dress apart from "
         "the rest, and everything follows your Mac's light or dark setting."),
        ("undo-2", "Take back any change",
         "Every edit the agent makes is kept as a step in the app's history. Undo the last one, or go all the way back "
         "to the empty window."),
    ],
}

EXAMPLES = {
    "heading": 'Each of these started<br class="wide"> as one sentence',
    "sub": "The sentence is under each one. The numbers are invented; the layouts are the kind the agent builds.",
    "more": ("Seven more, from work", "/examples/"),
    "said": {
        "money": "Read the CSVs my bank exports into Downloads and show where this month went.",
        "sleep": "Chart my sleep from the Health export, two weeks at a time.",
        "diet": "I'll tell you what I eat. Keep count against 2,100 kcal and 130 g of protein.",
        "reading": "Keep my reading list and how far I am in each book.",
        "trip": "Count down to Lisbon and keep the checklist next to it.",
        "focus": "From my timer's CSV, show which hours of the week I get deep work done.",
        "habits": "Track four habits and show each one's streak.",
        "prs": "List my team's open pull requests with the gh command, failing checks first.",
        "ci": "Show today's CI runs on main, with a button that reruns a failed one.",
        "signups": "Each morning, chart signups from the analytics export against last week.",
        "meetings": "Show today's meetings from my calendar, with what I promised each person last time.",
        "errors": "From the error log export, show which errors grew the most this week.",
        "release": "Keep the checklist for the 2.4 release and tick an item when its pull request merges.",
        "mail": "Put the mail that is waiting on an answer from me at the top.",
    },
}

HOW = {
    "heading": 'What happens after<br class="wide"> you press return',
    "sub": "The agent edits the app's own source, so what it makes is part of the app: a page in the sidebar with its own "
           "data and its own schedule.",
    "more": ("The whole loop, step by step", "/how-it-works/"),
    "steps": [
        ("You describe it", "Type what you want, and drop in the files or photos it should work from."),
        ("It's built in a copy first", "The agent writes the space and opens it in a copy of your app. What fails there "
                                       "is fixed there, before anything reaches your window."),
        ("It moves into your sidebar", "From then on it updates by itself. Rename it, nest it under another space, give "
                                       "it its own look, or ask for a change in the same chat."),
    ],
    "ask": "Track my runs from the GPX files in ~/Runs and show each week's distance.",
    "built": ["Read 214 runs from ~/Runs", "Wrote the Running space", "Checked 3 views in a copy"],
    "building": "Adding it to your sidebar",
}

# The five a careful visitor asks first; the questions page has them all. Each is (question, answer).
Q_NEED = ("What do I need?", "A Mac with Apple silicon, macOS 13.5 or later, and one AI account. " + ACCOUNTS)
Q_WHERE = ("Where do my spaces and their data live?",
           "In a folder on your Mac. The spaces are plain files with their full history, and their data is a local "
           "database next to them. While the agent works, what it reads is sent to the AI provider you connected, as with "
           'any assistant. <a href="/privacy/">Where your data lives</a> lists everything that leaves your Mac.')
Q_SOURCES = ("What can a space pull from?",
             "Files and folders, web pages, any command-line tool installed on your Mac, and MCP servers you add. For "
             "things that only exist inside a Mac app, the agent can operate that app.")
Q_WRONG = ("What if it builds something wrong?",
           "Tell it what's off and it fixes the space in place. Each change is checked in a copy before you see it, and "
           "any change can be undone, back to the empty window if you like.")
Q_ONLY = ("Is it only dashboards?",
          "No. A space can be a checklist, a tracker you type into, a page of buttons that run your commands, or a report "
          "you export as a PDF.")

QUESTIONS = {
    "heading": "Before you download",
    "more": ("All the questions", "/questions/"),
    "items": [Q_NEED, Q_WHERE, Q_SOURCES, Q_WRONG, Q_ONLY],
}

FINAL = {
    "heading": 'Start with an<br class="wide"> empty window',
    "sub": "Sign in to the AI you already use, then ask for the first thing you'd otherwise open another app for.",
    "fine": "Apple silicon · macOS 13.5 or later",
}

FOOT = {
    "line": "A Mac app that becomes what you ask it for.",
    "columns": [("Spaces", [("/how-it-works/", "How it works"), ("/examples/", "Examples"), ("/download/", "Download")]),
                ("Answers", [("/questions/", "Questions"), ("/privacy/", "Your data")])],
    "note": "The data in the pictures is invented. Product names and logos belong to their owners.",
    "draft": "Draft, not for sharing.",
}

# ---------------------------------------------------------------------------------------------------------------------
# How it works

WORKS = {
    "title": "How Spaces works: ask, check in a copy, publish, undo",
    "description": "How Spaces for Mac turns a sentence into a page: an agent edits the app's own source, checks every "
                   "view in a copy, then publishes. Any change can be undone.",
    "heading": "How Spaces works",
    "lede": "Spaces is a Mac app whose own source is open to the agent inside it. You ask in a chat, the agent rewrites "
            "part of the app, proves the result in a copy, and only then changes the window you are looking at.",
    "chapters": [  # (heading, paragraphs, the picture beside it)
        ("It starts as an empty window", [
            "The first time you open Spaces there is a sidebar with nothing in it, and a chat. You connect one AI "
            "account: a ChatGPT plan or GitHub Copilot from the welcome screen, a Claude subscription through Claude "
            "Code, or an API key.",
            "Then you say what you want to keep an eye on. Type it, and drop the files or photos it should work from "
            "anywhere on the window.",
        ], "chat"),
        ("Your request becomes an edit to the app", [
            "Everything the window draws is a script: the sidebar, the chat, every space. The agent works on a copy of "
            "those scripts in a folder on your Mac, never on the ones your window is running.",
            "A space is a few files in that folder: a view that draws it, the data it shows and, when it should stay "
            "current, an updater. Once written, a space opens without calling a model.",
        ], "files"),
        ("It is checked before you see it", [
            "When the agent is done it publishes. Publishing draws every view of the changed app out of sight. If one "
            "fails to open, nothing reaches your window and the agent goes back to fix it.",
            "The agent can also look at its own work: the app draws the new space into a picture, off screen, and the "
            "agent reads that picture for layout mistakes before it answers you.",
        ], "build"),
        ("A space keeps itself current", [
            "A space that shows outside data gets an updater: code the agent writes once, which fetches from files, web "
            "pages, command-line tools or MCP servers and writes the space's data.",
            "It runs on the schedule you asked for, every five minutes or every day at 08:00, while the app is open, "
            "and catches up once at launch if its time passed while the app was closed. An update never calls a model, "
            "so it uses none of your AI plan.",
            "A dot in the sidebar marks a space whose data changed while you were elsewhere. If an update fails, the "
            "space says why and offers to have the agent fix it.",
        ], "schedule"),
        ("Buttons run your own commands", [
            "A space can carry buttons for what you do after reading it. A button runs a command you already use in a "
            "terminal, with fields for what changes each time: the branch to deploy, the amount to file.",
            "A button can also hand work to the agent without leaving the space. When the agent needs a decision, it "
            "asks with a card of answers at the bottom of the window.",
            "For a job that only exists inside another Mac app, the agent can operate that app through Cua Driver, a "
            "free, open-source tool that Spaces offers to install the first time it is needed.",
        ], "command"),
        ("Every change can be undone", [
            "Each publish is kept as a step in the app's history. The answer that made a change ends with an Undo, and "
            "Undo Last Change in the menu (⌥⌘Z) takes back the latest step from anywhere.",
            "Settings has Start over, which returns the app to the empty window it began as.",
        ], "history"),
        ("The look is yours too", [
            "The request that builds a space can also restyle the app. Ask for another font, a quieter sidebar or a "
            "different character altogether, and the agent rewrites the theme and its design rules, so the spaces built "
            "afterwards follow.",
            "One space can have a look of its own, and the app follows your Mac's light or dark setting unless you pin "
            "one.",
        ], "looks"),
    ],
    # What the pictures say.
    "files": ("spaces/running/", [("main.js", "the view"), ("update.js", "fetches every 15 min"),
                                  ("commands.json", "its buttons"), ("SPACE.md", "what it is for")]),
    "schedule": [("footprints", "Running", "every 15 min", "07:58", "new"), ("wallet", "Money", "at 08:00", "08:00", ""),
                 ("git-pull-request", "PRs", "every 5 min", "gh is signed out", "bad")],
    "command": ("Deploy", "Branch", "main", "Run deploy", "Deployed main to staging in 48 s"),
    "history": [("Added the Running space", ""), ("Nested Diet under Life", "09:12"), ("Changed the font", "yesterday"),
                ("The empty window", "Nov 2")],
    "glance_heading": "Spaces at a glance",
    "glance": [  # the facts, one per line, for people who skim and for machines that quote
        ("What it is", "A Mac app that starts as an empty window with a chat and becomes the pages you ask for, called spaces."),
        ("Runs on", "Apple silicon · macOS 13.5 or later."),
        ("AI", "Your own account: a ChatGPT plan, GitHub Copilot, a Claude subscription through Claude Code, or an API "
               "key from Anthropic, Google, OpenRouter, Mistral, xAI, Groq and others."),
        ("Interface", "A native Mac window drawn with GPUI. A space can still hold a web page of its own."),
        ("Where things live", "A folder on your Mac: the app's scripts with their full history, and a local database for the data."),
        ("Staying current", "Each space's updater runs on a schedule while the app is open, as plain code that calls no model."),
        ("Sources", "Files and folders, web pages, command-line tools, MCP servers, and other Mac apps through Cua Driver."),
        ("Safety net", "Every change is checked in a copy first and can be undone, back to the empty window."),
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Examples

SHOWN = {
    "title": "Examples: 14 spaces and the sentence that made each",
    "description": "Fourteen things to ask Spaces for, with the sentence you would type: pull requests, CI and a "
                   "release at work; money, sleep, diet and a trip at home.",
    "heading": "What a sentence turns into",
    "lede": "Fourteen spaces, each with the sentence you would type to get it. Seven for work and seven for the rest of "
            "the day. The numbers are invented; the layouts are the kind the agent builds.",
    "work": ("At work", "Spaces that read from what a team already has: the gh command, a calendar, an export, a log."),
    "life": ("The rest of the day", "Spaces that read from your own files, or from what you tell them."),
    "tips_heading": "A first sentence that works",
    "tips_sub": "You can always ask for a change afterwards. These three get you closer on the first try.",
    "tips": [  # (what to do, why, an example)
        ("Name the source", "The agent builds from what it can read. Say which folder, export, command or site holds the facts.",
         "the CSVs my bank exports into Downloads"),
        ("Say how often", "A space with a schedule keeps itself current. One without is filled once.",
         "every morning at 08:00"),
        ("Say what comes first", "A page has one thing at the top. Tell it what you look for when you open it.",
         "failing checks first"),
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Your data

PRIVACY = {
    "title": "Where your data lives: Spaces and privacy",
    "description": "Spaces keeps your spaces, their data and their history in a folder on your Mac. Here is "
                   "everything that leaves it, and who receives it.",
    "heading": "Where your data lives",
    "lede": "Spaces has no account of its own, and there is no server of ours behind it. Your spaces and their data are "
            "files on your Mac. What leaves your Mac is listed here, with who receives it.",
    "local_heading": "On your Mac",
    "local": [  # (what, where and how)
        ("The app and every space", "Plain files with their full history, in <code>~/Library/Application Support/Spaces</code>."),
        ("Your spaces' data and your conversations", "A local database in the same folder."),
        ("Keys for the services your spaces fetch from", "You type a key into a card that hides it. It is kept in a file "
                                                         "outside the history and outside the conversation with the agent."),
        ("Files and photos you attach", "The app keeps its own copy of each."),
        ("Sign-ins to AI providers", "API and plan credentials are stored locally. Claude Code manages the login for a Claude plan."),
        ("Crash reports", "Text files in <code>~/Library/Logs/Spaces</code>. They are not sent anywhere."),
    ],
    "leaves_heading": "What leaves your Mac",
    "leaves_head": ["What", "Who receives it", "When"],
    "leaves": [
        ("Your messages, and what the agent reads to answer them: files, command output, pictures of the spaces it checks",
         "The AI provider you connected", "While the agent is working"),
        ("Search terms, and the addresses of pages the agent asks to read", "Exa, the web search service",
         "When the agent searches the web"),
        ("The requests your spaces' updaters make", "The sites, tools and services each space fetches from",
         "On each space's schedule, while the app is open"),
        ("What the agent passes to a tool of an MCP server", "The MCP servers you added", "When the agent uses one"),
        ("Anonymous usage counts from Cua Driver", "Cua, the maker of that tool",
         "Only if you install it so the agent can work in other Mac apps. <code>cua-driver telemetry disable</code> turns it off"),
    ],
    "leaves_after": [
        "To us: nothing. The app has no analytics and makes no request to a server of ours.",
        "What a provider does with what it receives is set by your agreement with that provider, not by Spaces.",
    ],
    "yours_heading": "Taking it with you",
    "yours": [
        "Because the spaces are plain files, you can read them in any editor, copy the folder to another Mac, or include "
        "it in your own backups.",
        "Deleting <code>~/Library/Application Support/Spaces</code> removes the app's scripts, your spaces, their data and "
        "your conversations. Provider sign-ins and crash reports are kept separately.",
    ],
    "site_heading": "This website",
    "site": [
        "usespaces.app is a set of static pages served by Cloudflare. It sets no cookies, has no analytics script, and "
        "loads no fonts or scripts from other sites.",
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Questions

ASKED = {
    "title": "Questions about Spaces, the Mac app, answered",
    "description": "What Spaces is, what it needs, which AI accounts it runs on, how spaces stay current, where data "
                   "lives, and what happens when the agent gets something wrong.",
    "heading": "Questions, answered",
    "lede": "What you need, what your AI plan covers and where Spaces keeps your work.",
    "groups": [
        ("The basics", [
            ("What is Spaces?",
             "Spaces is a Mac app that starts as an empty window with a chat. You ask for the things you would otherwise "
             "open separate apps for, such as a budget, a training log or your team's pull requests, and an AI agent "
             "builds each one as a page in the sidebar, called a space, that keeps itself up to date."),
            ("Why “your last software”?",
             "Because when you need something new, you ask for it. The agent adds it to the app you already have, so "
             "there is no other app to go and find."),
            ("Is it related to Spaces in macOS?",
             "No. macOS calls the virtual desktops of Mission Control Spaces. This is a separate app with the same word "
             "for a different thing: a page the app's agent built for you. Its home is usespaces.app."),
            Q_NEED,
            ("Which computers does it run on?",
             "Apple silicon Macs running macOS 13.5 or later, and, as an early build, 64-bit Windows 10 and 11 (<a href=\"/download/\">the installer is on the download page</a>). It does not run on Intel Macs or Linux."),
            ("Can I download it now?",
             'Yes. <a href="/download/">Download Spaces for Mac</a> for free. Building or changing a space uses your connected plan or API key; your provider’s limits and charges apply.'),
        ]),
        ("Building spaces", [
            ("Do I need to know how to code?",
             "No. You describe what you want and answer the agent's questions. The spaces it writes are plain "
             "JavaScript files, so if you do code you can read and edit them."),
            Q_SOURCES,
            Q_ONLY,
            Q_WRONG,
            ("Can spaces work together?",
             "Yes. Spaces share one data store, so the agent can read one to write another. Asked from a to-do space to "
             "plan the day, it can write the blocks that a calendar space draws."),
            ("Can I change how the app itself looks?",
             "Yes, by asking. The agent can rewrite the theme, the sidebar or the home screen, and one space can have a "
             "look of its own. The app follows your Mac's light or dark setting unless you pin one."),
        ]),
        ("Staying current", [
            ("How often does a space update?",
             "On the schedule you give it: an interval such as every 5 minutes, 2 hours or a day, or set times of day. "
             "Every space that updates also has a button that updates it now."),
            ("Does updating use my AI plan?",
             "No. An update is ordinary code the agent wrote once, and it runs without calling a model. Your plan is "
             "used when you ask the agent for something."),
            ("Do spaces update while the app is closed?",
             "No. Updates run while Spaces is open. When you open it again, a space whose time passed updates once."),
        ]),
        ("Data and safety", [
            Q_WHERE,
            ("Does Spaces send my data to its makers?",
             "No. The app has no account, no analytics, and makes no request to a server of ours. What leaves your Mac "
             'goes to the services you connected, and is <a href="/privacy/">listed here</a>.'),
            ("Can the agent break the app?",
             "It works on a copy. A change reaches your window only after every view opens in that copy, a change that "
             "fails leaves the previous version running, and a published change can be undone."),
            ("What happens to my spaces when I install a new version?",
             "They stay. A new version is merged into your copy of the app: what you and the agent changed is kept, and "
             "what shipped arrives."),
        ]),
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Download

GET = {
    "title": "Download Spaces for Mac",
    "description": "Download Spaces for free on an Apple silicon Mac with macOS 13.5 or later. Connect your own AI plan or API key to build your first space.",
    "heading": "Spaces for Mac",
    # While there is no build.
    "wait_lede": "The first public build is not out yet. When it is, this page is where you get it. There is no list to "
                 "join in the meantime.",
    "wait_chip": "Not available yet",
    # Once there is one; {version}, {size} and {date} come from BUILD.
    "lede": "Free download for Apple silicon Macs. Open the disk image and drag Spaces into Applications.",
    "fine": "Version {version} · {size} · {date}",
    # While the build is not notarized by Apple.
    # The Windows installer, a quieter second line; {windows} comes from BUILD.
    "windows": 'On Windows 10 or 11 (64-bit)? <a href="{windows}">Download the installer</a>. It is an early build '
               'that Windows has not seen many times yet, so SmartScreen may ask once: choose More info, then Run anyway.',
    "unchecked": "This early build is not notarized by Apple yet, so the first time you open it macOS says it cannot "
                 "check it. Open System Settings, then Privacy & Security, and choose Open Anyway. You do this once.",
    "need_heading": "What you need",
    "need": [
        ("An Apple silicon Mac with macOS 13.5 or later", ""),
        ("One AI account", ACCOUNTS),
        ("Using a Claude plan?", "Install Claude Code on your Mac first. You do not need it for ChatGPT or API keys."),
    ],
    "first_heading": "The first five minutes",
    "first": [
        ("Connect your AI", "Spaces opens on a welcome screen that lists the accounts it can use. Choose your provider and follow its sign-in steps, or enter an API key."),
        ("Ask for one thing", "Pick something you check every day and say where its facts are. The agent may ask a question or two back."),
        ("Change it", "When the space appears in your sidebar, say what you would do differently. Undo is one click if you liked it better before."),
    ],
    "early": "Spaces is early software and has not had a public release.",
}

MISSING = {
    "title": "Page not found: Spaces",
    "description": "There is no page at this address on usespaces.app.",
    "heading": "Nothing here",
    "lede": "There is no page at this address. The ones that exist are below.",
}

# ---------------------------------------------------------------------------------------------------------------------
# For machines: the summary llms.txt opens with, and what each page is for.

SUMMARY = ("Spaces is a free Mac app (Apple silicon, macOS 13.5 or later) that starts as an empty window with a chat. The person asks for "
           "what they want to keep track of, such as a budget, a training log or a team's pull requests, and an AI agent "
           "edits the app's own source to add each one as a page in the sidebar, called a space. Spaces keep themselves "
           "up to date on a schedule, run on the person's own AI account, and are stored as plain files with full "
           "history on the Mac. It is a separate product from the Spaces feature of macOS Mission Control.")
PAGES = [  # (path, name, what it holds)
    ("/", "Home", "What Spaces is, what it does, examples and the first questions."),
    ("/how-it-works/", "How it works", "The loop from a sentence to a published space: the copy, the check, updaters, buttons, undo."),
    ("/examples/", "Examples", "Fourteen spaces with the sentence that asks for each, and how to write a first sentence."),
    ("/privacy/", "Your data", "What is stored on the Mac and everything that leaves it, with who receives it."),
    ("/questions/", "Questions", "Short answers on requirements, AI accounts, updates, data and safety."),
    ("/download/", "Download", "Requirements and the state of the public build."),
]
