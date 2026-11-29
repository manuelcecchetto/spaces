# trust: why a careful person can install Spaces. The home sections `yours` (your data, your machine, open source)
# and `questions`, and the pages /privacy/ ("Your data"), /questions/ and /open-source/.
#
# Every privacy line was checked in the code on 2026-11-29: what leaves the computer is the agent's provider
# (pi-ai), Exa (brain/src/web.ts), each updater's own fetch, MCP servers, Cua Driver's counts (brain/src/mcp.ts), the
# update check (brain/src/update.ts: Mac only, 20 s after start and every 6 h, user agent "Spaces/<version>"), its
# download from the GitHub release (scripts/release-manifest.py), Claude Code's installer from claude.ai on a yes
# (brain/src/providers.ts, not on Windows), Git for Windows through winget on a yes (scripts/windows/spaces.iss), and
# what paired devices exchange (brain/src/remote.ts, src/remote.rs: ChaCha20-Poly1305, no relay). The engine's
# telemetry package has no exporter, and its version check runs only in its terminal mode, which Spaces does not use.
#
# The words are in the tables at the top; the markup and the pictures below them. The data in the pictures is
# invented (Atlas, mara-lind, theo-brandt, ines-okafor, jon-vale).
import html as _html
import importlib
import re

from parts import kit
from parts.kit import ic, logo

# ---------------------------------------------------------------------------------------------------------------------
# Words: home, `yours`

YOURS = {
    "heading": 'Your spaces are a folder<br class="wide"> you can open',
    "sub": "Spaces has no account and no server of its own. The app, your spaces and every change to them sit in one "
           "folder on your computer, and the code that runs them is public.",
    "folder_label": "On your computer",
    "leaves_label": "What leaves it, and who receives it",
    "repo_label": "In the public repository",
    "other_systems": "On Windows the folder is <code>%LOCALAPPDATA%\\Spaces</code>, on Linux <code>~/.local/share/Spaces</code>.",
    "more": [("Everything that leaves, and who receives it", "/privacy/"), ("What is open, and how to build it", "/open-source/")],
}

# The folder, as a list: (icon, name, what it holds, a figure). The figures are invented.
FOLDER = {
    "name": "Spaces",
    "path": "~/Library/Application Support/Spaces",
    "rows": [
        ("folder", "app", "The app's scripts: the sidebar, the chat, the theme and every space", "git"),
        ("database", "brain.sqlite", "Your spaces' data and your conversations", "38 MB"),
        ("key-round", "secrets.json", "The keys your spaces sign in with, outside the history", "1 KB"),
        ("paperclip", "uploads", "The photos and files you attached", "412 files"),
        ("monitor-smartphone", "remote.json", "The devices paired with this computer", "2 devices"),
    ],
    # The history of app/, newest first: (what, who, when). "shipped" marks a version of Spaces merged in.
    "history": [
        ("Running: show each week's distance", "you", "09:12"),
        ("Spaces 0.1.27, merged into your copy", "shipped", "Nov 28"),
        ("Nest Diet under Life", "you", "Nov 26"),
        ("A quieter sidebar", "you", "Nov 21"),
        ("The empty window", "shipped", "Nov 2"),
    ],
    "history_more": "and 209 more changes, each one can be undone",
}

# What leaves, short: (icon or logo, who receives it, what). The full table is on /privacy/.
LEAVES_SHORT = [
    ("i:sparkles", "Your AI provider", "Your messages, and what the agent reads to answer them"),
    ("i:globe", "The sites your spaces read", "Each updater's own requests, on its schedule"),
    ("i:search", "Exa", "Search terms, when the agent searches the web"),
    ("i:plug", "The MCP servers you add", "What the agent passes to their tools"),
    ("i:refresh-cw", "usespaces.app", "On a Mac, a check for a new version"),
    ("l:github", "GitHub", "The download of that version"),
    ("i:monitor-smartphone", "Your paired devices", "Directly, sealed end to end"),
]
MAKERS_SHORT = ("i:eye-off", "Spaces' makers", "No account, no analytics. The update check asks for one static file.")

# The repository, as its top folders: (name, what it is, language).
REPO = {
    "name": "spaces",
    "licence": "Apache-2.0",
    "rows": [
        ("src/", "The kernel: the window, drawn natively on the GPU", "Rust"),
        ("brain/", "The brain: data, conversations, the agent and its tools", "TypeScript"),
        ("seed/", "The app as it ships, which your folder's copy starts from", "JavaScript"),
        ("LICENSE", "Apache License 2.0", ""),
        ("TRADEMARKS.md", "The name and the ring icon, which the licence leaves out", ""),
    ],
}

# ---------------------------------------------------------------------------------------------------------------------
# Words: questions. Each answer stands alone, so a search engine or an assistant can quote it.

ACCOUNTS = ("a ChatGPT plan, GitHub Copilot, a Claude plan through Claude Code, or an API key from Anthropic, Google "
            "Gemini, OpenRouter, Mistral, xAI, Groq and others")

Q_WHAT = ("What is Spaces?",
          "Spaces is a desktop app for Mac, Windows and Linux that starts as an empty window with a chat. You ask for "
          "what you would otherwise open separate apps for, such as a budget, a training log or your team's pull "
          "requests, and an AI agent adds each one to the app as a page in the sidebar, called a space, that keeps "
          "itself up to date.")
Q_LAST = ("Why “your last software”?",
          "Because when you need something new, you ask for it. The agent adds it to the app you already have, so "
          "there is no other app to go and find.")
Q_MACOS = ("Is it related to Spaces in macOS?",
           "No. macOS calls the virtual desktops of Mission Control Spaces. This is a separate app with the same word "
           "for a different thing: a page the app's agent built for you. Its home is usespaces.app.")
Q_NEED = ("What do I need?",
          "A computer and one AI account. Spaces runs on Apple silicon Macs with macOS 13.5 or later, on 64-bit "
          "Windows 10 and 11, and on x86_64 Linux desktops with Vulkan. For the AI, connect " + ACCOUNTS + ".")
