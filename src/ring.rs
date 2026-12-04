//! The app's mark, one stroke of paint that loops once and runs on (the icon, `scripts/icon.py`), as what the window
//! shows while it waits: it draws itself from its left end, rests, and is taken away from where it began. The same
//! mark `seed/ring.js` draws for a space, drawn here too because these screens come before any copy of the app has
//! loaded. It was a ring until 2026-12-04, which the names still say.

use std::time::{Duration, Instant};

use gpui_kit::*;

/// The stroke in the icon's own points: where it starts, then cubic curves (two handles and an end each).
const START: (f32, f32) = (190., 600.);
const CURVES: [[(f32, f32); 3]; 4] = [
    [(340., 680.), (560., 730.), (700., 640.)],
    [(840., 540.), (800., 330.), (620., 310.)],
    [(440., 290.), (330., 440.), (420., 600.)],
    [(480., 710.), (640., 800.), (820., 870.)],
];
/// The box the mark is cut to, in those points, and the stroke's width as a share of the box's.
const LEFT: f32 = 150.;
const TOP: f32 = 262.;
const WIDE: f32 = 710.;
const HIGH: f32 = 650.;
const THICK: f32 = 0.1;
/// Points along each curve, and how many of them one painted piece holds.
const STEPS: usize = 40;
const PIECE: usize = 20;

/// One turn, in milliseconds: drawn, at rest, taken away, gone.
const DRAW: f32 = 1100.;
const REST: f32 = 500.;
const ERASE: f32 = 800.;
const GONE: f32 = 250.;

/// How long a wait lasts before the mark shows at all: a quick one shows nothing.
pub const QUIET: Duration = Duration::from_millis(450);

/// Slow at both ends.
fn ease(t: f32) -> f32 {
    let t = t.clamp(0., 1.);
    if t < 0.5 { 4. * t * t * t } else { 1. - (-2. * t + 2.).powi(3) / 2. }
}

/// Which part of the stroke is drawn this long into the wait, as shares of its length from its left end.
fn part(waited: Duration) -> (f32, f32) {
    let at = (waited.saturating_sub(QUIET).as_secs_f32() * 1000.) % (DRAW + REST + ERASE + GONE);
    if at < DRAW {
        (0., ease(at / DRAW))
    } else if at < DRAW + REST {
        (0., 1.)
    } else if at < DRAW + REST + ERASE {
        (ease((at - DRAW - REST) / ERASE), 1.)
    } else {
        (1., 1.)
    }
}

/// The stroke's middle line in a box `width` across, between two shares of its length.
fn line(from: f32, to: f32, width: f32) -> Vec<(f32, f32)> {
    let mut points = Vec::with_capacity(CURVES.len() * STEPS + 1);
    let mut at = START;
    for [one, two, end] in CURVES {
        for i in 0..STEPS {
            let t = i as f32 / STEPS as f32;
            let mix = |a: f32, b: f32, c: f32, d: f32| (1. - t).powi(3) * a + 3. * (1. - t).powi(2) * t * b + 3. * (1. - t) * t * t * c + t.powi(3) * d;
            points.push((mix(at.0, one.0, two.0, end.0), mix(at.1, one.1, two.1, end.1)));
        }
        at = end;
    }
    points.push(at);
    let points: Vec<_> = points.into_iter().map(|(x, y)| ((x - LEFT) / WIDE * width, (y - TOP) / WIDE * width)).collect();
    let mut along = vec![0.; points.len()];
    for i in 1..points.len() {
        along[i] = along[i - 1] + (points[i].0 - points[i - 1].0).hypot(points[i].1 - points[i - 1].1);
    }
    let whole = along[along.len() - 1];
    let spot = |share: f32| {
        let far = share * whole;
        let i = along.iter().position(|one| *one >= far).unwrap_or(along.len() - 1).max(1);
        let t = (far - along[i - 1]) / (along[i] - along[i - 1]).max(f32::EPSILON);
        (points[i - 1].0 + (points[i].0 - points[i - 1].0) * t, points[i - 1].1 + (points[i].1 - points[i - 1].1) * t)
    };
    let mut cut = vec![spot(from)];
    cut.extend((0..points.len()).filter(|i| along[*i] > from * whole && along[*i] < to * whole).map(|i| points[i]));
    cut.push(spot(to));
    cut
}

