# The download part: where Spaces runs and how to get it. The first page's `platforms` section (the same Spaces on a
# Mac, a Windows PC, a Linux desktop and an iPhone), the page /download/ (every system as a card, what you need, the
# first five minutes, what works where, updates, removing it, the source), and /changelog/ (every version's notes).
#
# Every line traces to the repository: the sizes, versions and dates are kit.BUILD (checked against the GitHub release
# v0.1.27 and static/_redirects); what each system needs is scripts/bundle.sh, scripts/windows/spaces.iss,
# scripts/linux/README.md and install.sh, ios/Info.plist; how it updates is brain/src/update.ts; the changelog is the
# `notes` of each signed static/update.json in git history and the commits that prepared the first builds. The data in
# the pictures is invented (Atlas, its product Tern, mara-lind, theo-brandt, ines-okafor, jon-vale).
import datetime

from parts import kit
from parts.kit import ic, logo
import words as W

B = kit.BUILD


def day(iso, short=False):
    d = datetime.date.fromisoformat(iso)
    return f"{d.day} {d.strftime('%b' if short else '%B')}" + ("" if short else f" {d.year}")


# =====================================================================================================================
# Words

PLATFORMS = {
    "heading": 'The same Spaces on<br class="wide"> every computer you use',
    "sub": "Spaces runs on a Mac, a Windows PC and a Linux desktop. Each keeps spaces of its own or becomes a window of "
           "another computer's, and the iPhone app is such a window.",
    # (system, logo, name, the honest line)
    "systems": [
        ("mac", "apple", "Mac", "Apple silicon with macOS 13.5 or later. Signed and notarized by Apple, it updates itself, "
                                "and its ring in the menu bar opens a small chat."),
        ("windows", "windows", "Windows", "Windows 10 or 11, 64-bit. An early build: SmartScreen may ask once, and a new "
                                          "version is installed over the old one."),
        ("linux", "linux", "Linux", "x86_64 with Vulkan. Installs for you without administrator rights. Tried on Fedora "
                                    "with KDE Plasma; it does not update itself yet."),
        ("iphone", "apple", "iPhone", "A public beta in TestFlight: anyone can join. A window of a computer running Spaces, with the "
                                      "phone's camera and photos for your spaces."),
    ],
    "more": ("Every download and what it needs", "/download/"),
}

GET = {
    "title": "Download Spaces for Mac, Windows and Linux",
    "description": "Download Spaces free for Apple silicon Macs, Windows 10 or 11 and x86_64 Linux. Sizes, requirements, "
                   "the first five minutes, updates and removal.",
    "summary": "Where to download Spaces for Mac, Windows and Linux, what each needs, the iPhone app in TestFlight, how "
               "updates arrive and how to remove it.",
    "heading": "Download Spaces",
    "lede": "Free for Mac, Windows and Linux, with an iPhone app in TestFlight. Connect the AI account you already have "
            "and ask for the first thing.",
    "fine": 'Version {version}, {date} · Open source, Apache License 2.0 · <a href="/changelog/">What\'s new</a>',
    "mine": "Your system",
    "cards_heading": "Pick your system",
}

# One card per system. `file` names the kind of file; `steps` is how it is installed; `note` the one line each needs.
SYSTEMS = [
    {"id": "mac", "logo": "apple", "name": "Spaces for Mac", "button": "Download for Mac", "file": "Disk image",
     "needs": "Apple silicon · macOS 13.5 or later",
     "note": "Signed by its developer and notarized by Apple, so macOS opens it as it opens any app it has checked. It "
             "does not run on Intel Macs.",
     "steps": ["Open the disk image you downloaded.", "Drag Spaces into Applications.",
               "Open Spaces. It looks for new versions by itself."]},
    {"id": "windows", "logo": "windows", "name": "Spaces for Windows", "button": "Download for Windows", "file": "Installer",
     "needs": "Windows 10 or 11 · 64-bit",
     "note": "An early build Windows has not seen many times yet: SmartScreen may stop it once. Choose More info, then "
             "Run anyway.",
     "steps": ["Run the installer. It installs for you alone and asks for no administrator.",
               "Choose New Spaces on this computer, or Connect to Spaces on another computer.",
               "Without Git for Windows, it offers to install it: the agent runs commands with it."]},
    {"id": "linux", "logo": "linux", "name": "Spaces for Linux", "button": "Download for Linux", "file": "Tarball",
     "needs": "x86_64 · a desktop with Vulkan, GTK 3 and WebKitGTK 4.1",
     "note": "Built and tried on Fedora (Bazzite 43, KDE Plasma on Wayland). It does not update itself yet.",
     "commands": ["tar -xzf Spaces*.tar.gz", "sh Spaces/install.sh"],
     "steps": ["Unpack it and run the installer from the folder you downloaded it to. Nothing outside your home "
               "folder is touched, and no administrator is needed."]},
    {"id": "iphone", "logo": "apple", "name": "Spaces for iPhone", "button": "Join the beta in TestFlight",
     "needs": "iOS 17 or later · a computer running Spaces",
     "note": "A public beta through Apple's TestFlight: install TestFlight, then join from this button on the iPhone. "
             "It is a window of your computer's Spaces, paired with a code its camera scans.",
     "link": ("How pairing works", "/devices/"),
     "steps": ["Join the beta and install Spaces from TestFlight.", "Open Spaces on your computer.", "Show the code: Settings › Devices › Pair iPhone.",
               "Scan it with the iPhone. Both need the same Wi-Fi, or Tailscale."]},
]

