# Devices: other devices, shared brains, several Spaces in one window. The first page's section `devices` and the
# page /devices/. Words first (every line backed by docs/notes/phone.md, docs/seamless-switch.md, seed/settings/phone.js,
# seed/prompts/app.md "Every window is a Spaces of its own" and "Who did it", brain/src/remote.ts, src/kernel.rs),
# then the data the pictures are drawn from (Atlas, its product Tern, mara-lind, theo-brandt, ines-okafor, jon-vale:
# all invented), then markup. A visitor never reads "client", "side" or "host": a computer holds the Spaces, the
# others are its windows, and "brain" is introduced once, with its picture, before it is used.
import random

from parts import kit
from parts.kit import ic, logo

# ---------------------------------------------------------------------------------------------------------------------
# Words: the first page

HOME_WORDS = {
    "heading": 'Kept on one computer.<br class="wide"> Open on all of them',
    "sub": "Your Spaces lives on one computer. Pair your iPhone, a laptop or a Windows PC and each becomes a window of "
           "it, with the same spaces and the same agent. Tick something on the phone and the Mac shows it within about a "
           "second.",
    "points": [  # (icon, title, the mechanism)
        ("smartphone", "A window, not a remote",
         "What you press happens where you press it. A file opened on the phone opens on the phone; what the spaces "
         "hold is what is shared."),
        ("lock", "Straight between your devices",
         "Over your own network or Tailscale, encrypted between the two devices, with no server in between. The "
         "computer holding your Spaces needs to be on, with Spaces open."),
        ("users", "One Spaces for a team",
         "Several people can pair with one computer, such as the office's. Spaces knows who changed each thing last, "
         "and every window keeps its own filters and tabs."),
        ("chevrons-up-down", "Several Spaces, one window",
         "Your own Spaces and the office's sit in the same window. A menu in the sidebar swaps between them in place."),
    ],
    "more": ("How devices and sharing work", "/devices/"),
}

# ---------------------------------------------------------------------------------------------------------------------
# Words: the page

PAGE_WORDS = {
    "title": "Spaces on your iPhone, PC and team: devices and sharing",
    "description": "Pair an iPhone, a Mac, a Windows PC or a Linux machine with the computer that holds your Spaces: "
                   "direct, encrypted, no account. What travels, and the limits.",
    "summary": "How one computer's Spaces is opened from an iPhone, other computers and other people's windows: pairing, "
               "what travels and what stays, switching between Spaces, sharing, and the limits.",
    "heading": "Your Spaces on every device",
    "lede": "Your spaces live on one computer. Pair an iPhone, another Mac, a Windows PC or a Linux machine, and each "
            "becomes a window of it, connected directly over your network or Tailscale.",
    "platforms": [("apple", "Mac"), ("windows", "Windows"), ("linux", "Linux"), ("apple", "iPhone, in TestFlight")],
}

BRAIN = {
    "heading": "One computer holds your Spaces",
    "body": [
        "Every computer running Spaces has a <b>brain</b>: the part that keeps your spaces, their data and your "
        "conversations, runs the agent, and runs the updaters that keep spaces current. A window shows a brain's Spaces.",
        "On the computer you installed Spaces on, the window and the brain sit side by side. Pair another device and it "
        "becomes one more window of that same brain: an iPhone, another Mac, a Windows PC or a Linux machine.",
        "The agent works where the brain is, with that computer's AI account, folders and commands. A question typed "
        "on the phone is answered by the agent on your Mac.",
    ],
    # The diagram: the brain and what it keeps, the AI account it reaches, and its windows.
    "core": ("Mara's Mac", "The brain, with its own window"),
    "keeps": [("layers", "Your spaces"), ("database", "Their data"), ("message-square", "Conversations"),
              ("sparkles", "The agent"), ("refresh-cw", "Updaters")],
    "ai": "Your AI account",
    "link": "Your network or Tailscale, encrypted",
    "windows": [  # (kind, name, what it is)
        ("phone", "Mara's iPhone", "A window"),
        ("laptop", "Mara's MacBook", "A window"),
        ("pc", "Office PC", "A window, on Windows"),
        ("linux", "Theo's laptop", "A window, on Linux"),
    ],
}

WHERE = {
    "heading": "What you press happens where you press it",
    "body": [
        "A paired device is not a remote control. The brain holds the state, and the window you press in does the act.",
        "Open a file from the phone and it opens on the phone. A download lands in that device's Downloads, the file "
        "dialog is that device's, a link opens in its own browser. Nothing pressed on one screen pops up on another.",
        "What is shared is what the spaces hold: a ticked item, a message to the agent, a new space. It is on every "
        "window within about a second.",
    ],
    "phone_caption": ("On the iPhone", "The notes open here, in the phone's own viewer."),
    "mac_caption": ("On the Mac, at the same moment", "The list shows the tick. Nothing else opens."),
}

PAIR = {
    "heading": "Pairing takes a minute",
    "sub": "Both ways start in Settings › Devices, on the computer that holds your Spaces.",
    "phone": ("An iPhone", [
        ("Show the code", "On the computer, choose Pair iPhone. The code it shows pairs one iPhone."),
        ("Scan it", "Point the iPhone's Camera at the code, then tap the Spaces link that shows over it."),
        ("Your spaces, in your pocket", "Spaces opens on the iPhone with your spaces. From then on it connects by itself."),
    ]),
    "computer": ("Another computer", [
        ("Copy a link", "On the computer, choose Copy link and send it to the other one, in a message or a note."),
        ("Open it there", "Open the link on the other computer, and Spaces there asks before it connects. Or "
                          "choose Paste link in its Settings › Devices."),
        ("Both, one menu away", "That window now shows your spaces. Its own stay as they were, and the sidebar "
                                "switches between them."),
    ]),
    "after": "Each device can be renamed, and forgotten in the same place. A forgotten device is cut off at once, and "
             "only a new code or link pairs it again.",
}

