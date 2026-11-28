"""The disk image's window, in points: its size, where the two icons stand (their middles) and how big Finder draws
them. scripts/dmg_art.py paints the ground under these spots and scripts/dmg_settings.py puts the icons on them, so
change them here and run dmg_art.py again.

Finder measures the icons and the picture from the top left corner under the title bar, and the window's size
includes that bar (BAR). A person who has Finder's path bar and status bar on loses 56 points at the bottom, so
everything that matters stands above H - 56, the words at the top, and the picture runs on below H (BLEED)."""

W, H = 660, 400
BAR, BLEED = 32, 40
APP, FOLDER, ICON = (166, 206), (486, 206), 128
WORDS = 52