NEED = {
    "heading": "What you need",
    "sub": "Besides the computer, one AI account. Spaces has no account of its own and costs nothing; your provider's "
           "limits and charges apply.",
    "plans_label": "Sign in with a plan you pay for",
    "plans": [("ChatGPT", "openai", "Your ChatGPT plan"), ("Claude", "claude", "Your Claude plan, through Claude Code"),
              ("GitHub Copilot", "githubcopilot", "Your Copilot plan")],
    "keys_label": "Or paste an API key from one of these, or from others",
    "keys": [("Anthropic", "claude"), ("Gemini", "gemini"), ("OpenRouter", "openrouter"), ("Mistral", "mistral"),
             ("Grok", "grok"), ("Groq", "groq")],
    "claude": "A Claude plan is used through Claude Code: install it first, and Spaces signs in through it. Nothing else "
              "needs it.",
    "accounts": "You can sign in to more than one Claude or ChatGPT account, a work plan and a personal one, and set a "
                "space to run on either.",
}

FIRST = {
    "heading": "The first five minutes",
    "sub": "What happens between opening Spaces and the first space in your sidebar.",
    "steps": [
        ("Connect your AI",
         "Spaces opens on a short introduction, then asks for a model to think with. Sign in with ChatGPT or Claude in "
         "your browser, or add an API key.", "connect"),
        ("Ask for one thing",
         "Say what you would otherwise open another app for, and where its facts are. The agent may ask a question or "
         "two back, then builds it.", "ask"),
        ("Change it",
         "The space appears in your sidebar. Ask for a change from the space itself, in the notch at its top. Every "
         "change ends with an Undo.", "change"),
    ],
}

WHERE = {
    "heading": "What works where",
    "sub": "Everything a space does runs on the computer that holds it. A window of that computer, a phone included, "
           "shows it and presses its buttons.",
    "head": ["", "Mac", "Windows", "Linux", "iPhone"],
    # (what, mac, windows, linux, iphone); "yes", "no", "untried", or words. Every cell is backed in the report.
    "rows": [
        ("Your own spaces, chats and agent", "yes", "yes", "yes", "From a computer"),
        ("A window of another computer's Spaces", "yes", "yes", "yes", "yes"),
        ("Updaters that keep a space current", "yes", "yes", "yes", "On the computer"),
        ("Buttons that run your commands", "yes", "In Git Bash", "yes", "On the computer"),
        ("A space's own web page", "yes", "yes", "untried", "yes"),
        ("Notifications", "yes", "yes", "untried", "While it is open"),
        ("Working in your other apps", "yes", "untried", "no", "no"),
        ("The chat in the menu bar", "yes", "no", "no", "no"),
        ("Updates itself", "yes", "New installer", "New tarball", "TestFlight"),
    ],
    "words": {"yes": "Yes", "no": "No", "untried": "Not tried"},
    "after": "On Windows and Linux the system draws the window's title bar, and shortcuts use Ctrl where a Mac uses ⌘. "
             "Windows and Linux are newer than the Mac build and have been tried less.",
}

UPDATES = {
    "heading": "Updates keep your changes",
    "sub": "A new version is merged into your copy of the app: what you and the agent changed stays, and what shipped "
           "arrives.",
    "rows": [
        ("apple", "Mac", "Spaces reads a signed file on usespaces.app shortly after it starts and every 6 hours. A newer "
                         "version downloads in the background and is checked against that signature; Settings › "
                         "General then offers Restart to update, and Check now looks at once."),
        ("windows", "Windows", "Download the new installer and run it over the one you have. Your spaces, "
                               "conversations and settings stay in your own folder, which neither an update nor "
                               "uninstalling touches."),
        ("linux", "Linux", "Download the new tarball and run its installer again: it replaces the older copy and leaves "
                           "your spaces where they are."),
    ],
    "more": ("What's new in each version", "/changelog/"),
}

REMOVE = {
    "heading": "Taking it off",
    "sub": "Removing the app leaves your spaces, their data and your conversations on disk until you delete their "
           "folder.",
    "rows": [
        ("apple", "Mac", "Move Spaces from Applications to the Trash.", "~/Library/Application Support/Spaces"),
        ("windows", "Windows", "Uninstall Spaces from the list of apps in Windows Settings.", "%LOCALAPPDATA%\\Spaces"),
        ("linux", "Linux", "Run <code>sh ~/.local/lib/spaces/install.sh --remove</code>.", "~/.local/share/Spaces"),
    ],
    "kept": "Your spaces stay in",
}

SOURCE = {
    "heading": "Build it yourself",
    "text": 'Spaces is open source under the Apache License 2.0. The <a href="/github">repository on GitHub</a> says how '
            "to build it with Rust and Node 24, on a Mac, on Windows and on Linux.",
    "early": "Spaces is early software, built in public by one person. Expect rough edges, and say what breaks on "
             '<a href="/github">GitHub</a>.',
}