TRAVELS = {
    "heading": "What travels, and what stays put",
    "between": ("Between the computer and a paired device", [
        "What you see and do: the data of the spaces you open, the conversations, what you type.",
        "A copy of the app's scripts and of its pictures, so the device draws the spaces itself.",
        "A file you open from a link, fetched for the device that opened it.",
    ]),
    "stays": ("Stays on the computer that holds your Spaces", [
        "The database of your spaces' data and your conversations.",
        "The keys your spaces use for other services. A paired device can neither read nor set them.",
        "The agent, the commands your buttons run, and the updaters. They run there.",
    ]),
    "sealed_heading": "How the connection is sealed",
    "sealed": [
        "The two devices talk directly, over your local network or Tailscale. No relay and no server of ours or anyone "
        "else's sits in between, and nothing syncs to a cloud.",
        "Each device gets a key of its own when it is paired, held by those two devices alone. Every session derives "
        "fresh keys from it, and every message is sealed with ChaCha20-Poly1305, so a recorded session cannot be "
        "played again.",
        "Each time a device connects, the computer tells it every address it has now, so a new address on the network "
        "or on Tailscale does not cut it off, as long as one it knew still answers.",
        'Pairing adds no service of anyone\'s. What reaches your AI provider still goes from the computer that holds '
        'your Spaces, as <a href="/privacy/#leaves">Your data</a> lists.',
    ],
}

NEED = {
    "heading": "What you need",
    "items": [
        ("The computer that holds your Spaces, on", "A Mac, a Windows PC or a Linux machine, with Spaces open. While it "
                                                   "sleeps, its windows wait for it."),
        ("The same network, or Tailscale on both", "At home or in the office the local network is enough. Away from it, "
                                                   "Tailscale on both devices joins them, with nothing to set up in Spaces."),
        ("Spaces on the other device", 'For Mac, Windows or Linux from <a href="/download/">the download page</a>. '
                                       'Spaces for iPhone is <a href="/testflight">a public beta in TestFlight</a>.'),
        ("No account", "Pairing needs no sign-up. The AI account stays signed in on the computer that holds your Spaces."),
    ],
}

SWITCH = {
    "heading": "Your Spaces and the office's, in one window",
    "body": [
        "A window can show more than one Spaces. Pair your laptop with the office computer and the menu at the top of "
        "the sidebar lists both. Pick one and the window swaps to it in place, without a restart.",
        "Each keeps its own spaces, data, look and place, so coming back lands on the page you left. Your own Spaces "
        "keeps running while the window shows another: its updaters, its agent, your phone.",
        "A computer can also be set up only as a window of another one. It then runs no brain of its own until you ask "
        "it to.",
    ],
    "tried": "Tried on Mac, Windows and Linux, with three Spaces in one window.",
}

PEOPLE_WORDS = {
    "heading": "One Spaces, several people",
    "body": [
        "Several windows can share one brain: a household on the computer in the study, a team on the office's. "
        "Everyone works in the same spaces, and a change by one is on everyone's screen within about a second.",
        "Spaces knows who changed each value last, and when, and every device has a name and a picture of its own. "
        "Ask for it, and a space shows who ticked what, or who is looking at it now.",
        "What a window is looking at stays its own: a filter, a tab, the period picked. Theo picking Open does not "
        "change what Mara sees.",
        "When someone asks the agent from their window, it works on the computer that holds the Spaces, with that "
        "computer's AI account.",
    ],
    "careful_heading": "Before you pair someone",
    "careful": "There are no roles or permissions yet. A paired device can do everything the computer's own window can, "
               "except pair or forget devices, read or set keys, reset the app and sign out of AI accounts. So pair "
               "only devices and people you trust, and forget a device as soon as it should no longer reach your spaces.",
}

LIMITS = {
    "heading": "What it does not do yet",
    "items": [
        ("Reach a computer that is off", "There is no relay. A window reaches the computer only while it is on with "
                                         "Spaces open, and waits until it is."),
        ("Work offline", "A window needs its computer to reach the data. Nothing is kept in a cloud to fall back on."),
        ("Wake a closed phone", "A notification reaches the iPhone while its app is open. There is no push while it is "
                                "closed."),
        ("Roles per person", "Everyone paired can do nearly everything. Permissions for each person are not built."),
        ("Android, or an iPad layout", "There is no Android app, and Spaces for iPhone has no layout of its own for iPad."),
        ("The App Store", "Spaces for iPhone is a public beta in TestFlight, not yet on the App Store."),
    ],
}

