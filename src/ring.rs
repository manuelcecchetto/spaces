//! The app's mark, the ring painted on the ground, as what the window shows while it waits: it draws itself round,
//! rests, and is taken away from where it began. The same ring the introduction opens with (`seed/onboarding/splash.js`,
//! and `seed/ring.js` for a space), drawn here too because these screens come before any copy of the app has loaded.

use std::time::{Duration, Instant};

use gpui_kit::*;

/// The ring's shape for a width of 340, as the introduction draws it: seen from above at a slant, the inner edge a
/// little higher so the near side is the thicker.
const WIDE: f32 = 340.;
const HIGH: f32 = 150.;
const RY: f32 = 66.;
/// Thicker than the introduction's 18: at a fifth of its size the band must still read as a band.
const THICK: f32 = 26.;
const NEAR: f32 = 5.;
/// Points along a whole ring.
const STEPS: f32 = 120.;

/// One turn, in milliseconds: drawn, at rest, taken away, gone.
const DRAW: f32 = 1100.;
const REST: f32 = 500.;
const ERASE: f32 = 800.;
const GONE: f32 = 250.;

/// How long a wait lasts before the ring shows at all: a quick one shows nothing.
pub const QUIET: Duration = Duration::from_millis(450);

/// Slow at both ends.
fn ease(t: f32) -> f32 {
    let t = t.clamp(0., 1.);
    if t < 0.5 { 4. * t * t * t } else { 1. - (-2. * t + 2.).powi(3) / 2. }
}

/// Which part of the ring is drawn this long into the wait, as shares of the way round from its left side.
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

/// The ring, `width` across, for a wait that began at `since`. `still` (less motion asked of the system) is the whole
/// ring, unmoving. Whoever draws it asks for the next frame.
pub fn ring(since: Instant, width: f32, color: Rgba, still: bool) -> impl IntoElement {
    let waited = since.elapsed();
    let (from, to) = if still { (0., 1.) } else { part(waited) };
    let scale = width / WIDE;
    canvas(
        |_, _, _| (),
        move |bounds, _, window, _| {
            if waited < QUIET || to - from < 0.004 {
                return;
            }
            let (left, top) = (f32::from(bounds.origin.x), f32::from(bounds.origin.y));
            let (cx, cy) = (left + width / 2., top + HIGH * scale / 2.);
            let (rx, ry) = (width / 2., RY * scale);
            let (irx, iry, icy) = (rx - THICK * scale, ry - THICK * scale / 2., cy - NEAR * scale);
            let count = ((to - from) * STEPS).ceil().max(2.) as usize;
            let angle = |at: usize| (from + (to - from) * at as f32 / count as f32 - 0.25) * std::f32::consts::TAU;
            let outside = (0..=count).map(|at| point(px(cx + rx * angle(at).sin()), px(cy - ry * angle(at).cos())));
            let inside = (0..=count).rev().map(|at| point(px(cx + irx * angle(at).sin()), px(icy - iry * angle(at).cos())));
            let mut path = PathBuilder::fill();
            path.add_polygon(&outside.chain(inside).collect::<Vec<_>>(), true);
            if let Ok(path) = path.build() {
                window.paint_path(path, color);
            }
        },
    )
    .flex_none()
    .w(px(width))
    .h(px(HIGH * scale))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{QUIET, part};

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