# What's new: each version's notes, in a visitor's words. 0.1.7 to 0.2.7 are the notes of the signed update.json each
# release published; 0.1.0 to 0.1.6, which had none, are the commits that prepared them. 0.1.13 was prepared but no
# signed update or download of it is in the history, so it is left out.
CHANGES = {
    "title": "What's new in Spaces: every version's notes",
    "description": "The changes in each version of Spaces, newest first, from the first download on 16 November 2026 "
                   "to the launch build for Mac, Windows and Linux.",
    "summary": "The notes of every version of Spaces, newest first, with the systems each was built for.",
    "heading": "What's new",
    "lede": "Every version of Spaces, newest first. A Mac finds a new version by itself; on Windows and Linux, download "
            "it again from the download page.",
    "files": 'The files of each version since 0.1.26 are on <a href="/github/releases">GitHub</a>.',
    # (version, date, systems, notes)
    "versions": [
        ("0.2.7", "2026-12-23", "mwl",
         "When the network drops, a chat waits and goes on by itself, without repeating the steps it finished. A space "
         "that crashes offers Fix this, which gives your agent the error and what was open. Security: a paired device "
         "with only some spaces shared could read the files of others; it can no longer, so update the computer that "
         "shares them. A question from the agent shows at once, even while a command runs."),
        ("0.2.6", "2026-12-23", "mwl",
         "When a Claude sign-in code is not whole, Spaces shows what Claude said and asks for it again. Claude Opus "
         "5.6 and Sonnet 5.6 show their real size, 1M tokens, right after an update."),
        ("0.2.5", "2026-12-22", "mwl",
         "Claude Opus 5.6 and Sonnet 5.6 have their real size, 1M tokens, so the context meter no longer fills "
         "five times too fast. Long conversations on Opus 5.6 are cached again less often, and co-edit links work "
         "on something several devices edit. Point to change and the search for text inside images are gone."),
        ("0.2.4", "2026-12-22", "mwl",
         "A newly paired iPhone or computer sees only what you share with it. Shared spaces from another desktop "
         "appear in your sidebar with their web pages, and spaces can support several editors at once."),
        ("0.2.2", "2026-12-20", "mwl",
         "New chat sits beside the tabs on the iPhone. Point to a control on the desktop to ask for a change, open a "
         "side conversation about a passage, and preview a layout at phone size. Lists can recover removed records, "
         "compare duplicates and draw charts."),
        ("0.2.1", "2026-12-13", "mwl",
         "New Chat can read the spaces another computer allows you to use, without adding them to your sidebar "
         "first. Ask for editing access for a limited time, and keep a private list of what is assigned to you."),
        ("0.2.0", "2026-12-12", "mwl",
         "Collaboration (beta): invite someone to work with you while each of you keeps your own home, agent "
         "and settings. Ordinary members can read the entire common record, including drafts and history. On "
         "supported Macs, Apple Intelligence can answer text questions offline. Updates handle more "
         "customizations, and long chat lists open faster."),
        ("0.1.39", "2026-12-11", "mwl",
         "Settings lists every link you have shared. A Design or Canvas link carries only what you shared, a link "
         "opens in Spaces, and a Shared space keeps links others sent you. Shared links are safer, and "
         "notifications show their words on a locked iPhone."),
        ("0.1.38", "2026-12-11", "mwl",
         "Live shares: share a space as a link anyone can open in a browser, to watch, add to, review or edit "
         "together with live cursors. Notifications reach the iPhone while the app is closed."),
        ("0.1.37", "2026-12-11", "mwl",
         "Spaces draws faster: the sidebar renders about three times quicker with many spaces. Spaces can keep a "
         "crash report with nothing personal in it, and sends it only if you say yes. Six example spaces to start "
         "from."),
        ("0.1.36", "2026-12-09", "mwl",
         "The agent starts answering sooner. A space's web page on an iPhone no longer goes white after the app was "
         "in the background. A conversation no longer jumps at the edge of a long thinking step, and on a phone a "
         "press on the prompt field no longer opens what lies behind it."),
        ("0.1.35", "2026-12-05", "mwl",
         "On Windows, closing the window no longer quits Spaces: it keeps running behind its icon in the notification "
         "area, so updaters, a paired phone and work under way go on. A click on the icon opens the window, a "
         "right-click quits, and starting Spaces again brings the window back."),
        ("0.1.34", "2026-12-05", "mwl",
         "The painted loop is the app's icon, its menu bar mark, its loader and the agent's mark. A long conversation "
         "no longer jumps while you are scrolled up. A brain file that reads a value, changes it and writes it back "
         "really stores it. On an iPhone with two computers paired, the tab bar follows the one in sight."),
        ("0.1.33", "2026-12-04", "mwl",
         "On a phone, a bar of tabs at the bottom replaces the drawer, iOS's own Liquid Glass bar on iOS 26 and later, "
         "and the notch pulls up into the whole conversation. Games in a space's web page get pointer lock on the Mac. "
         "Figures, tables and badges hold long data without shifting, and a finger shows what it presses."),
        ("0.1.32", "2026-12-04", "mwl",
         "Every space can be on your Apple Watch: a glance, spaces you play there (workouts, trackers, sets) and Talk to the agent by voice. The iPhone stays in step with your Mac when it locks, resumes or changes network, and selects text the iOS way. Two quick ticks in a list both stay, and long lists of data are read page by page."),
        ("0.1.31", "2026-12-02", "mwl",
         "The agent remembers every conversation: it can search everything said, run and found in earlier chats and "
         "agent runs, and read around what it finds. Web pages inside spaces no longer draw blank when several are "
         "open."),
        ("0.1.30", "2026-12-01", "mwl",
         "A publish no longer interrupts you: the notch, the conversation's folds and scroll, unread marks, a space's "
         "filters and its web page stay as they were, a dialog or a held press waits, and a change to one space swaps "
         "only that space. Spaces can show video and pixels natively, with an editor example. Checking a publish is "
         "faster."),
        ("0.1.29", "2026-11-30", "mwl",
         "A space that is still loading shows the Spaces ring instead of an empty page, and a slow table, chart or "
         "figure draws its own place while the rest is usable. Settings are grouped by topic: General first, then "
         "Spaces with each space's updates, notifications and keys, and Data & history last. Scrolling past an opened "
         "tool call keeps scrolling the conversation, and a long command shows whole. A space shows what the agent "
         "added to its data at once."),
        ("0.1.28", "2026-11-29", "mwl",
         "Agents a conversation starts show in the sidebar under it, and open to be read or stopped. A question the "
         "agent asks can carry pictures, a line under each answer, a default, several picks and a time limit. A new "
         "conversation of a space opens in full, with the whole prompt field. The app as it ships keeps its own design "
         "rules: a colour or a font written outside the theme is refused, with where it goes instead. The context "
         "meter drops right after a compaction, and scrolling past an opened tool call carries on down the "
         "conversation."),
        ("0.1.27", "2026-11-28", "mwl",
         "The launch fixes: 85 problems a newcomer would hit, found in a sweep before the launch and fixed. Presses "
         "land where you press, the file dialog and attaching files and pictures work as they should, and the first "
         "start is smoother."),
        ("0.1.26", "2026-11-28", "mwl",
         "Spaces runs on Linux. One window swaps in place between your own Spaces and any number of paired computers, "
         "with no restart: pick one in the sidebar, pair more in Settings. Every waiting screen is the app's ring "
         "drawing itself. If you changed your sidebar, ask Spaces to update the app keeping your design, so the "
         "switcher arrives in it."),
        ("0.1.25", "2026-11-28", "mw",
         "Far more of what Spaces knows and can do is open to what you ask it to build: who is connected, searching "
         "conversations, native menus and windows, the Dock, the clipboard, richer notifications, files on a phone. "
         "An updater reaches only what it declares. A question the agent asked survives a restart. Asking for a theme "
         "restyles the components, not only the colours. The store of your data is upgraded: an older version cannot "
         "open it afterwards."),
        ("0.1.24", "2026-11-27", "mw",
         "What you press in a window on another computer or a phone happens on that device, not on the computer it is "
         "connected to. The window moves to a space the agent shows only while you are in that conversation. A space "
         "can style the text in its fields. The disk image opens as a designed window. Drawing on a canvas with a "
         "finger works on a phone, and busy boards pan smoothly."),
        ("0.1.23", "2026-11-27", "mw",
         "Sending, stopping and answering show at once. Spaces the agent builds follow your own look. A paired phone "
         "finds the computer after its address changes. Spaces knows which device did what, for spaces that show it. "
         "A space's web page can use the camera and microphone after asking, so a call space can be built."),
        ("0.1.22", "2026-11-26", "mw",
         "Maths written in LaTeX shows as real formulas in answers and spaces. How long tasks finish, project notes, "
         "the agent's notifications and moving a chat into a space are files of your app you can change by asking. "
         "Windows no longer closes at start when the window was zoomed."),
        ("0.1.21", "2026-11-25", "mw",
         "Words on a turned shape of a whiteboard turn with it: a space can rotate the text and icons it draws."),
        ("0.1.20", "2026-11-25", "mw",
         "Switch between your own Spaces and a connected computer's from the top of the sidebar; your own keeps running "
         "meanwhile. A chat's chosen model shows at once."),
        ("0.1.19", "2026-11-24", "mw",
         "Choose a model for each conversation. Better keyboard focus, and better menus, titles and prompt field on "
         "the iPhone."),
        ("0.1.18", "2026-11-24", "mw",
         "On Windows a space's web page lies under the notch, menus and dialogs. On a Mac the app's ring in the menu "
         "bar opens a small chat. The sidebar's width can be dragged."),
        ("0.1.17", "2026-11-24", "mw",
         "What a window is looking at (a period, filters, the sort, a tab) is kept per window, so several windows of "
         "one Spaces stop moving each other."),
        ("0.1.16", "2026-11-24", "mw",
         "Each computer or phone on a shared Spaces stays where you put it: the agent opening a space moves only the "
         "window you asked from. The whole window zooms with ⌘=, ⌘− and ⌘0, and a message stopped before the agent "
         "read it comes back to the field."),
        ("0.1.15", "2026-11-24", "mw",
         "A space's data keeps its newest value instead of every write, so Spaces no longer slows down, grows on disk "
         "or comes up blank as values are rewritten."),
        ("0.1.14", "2026-11-23", "mw",
         "Spaces opens in a quarter of the time: the window no longer waits for the models and your shell before it "
         "shows anything."),
        ("0.1.12", "2026-11-23", "mw",
         "Long messages in the notch scroll instead of being cut, and only the steers the agent has not acted on yet "
         "are shown."),
        ("0.1.11", "2026-11-22", "mw",
         "Diagrams drawn from Mermaid text in spaces and answers, numbered steps for tasks, and task spaces laid out to "
         "be read at a glance."),
        ("0.1.10", "2026-11-22", "mw",
         "Spaces runs on Windows. Connect a computer to the Spaces of another one with the link from its Settings › "
         "Devices, and disconnect again."),
        ("0.1.9", "2026-11-21", "m",
         "Opening a tool step in a chat shows all its input and output, with its run time. A chat no longer goes blank "
         "when a tool's output holds an emoji. Model names and provider logos in the model menu, and answers with "
         "file rows, charts and figures."),
        ("0.1.8", "2026-11-20", "m",
         "Esc no longer leaves shortcuts dead, Rename space works again, spaces fit a narrow window, and the agent is "
         "told when it names an icon that does not exist."),
        ("0.1.7", "2026-11-20", "m",
         "Spaces keeps itself up to date: new versions download in the background and install with Restart to update."),
        ("0.1.6", "2026-11-19", "m",
         "The first build signed and notarized by Apple, so macOS no longer asks you to choose Open Anyway. A change the agent publishes "
         "keeps your scroll, typed text and focus."),
        ("0.1.5", "2026-11-18", "m",
         "Linking a phone, paste and word suggestions on the phone, and a shimmer on spaces the agent is "
         "working on."),
        ("0.1.4", "2026-11-17", "m",
         "Add account works with several providers connected, with their marks and a status dot each."),
        ("0.1.3", "2026-11-17", "m", "A polished introduction, and more than one ChatGPT account."),
        ("0.1.2", "2026-11-17", "m",
         "More than one Claude account, signing in to Claude from the window, and Settings that speak of Spaces."),
        ("0.1.1", "2026-11-16", "m",
         "Spaces carries its own git and ripgrep, so it works on a Mac without the developer tools."),
        ("0.1.0", "2026-11-16", "m", "The first build anyone could download."),
    ],
}
SYSTEM_NAMES = {"m": ("apple", "Mac"), "w": ("windows", "Windows"), "l": ("linux", "Linux")}