QUESTIONS = [
    ("Can I use Spaces on my iPhone?",
     "Yes, as a window of the computer that holds your Spaces. The iPhone app is a public beta in TestFlight, open to "
     "anyone, and not yet on the App Store. Pair it in Settings › Devices on that computer: it shows a code, and the iPhone's Camera scans it."),
    ("What happens when my computer is asleep or off?",
     "Its windows wait. A paired device reaches your spaces only while the computer that holds them is on with Spaces "
     "open; there is no relay or cloud copy to fall back on. When the computer is back, the windows connect by "
     "themselves."),
    ("Does it work away from home?",
     "Yes, with Tailscale on both devices. Pairing includes the computer's Tailscale address, so nothing else needs "
     "setting up. Without Tailscale, the devices need to be on the same network."),
    ("Can two people edit at once?",
     "Yes. Every window works on the same Spaces, kept in one place, so there are no copies to merge later: a change "
     "made in one is on the others within about a second. Two changes to the very same thing at the same moment are not "
     "merged; the one saved last is kept."),
    ("Is there an Android app?",
     "No. The phone app is for iPhone. Any Mac, Windows PC or Linux machine running Spaces can be paired as a window."),
    ("Does the agent run on my phone?",
     "No. The agent runs on the computer that holds your Spaces, with its AI account, folders and commands. The phone "
     "shows what it is doing and lets you ask it things."),
    ("Can I add photos from my phone?",
     "Yes. The + of a field on the iPhone opens the photo library, the camera and Files, and what you pick goes to the "
     "space on your computer."),
    ("Is the connection encrypted?",
     "Yes. Each paired device has a key of its own, every session derives fresh keys from it, and every message is "
     "sealed with ChaCha20-Poly1305. The two devices talk directly, with no server in between."),
    ("Can people I share with see everything?",
     "Nearly. There are no roles yet: a paired device can do what the computer's own window can, except pair or forget "
     "devices, read or set keys, reset the app and sign out of AI accounts. Pair only people you trust."),
    ("How do I remove a device?",
     "In Settings › Devices on the computer that holds your Spaces, choose Forget beside it. It is cut off at once and "
     "can pair again only with a new code or link."),
]

FACTS = [
    ("Devices", "Spaces lives on one computer. An iPhone, another Mac, a Windows PC or a Linux machine paired with it "
                "becomes a window of that computer's Spaces."),
    ("Pairing", "In Settings › Devices: an iPhone scans a code with its Camera; another computer opens a copied link. "
                "No account is needed."),
    ("Connection", "Direct over the local network or Tailscale, encrypted between the two devices (a key per device, "
                   "fresh keys per session, ChaCha20-Poly1305). No relay and no cloud."),
    ("Requirement", "The computer that holds the Spaces must be on with Spaces open."),
    ("Several Spaces", "A window can switch in place between its own Spaces and each computer it is paired with."),
    ("Sharing", "Several people's windows can share one Spaces. There are no roles yet: pair only people you trust."),
    ("iPhone", "Spaces for iPhone is a public beta in TestFlight, not yet on the App Store. There is no Android app."),
]

# ---------------------------------------------------------------------------------------------------------------------
# Data the pictures are drawn from. Invented: Atlas, its product Tern, its people.

PEOPLE = {  # who: (initials, their profile's colour)
    "mara-lind": ("ML", "#c8643f"), "theo-brandt": ("TB", "#3f6fd1"),
    "ines-okafor": ("IO", "#2f8a64"), "jon-vale": ("JV", "#8a5cc7"),
}
# The release checklist every picture shows. The row marked "live" is the one ticked on the phone.
RELEASE = [  # (item, pull request, state, who, when)
    ("Comment threads on boards", "#458", "done", "mara-lind", "Mon"),
    ("Export a board as PDF", "#461", "done", "theo-brandt", "Tue"),
    ("Workspace roles migration", "#465", "done", "ines-okafor", "Tue"),
    ("Retry webhooks with backoff", "#471", "done", "ines-okafor", "Wed"),
    ("Write the release notes", "notes", "live", "jon-vale", "just now"),
    ("Group the sidebar by team", "#468", "open", "", ""),
    ("Update the changelog page", "", "open", "", ""),
    ("Tell support what changed", "", "open", "", ""),
]
SPACE = {"name": "Release 2.4", "sub": "Tern · ships Thursday", "file": "release-notes.pdf"}
SIDEBAR = [  # (depth, icon, name, mark): "sel", "dot", ""
    (0, "map", "Atlas", ""), (1, "rocket", "Release 2.4", "sel"), (1, "git-pull-request", "Pull requests", "dot"),
    (1, "chart-line", "Signups", ""), (1, "calendar", "Meetings", ""),
    (0, "heart", "Life", ""), (1, "shopping-cart", "Groceries", ""), (1, "footprints", "Running", ""),
]
CHATS = [("Draft the 2.4 release notes", "12m"), ("Why did signups dip on Sunday", "1h")]
NOTES = [("t", "Tern 2.4"), ("d", "Release notes, draft"),
         ("h", "Comment threads on boards"), ("p", "Reply to a card where it sits on the board, and resolve the thread when "
                                                  "the work is done. Everyone on the board is told."),
         ("h", "Export a board as PDF"), ("p", "Every page of a board, in the order you laid it out, with its comments "
                                              "as notes in the margin."),
         ("h", "Workspace roles"), ("p", "Owners can now hand a workspace to someone else. Existing roles move over "
                                        "by themselves."),
         ("h", "Retry webhooks"), ("p", "A failed delivery is tried again after 1, 5 and 30 minutes, then shown in the "
                                        "log.")]
COMPUTERS = [  # the switcher: (icon, name, words)
    ("laptop", "Mara's MacBook", ""), ("monitor-smartphone", "Atlas office", ""),
    ("monitor-smartphone", "Home Mac mini (not reachable)", ""),
]
OFFICE_TREE = [(0, "map", "Atlas", ""), (1, "rocket", "Release 2.4", ""), (1, "headphones", "Support rota", "sel"),
               (1, "receipt", "Expenses", "dot"), (1, "calendar", "Meetings", "")]