Q_SYSTEMS = ("Which computers does it run on?",
             "Apple silicon Macs with macOS 13.5 or later, signed and notarized by Apple and updating themselves. "
             "64-bit Windows 10 and 11, as an early build. x86_64 Linux with Vulkan, GTK 3 and WebKitGTK 4.1, tried on "
             "Fedora with KDE Plasma; it does not update itself yet. It does not run on Intel Macs, and Linux on ARM "
             'has not been tried. <a href="/download/">The download page</a> has each one.')
Q_FREE = ("Is it free? What costs money?",
          "Spaces is free to download and use, and has no account of its own. The AI work is paid to your provider: "
          "within your plan's limits with a ChatGPT, Claude or Copilot plan, or per use with an API key. Spaces adds "
          "no charge of its own.")
Q_OPEN = ("Is it open source?",
          "Yes. Spaces is under the Apache License 2.0, and the kernel, the brain and the app are in one public "
          'repository. The name Spaces and the ring icon are not part of the licence. '
          '<a href="/open-source/">What is open, and how to build it</a>.')
Q_CODE = ("Do I need to know how to code?",
          "No. You describe what you want and answer the agent's questions. The spaces it writes are plain "
          "JavaScript files, so if you do code you can read and edit them.")

Q_PICK = ("Which AI should I pick?",
          "The one you already pay for. A ChatGPT or Claude plan covers the agent's work within that plan's limits, "
          "and an API key is charged by its provider per use. A Claude plan is used through Claude Code, which Spaces "
          "offers to install on a Mac or Linux when you sign in. You can change the model from the prompt field at any "
          "time.")
Q_LIMIT = ("What happens when my plan's limit is reached?",
           "The agent stops and says that the provider's plan or key has run out for now. Your spaces keep working: "
           "they open, their buttons run, and their updaters keep fetching, because none of that calls a model. Pick "
           "another model or account and go on, or wait for the limit to reset.")
Q_ACCOUNTS = ("Can I use more than one account?",
              "Yes. More than one Claude and ChatGPT account can be signed in at once, such as a work plan and a "
              "personal one, and a space can be set to run on one of them, so the spaces within it do too.")
Q_COST = ("Does updating a space use my AI plan?",
          "No. An update is ordinary code the agent wrote once, and it runs without calling a model. Your plan is "
          "used when you ask the agent for something.")

Q_SOURCES = ("What can a space pull from?",
             "Files and folders, web pages, any command-line tool installed on your computer, and MCP servers you add. "
             "On a Mac, for things that only exist inside another app, the agent can operate that app through Cua "
             "Driver, a free open-source tool Spaces offers to install the first time it is needed.")
Q_ONLY = ("Is it only dashboards?",
          "No. A space can be a checklist, a log you add to from photos, a page of buttons that run your commands, a "
          "canvas or a slide deck of its own, or the page of a long task the agent keeps current while it works.")
Q_WRONG = ("What if it builds something wrong?",
           "Tell it what is off and it fixes the space in place. Each change is checked in a copy before you see it, "
           "and any change can be undone, back to the empty window if you like.")
Q_TOGETHER = ("Can spaces work together?",
              "Yes. Spaces share one data store, so the agent can read one to write another. Asked from a to-do space "
              "to plan the day, it can write the blocks that a calendar space draws.")
Q_LOOK = ("Can I change how the app itself looks?",
          "Yes, by asking. One sentence can restyle the whole app: the theme, the components and the design rules the "
          "agent follows afterwards. One space can have a look of its own, and the app follows the system's light or "
          "dark setting unless you pin one.")
Q_OFTEN = ("How often does a space update?",
           "On the schedule you give it: an interval from every minute to once a day, or set times of day. A space "
           "can also follow a log file while a long command runs. Every space that updates has a way to update it "
           "now.")
Q_CLOSED = ("Do spaces update while the app is closed?",
            "No. Updates run while Spaces is open. When you open it again, a space whose time passed updates once.")

Q_WHERE = ("Where do my spaces and their data live?",
           "In a folder on the computer that holds your Spaces: <code>~/Library/Application Support/Spaces</code> on a "
           "Mac, <code>%LOCALAPPDATA%\\Spaces</code> on Windows, <code>~/.local/share/Spaces</code> on Linux. The app's "
           "scripts are there with their full history, beside a local database for the data and the conversations. "
           '<a href="/privacy/">Your data</a> lists everything that leaves it.')
Q_MAKERS = ("Does Spaces send my data to its makers?",
            "No. There is no account and no analytics, and crash reports stay on your computer. The only request that "
            "reaches the project is the update check on a Mac: a request for one static, signed file on usespaces.app "
            'that carries the app\'s version and nothing about you. <a href="/privacy/#leaves">Everything that '
            "leaves</a> is listed with who receives it.")
Q_BREAK = ("Can the agent break the app?",
           "It works on a copy. A change reaches your window only after every view it touches opens in that copy, a "
           "change that fails leaves the previous version running, and a published change can be undone.")
Q_UPDATE = ("What happens to my spaces when I install a new version?",
            "They stay. A new version is merged into your copy of the app: what you and the agent changed is kept, and "
            "what shipped arrives.")
Q_WORK = ("Can I use it at work?",
          "Yes, on your own computer and with an AI account your workplace allows: what the agent reads goes to that "
          "provider. The agent runs commands with your rights, in the folders you point spaces at. The Apache License "
          "2.0 allows commercial use. Several people can share one computer's Spaces, but there are no roles or "
          "permissions, so pair only people you trust.")
Q_OFFLINE = ("Does it work offline?",
             "Partly. Without the internet Spaces opens, your spaces show their data, buttons run your commands, and "
             "updaters that read files on your computer keep running. The agent needs its AI provider, so asking for "
             "something new waits for the network, as do updaters that fetch from the web. A paired device on the same "
             "local network still connects to the computer, which needs no internet for that.")