FACTS = [
    ("Download", f"Spaces {B['version']} ({day(B['date'])}) is free for Mac (Apple silicon, macOS 13.5 or later, a "
                 f"{B['mac']['size']} disk image signed and notarized by Apple), Windows 10 or 11 (64-bit, a "
                 f"{B['windows']['size']} installer) and Linux (x86_64, a {B['linux']['size']} tarball), from "
                 f"{kit.SITE}/download/."),
    ("iPhone", "An iPhone app is a public beta in TestFlight, at " + kit.SITE + "/testflight. It is a window of a computer running Spaces "
               "and needs one to pair with."),
    ("Updates", "The Mac app updates itself and keeps the person's changes. On Windows and Linux a new version is "
                "installed over the old one."),
]


# =====================================================================================================================
# Pictures. Everything below draws the app at its proportions with invented data: a sidebar of spaces, the sheet, the
# notch hanging from the sheet's top, the prompt field.

SIDE = [  # (depth, icon, name, mark): mark "sel", "dot" (something changed) or ""
    (0, "rocket", "Tern", ""), (1, "package", "Release 2.4", "sel"), (1, "git-pull-request", "Pull requests", "dot"),
    (1, "refresh-cw", "CI", ""), (0, "shopping-cart", "Groceries", ""), (0, "footprints", "Running", ""),
]
RELEASE = {
    "title": "Release 2.4", "sub": "4 of 6 merged · ships Thursday",
    "figures": [("Merged", "4"), ("In review", "1"), ("CI on release/2.4", "Passed"), ("Ships in", "3 days")],
    "items": [  # (title, pull request, who, state): state "merged" or "review" or "todo"
        ("Comment threads on boards", "#458", "mara-lind", "merged"),
        ("Export a board as PDF", "#461", "jon-vale", "merged"),
        ("Workspace roles migration", "#465", "theo-brandt", "merged"),
        ("Faster thumbnails", "#470", "ines-okafor", "merged"),
        ("Retry webhooks with backoff", "#471", "ines-okafor", "review"),
        ("Write the release notes", "", "", "todo"),
    ],
}
CHAT = "Notes for Thursday"