ROTA = [  # the office's support rota: (day, who, hours)
    ("Mon", "ines-okafor", "08:00 to 12:00"), ("Mon", "jon-vale", "12:00 to 18:00"),
    ("Tue", "theo-brandt", "08:00 to 12:00"), ("Tue", "mara-lind", "12:00 to 18:00"),
    ("Wed", "jon-vale", "08:00 to 12:00"), ("Wed", "ines-okafor", "12:00 to 18:00"),
    ("Thu", "mara-lind", "08:00 to 12:00"), ("Thu", "theo-brandt", "12:00 to 18:00"),
    ("Fri", "jon-vale", "08:00 to 12:00"), ("Fri", "", "12:00 to 18:00"),
]
ACTIVITY = [("jon-vale", "ticked Write the release notes", "just now"), ("ines-okafor", "ticked Retry webhooks", "Wed"),
            ("mara-lind", "added Tell support what changed", "Wed")]
HERE_NOW = [("mara-lind", "Mara's MacBook"), ("theo-brandt", "Office PC"), ("ines-okafor", "Ines's iPhone")]

# ---------------------------------------------------------------------------------------------------------------------
# Small pieces


def face(who, size=22):
    initials, colour = PEOPLE[who]
    return f'<span class="dv-face" style="--c:{colour};width:{size}px;height:{size}px;font-size:{size * .42:.1f}px">{initials}</span>'


def box(state):
    """A checkbox. The live one holds both states: its fill comes in when the tick lands (devices.js)."""
    tick = f'<i class="dv-fill">{ic("check", 11)}</i>'
    if state == "done":
        return f'<span class="dv-box on">{tick}</span>'
    if state == "live":
        return f'<span class="dv-box live">{tick}</span>'
    return '<span class="dv-box"></span>'


def tree(rows):
    out = []
    for depth, glyph, name, mark in rows:
        trail = '<i class="dv-dot"></i>' if mark == "dot" else ""
        out.append(f'<div class="dv-row{" sel" if mark == "sel" else ""}{" in" if depth else ""}">{ic(glyph, 15)}'
                   f'<span>{name}</span>{trail}</div>')
    return "".join(out)


def side(rows=SIDEBAR, chats=CHATS, switch=None, lights=""):
    switcher = "" if switch is None else (
        f'<div class="dv-row dv-switch">{ic(switch[0], 15)}<span>{switch[1]}</span>{ic("chevrons-up-down", 13)}</div>')
    recent = "".join(f'<div class="dv-chat"><span>{what}</span><i>{when}</i></div>' for what, when in chats)
    return (f'<div class="dv-side">{lights}{switcher}<div class="dv-row dv-new">{ic("square-pen", 15)}<span>New chat</span></div>'
            f'<p class="dv-label">Spaces</p>{tree(rows)}'
            f'{"<p class=dv-label>Today</p>" + recent if chats else ""}'
            f'<div class="dv-grow"></div><div class="dv-row">{ic("settings", 15)}<span>Settings</span></div></div>')


def checklist(rows, who=True, pr=True, limit=None, tap=False):
    out = []
    for item, number, state, person, when in rows[:limit]:
        meta = ""
        if who and person:
            meta = f'<span class="dv-who{" dv-new-who" if state == "live" else ""}">{face(person, 18)}<i>{when}</i></span>'
        number_html = ""
        if pr and number:
            number_html = f'<span class="dv-pr">{ic("file-text", 12) if number == "notes" else ""}{"notes" if number == "notes" else number}</span>'
        touch = '<i class="dv-tap"></i>' if tap and state == "live" else ""
        out.append(f'<div class="dv-item {state}">{touch}{box(state)}<span class="dv-what"><b>{item}<i class="dv-strike"></i></b></span>'
                   f'{number_html}{meta}</div>')
    return "".join(out)


def count(rows):
    done = sum(1 for _, _, state, _, _ in rows if state == "done")
    return (f'<span class="dv-count"><b class="dv-was">{done} of {len(rows)} done</b>'
            f'<b class="dv-now">{done + 1} of {len(rows)} done</b></span>')


def meter(rows):
    done = sum(1 for _, _, state, _, _ in rows if state == "done")
    return (f'<div class="dv-meter"><i style="width:{done / len(rows) * 100:.1f}%"></i>'
            f'<i class="dv-meter-next" style="left:{done / len(rows) * 100:.1f}%;width:{100 / len(rows):.1f}%"></i></div>')


def notch(words="Ask anything"):
    return f'<div class="dv-notch">{ic("sparkles", 13)}<span>{words}</span></div>'


# ---------------------------------------------------------------------------------------------------------------------
# The devices, drawn at the app's proportions


def mac(sheet, rows=SIDEBAR, chats=CHATS, switch=None, cls="", label=None):
    """A Mac window: traffic lights over the sidebar, the sheet beside it."""
    tag = f'<span class="dv-tag">{label}</span>' if label else ""
    lights = f'<div class="dv-lights"><i></i><i></i><i></i>{ic("panel-left", 15)}</div>'
    return (f'<div class="dv-mac {cls}">{tag}<div class="dv-body">{side(rows, chats, switch, lights)}'
            f'<div class="dv-sheet">{sheet}</div></div></div>')


def rail(rows=SIDEBAR):
    """The sidebar narrowed to a rail of icons (the app's own, with the sidebar's button or a narrow window)."""
    icons = "".join(f'<span class="dv-ri{" sel" if mark == "sel" else ""}">{ic(glyph, 15)}{"<i></i>" if mark == "dot" else ""}</span>'
                    for depth, glyph, name, mark in rows)
    return f'<div class="dv-rail"><span class="dv-ri">{ic("square-pen", 15)}</span><span class="dv-gap"></span>{icons}<span class="dv-grow"></span><span class="dv-ri">{ic("settings", 15)}</span></div>'