Q_CHAT = ("How is it different from an AI chat app?",
          "In Spaces the agent's work does not end as an answer in a chat. What you ask for is added to the app as a "
          "space, with its own data, schedule and buttons, and it keeps working without a model. The chat is where "
          "you ask for the next change.")
Q_BUILDER = ("How is it different from an app builder?",
             "Nothing is deployed and there is no separate app to open. A space is part of the window you already "
             "have: it shares one sidebar and one data store with your other spaces, runs on your computer, and "
             "changes when you ask in the same place.")
Q_STOPS = ("What if the project stops?",
           "Your spaces keep working. They are plain files and a database on your computer, the app needs no server "
           "of the project to run (a Mac only asks usespaces.app for new versions), and the whole source is public "
           "under the Apache License 2.0, so anyone can build it and carry it on.")

# Asked about devices when the devices part has no questions of its own.
DEVICE_FALLBACK = [
    ("Can I use Spaces on my iPhone?",
     "Yes, as a window of your computer's Spaces. The iPhone app is in TestFlight; pair it with the computer that holds "
     "your Spaces in Settings › Devices by scanning a code. It shows the same spaces, laid out for the phone, and can "
     "take photos and files into a space. It needs that computer on, with Spaces open."),
    ("Do my devices sync through a cloud?",
     "No. A paired device connects directly to the computer that holds your Spaces, over your local network or "
     "Tailscale, with no relay in between, and every message is encrypted with a key only the two of them hold."),
    ("Can several people share one Spaces?",
     "Yes. Several devices can pair with one computer, such as a team's office Mac, and each change says which device "
     "made it. There are no roles: a paired device can do almost everything the computer's own window can, so pair "
     "only devices and people you trust."),
]


def device_questions():
    """The devices part's own questions when it has them, else these."""
    try:
        found = getattr(importlib.import_module("parts.devices"), "QUESTIONS", None)
        if isinstance(found, (list, tuple)) and found and all(isinstance(q, (list, tuple)) and len(q) == 2 for q in found):
            return list(found)
    except Exception:
        pass
    return DEVICE_FALLBACK


def groups():
    return [
        ("The basics", [Q_WHAT, Q_LAST, Q_MACOS, Q_NEED, Q_SYSTEMS, Q_FREE, Q_OPEN, Q_CODE]),
        ("Your AI account", [Q_PICK, Q_LIMIT, Q_ACCOUNTS, Q_COST]),
        ("Building spaces", [Q_SOURCES, Q_ONLY, Q_WRONG, Q_TOGETHER, Q_LOOK]),
        ("Staying current", [Q_OFTEN, Q_CLOSED]),
        ("Devices and people", device_questions()),
        ("Data and safety", [Q_WHERE, Q_MAKERS, Q_BREAK, Q_UPDATE, Q_WORK, Q_OFFLINE]),
        ("Compared with other things", [Q_CHAT, Q_BUILDER, Q_STOPS]),
    ]


def _phone_q():
    for q, a in device_questions():
        if "iphone" in q.lower() or "phone" in q.lower():
            return (q, a)
    return DEVICE_FALLBACK[0]


ASKED_HOME = {
    "heading": "Before you download",
    "more": ("All the questions", "/questions/"),
    # The app asks back the same way: one short question, two to four answers (seed/question.js).
    "card": {"from": "Running", "question": "Which folder holds your runs?", "options": ["~/Runs", "Downloads", "iCloud Drive"],
             "other": "Something else"},
    "card_caption": "The agent asks too, when it needs to: one short question, a few answers to pick.",
}


def home_questions():
    return [Q_NEED, Q_FREE, Q_WHERE, _phone_q(), Q_WRONG, Q_OPEN]


# ---------------------------------------------------------------------------------------------------------------------
# Words: /privacy/