def _mark():
    """The app's icon at a small size: the ring painted on its dark tile."""
    return '<span class="dl-appicon" aria-hidden="true"><i></i></span>'


def _av(who):
    return f'<span class="dl-av">{who[0].upper()}</span>' if who else ""


def _side(compact=False):
    rows = []
    for depth, icon, name, mark in SIDE:
        end = '<i class="dl-dot"></i>' if mark == "dot" else ""
        rows.append(f'<div class="dl-row d{depth}{" sel" if mark == "sel" else ""}">{ic(icon, 13)}<span>{name}</span>{end}</div>')
    chat = "" if compact else f'<div class="dl-label">Today</div><div class="dl-row">{ic("message-square", 13)}<span>{CHAT}</span><em>2h</em></div>'
    return (f'<div class="dl-new">{ic("square-pen", 13)}<span>New chat</span></div>'
            f'<div class="dl-label">Spaces</div>{"".join(rows)}{chat}'
            f'<div class="dl-grow"></div><div class="dl-row">{ic("settings", 13)}<span>Settings</span></div>')


def _sheet(rows=6, figures=False):
    R = RELEASE
    done = sum(1 for *_, s in R["items"] if s == "merged")
    kpis = "".join(f'<div><span>{label}</span><b>{value}</b></div>' for label, value in R["figures"]) if figures else ""
    items = "".join(
        f'<div class="dl-item {state}"><span class="dl-box">{ic("check", 10) if state == "merged" else ""}</span>'
        f'<span class="dl-it">{title}</span><span class="dl-pr">{pr}</span>{_av(who)}'
        f'<span class="dl-chip {state}">{ {"merged": "Merged", "review": "In review", "todo": "To do"}[state]}</span></div>'
        for title, pr, who, state in R["items"][:rows])
    return (f'<div class="dl-notch">{ic("sparkles", 11)}Ask anything</div>'
            f'<div class="dl-title">{R["title"]}</div><div class="dl-subt">{R["sub"]}</div>'
            f'<div class="dl-meter"><i style="width:{done / len(R["items"]) * 100:.1f}%"></i></div>'
            + (f'<div class="dl-kpis">{kpis}</div>' if kpis else "") + f'<div class="dl-list">{items}</div>')