/// The outline of a line made `r` thick on each side, with a half circle round each end.
fn outline(line: &[(f32, f32)], r: f32) -> Vec<(f32, f32)> {
    let last = line.len() - 1;
    let heading = |i: usize| {
        let (a, b) = (line[i.saturating_sub(1)], line[(i + 1).min(last)]);
        (b.1 - a.1).atan2(b.0 - a.0)
    };
    let side = |i: usize, sign: f32| (line[i].0 + sign * r * heading(i).sin(), line[i].1 - sign * r * heading(i).cos());
    let cap = |i: usize, back: f32| {
        (1..6).map(move |k| {
            let a = heading(i) + back - std::f32::consts::FRAC_PI_2 + k as f32 * std::f32::consts::PI / 6.;
            (line[i].0 + r * a.cos(), line[i].1 + r * a.sin())
        })
    };
    (0..=last).map(|i| side(i, 1.)).chain(cap(last, 0.)).chain((0..=last).rev().map(|i| side(i, -1.))).chain(cap(0, std::f32::consts::PI)).collect()
}

/// The mark, `width` across, for a wait that began at `since`. `still` (less motion asked of the system) is the whole
/// stroke, unmoving. Whoever draws it asks for the next frame. It is painted as short pieces that overlap, each a
/// plain outline: one outline of the whole stroke would cross itself where the loop does.
pub fn ring(since: Instant, width: f32, color: Rgba, still: bool) -> impl IntoElement {
    let waited = since.elapsed();
    let (from, to) = if still { (0., 1.) } else { part(waited) };
    canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            if waited < QUIET || to - from < 0.004 {
                return;
            }
            let (left, top) = (f32::from(bounds.origin.x), f32::from(bounds.origin.y));
            let line = line(from, to, width);
            let mut start = 0;
            while start < line.len() - 1 {
                let piece = &line[start..(start + PIECE + 1).min(line.len())];
                let points: Vec<_> = outline(piece, THICK * width / 2.).into_iter().map(|(x, y)| point(px(left + x), px(top + y))).collect();
                let mut path = PathBuilder::fill();
                path.add_polygon(&points, true);
                if let Ok(path) = path.build() {
                    window.paint_path(path, color);
                }
                start += PIECE;
            }
        },
    )
    .flex_none()
    .w(px(width))
    .h(px(HIGH / WIDE * width))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{QUIET, line, outline, part};

    #[test]
    fn the_stroke_runs_from_its_left_end_to_its_right() {
        let whole = line(0., 1., 100.);
        assert!(whole[0].0 < 10. && whole[whole.len() - 1].0 > 90.);
        assert!(whole.iter().all(|(x, y)| (0. ..=100.).contains(x) && (0. ..=92.).contains(y)));
        let half = line(0., 0.5, 100.);
        assert!(half.len() < whole.len() && half[0] == whole[0]);
        assert_eq!(outline(&whole[..3], 5.).len(), 3 + 5 + 3 + 5);
    }

    #[test]
    fn a_turn_draws_rests_and_goes() {
        let at = |ms: u64| part(QUIET + Duration::from_millis(ms));
        assert_eq!(at(0), (0., 0.));
        assert_eq!(at(1200), (0., 1.));
        let (from, to) = at(2000);
        assert!(from > 0. && from < 1. && to == 1.);
        assert_eq!(at(2500), (1., 1.));
        assert_eq!(at(2650), (0., 0.));
    }
}