PRIVACY = {
    "title": "Your data: what Spaces keeps, and what leaves",
    "description": "Spaces keeps your spaces, their data and history in a folder on your computer. Here is everything "
                   "that leaves it, who receives it, and how devices connect.",
    "summary": "Where Spaces keeps your spaces and data on each system, what a paired device holds, everything that "
               "leaves the computer with who receives it, and how to take it with you or remove it.",
    "heading": "Your data",
    "lede": "Spaces has no account and no server of its own. Your spaces live in a folder on the computer that holds "
            "them, and this page lists everything that leaves it, with who receives it.",
    "local": ("On your computer",
              "Everything is in one folder of the computer that holds your Spaces: its brain, the part that keeps the "
              "spaces, their data and the conversations, and runs the agent and the updaters."),
    "paths": [("apple", "Mac", "~/Library/Application Support/Spaces", "~/Library/Logs/Spaces"),
              ("windows", "Windows", "%LOCALAPPDATA%\\Spaces", "%LOCALAPPDATA%\\Spaces\\Logs"),
              ("linux", "Linux", "~/.local/share/Spaces", "~/.local/state/Spaces/logs")],
    "paths_head": ["", "Spaces and their data", "Logs"],
    "kept": [
        ("The app and every space", "Plain files in <code>app</code>, a git repository with the full history of every change."),
        ("Your spaces' data and your conversations", "A local database, <code>brain.sqlite</code>, in the same folder."),
        ("Keys for the services your spaces fetch from", "You type a key into a card that hides it. It is kept in "
                                                         "<code>secrets.json</code>, outside the history, and the agent "
                                                         "is told only that it is there."),
        ("Files and photos you attach", "The app keeps its own copy of each, in <code>uploads</code>."),
        ("Sign-ins to AI providers", "Kept on the same computer, never in the app's history. A Claude plan's sign-in is Claude Code's own."),
        ("Logs and crash reports", "Text files in the logs folder above. They are not sent anywhere."),
    ],
    "device": ("On a paired device",
               "An iPhone, another Mac, a Windows PC or a Linux machine paired with your computer becomes a window of "
               "its Spaces. It draws your spaces itself, so it keeps a copy of some files, and asks the computer for "
               "the rest while it shows them."),
    "device_keeps": [
        ("A copy of the app's scripts", "So it can draw your spaces. It is updated whenever the app changes."),
        ("The pictures among your uploads", "Other files are fetched when you open them on that device."),
        ("Its pairing", "The computer's addresses and a key only the two of them hold."),
        ("What this window is looking at", "A filter, a tab, the period picked: those stay this device's own."),
    ],
    "device_not": "The database, the conversations and your keys stay on the computer: a paired window reads the data "
                  "as it shows it, and cannot read your keys.",
    "device_may": "There are no roles or permissions. A paired device can do everything the computer's own window can, "
                  "except pair or unpair devices, set or remove keys, reset the app and sign out of AI providers. Pair "
                  "only devices, and people, you trust.",
    "between": ("Between your devices",
                "A paired device talks to the computer directly, over your local network or Tailscale. There is no "
                "relay and no server of anyone's in between, so the computer must be on with Spaces open."),
    "sealed": [
        ("A key per device", "Made when you pair it, held only by the device and the computer."),
        ("A fresh key each session", "Derived from that key and two new random values, so a recorded session cannot be played again."),
        ("Every message sealed", "With ChaCha20-Poly1305. A connection that is not sealed with a paired key is not read."),
        ("Forget closes it", "Forgetting a device in Settings › Devices ends its connections at once."),
    ],
    "leaves": ("What leaves the computer",
               "Each line is something Spaces sends, or something you or the agent set it to send, with who receives it."),
    "leaves_head": ["What", "Who receives it", "When"],
    "leaves_rows": [
        ("Your messages, and what the agent reads to answer them: files, command output, pictures of the spaces it checks",
         "The AI provider you connected", "While the agent works"),
        ("Search terms, and the addresses of pages the agent asks to read", "Exa, the web search service",
         "When the agent searches. Settings › Agent turns it off"),
        ("The requests your spaces' updaters make", "The sites, tools and services each space reads from",
         "On each space's schedule, while the app is open"),
        ("What the agent passes to a tool of an MCP server", "The MCP servers you added", "When the agent uses one"),
        ("Your sign-in to an AI provider", "That provider", "When you connect an account. A Claude plan is used through "
         "Claude Code, Anthropic's own program, which keeps its own sign-in"),
        ("Anonymous usage counts", "Cua, the maker of Cua Driver",
         "Only if you install it so the agent can work in other Mac apps. <code>cua-driver telemetry disable</code> turns it off"),
        ("A request for one small signed file, with the app's version in it", "usespaces.app, static files served by Cloudflare",
         "On a Mac: shortly after start, then every 6 hours"),
        ("The download of a new version", "GitHub, where each release is", "On a Mac, when the check finds one"),
        ("A request for Anthropic's installer of Claude Code", "Anthropic", "Once, if you choose to install it when signing in with a Claude plan"),
        ("A request to install Git for Windows", "Microsoft's winget, then Git for Windows' own download",
         "Once, if you leave that box ticked in the Windows installer"),
        ("The app's scripts, pictures, the data on screen and your messages", "Your own paired devices, directly",
         "While one is connected, sealed as above"),
    ],
    "makers": ("What Spaces' makers receive",
               ["Spaces has no account and no analytics, and its crash reports stay on your computer. Nothing you build, "
                "type or store is sent to the project.",
                "The one request that reaches the project is the update check on a Mac: it asks usespaces.app for a "
                "static, signed file that says which version is newest. The request carries the app's version in its "
                "user agent, and nothing about you. Windows and Linux builds make no such request.",
                "What a provider does with what it receives is set by your agreement with that provider, not by "
                "Spaces."]),
    "take": ("Taking it with you",
             ["Your spaces are plain files and a database: read them in any editor, and include the folder in your own "
              "backups. The app's history is a git repository you can open with git.",
              "A space can also be exported as a PDF, from its menu in the sidebar."]),
    "remove": ("Removing it", "Uninstalling the app leaves your spaces where they are, so you can come back. To remove "
                              "them too, delete the folder."),
    "remove_rows": [
        ("apple", "Mac", "Quit Spaces and move it to the Trash, then delete <code>~/Library/Application Support/Spaces</code> "
                         "and <code>~/Library/Logs/Spaces</code>."),
        ("windows", "Windows", "Uninstall Spaces in Settings › Apps, then delete <code>%LOCALAPPDATA%\\Spaces</code>."),
        ("linux", "Linux", "Run <code>sh Spaces/install.sh --remove</code>, then delete <code>~/.local/share/Spaces</code> "
                           "and <code>~/.local/state/Spaces</code>."),
        ("smartphone", "A paired device", "Forget it in Settings › Devices on the computer. Then remove the app from the device."),
    ],
    "remove_after": "Settings › General › Start over is not a removal: it returns the look and the chat to how Spaces "
                    "shipped, and keeps your spaces and their data.",
    "site": ("This website", ["usespaces.app is a set of static pages served by Cloudflare. It sets no cookies, has no "
                              "analytics script, and loads nothing from other sites. The download links lead to the "
                              "files of each release on GitHub."]),
    # The pictures.
    "settings_data": {"title": "General", "rows": [
        ("Your data", "Your spaces, their data and your conversations, on this Mac in ~/Library/Application Support/Spaces.", "Show in Finder"),
        ("Version", "Spaces 0.1.27 is up to date. Checked 2h ago.", "Check now"),
    ]},
    "settings_devices": {"title": "Devices", "rows": [
        ("smartphone", "Mara's iPhone", "Connected now"),
        ("laptop", "Theo's MacBook", "Connected now"),
        ("monitor", "Office PC", "Last connected 2h ago"),
    ]},
}

# ---------------------------------------------------------------------------------------------------------------------
# Words: /open-source/