def _computer(system, extra=""):
    """A window of Spaces as each system frames it: the Mac's traffic lights in the sidebar, Windows' and KDE's title
    bars drawn by the system above the app."""
    if system == "mac":
        bar = ""
        lights = '<div class="dl-lights"><i></i><i></i><i></i></div>'
    elif system == "windows":
        bar = (f'<div class="dl-bar win">{_mark()}<span>Spaces</span><b class="dl-ctl">'
               f'{ic("minus", 12)}{ic("square", 10)}{ic("x", 13)}</b></div>')
        lights = ""
    else:
        bar = (f'<div class="dl-bar kde">{_mark()}<span>Spaces</span><b class="dl-ctl">'
               f'{ic("chevron-down", 12)}{ic("chevron-up", 12)}<i>{ic("x", 10)}</i></b></div>')
        lights = ""
    return (f'<div class="dl-win {system}{extra}">{bar}<div class="dl-app">'
            f'<div class="dl-side">{lights}{_side(system != "mac")}</div><div class="dl-sheet">{_sheet(6 if system == "mac" else 5, system == "mac")}</div>'
            f'</div></div>')


def _iphone():
    R = RELEASE
    items = "".join(
        f'<div class="dl-item {state}"><span class="dl-box">{ic("check", 9) if state == "merged" else ""}</span>'
        f'<span class="dl-it">{title}</span><span class="dl-pr">{pr}</span></div>'
        for title, pr, who, state in R["items"][:5])
    return f'''<div class="dl-phone"><div class="dl-screen">
  <div class="dl-status"><b>9:41</b><span class="dl-island"></span><span class="dl-batt"><i></i></span></div>
  <div class="dl-back">{ic("chevron-left", 12)}</div>
  <div class="dl-ptitle">{R["title"]}</div><div class="dl-subt">{R["sub"]}</div>
  <div class="dl-meter"><i style="width:66.7%"></i></div>
  <div class="dl-list">{items}</div>
  <div class="dl-ask">{ic("sparkles", 13)}</div>
  <div class="dl-home"></div>
</div></div>'''


def stage():
    """Four screens of the same Spaces, standing together: a KDE desktop and a Windows PC behind, the Mac in front,
    the iPhone beside it. Drawn at 1180 by 600 and scaled to the room (download.js, with steps in download.css)."""
    return f'''<div class="dl-fit dl-stage" role="img" aria-label="The same Release 2.4 space of Atlas open in Spaces on a Linux desktop, a Windows PC, a Mac and an iPhone">
  <div class="dl-in">
    <div class="dl-dev dl-at-linux">{_computer("linux", " dark")}</div>
    <div class="dl-dev dl-at-windows">{_computer("windows")}</div>
    <div class="dl-dev dl-at-mac">{_computer("mac")}</div>
    <div class="dl-dev dl-at-iphone">{_iphone()}</div>
  </div>
</div>'''


# The first five minutes: three pictures of the window at the moment each step names.

TILES = [("ChatGPT", "openai", "With your ChatGPT plan."), ("Claude", "claude", "With your Claude plan.")]
SMALL = [("GitHub Copilot", "githubcopilot"), ("Gemini", "gemini"), ("OpenRouter", "openrouter"), ("Mistral", "mistral"), ("Grok", "grok")]
ASK = "Keep a list of what to buy, and let me tick things off from my phone in the shop"
IDEAS = [("shopping-cart", "Shopping list"), ("list-checks", "To-dos"), ("chart-line", "Habit tracker"), ("package", "Inventory")]
GROCERIES = [("Oat milk", "2", True), ("Lemons", "6", False), ("Basil", "1 pot", False), ("Rye bread", "1", False),
             ("Coffee beans", "500 g", True)]
CHANGE = ("Put the ticked ones at the bottom, faded", "Done: ticked items sink to the bottom of Groceries and fade. "
          "Untick one and it moves back up.")


def _shot_connect():
    tiles = "".join(f'<div class="dl-tile{" busy" if name == "Claude" else ""}">{logo(mark, 18)}<b>{name}</b><span>{words}</span>'
                    f'{"<em>Continue in your browser.</em>" if name == "Claude" else ""}</div>'
                    for name, mark, words in TILES)
    small = "".join(f'<span>{logo(mark, 13)}{name}</span>' for name, mark in SMALL)
    return f'''<div class="dl-shot dl-connect"><div class="dl-lights"><i></i><i></i><i></i></div>
  <div class="dl-cc"><span class="dl-appicon big"><i></i></span><b class="dl-h">Connect a model</b>
  <p>Spaces thinks with a model you already pay for. Sign in with your plan, or add an API key.</p>
  <div class="dl-tiles">{tiles}</div><div class="dl-small">{small}<span class="dl-other">Another provider{ic("chevron-down", 11)}</span></div></div>
</div>'''


def _shot_ask():
    ideas = "".join(f'<span>{ic(icon, 12)}{label}</span>' for icon, label in IDEAS)
    return f'''<div class="dl-shot dl-ask-shot"><div class="dl-side"><div class="dl-lights"><i></i><i></i><i></i></div>
  <div class="dl-new">{ic("square-pen", 13)}<span>New chat</span></div><div class="dl-grow"></div>
  <div class="dl-row">{ic("settings", 13)}<span>Settings</span></div></div>
  <div class="dl-sheet"><div class="dl-hc"><b class="dl-h">What should we build?</b>
  <p>Ask anything, or describe a tool and it becomes part of this app.</p>
  <div class="dl-field"><span>{ASK}<i class="dl-caret"></i></span>
  <div class="dl-fbar">{ic("plus", 13)}<em>Claude Opus</em><span class="dl-send">{ic("arrow-up", 12)}</span></div></div>
  <div class="dl-ideas">{ideas}</div></div></div>
</div>'''


