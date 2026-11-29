# The website, usespaces.app

`site/`: build, words, hero, SEO, publishing.

These notes are the history behind `AGENTS.md`: what was built, why, what broke and how it was tried, with the
date. Read the entries for the files you touch before changing them. Add a dated entry here when a change teaches
something; put only a rule that holds every time in `AGENTS.md`.

- The website, usespaces.app, is `site/`: `python3 site/build.py` writes `site/dist` (not in git), and
  `python3 -m http.server -d site/dist` shows it. It has six pages (home, how it works, examples, your data,
  questions, download) and a 404, each a function in `build.py`. Everything a visitor reads is in `words.py`, and
  each line there names something the app does: check a new claim against the code before writing it, and leave
  out what is undecided (price, a release date). `draw.py` draws the window, the dashboards and the small pictures
  in HTML and SVG from fictional data (Atlas; mara-lind, theo-brandt, ines-okafor, jon-vale), never from a real
  space. The look is black and white with greys; the only colour is the state chips of what is drawn. The hero, the
  heading of every other page and the last call are the icon's scene at the size of the page: `ground()` draws the
  pavement and the painted circle as one SVG with the icon's camera (a joint is four projected corners, the ring
  its two edges walked round), in the stage's own units so the window stands in the circle at every width. The
  stage's scale `--s` is `--fit`, which an inline script in `<head>` sets before the first paint (`FIT` in
  `build.py`), with `@media` steps when there is no script, so nothing moves and the page is whole without it. It was
  `tan(atan2(100vw - 40px, 1600px))` in CSS until an iPhone's WebKit read that angle as radians (-1.29): the stage
  showed flipped and folded over the headline in Chrome and Safari on iOS. No trig in CSS; check phones in
  Playwright's WebKit (`~/Code/.worktrees/pgd-webkit`). A window that is not in front runs the page's animations slowly,
  so a screenshot of it shows half-faded text: look at such a window with reduced motion emulated. Icons are the
  app's Lucide set (`site/icons`, with its licence). The AI providers are shown with their real marks in one colour
  (`site/logos`, from the MIT package `@lobehub/icons-static-svg`), only for providers the app signs in to
  (`seed/connect.js`, pi's providers). How to write such a page is the `landing-page` skill.
- The first page's hero turns by itself through ten people's windows (`site/personas.py`, looks in `site/personas.css`,
  loaded on the home page only): each its own sidebar, space, four floating cards and look, as people restyle their own
  Spaces, and not dashboards by default (a diary, a recipe, a tour, a timetable, a map). No pills or picker: the owner
  asked for it to loop on its own. Artwork is the introduction's (`site/art/`, from `seed/assets/onboarding/`); Japan's
  coast is Natural Earth 1:50m (public domain) projected into `site/japan.json`. Check every persona at 1440 wide in
  WebKit by toggling `.on`, not one.
- The build is a draft unless `--live` is given: every page says `noindex` and `robots.txt` turns crawlers away.
  For search engines and language models it writes a title, description, canonical address and share picture into
  each page, JSON-LD (`SoftwareApplication`, `WebSite`, `FAQPage`, a trail), `sitemap.xml`, `robots.txt`,
  `llms.txt` and `llms-full.txt` (the whole site as Markdown, from the same words). `check()` stops a build with a
  title over 60 characters, a description outside 70 to 160, a link to a page or part that is not there, anything
  loaded from another site, or an em dash. `static/` is copied as it is: the icons `scripts/icon.py` draws, `og.jpg`
  (`python3 site/og.py`, which needs Chrome and Pillow), and Cloudflare's `_headers` (files in `/assets` have a
  hash in their name and are kept for a year; the `pages.dev` address is `noindex`). The two greys of text read at
  4.5 to 1 or better on every ground. Measured 2026-11-16 with Lighthouse (mobile, a local server): 100 for
  performance, accessibility, best practices and SEO on all six pages.
- There is no public build, so `BUILD` in `words.py` is `None`: the download page says so and no page links to a
  file. Set it (version, address, size, date, notarized) when there is one. Publishing the site needs the owner's yes.
- The site is the Cloudflare Pages project `usespaces` (usespaces.pages.dev, and usespaces.app once its DNS record
  exists). To publish: `python3 site/build.py [--live] && npx wrangler pages deploy site/dist --project-name
  usespaces --branch main`, gated on the build's exit code, then read `robots.txt` and a page's headers back from
  the address. Published 2026-11-16 as a draft. wrangler's sign-in can add a domain to the project (the Pages API)
  but cannot write the zone's DNS, so the `CNAME` of a new domain is added in the dashboard.
- A full product page (2026-11-29, branch `product-page`). The draft said Mac only and nothing of other devices. The
  site is now made of parts, `site/parts/<name>.py` with its `.css` and `.js`: `front` (nav, hero, AI accounts, last
  call, foot; its script names the visitor's system on every Download), `product` (what a space can be, examples, how
  it works, the looks), `devices` (paired devices, shared Spaces, several Spaces in a window), `download` (every
  system, what works where, the changelog) and `trust` (your data, open source, the questions). Each keeps its words
  in tables at its top, exports `HOME` (sections of the first page) and `PAGES`, and prefixes its classes (`fr-`,
  `pd-`, `dv-`, `dl-`, `ts-`); `build.py` orders them (`HOME_ORDER`), wraps the pages and makes `llms-full.txt` by
  reading each page's own HTML, leaving out what is drawn (`DRAWN`). `words.py` holds only what all share, `kit.py`
  the build's facts (`BUILD`) and the one Download button. `python3 site/parts/preview.py <part>` shows one part alone.
  Built by five agents at once, one part each, which is why a part never edits another's files. Pages added:
  `/devices/`, `/open-source/`, `/changelog/`. The old line "makes no request to a server of ours" was wrong since
  the update check and is gone. Phones in the pictures follow `seed/DESIGN.md` (a menu button, the round notch
  button), not a bar of tabs. `style.css` lost the 428 selectors that matched nothing on any page, checked by taking
  every page's picture at 1440 and on an iPhone before and after: none differed. Open: `scripts/bundle.sh` says macOS
  13.0 and the site 13.5; GitHub still marks v0.1.26 "Latest".