OPEN = {
    "title": "Spaces is open source, under the Apache License 2.0",
    "description": "The kernel, the brain and the app of Spaces are in one public repository under the Apache License "
                   "2.0. What is in it, how to build it, and how to help.",
    "summary": "Spaces is open source under the Apache License 2.0: what the public repository holds, what the licence "
               "covers and leaves out, how to build it, how to help and report a flaw, and where the project stands.",
    "heading": "Open source",
    "lede": "Spaces is under the Apache License 2.0. The window, the brain and the app that run on your computer "
            "are in one public repository you can read, build and change.",
    "repo_button": "The repository",
    "why": ("Why it is open",
            ["Software is made for the middle of a bell curve. A product team decides what most people need, ships "
             "it, and everyone else lives with features they never touch while the one thing they need is missing.",
             "Spaces turns that around. Building now costs a sentence, so the opinions in your software can be yours: "
             "the sidebar, the chat, the theme and every space are files the agent changes when you ask. Software "
             "that is yours to reshape should be yours to read, down to the part that keeps the window alive."]),
    # Your copy of the app as a branch: what shipped, and your changes on top of it.
    "copy": ("Your copy of the app",
             "The app in your folder begins as the repository's <code>seed</code>. Each change you ask for is a commit "
             "on top of it, and each new version of Spaces is merged in, keeping yours."),
    "graph": {"events": [("ship", "0.1.26", "Nov 27"), ("mine", "Running space", "Nov 27"),
                         ("mine", "A quieter sidebar", "Nov 27"), ("ship", "0.1.27", "Nov 28"),
                         ("mine", "Nest Diet under Life", "Nov 28"), ("mine", "Weekly distance", "09:12")]},
    "parts": ("What is in the repository",
              "Three parts, each in the language that suits it, and the libraries they are built on."),
    "tree": [  # (path, what, language, depth)
        ("src/", "The kernel. It opens the window, runs the scripts, starts the brain and finds the way back when a "
                 "script breaks. The only part scripts cannot change.", "Rust", 0),
        ("brain/", "The brain. It holds the conversations and the data of your spaces, runs the agent and its tools, "
                   "the updaters and the commands, and pairs other devices.", "TypeScript", 0),
        ("seed/", "The app. The window, the chat, the theme and every space, drawn as native elements with no web view. "
                  "Copied into your folder at the first start; from then on that copy is yours.", "JavaScript", 0),
        ("vendor/", "Patched copies of the libraries it is built on, each under its own licence, each with a note "
                    "saying what was changed and why.", "", 0),
        ("ios/", "The iPhone build, a window of your computer's Spaces.", "", 0),
        ("site/", "This website.", "", 0),
    ],
    "licence": ("What the licence allows",
                ["Use it, change it, ship it, sell it. The Apache License 2.0 also gives you a patent licence from those "
                 "who contribute, and asks that you keep the licence and the notices with what you share.",
                 "The libraries in <code>vendor/</code> keep their own licences, and the notice file lists everything "
                 "else in the repository that is someone else's. A built Spaces carries the licence of everything "
                 "inside it, in <code>THIRD-PARTY-LICENSES.txt</code>."]),
    "marks": ("What the licence leaves out",
              ["The name Spaces for this app, the address usespaces.app and the ring icon say that a build comes from "
               "this project, and are not part of the licence.",
               "Say that your work is built on Spaces, or is a fork of it, as much as you like. A changed build you hand "
               "to other people gets another name, another icon, and an update check pointed at your own address with "
               "your own signing key. An unchanged build for yourself or the people you work with needs none of that."]),
    "build": ("Build it",
              "Rust and Node 24 or later. The built app carries its own Node, so once installed it needs neither."),
    "commands": [
        ("npm --prefix brain install", "the brain's packages"),
        ("cargo run", "the app, from the repository, with a home of its own"),
        ("scripts/install.sh", "on a Mac: build Spaces.app into Applications"),
        ("sh scripts/linux/package.sh", "on Linux: the tarball (see scripts/linux/README.md)"),
    ],
    "build_after": "Windows builds on GitHub Actions. The repository's <code>AGENTS.md</code> is the map of the code and "
                   "its rules, and <code>docs/notes</code> holds, part by part, what was tried and why.",
    "help": ("How to help",
             ["Issues and pull requests are welcome. Answers can take a while, and a change that makes the app bigger "
              "without making it more its owner's to shape may be declined.",
              "For anything larger than a fix, open an issue first and say what you want to change and why. One change "
              "per pull request, with the fact behind it: what was wrong, how you saw it, how you checked the fix. "
              "What you contribute is under the Apache License 2.0, like the rest, with no separate agreement to sign."]),
    "flaw": ("Reporting a flaw",
             "Spaces runs an agent with a shell on its owner's computer, keeps their keys, and lets their other devices "
             "connect to it. Report a flaw privately, on the repository's page under Security, Report a vulnerability, "
             "never in a public issue. Only the newest release gets fixes."),
    "counts": [
        "A web page, a file, a fetched text or a link making the app run, read or send something its owner did not ask for",
        "A space's updater or web page reaching past its fence: other files, keys, the brain",
        "A paired device, or anyone on the network, doing more than a paired device may, or reading a connection",
        "A stored key leaving the computer, or reaching the model",
        "An update accepted without a valid signature",
    ],
    "status": ("Where it stands",
               ["Spaces is early software, built in public by one person, on two young runtimes: the one that draws its "
                "interface natively, and the durable agent engine its brain runs on.",
                "The Mac build is signed and notarized by Apple and updates itself. The Windows build is early. The "
                "Linux build was tried on Fedora and does not update itself yet. The iPhone app is in TestFlight."]),
}

FACTS = [
    ("Account", "Spaces has no account of its own and no analytics."),
    ("Where data lives", "In one folder on the computer that holds the Spaces: ~/Library/Application Support/Spaces on a "
                         "Mac, %LOCALAPPDATA%\\Spaces on Windows, ~/.local/share/Spaces on Linux."),
    ("What leaves", "What the agent reads goes to the AI provider connected; search terms to Exa; each updater's own "
                    "requests; what the agent passes to MCP servers; on a Mac, an update check to usespaces.app and the "
                    "download from GitHub."),
    ("Devices", "Paired devices connect directly over the local network or Tailscale, with no relay, every message "
                "sealed with ChaCha20-Poly1305."),
    ("Licence", "Apache License 2.0, in a public repository. The name Spaces and the ring icon are not part of "
                "the licence."),
]