def pc(sheet, rows=SIDEBAR, cls="", label=None, narrow=False):
    """A Windows window: its own title bar with the app's name and the three buttons, the app below it."""
    tag = f'<span class="dv-tag">{label}</span>' if label else ""
    controls = ('<span class="dv-ctl"><svg width="10" height="10" aria-hidden="true"><path d="M0 5.5h10" stroke="currentColor"/></svg>'
                '<svg width="10" height="10" aria-hidden="true"><rect x=".5" y=".5" width="9" height="9" fill="none" stroke="currentColor"/></svg>'
                '<svg width="10" height="10" aria-hidden="true"><path d="M.5 .5l9 9M9.5 .5l-9 9" stroke="currentColor"/></svg></span>')
    return (f'<div class="dv-pc {cls}">{tag}<div class="dv-bar"><img src="{kit.ASSET["icon"]}" alt="" width="16" height="16">'
            f'<span>Spaces</span>{controls}</div>'
            f'<div class="dv-body">{rail(rows) if narrow else side(rows, [], None)}<div class="dv-sheet">{sheet}</div></div></div>')


def iphone(screen, cls="", label=None, title=SPACE["name"], knob=True):
    """An iPhone: the status bar, the sheet under it with the glass menu button and the title beside it, the notch as a
    round button in the sheet's bottom corner (seed/main.js, notch.js)."""
    tag = f'<span class="dv-tag">{label}</span>' if label else ""
    head = (f'<div class="dv-phead"><span class="dv-menu">{ic("menu", 17)}</span><b>{title}</b></div>' if title else "")
    return (f'<div class="dv-phone {cls}">{tag}<div class="dv-glass"><div class="dv-status"><b>9:41</b><i class="dv-island"></i>'
            f'<span>{ic("wifi", 13)}<i class="dv-batt"></i></span></div>'
            f'<div class="dv-psheet">{head}{screen}{f"""<span class="dv-knob">{ic("sparkles", 17)}</span>""" if knob else ""}</div>'
            f'<i class="dv-homebar"></i></div></div>')


def release_sheet(rows=RELEASE, compact=False, file=True):
    attach = ""
    if file:
        attach = (f'<div class="dv-file">{ic("file-text", 15)}<span><b>{SPACE["file"]}</b><i>Draft from the agent, 3 pages</i></span>'
                  f'{ic("chevron-right", 14)}</div>')
    return (f'{notch()}<div class="dv-title"><h4>{SPACE["name"]}</h4><p>{SPACE["sub"]}</p></div>'
            f'<div class="dv-progress">{count(rows)}{meter(rows)}</div>'
            f'<div class="dv-list">{checklist(rows, who=not compact, pr=not compact)}</div>{attach}')


def phone_release(rows=RELEASE, file=False, more=False):
    attach = ""
    if more:
        attach = (f'<div class="dv-file dv-pfile">{ic("file-text", 15)}<span><b>{SPACE["file"]}</b>'
                  f'<i>Draft from the agent</i></span>{ic("chevron-right", 14)}</div>')
    if file:
        attach = (f'<div class="dv-file dv-pfile"><i class="dv-tap"></i>{ic("file-text", 15)}<span><b>{SPACE["file"]}</b>'
                  f'<i>Draft from the agent</i></span>{ic("chevron-right", 14)}</div>')
    shown = rows[2:7] if file else rows
    return (f'<div class="dv-psub">{count(rows)}{meter(rows)}</div><div class="dv-plist">{checklist(shown, who=False, pr=False, tap=True)}</div>'
            f'{attach}')


# ---------------------------------------------------------------------------------------------------------------------
# Pictures


# The pavement and the painted circle of the site's other scenes, under the three devices, in the scene's own units.
GROUND = dict(box=(-200, -120, 1400, 760), ring_at=(600, 150, 660), elevation=28, inner=0.93, slab=0.5, light=(0.5, 0.1),
              fade=(80, -120))


LEGEND = [("monitor", "The office PC, on Windows, in dark mode"), ("laptop", "Mara's Mac, which holds the Spaces"),
          ("smartphone", "Jon's iPhone, where the item was ticked")]


def scene():
    """The first page's picture: one list on a Mac, a Windows PC in dark mode and an iPhone. The tick is made on the
    phone and lands on the other two (devices.js runs it while it is in sight; without it, every screen shows it done)."""
    return f'''<div class="dv-fit dv-scene-fit"><div class="dv-scene" data-dv-live>
  {kit.draw.ground("dv-ground", **GROUND)}
  {pc(release_sheet(compact=True, file=False), cls="dv-at-pc dark lag", narrow=True)}
  {mac(release_sheet(file=False), cls="dv-at-mac lag")}
  {iphone(phone_release(more=True), cls="dv-at-phone")}
</div></div>
<p class="dv-legend">{"".join(f"<span>{ic(g, 15)}{t}</span>" for g, t in LEGEND)}</p>'''


