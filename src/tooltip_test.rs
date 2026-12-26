//! The window's tooltip (`vendor/gpui-base/src/tooltip.rs`). The vendored crate's own tests do not build from this
//! workspace (`bindings_test.rs`), so what Spaces patched in is held here.

use gpui_kit::{AppContext as _, Bounds, Entity, Pixels, TestAppContext, VisualTestContext, point, px, size};
use gpui_kit::base::{TooltipOverlay, TooltipRequest, TooltipTrigger};
use std::{cell::Cell, rc::Rc, time::Duration};

fn at(y: f32, width: f32) -> Bounds<Pixels> {
    Bounds::new(point(px(0.), px(y)), size(px(width), px(20.)))
}

/// Whether the overlay draws a tooltip now: its content is built at each draw while one is up.
fn up(cx: &mut VisualTestContext, overlay: &Entity<TooltipOverlay>, built: &Rc<Cell<usize>>) -> bool {
    let before = built.get();
    overlay.update(cx, |_, cx| cx.notify());
    cx.run_until_parked();
    cx.update(|window, cx| window.draw(cx).clear(cx));
    built.get() > before
}

fn wait(cx: &mut VisualTestContext, ms: u64) {
    cx.executor().advance_clock(Duration::from_millis(ms));
    cx.run_until_parked();
}

/// A tooltip used to be hidden only by a leave that named the very bounds it was shown at: an element that moved, or
/// went, while its tooltip was up left it on screen over the next space (2026-12-24).
#[gpui_kit::test]
fn a_tooltip_goes_with_its_element(cx: &mut TestAppContext) {
    let (overlay, cx) = cx.add_window_view(|_, _| TooltipOverlay::new());
    let built = Rc::new(Cell::new(0));
    let trigger = Rc::new(TooltipTrigger::default());
    trigger.set_bounds(at(0., 20.));
    let show = |cx: &mut VisualTestContext| {
        let built = built.clone();
        let request = TooltipRequest::new(trigger.bounds(), move |_, cx| {
            built.set(built.get() + 1);
            cx.new(|_| gpui_kit::Empty).into()
        });
        let request = request.with_trigger(&trigger).with_show_delay(Duration::ZERO);
        cx.update(|window, cx| overlay.update(cx, |overlay, cx| overlay.request_show(request, window, cx)));
    };

    // Still under the pointer (at 0, 0), it stays, also when the element changes size.
    show(cx);
    trigger.set_bounds(at(0., 30.));
    wait(cx, 1000);
    assert!(up(cx, &overlay, &built));

    // Moved, and then left: the leave of the same element hides it, whatever its bounds are now.
    trigger.set_bounds(at(0., 40.));
    cx.update(|window, cx| overlay.update(cx, |overlay, cx| overlay.request_hide_from(&trigger, window, cx)));
    wait(cx, 400);
    assert!(!up(cx, &overlay, &built));

    // Moved from under the pointer with no leave at all: it goes after the grace period.
    show(cx);
    assert!(up(cx, &overlay, &built));
    trigger.set_bounds(at(300., 20.));
    wait(cx, 100);
    wait(cx, 400);
    assert!(!up(cx, &overlay, &built));

    // Taken out of the window: it goes at the next look.
    trigger.set_bounds(at(0., 20.));
    show(cx);
    assert!(up(cx, &overlay, &built));
    drop(trigger);
    wait(cx, 100);
    assert!(!up(cx, &overlay, &built));
}