def _shot_change():
    rows = sorted(GROCERIES, key=lambda g: g[2])
    items = "".join(f'<div class="dl-gitem{" done" if done else ""}"><span class="dl-box">{ic("check", 10) if done else ""}</span>'
                    f'<span class="dl-it">{name}</span><span class="dl-pr">{qty}</span></div>' for name, qty, done in rows)
    side = "".join(f'<div class="dl-row{" sel new" if name == "Groceries" else ""}">{ic(icon, 13)}<span>{name}</span></div>'
                   for icon, name in [("shopping-cart", "Groceries")])
    return f'''<div class="dl-shot dl-change"><div class="dl-side"><div class="dl-lights"><i></i><i></i><i></i></div>
  <div class="dl-new">{ic("square-pen", 13)}<span>New chat</span></div><div class="dl-label">Spaces</div>{side}
  <div class="dl-label">Today</div><div class="dl-row">{ic("message-square", 13)}<span>Keep a list of what to buy</span></div>
  <div class="dl-grow"></div><div class="dl-row">{ic("settings", 13)}<span>Settings</span></div></div>
  <div class="dl-sheet"><div class="dl-title">Groceries</div><div class="dl-subt">3 to buy · 2 in the basket</div>
  <div class="dl-add">{ic("plus", 12)}Add an item</div><div class="dl-list">{items}</div>
  <div class="dl-open"><div class="dl-ohead">{ic("message-square", 11)}<b>Keep a list of what to buy</b>{ic("chevron-down", 11)}</div>
  <div class="dl-you">{CHANGE[0]}</div><p>{CHANGE[1]}</p>
  <div class="dl-pub">{ic("circle-check", 12)}<b>Published</b><span>Ticked items sink and fade</span><em>{ic("undo-2", 11)}Undo</em></div>
  <div class="dl-ofield">Ask anything<span class="dl-send">{ic("arrow-up", 11)}</span></div></div></div>
</div>'''


SHOTS = {"connect": _shot_connect, "ask": _shot_ask, "change": _shot_change}


# =====================================================================================================================
# The first page's section.

def platforms():
    P = PLATFORMS
    systems = "".join(
        f'<li class="dl-sys" data-sys="{sid}"><div class="dl-sys-name">{logo(mark, 20)}<b>{name}</b></div><p>{line}</p></li>'
        for sid, mark, name, line in P["systems"])
    label, href = P["more"]
    return f'''<section class="band" id="platforms">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{P["heading"]}</h2><p class="sub">{P["sub"]}</p></div>
    <div class="dl-desk" data-reveal>{stage()}</div>
    <ul class="dl-systems" data-reveal>{systems}</ul>
    <div class="dl-go" data-reveal>{kit.get("primary")}{kit.more(label, href)}</div>
  </div>
</section>'''


HOME = {"platforms": platforms}


# =====================================================================================================================
# The download page.

def _card(s):
    sid = s["id"]
    head = f'<div class="dl-chead">{logo(s["logo"], 30)}<div><h3>{s["name"]}</h3><p>{s["needs"]}</p></div><span class="dl-mine">{ic("check", 12)}{GET["mine"]}</span></div>'
    if sid == "iphone":
        label, href = s["link"]
        action = (f'<div class="dl-act"><a class="btn primary" href="{kit.TESTFLIGHT}">{ic("smartphone", 15)}{s["button"]}</a>'
                  f'{kit.more(label, href)}</div>')
        meta = '<p class="dl-meta">Pairs with Spaces on a Mac, a Windows PC or a Linux computer</p>'
    else:
        f = B[sid]
        action = f'<div class="dl-act"><a class="btn primary" href="{f["url"]}">{ic("download", 15)}{s["button"]}</a></div>'
        meta = f'<p class="dl-meta">{s["file"]} · {f["size"]} · version {B["version"]}, {day(B["date"], True)}</p>'
    commands = ""
    if s.get("commands"):
        lines = "".join(f'<code>{c}</code>' for c in s["commands"])
        commands = (f'<div class="dl-cmd"><div class="dl-cmd-lines">{lines}</div>'
                    f'<button class="dl-copy" type="button" hidden data-copy="{" && ".join(s["commands"])}">{ic("copy", 13)}<span>Copy</span></button></div>')
    steps = "".join(f"<li>{step}</li>" for step in s.get("steps", []))
    steps = f'<ol class="dl-steps">{steps}</ol>' if steps else ""
    return f'''<article class="dl-card" data-sys="{sid}" id="{sid}">
  <div class="dl-cmain">{head}{action}{meta}<p class="dl-note">{s["note"]}</p></div>
  {f'<div class="dl-cmore">{commands}{steps}</div>' if commands or steps else ""}
</article>'''


def _cell(value):
    if value in ("yes", "no", "untried"):
        mark = {"yes": ic("check", 14), "no": '<i class="dl-dash"></i>', "untried": ic("circle", 10)}[value]
        return f'<span class="dl-v {value}">{mark}{WHERE["words"][value]}</span>'
    return f'<span class="dl-v words">{value}</span>'