def diagram():
    """The brain and its windows, for someone who has never heard the word: what it keeps, the AI account it reaches,
    the devices that show it, and the one kind of line between them."""
    B = BRAIN
    keeps = "".join(f'<li>{ic(glyph, 16)}<span>{name}</span></li>' for glyph, name in B["keeps"])
    devices = []
    for i, (kind, name, what) in enumerate(B["windows"]):
        devices.append(f'<div class="dv-node dv-n{i}"><div class="dv-icon dv-icon-{kind}">{mini(kind)}</div>'
                       f'<b>{name}</b><span>{what}</span></div>')
    lock = f'<span class="dv-lockchip">{ic("lock", 12)}</span>'
    return f'''<figure class="dv-diagram">
  <div class="dv-ai">{logo("openai", 15)}{logo("claude", 15)}{logo("gemini", 15)}<span>{B["ai"]}</span></div>
  <svg class="dv-wires dv-wide-only" viewBox="0 0 1000 560" preserveAspectRatio="none" aria-hidden="true">
    <path class="dv-up" d="M500 92 V176"/>
    <path d="M232 168 C 340 168, 330 260, 380 268"/><path d="M232 430 C 340 430, 330 330, 380 322"/>
    <path d="M768 168 C 660 168, 670 260, 620 268"/><path d="M768 430 C 660 430, 670 330, 620 322"/>
  </svg>
  <div class="dv-core">
    <div class="dv-core-head"><img src="{kit.ASSET["icon"]}" alt="" width="34" height="34"><span><b>{B["core"][0]}</b><i>{B["core"][1]}</i></span></div>
    <ul>{keeps}</ul>
  </div>
  {"".join(devices)}
  <p class="dv-wirelabel">{lock}{B["link"]}</p>
</figure>'''


def mini(kind):
    """A device at the size of a symbol: its frame, and the sidebar and sheet inside it as bars."""
    screen = ('<span class="dv-ms"><i class="dv-ms-side"><em></em><em></em><em class="on"></em><em></em></i>'
              '<i class="dv-ms-sheet"><em></em><em></em><em></em><em></em></i></span>')
    if kind == "phone":
        return f'<span class="dv-f-phone"><span class="dv-ms dv-ms-p"><i class="dv-ms-sheet"><em></em><em></em><em></em><em></em><em></em></i></span></span>'
    if kind == "pc":
        return f'<span class="dv-f-monitor"><span class="dv-winbar"></span>{screen}</span><span class="dv-stand"></span>'
    return f'<span class="dv-f-laptop dv-{kind}">{screen}</span><span class="dv-base"></span>'


def pressed():
    """Where a press happens: the phone opened the notes in its own viewer; the Mac, at the same moment, only shows
    the tick that came with it."""
    W = WHERE
    page = "".join(f'<p class="dv-n-{kind}">{line}</p>' for kind, line in NOTES)
    viewer = (f'<div class="dv-look"><div class="dv-look-bar"><b>Done</b><span>{SPACE["file"]}</span>{ic("share", 16)}</div>'
              f'<div class="dv-paper">{page}<p class="dv-pnum">1 of 3</p></div></div>')
    phone_screen = phone_release(file=True) + viewer
    caps = "".join(f'<p class="dv-cap"><b>{a}</b><span>{b}</span></p>' for a, b in (W["phone_caption"], W["mac_caption"]))
    return f'''<div class="dv-fit dv-pressed-fit"><div class="dv-pressed" data-dv-live data-dv-open>
  {iphone(phone_screen, cls="dv-pp-phone dv-viewing", knob=False)}
  {mac(release_sheet(), cls="dv-pp-mac lag")}
</div></div>
<div class="dv-caps">{caps}</div>'''


def qr(size=25, seed=11):
    """A pattern with a QR code's three corners. It is a picture of a code, not one: it holds no link."""
    rnd = random.Random(seed)
    cells = []
    def finder(x, y):
        return (f'<rect x="{x}" y="{y}" width="7" height="7"/><rect x="{x + 1}" y="{y + 1}" width="5" height="5" fill="#fff"/>'
                f'<rect x="{x + 2}" y="{y + 2}" width="3" height="3"/>')
    for y in range(size):
        for x in range(size):
            corner = (x < 8 and y < 8) or (x >= size - 8 and y < 8) or (x < 8 and y >= size - 8)
            if not corner and rnd.random() < 0.47:
                cells.append(f"M{x} {y}h1v1h-1z")
    return (f'<svg class="dv-qr" viewBox="-2 -2 {size + 4} {size + 4}" aria-hidden="true"><rect x="-2" y="-2" width="{size + 4}" height="{size + 4}" fill="#fff"/>'
            f'<path d="{"".join(cells)}"/>{finder(0, 0)}{finder(size - 7, 0)}{finder(0, size - 7)}</svg>')


def setting(title, words, control, below=""):
    return (f'<div class="dv-set"><div class="dv-set-row"><span><b>{title}</b><i>{words}</i></span>{control}</div>{below}</div>')


def button(label, main=False):
    return f'<span class="dv-btn{" main" if main else ""}">{label}</span>'