# ---------------------------------------------------------------------------------------------------------------------
# Markup


def _mark(spec, size=15):
    kind, name = spec.split(":", 1)
    return ic(name, size) if kind == "i" else logo(name, size)


def _lights():
    return '<span class="ts-lights"><i></i><i></i><i></i></span>'


def folder_window(compact=False):
    """The folder of the computer that holds your Spaces, with app/ open on its history."""
    F = FOLDER
    rows = []
    for i, (icon, name, what, figure) in enumerate(F["rows"]):
        open_ = i == 0
        rows.append(
            f'<div class="ts-frow{" open" if open_ else ""}">'
            f'<span class="ts-chev">{ic("chevron-right", 12) if icon == "folder" else ""}</span>'
            f'<span class="ts-ftile">{ic("folder-open" if open_ else icon, 14)}</span>'
            f'<span class="ts-fname"><code>{name}</code><span>{what}</span></span>'
            f'<span class="ts-fig">{figure}</span></div>')
        if open_:
            commits = "".join(
                f'<li class="ts-commit {who}"><i></i><span class="ts-cwhat">{what}</span>'
                f'<span class="ts-cwho">{"Spaces" if who == "shipped" else "you"}</span><span class="ts-cwhen">{when}</span></li>'
                for what, who, when in F["history"])
            rows.append(f'<ol class="ts-history">{commits}<li class="ts-commit more"><i></i><span class="ts-cwhat">{F["history_more"]}</span></li></ol>')
    return (f'<div class="ts-win ts-folder"><div class="ts-bar">{_lights()}<span class="ts-bar-t">{ic("folder", 13)}{F["name"]}</span></div>'
            f'<div class="ts-path"><code>{F["path"]}</code></div><div class="ts-frows">{"".join(rows)}</div></div>')


def leaves_ledger(rows=LEAVES_SHORT, makers=MAKERS_SHORT):
    items = "".join(
        f'<li><span class="ts-ltile">{_mark(mark, 14)}</span><span class="ts-lwho"><b>{who}</b><span>{what}</span></span>'
        f'</li>' for mark, who, what in rows)
    mark, who, what = makers
    return (f'<div class="ts-win ts-ledger"><ul>{items}</ul>'
            f'<div class="ts-makers"><span class="ts-ltile dark">{_mark(mark, 14)}</span><span class="ts-lwho"><b>{who}</b><span>{what}</span></span></div></div>')


def repo_card():
    R = REPO
    rows = "".join(
        f'<li><code class="ts-rname">{ic("folder" if name.endswith("/") else "file-text", 13)}{name}'
        f'{f"""<span class="ts-rlang">{lang}</span>""" if lang else ""}</code><span class="ts-rwhat">{what}</span></li>'
        for name, what, lang in R["rows"])
    return (f'<div class="ts-win ts-repo"><div class="ts-rhead">{logo("github", 16)}<b>{R["name"]}</b>'
            f'<span class="ts-rlic">{ic("scale", 12)}{R["licence"]}</span></div><ul>{rows}</ul></div>')


def yours():
    Y = YOURS
    links = "".join(f'<span>{kit.more(label, href)}</span>' for label, href in Y["more"])
    return f'''<section class="band" id="yours">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{Y["heading"]}</h2><p class="sub">{Y["sub"]}</p></div>
    <div class="ts-desk" data-reveal>
      <figure class="ts-cell ts-c-folder"><figcaption>{Y["folder_label"]}</figcaption>{folder_window()}<p class="ts-note">{Y["other_systems"]}</p></figure>
      <figure class="ts-cell ts-c-leaves"><figcaption>{Y["leaves_label"]}</figcaption>{leaves_ledger()}</figure>
      <figure class="ts-cell ts-c-repo"><figcaption>{Y["repo_label"]}</figcaption>{repo_card()}</figure>
    </div>
    <p class="ts-after" data-reveal>{links}</p>
  </div>
</section>'''


def ask_card(card, caption):
    options = "".join(f'<span class="ts-opt{" on" if i == 0 else ""}">{o}</span>' for i, o in enumerate(card["options"]))
    return f'''<figure class="ts-ask-wrap">
  <div class="ts-ask">
    <div class="ts-ask-from">{ic("footprints", 12)}{card["from"]}</div>
    <p class="ts-ask-q">{card["question"]}</p>
    <div class="ts-opts">{options}</div>
    <div class="ts-ask-field"><span>{card["other"]}</span><span class="ts-send">{ic("arrow-up", 12)}</span></div>
  </div>
  <figcaption>{caption}</figcaption>
</figure>'''


def questions():
    Q = ASKED_HOME
    items = "".join(f'<details{" open" if i == 0 else ""}><summary>{q}{ic("plus", 18)}</summary><p>{a}</p></details>'
                    for i, (q, a) in enumerate(home_questions()))
    return f'''<section class="band" id="questions">
  <div class="wrap two ts-qhome">
    <div class="ts-qside" data-reveal><h2 class="title">{Q["heading"]}</h2><p class="after left">{kit.more(*Q["more"])}</p>
      {ask_card(Q["card"], Q["card_caption"])}</div>
    <div class="qa" data-reveal>{items}</div>
  </div>
</section>'''


# -- /privacy/ --------------------------------------------------------------------------------------------------------

def _paragraphs(items):
    return "".join(f"<p>{p}</p>" for p in items)


def _row(id_, heading, body, lede=None):
    lead = f'<p class="ts-lede">{lede}</p>' if lede else ""
    return (f'<div class="two" id="{id_}"><h2 class="title small" data-reveal>{heading}</h2>'
            f'<div class="ts-body" data-reveal>{lead}{body}</div></div>')


