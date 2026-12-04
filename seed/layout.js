// The window's rules that more than one file follows: how wide the sidebar, the conversation and the notch are, the
// zooms the window takes, the names of the thinking levels. Each is said once, here, so "a wider notch" or "a 150%
// zoom" is one edit. Colours, type, radii and distances are `theme.js`; this is the size of the window's parts.

/** The sidebar: its width as it comes, the narrowest and widest its edge drags it to, and its width as a rail of icons. */
export const SIDE = 264;
export const SIDE_LEAST = 200;
export const SIDE_MOST = 420;
export const RAIL = 56;

/** The widest a conversation's column (and home's) gets, in points. */
export const COLUMN = 800;

/** The window's zooms, as a browser's (⌘=, ⌘−; ⌘0 is 1): main.js steps through them, Settings › General lists them. */
export const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

/** What each thinking level is called, in the composer's menu and in Settings › Models. */
export const THINKING = { off: "Off", minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high" };

/**
 * The notch (`notch.js`): how far it hangs into the window while closed (`hang`), how wide it is then for each state
 * (`closed`), how wide it opens (`wide`); pulled bigger, past `full` tall it holds the whole conversation, and let go
 * shorter than `snap` it goes back to its own size; `head` is its title row, and `margin` how far a grown notch stops
 * from the window's sides and bottom.
 */
export const NOTCH = {
  hang: 34,
  closed: { idle: 204, working: 184, done: 232, failed: 196, asking: 206, offline: 196 },
  wide: 540,
  full: 360,
  snap: 300,
  head: 52,
  margin: 24,
};