def pair_pictures():
    """The six steps, each a piece of the real screens: Settings › Devices (seed/settings/phone.js), the iPhone's
    Camera with the link over the code, the question a computer asks (src/kernel.rs), the sidebar's menu (seed/main.js)."""
    code = setting("Pair an iPhone", "Shows a code to scan with the iPhone's Camera.", button("Done"),
                   f'<div class="dv-set-below">{qr()}<div><b>Open the Camera on your iPhone and point it at the code.</b>'
                   f'<span>Tap the Spaces link that shows over it. Spaces opens with your spaces.</span>'
                   f'<span>The code pairs one iPhone, and works until it has.</span></div></div>')
    settings = f'<div class="dv-settings"><h5>Devices</h5><div class="dv-group">{code}</div></div>'
    camera = (f'<div class="dv-cam"><div class="dv-cam-view"><span class="dv-cam-code">{qr(seed=11)}<i></i><i></i><i></i><i></i></span>'
              f'<span class="dv-cam-link"><img src="{kit.ASSET["icon"]}" alt="" width="22" height="22"><span><b>Open in Spaces</b><i>spaces://pair</i></span></span></div>'
              f'<div class="dv-cam-foot"><i></i><b></b><i></i></div></div>')
    copy = setting("Connect another computer",
                   "Copied. Open it on the other computer, from a message, a note or the browser's address bar.",
                   button("Copy again"))
    pair_row = setting("Pair an iPhone", "Shows a code to scan with the iPhone's Camera.", button("Pair iPhone", True))
    settings2 = f'<div class="dv-settings"><h5>Devices</h5><div class="dv-group">{pair_row}{copy}</div></div>'
    ask = (f'<div class="dv-winask"><div class="dv-winask-bar"><span>Spaces</span><svg width="10" height="10" aria-hidden="true"><path d="M.5 .5l9 9M9.5 .5l-9 9" stroke="currentColor"/></svg></div>'
           f'<div class="dv-winask-body"><img src="{kit.ASSET["icon"]}" alt="" width="36" height="36"><div><b>Connect to Spaces on Mara\'s Mac?</b>'
           f'<p>This window will show the spaces of Mara\'s Mac and work there, while Spaces is open on it. Your own spaces '
           f'here stay as they are and keep running: the sidebar switches between them.</p></div></div>'
           f'<div class="dv-winask-foot">{button("Connect", True)}{button("Cancel")}</div></div>')
    menu = switch_menu([("laptop", "This PC", False), ("monitor-smartphone", "Mara's Mac", True)])
    switched = (f'<div class="dv-mini-side">{menu}<div class="dv-under">{tree(SIDEBAR[:6])}</div></div>')
    return {
        "phone": [f'<div class="dv-pic">{settings}</div>',
                  f'<div class="dv-pic dv-pic-phone">{iphone(camera, cls="dv-small dv-camera", title=None, knob=False)}</div>',
                  f'<div class="dv-pic dv-pic-phone">{iphone(phone_release(), cls="dv-small")}</div>'],
        "computer": [f'<div class="dv-pic">{settings2}</div>',
                     f'<div class="dv-pic dv-pic-ask">{ask}</div>',
                     f'<div class="dv-pic">{switched}</div>'],
    }


def switch_menu(items, label="Show the Spaces of"):
    shown = next(name for _, name, on in items if on)
    glyph = next(g for g, _, on in items if on)
    rows = "".join(f'<div class="dv-mi{" on" if on else ""}">{ic(g, 15)}<span>{name}</span>{ic("check", 14) if on else ""}</div>'
                   for g, name, on in items)
    return (f'<div class="dv-row dv-switch open">{ic(glyph, 15)}<span>{shown}</span>{ic("chevrons-up-down", 13)}</div>'
            f'<div class="dv-menu-pop"><p>{label}</p>{rows}</div>')


def switching():
    """A laptop's window showing the office's Spaces, the sidebar's menu open on the three it knows."""
    items = [("laptop", "Mara's MacBook", False), ("monitor-smartphone", "Atlas office", True),
             ("monitor-smartphone", "Home Mac mini (not reachable)", False)]
    rota = "".join(f'<div class="dv-rota-row"><span class="dv-day">{day}</span>{face(who, 22)}<b>{who}</b><i>{hours}</i></div>' if who else
                   f'<div class="dv-rota-row dv-open"><span class="dv-day">{day}</span><span class="dv-empty"></span><b>Nobody yet</b><i>{hours}</i></div>'
                   for day, who, hours in ROTA)
    sheet = (f'{notch()}<div class="dv-title"><h4>Support rota</h4><p>Atlas office · this week</p></div>'
             f'<div class="dv-list dv-rota">{rota}</div>')
    menu = f'<div class="dv-menu-over">{switch_menu(items)}</div>'
    window = mac(sheet, rows=OFFICE_TREE, chats=[("Who covers Friday afternoon", "5m")], switch=("monitor-smartphone", "Atlas office"),
                 cls="dv-office")
    return f'<div class="dv-fit dv-switch-fit"><div class="dv-switching">{window}{menu}</div></div>'


def sharing():
    """Two people's windows on the office's Spaces: the same list, each with its own tab picked, each change signed."""
    def sheet(pick, rows, activity=False, file=False):
        tail = ""
        if file:
            tail = (f'<div class="dv-file">{ic("file-text", 15)}<span><b>{SPACE["file"]}</b><i>Draft from the agent, 3 pages</i></span>'
                    f'{ic("chevron-right", 14)}</div>')
        tabs = "".join(f'<span class="{"on" if t == pick else ""}">{t}</span>' for t in ("All", "Mine", "Open"))
        log = ""
        if activity:
            log = '<p class="dv-label dv-log-label">Latest changes</p>' + "".join(
                f'<div class="dv-log">{face(who, 18)}<em><b>{who}</b> {what}</em><i>{when}</i></div>' for who, what, when in ACTIVITY)
        here = "".join(face(who, 22) for who, _ in HERE_NOW)
        return (f'{notch()}<div class="dv-title dv-title-row"><div><h4>{SPACE["name"]}</h4><p>{SPACE["sub"]}</p></div>'
                f'<div class="dv-here" title="Here now">{here}<i>here now</i></div></div>'
                f'<div class="dv-tabs">{tabs}</div><div class="dv-list">{checklist(rows, pr=False)}</div>{log}{tail}')
    still = [r for r in RELEASE if r[2] == "open"]
    left = mac(sheet("All", RELEASE, file=True), cls="dv-share-a", label="Mara's MacBook, All picked")
    right = pc(sheet("Open", still, activity=True), cls="dv-share-b", label="Theo's PC, Open picked")
    return f'<div class="dv-fit dv-share-fit"><div class="dv-sharing">{left}{right}</div></div>'


# ---------------------------------------------------------------------------------------------------------------------
# The first page's section


