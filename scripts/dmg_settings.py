"""How the disk image's window is laid out, for dmgbuild (scripts/dmg.sh runs it): the picture behind it
(assets/dmg, drawn by scripts/dmg_art.py), the app on its left spot and Applications in the painted ring.
dmgbuild writes the window's .DS_Store itself, so no Finder is scripted and it builds on a Mac nobody is logged in to.
Defines: app (the bundle to pack), root (the repository)."""

import os.path
import sys

root = defines["root"]  # noqa: F821  (dmgbuild hands the -D values in)
sys.path.insert(0, os.path.join(root, "scripts"))
import dmg_layout as art  # noqa: E402

format = "ULFO"
files = [defines["app"]]  # noqa: F821
symlinks = {"Applications": "/Applications"}
icon = os.path.join(root, "assets", "icon.icns")  # the mounted volume's own icon
background = os.path.join(root, "assets", "dmg", "background.png")  # background@2x.png beside it is taken too
window_rect = ((200, 160), (art.W, art.H + art.BAR))
default_view = "icon-view"
show_toolbar = show_status_bar = show_tab_view = show_pathbar = show_sidebar = False
show_icon_preview = False
include_icon_view_settings = True
include_list_view_settings = False
arrange_by = None
icon_size = art.ICON
text_size = 13
label_pos = "bottom"
icon_locations = {"Spaces.app": art.APP, "Applications": art.FOLDER}