def paths_table(P):
    rows = "".join(
        f'<tr><th scope="row"><span class="ts-os">{logo(mark, 16)}{name}</span></th>'
        f'<td data-th="{P["paths_head"][1]}"><code>{data}</code></td><td data-th="{P["paths_head"][2]}"><code>{logs}</code></td></tr>'
        for mark, name, data, logs in P["paths"])
    head = "".join(f"<th>{h}</th>" for h in P["paths_head"])
    return f'<table class="ts-paths"><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table>'


def facts_list(items):
    return '<ul class="facts">' + "".join(f"<li><b>{what}</b><span>{how}</span></li>" for what, how in items) + "</ul>"


def settings_panel(title, groups_html):
    """A section of Settings as the app draws it: its title, then grouped rows."""
    return (f'<div class="ts-win ts-settings"><div class="ts-bar">{_lights()}<span class="ts-bar-t">Settings</span></div>'
            f'<div class="ts-sheet"><h3>{title}</h3>{groups_html}</div></div>')


def settings_general(S):
    rows = "".join(f'<div class="ts-srow"><div><b>{t}</b><span>{w}</span></div><span class="ts-sbtn">{b}</span></div>' for t, w, b in S["rows"])
    return settings_panel(S["title"], f'<div class="ts-sgroup">{rows}</div>')


def settings_devices(S):
    rows = "".join(
        f'<div class="ts-srow"><span class="ts-dtile">{ic(icon, 15)}</span><div><b>{name}</b><span>'
        f'{f"""<i class="ts-on"></i>""" if state.startswith("Connected") else ""}{state}</span></div>'
        f'<span class="ts-sbtn rename">Rename</span><span class="ts-sbtn">Forget</span></div>' for icon, name, state in S["rows"])
    return settings_panel(S["title"], f'<p class="ts-sgl">Paired with this Mac</p><div class="ts-sgroup">{rows}</div>')


def sealed_picture():
    """The computer that holds the Spaces, and two windows of it, joined by sealed lines and nothing else."""
    return f'''<div class="ts-net" role="img" aria-label="A computer joined directly to an iPhone and a laptop, each line sealed, with no server between them">
  <svg class="ts-net-lines" viewBox="0 0 600 260" preserveAspectRatio="none" aria-hidden="true">
    <path d="M300 130 C 300 152, 108 140, 108 166"/><path d="M300 130 C 300 152, 492 140, 492 166"/>
  </svg>
  <div class="ts-node host"><span class="ts-ntile">{ic("monitor", 18)}</span><b>Studio Mac</b><span>holds the Spaces</span></div>
  <div class="ts-node a"><span class="ts-ntile">{ic("smartphone", 16)}</span><b>Mara's iPhone</b><span>a window of it</span></div>
  <div class="ts-node b"><span class="ts-ntile">{ic("laptop", 16)}</span><b>Theo's MacBook</b><span>a window of it</span></div>
  <span class="ts-seal l">{ic("lock-keyhole", 11)}sealed</span><span class="ts-seal r">{ic("lock-keyhole", 11)}sealed</span>
  <span class="ts-nonet">{ic("circle-x", 12)}No relay, no cloud in between</span>
</div>'''


def leaves_table(P):
    head = "".join(f"<th>{h}</th>" for h in P["leaves_head"])
    rows = "".join("<tr>" + "".join(f'<td data-th="{h}">{cell}</td>' for h, cell in zip(P["leaves_head"], row)) + "</tr>"
                   for row in P["leaves_rows"])
    return f'<table class="leaves ts-leaves"><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table>'


def privacy_body():
    P = PRIVACY
    device_list = '<ul class="facts">' + "".join(f"<li><b>{w}</b><span>{h}</span></li>" for w, h in P["device_keeps"]) + "</ul>"
    sealed = '<ul class="ts-sealed">' + "".join(f'<li><b>{w}</b><span>{h}</span></li>' for w, h in P["sealed"]) + "</ul>"
    removes = '<ul class="ts-remove">' + "".join(
        f'<li><span class="ts-os">{logo(m, 16) if m in ("apple", "windows", "linux") else ic(m, 16)}{name}</span><span>{how}</span></li>'
        for m, name, how in P["remove_rows"]) + "</ul>"
    return f'''{kit.top(P["heading"], P["lede"])}
<section class="band tight"><div class="wrap rows ts-rows">
  {_row("local", P["local"][0], paths_table(P) + facts_list(P["kept"]) + f'<div class="ts-pic">{settings_general(P["settings_data"])}</div>', P["local"][1])}
  {_row("device", P["device"][0], device_list + f'<p class="ts-strong">{P["device_not"]}</p><p class="ts-warn">{ic("shield-alert", 16)}<span>{P["device_may"]}</span></p>', P["device"][1])}
  {_row("between", P["between"][0], f'<div class="ts-pic">{sealed_picture()}</div>' + sealed + f'<div class="ts-pic">{settings_devices(P["settings_devices"])}</div>', P["between"][1])}
  {_row("leaves", P["leaves"][0], leaves_table(P), P["leaves"][1])}
  {_row("makers", P["makers"][0], f'<div class="text ts-text">{_paragraphs(P["makers"][1])}</div>')}
  {_row("take", P["take"][0], f'<div class="text ts-text">{_paragraphs(P["take"][1])}</div>')}
  {_row("remove", P["remove"][0], removes + f'<p class="ts-small">{P["remove_after"]}</p>', P["remove"][1])}
  {_row("site", P["site"][0], f'<div class="text ts-text">{_paragraphs(P["site"][1])}</div>')}
</div></section>
{kit.call()}'''


# -- /open-source/ ----------------------------------------------------------------------------------------------------