def section():
    H = HOME_WORDS
    points = "".join(f'<li data-reveal><span class="dv-pic-ic">{ic(glyph, 18)}</span><div><b>{title}</b><p>{body}</p></div></li>'
                     for glyph, title, body in H["points"])
    return f'''<section class="band dv-home" id="devices">
  <div class="wrap">
    <div class="split-head" data-reveal><h2 class="title">{H["heading"]}</h2><p class="sub">{H["sub"]}</p></div>
    <div class="dv-stage" data-reveal>{scene()}</div>
    <ul class="dv-points">{points}</ul>
    <p class="after">{kit.more(*H["more"])}</p>
  </div>
</section>'''


# ---------------------------------------------------------------------------------------------------------------------
# The page


def paragraphs(items):
    return "".join(f"<p>{p}</p>" for p in items)


def page():
    P = PAGE_WORDS
    marks = "".join(f'<span>{logo(mark, 15)}{name}</span>' for mark, name in P["platforms"])
    pics = pair_pictures()

    def flow(key, words):
        title, steps = words
        cards = "".join(f'<li class="dv-step" data-reveal>{pics[key][i]}<div class="dv-step-words"><span class="dv-num">{i + 1}</span><h4>{h}</h4><p>{t}</p></div></li>'
                        for i, (h, t) in enumerate(steps))
        icon = "smartphone" if key == "phone" else "laptop"
        return f'<div class="dv-flow"><h3>{ic(icon, 18)}{title}</h3><ol>{cards}</ol></div>'

    def column(words, glyph):
        title, items = words
        return (f'<div class="dv-col" data-reveal><h3>{ic(glyph, 18)}{title}</h3><ul>'
                + "".join(f"<li>{item}</li>" for item in items) + "</ul></div>")

    need = "".join(f"<li><b>{title}</b><span>{body}</span></li>" for title, body in NEED["items"])
    limits = "".join(f"<li><b>{title}</b><span>{body}</span></li>" for title, body in LIMITS["items"])
    answers = "".join(f'<article><h3>{q}</h3><p>{a}</p></article>' for q, a in QUESTIONS)
    return f'''{kit.top(P["heading"], P["lede"], f'<p class="dv-marks rise">{marks}</p>')}
<section class="band tight dv-page" id="brain"><div class="wrap">
  <div class="dv-intro" data-reveal><h2 class="title small">{BRAIN["heading"]}</h2><div class="dv-text">{paragraphs(BRAIN["body"])}</div></div>
  <div class="dv-diagram-wrap" data-reveal>{diagram()}</div>
</div></section>
<section class="band dv-page" id="where"><div class="wrap">
  <div class="dv-intro" data-reveal><h2 class="title small">{WHERE["heading"]}</h2><div class="dv-text">{paragraphs(WHERE["body"])}</div></div>
  <div class="dv-panel" data-reveal>{pressed()}</div>
</div></section>
<section class="band dv-page" id="pair"><div class="wrap">
  <div class="split-head" data-reveal><h2 class="title small">{PAIR["heading"]}</h2><p class="sub">{PAIR["sub"]}</p></div>
  <div class="dv-flows">{flow("phone", PAIR["phone"])}{flow("computer", PAIR["computer"])}</div>
  <p class="dv-note" data-reveal>{ic("info", 16)}<span>{PAIR["after"]}</span></p>
</div></section>
<section class="band black dv-page dv-dark" id="travels"><div class="wrap">
  <h2 class="title small" data-reveal>{TRAVELS["heading"]}</h2>
  <div class="dv-cols">{column(TRAVELS["between"], "arrow-left-right")}{column(TRAVELS["stays"], "house")}</div>
  <div class="dv-sealed" data-reveal><h3>{ic("lock", 18)}{TRAVELS["sealed_heading"]}</h3><div class="dv-text">{paragraphs(TRAVELS["sealed"])}</div></div>
</div></section>
<section class="band dv-page" id="need"><div class="wrap two">
  <h2 class="title small" data-reveal>{NEED["heading"]}</h2>
  <ul class="dv-facts" data-reveal>{need}</ul>
</div></section>
<section class="band dv-page" id="switch"><div class="wrap">
  <div class="dv-intro" data-reveal><h2 class="title small">{SWITCH["heading"]}</h2><div class="dv-text">{paragraphs(SWITCH["body"])}<p class="dv-fine">{SWITCH["tried"]}</p></div></div>
  <div class="dv-panel" data-reveal>{switching()}</div>
</div></section>
<section class="band dv-page" id="people"><div class="wrap">
  <div class="dv-intro" data-reveal><h2 class="title small">{PEOPLE_WORDS["heading"]}</h2><div class="dv-text">{paragraphs(PEOPLE_WORDS["body"])}</div></div>
  <div class="dv-panel" data-reveal>{sharing()}</div>
  <div class="dv-careful" data-reveal><h3>{ic("shield-check", 18)}{PEOPLE_WORDS["careful_heading"]}</h3><p>{PEOPLE_WORDS["careful"]}</p></div>
</div></section>
<section class="band dv-page" id="limits"><div class="wrap two">
  <h2 class="title small" data-reveal>{LIMITS["heading"]}</h2>
  <ul class="dv-facts" data-reveal>{limits}</ul>
</div></section>
<section class="band dv-page" id="questions"><div class="wrap two">
  <h2 class="title small" data-reveal>Questions about devices</h2>
  <div class="dv-answers" data-reveal>{answers}</div>
</div></section>
{kit.call()}'''


HOME = {"devices": section}
PAGES = [{
    "path": "/devices/", "name": "Devices", "title": PAGE_WORDS["title"], "description": PAGE_WORDS["description"],
    "summary": PAGE_WORDS["summary"], "body": page,
}]
