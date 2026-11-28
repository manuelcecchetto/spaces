# Launch sweep: parts (seed/parts.js)

All tried in a scratch window with a test space using every part (1280 pt, and `app.look` with `phone: true`),
with real clicks and typing; `check-views` clean.

### parts-stepper-fine-step
`stepper` rounded every non-whole step to one decimal, so 0.01 never moved and 0.05/0.25 drifted. The decimals now
come from the step itself (its decimal places, `1e-7` style too). Three presses of + gave 0.03, 0.15 and 0.75.

### parts-search-clear-silent
The cross emptied the field with `set_value`, which sends no "change", so a list filtered in that handler stayed
filtered. It now selects all and `replace("")`, an edit that sends "change". Typed "an" (1 shown), pressed the cross: 4 shown.

### parts-item-actions-phone
A row's `actions` were laid out at opacity 0 until hovered, and a phone tap is a synthesized mouse down/up
(gpui-fast `gestures.rs`), so hidden buttons took taps. On a phone (`phone()` not null) they are always shown.
Seen in the phone look: each row shows its Delete.

### parts-segmented-width-guess
Widths were guessed as letters × 6.8. They are measured now with `window.measure_text` (the theme's `sans`, `type.ui`);
buttons do not shrink, and the row is capped at its container's width and scrolls sideways when it still does not fit.
"DAY / WEEK / Mon–Wed / Settimana / Wochenende" fit their buttons on the Mac and at phone width.

### parts-stepper-limit-silent
At min or max a button still pressed and called `onChange` with the same value. That button is now disabled and
dimmed, and does not call back. Four presses at the minimum and two at the maximum of 1..3 saved only the 2 real changes.

### parts-date-tomorrow-dst
"Tomorrow" added 24 hours; on a 23-hour day after 23:00 that is the day after. It is `shiftDay(today, 1)` now.
Picked Tomorrow on 28 Nov: the field said Tomorrow (29th). The DST night itself was read, not reproduced.

### parts-delta-negative-base
`delta` divided by `before` as is, so −10 → −5 read −50% in red. It divides by `Math.abs(before)`: +50% green;
10 → 5 and −10 → −15 still read −50% red.

### parts-photo-letterbox
`photo` and `thumb` drew a picture of another shape whole, with bars. Both use `object_fit("cover")` now, and `photo`'s
comment no longer asks for the file to be cropped first. A tall 185×640 picture filled a 3:2 photo and square thumbs.
The space-design skill's Pictures line now says the same.
