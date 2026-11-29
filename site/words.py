# The few words every part of usespaces.app shares. Each part keeps its own words in tables at the top of its file
# (parts/<name>.py), so a rewrite never touches markup.
#
# Rules for all of them. Each line names a thing the repository does, and nothing that is not decided: no price beyond
# free, no plan to come, no date. Sentence case; headings and buttons end without a period, except the tagline. No
# customers, counts or quotes that do not exist. No em dashes (the build refuses one).

SITE = "https://usespaces.app"
NAME = "Spaces"
TAGLINE = "Your last software."
HERO = {"headline": "Your last<br>software."}  # og.py draws the share picture from it

# What one account of each kind is, said the same way on every page.
ACCOUNTS = ("Connect ChatGPT, GitHub Copilot or a Claude plan through Claude Code. You can also use an API key "
            "from a provider such as Anthropic, Google or OpenRouter.")