def _where():
    T = WHERE
    head = "".join(f'<th scope="col">{h}</th>' for h in T["head"])
    rows = "".join(
        f'<tr><th scope="row">{what}</th>' + "".join(f'<td data-th="{T["head"][i + 1]}">{_cell(v)}</td>' for i, v in enumerate(cells)) + "</tr>"
        for what, *cells in T["rows"])
    return f'<table class="dl-table"><thead><tr>{head}</tr></thead><tbody>{rows}</tbody></table><p class="dl-after">{T["after"]}</p>'


def download():
    N, F, U, R, S = NEED, FIRST, UPDATES, REMOVE, SOURCE
    cards = "".join(_card(s) for s in SYSTEMS)
    plans = "".join(f'<li>{logo(mark, 22)}<div><b>{name}</b><span>{words}</span></div></li>' for name, mark, words in N["plans"])
    keys = "".join(f'<li>{logo(mark, 16)}{name}</li>' for name, mark in N["keys"])
    first = "".join(
        f'<li class="dl-five" data-reveal><div class="dl-ftext"><span class="dl-num">{i + 1:02d}</span><h3>{title}</h3><p>{text}</p></div>'
        f'<div class="dl-frame"><div class="dl-fit dl-pic">{SHOTS[art]()}</div></div></li>'
        for i, (title, text, art) in enumerate(F["steps"]))
    updates = "".join(f'<li>{logo(mark, 18)}<div><b>{name}</b><span>{text}</span></div></li>' for mark, name, text in U["rows"])
    removes = "".join(f'<li>{logo(mark, 18)}<div><b>{name}</b><span>{how}</span><span class="dl-kept">{R["kept"]} <code>{where}</code></span></div></li>'
                      for mark, name, how, where in R["rows"])
    more_label, more_href = U["more"]
    extra = f'<p class="fine rise">{GET["fine"].format(version=B["version"], date=day(B["date"]))}</p>'
    return f'''{kit.top(GET["heading"], GET["lede"], extra)}
<section class="band tight" id="systems"><div class="wrap">
  <h2 class="dl-hidden">{GET["cards_heading"]}</h2>
  <div class="dl-cards">{cards}</div>
</div></section>
<section class="band" id="need"><div class="wrap two">
  <div data-reveal><h2 class="title small">{N["heading"]}</h2><p class="sub dl-sub">{N["sub"]}</p></div>
  <div class="dl-need" data-reveal>
    <p class="dl-lab">{N["plans_label"]}</p><ul class="dl-plans">{plans}</ul>
    <p class="dl-lab">{N["keys_label"]}</p><ul class="dl-keys">{keys}</ul>
    <p class="dl-fine">{N["claude"]}</p><p class="dl-fine">{N["accounts"]}</p>
  </div>
</div></section>
<section class="band" id="first"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{F["heading"]}</h2><p class="sub">{F["sub"]}</p></div>
  <ol class="dl-first">{first}</ol>
</div></section>
<section class="band" id="where"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{WHERE["heading"]}</h2><p class="sub">{WHERE["sub"]}</p></div>
  <div class="dl-where" data-reveal>{_where()}</div>
</div></section>
<section class="band" id="updates"><div class="wrap rows">
  <div class="two"><div data-reveal><h2 class="title small">{U["heading"]}</h2><p class="sub dl-sub">{U["sub"]}</p><p class="after left">{kit.more(more_label, more_href)}</p></div>
    <ul class="dl-list-rows" data-reveal>{updates}</ul></div>
  <div class="two" id="remove"><div data-reveal><h2 class="title small">{R["heading"]}</h2><p class="sub dl-sub">{R["sub"]}</p></div>
    <ul class="dl-list-rows" data-reveal>{removes}</ul></div>
  <div class="two" id="source"><h2 class="title small" data-reveal>{S["heading"]}</h2>
    <div class="text" data-reveal><p>{S["text"]}</p><p class="dl-early">{S["early"]}</p></div></div>
</div></section>
{kit.call()}'''


# =====================================================================================================================
# What's new.

def changelog():
    C = CHANGES
    days = {}
    for version, date, systems, notes in C["versions"]:
        days.setdefault(date, []).append((version, systems, notes))
    blocks = []
    for date, versions in days.items():
        entries = "".join(
            f'<article class="dl-ver" id="v{v.replace(".", "-")}"><div class="dl-vhead"><h3>Spaces {v}</h3>'
            f'<span class="dl-for">{"".join(f"""<span title="{SYSTEM_NAMES[s][1]}">{logo(SYSTEM_NAMES[s][0], 13)}<i>{SYSTEM_NAMES[s][1]}</i></span>""" for s in systems)}</span></div>'
            f'<p>{notes}</p></article>' for v, systems, notes in versions)
        blocks.append(f'<div class="dl-day" data-reveal><h2 class="dl-date"><time datetime="{date}">{day(date)}</time></h2><div class="dl-vers">{entries}</div></div>')
    latest = C["versions"][0][0]
    extra = f'<div class="cta rise">{kit.get("light")}</div><p class="fine rise">Spaces {latest} is the newest. {C["files"]}</p>'
    return f'''{kit.top(C["heading"], C["lede"], extra)}
<section class="band tight" id="versions"><div class="wrap dl-log">{"".join(blocks)}</div></section>
{kit.call()}'''


PAGES = [
    {"path": "/download/", "name": "Download", "title": GET["title"], "description": GET["description"],
     "summary": GET["summary"], "body": download},
    {"path": "/changelog/", "name": "What's new", "title": CHANGES["title"], "description": CHANGES["description"],
     "summary": CHANGES["summary"], "body": changelog},
]