def branch_picture(G):
    """Your copy of the app: the versions that shipped on one lane, your changes on the other, each version merged
    down into your copy. A grid, one column per event in time order; the lanes are lines behind the dots."""
    cols = []
    for kind, label, date in G["events"]:
        if kind == "ship":
            cols.append(f'<div class="ts-ev ship"><i></i><b>{label}</b><small>{date}</small></div>'
                        f'<div class="ts-ev merged"><i></i><b>Merged</b><small>yours kept</small></div>')
        else:
            cols.append(f'<div class="ts-ev gap"></div><div class="ts-ev mine"><i></i><b>{label}</b><small>{date}</small></div>')
    return f'''<div class="ts-branch" role="img" aria-label="Two lanes of history: versions of Spaces as they shipped, and your changes, with each new version merged into your copy">
  <div class="ts-branch-in" style="--n:{len(G["events"])}">
    <span class="ts-lname ship">{ic("package", 13)}What shipped</span><span class="ts-lname mine">{ic("git-branch", 13)}Your copy</span>
    <span class="ts-lane ship"></span><span class="ts-lane mine"></span>
    {"".join(f'<div class="ts-col">{c}</div>' for c in cols)}
  </div>
</div>'''


def tree_picture(tree):
    rows = "".join(
        f'<li><code class="ts-tname">{ic("folder", 13)}{path}</code><span class="ts-twhat">{what}</span>'
        f'{f"""<span class="ts-rlang">{lang}</span>""" if lang else ""}</li>' for path, what, lang, _ in tree)
    files = "".join(f'<li class="file"><code class="ts-tname">{ic("file-text", 13)}{n}</code></li>'
                    for n in ("LICENSE", "NOTICE", "TRADEMARKS.md", "CONTRIBUTING.md", "SECURITY.md", "README.md"))
    return (f'<div class="ts-win ts-tree"><div class="ts-rhead">{logo("github", 16)}<b>spaces</b>'
            f'<span class="ts-rlic">{ic("scale", 12)}Apache-2.0</span></div><ul>{rows}</ul><ul class="ts-files">{files}</ul></div>')


def terminal(commands):
    lines = "".join(f'<div class="ts-cmd"><code><span class="ts-prompt">$</span> {c}</code><span class="ts-cnote"># {n}</span></div>'
                    for c, n in commands)
    return f'<div class="ts-term"><div class="ts-bar dark">{_lights()}<span class="ts-bar-t">spaces</span></div><div class="ts-term-in">{lines}</div></div>'


def open_body():
    O = OPEN
    button = f'<div class="cta rise"><a class="btn ghost" href="{kit.GITHUB}">{logo("github", 16)}<span>{O["repo_button"]}</span></a></div>'
    counts = '<ul class="ts-counts">' + "".join(f"<li>{ic('bug', 14)}<span>{c}</span></li>" for c in O["counts"]) + "</ul>"
    return f'''{kit.top(O["heading"], O["lede"], button)}
<section class="band tight"><div class="wrap rows ts-rows">
  {_row("why", O["why"][0], f'<div class="text ts-text ts-big">{_paragraphs(O["why"][1])}</div>')}
  {_row("copy", O["copy"][0], f'<div class="ts-pic wide">{branch_picture(O["graph"])}</div>', O["copy"][1])}
  {_row("inside", O["parts"][0], f'<div class="ts-pic">{tree_picture(O["tree"])}</div>', O["parts"][1])}
  {_row("licence", O["licence"][0], f'<div class="text ts-text">{_paragraphs(O["licence"][1])}</div>')}
  {_row("name", O["marks"][0], f'<div class="text ts-text">{_paragraphs(O["marks"][1])}</div>')}
  {_row("build", O["build"][0], f'<div class="ts-pic">{terminal(O["commands"])}</div><p class="ts-small">{O["build_after"]}</p>', O["build"][1])}
  {_row("help", O["help"][0], f'<div class="text ts-text">{_paragraphs(O["help"][1])}</div>')}
  {_row("security", O["flaw"][0], counts, O["flaw"][1])}
  {_row("status", O["status"][0], f'<div class="text ts-text">{_paragraphs(O["status"][1])}</div>')}
</div></section>
{kit.call()}'''


# -- /questions/ ------------------------------------------------------------------------------------------------------

def _slug(text):
    text = _html.unescape(re.sub(r"<[^>]+>", " ", text))
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


ASKED = {
    "title": "Questions about Spaces, answered",
    "description": "What Spaces needs and costs, which AI to connect, how spaces stay current, devices and sharing, "
                   "where data lives, and what if something goes wrong.",
    "summary": "Plain answers on requirements for Mac, Windows, Linux and iPhone, price, AI accounts and limits, "
               "updates, devices, data, offline use, work use and open source.",
    "heading": "Questions, answered",
    "lede": "What you need, what it costs, where your work is kept, and what happens when something goes wrong.",
}


def questions_body():
    G = groups()
    index = "".join(f'<a href="#{_slug(name)}">{name}</a>' for name, _ in G)
    blocks = "".join(
        f'<div class="two" id="{_slug(name)}"><h2 class="title small" data-reveal>{name}</h2><div class="answers" data-reveal>'
        + "".join(f'<article id="{_slug(q)}"><h3>{q}</h3><p>{a}</p></article>' for q, a in items) + "</div></div>"
        for name, items in G)
    return f'''{kit.top(ASKED["heading"], ASKED["lede"])}
<section class="band tight"><div class="wrap">
  <nav class="ts-index" aria-label="Groups of questions">{index}</nav>
  <div class="rows ts-rows">{blocks}</div>
</div></section>
{kit.call()}'''


def all_questions():
    return [q for _, items in groups() for q in items]


QUESTIONS = all_questions()
HOME_QUESTIONS = home_questions()

# ---------------------------------------------------------------------------------------------------------------------
# What build.py takes.

HOME = {"yours": yours, "questions": questions}

PAGES = [
    {"path": "/privacy/", "name": "Your data", "title": PRIVACY["title"], "description": PRIVACY["description"],
     "summary": PRIVACY["summary"], "body": privacy_body},
    {"path": "/questions/", "name": "Questions", "title": ASKED["title"], "description": ASKED["description"],
     "summary": ASKED["summary"], "body": questions_body},
    {"path": "/open-source/", "name": "Open source", "title": OPEN["title"], "description": OPEN["description"],
     "summary": OPEN["summary"], "body": open_body},
]
