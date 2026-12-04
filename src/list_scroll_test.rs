//! The virtual list under a conversation (`vendor/gpui-fast/src/elements/list.rs`), as a finger scrolls it. Its own
//! tests do not build from this workspace (`bindings_test.rs`), so the behaviour Spaces patched in is held here.

use gpui_kit::{
    AnyElement, AppContext as _, Context, IntoElement, ListAlignment, ListOffset, ListState, ParentElement as _, Pixels,
    Render, ScrollDelta, ScrollEvent, Styled as _, TestAppContext, VisualTestContext, Window, canvas, list, point, px,
    size,
};
use std::{cell::RefCell, rc::Rc};

type Painted = Rc<RefCell<Vec<(usize, Pixels, Pixels)>>>;

struct Rows {
    state: ListState,
    height: Rc<dyn Fn(usize) -> f32>,
    painted: Painted,
}

impl Render for Rows {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        let (height, painted) = (self.height.clone(), self.painted.clone());
        list(self.state.clone(), move |index, _, _| {
            let painted = painted.clone();
            canvas(|_, _, _| {}, move |bounds, _, _, _| painted.borrow_mut().push((index, bounds.top(), bounds.bottom())))
                .h(px(height(index)))
                .w_full()
                .into_any_element()
        })
        .w_full()
        .h_full()
    }
}

fn draw(cx: &mut VisualTestContext, state: &ListState, height: Rc<dyn Fn(usize) -> f32>, painted: &Painted) -> Vec<(usize, Pixels, Pixels)> {
    painted.borrow_mut().clear();
    let painted_ = painted.clone();
    let state = state.clone();
    cx.draw(point(px(0.), px(0.)), size(px(100.), px(800.)), move |_, cx| {
        cx.new(|_| Rows { state, height, painted: painted_ }).into_any_element()
    });
    painted.borrow().clone()
}

fn scroll(cx: &mut VisualTestContext, dy: f32) {
    cx.simulate_event(ScrollEvent { position: point(px(50.), px(100.)), delta: ScrollDelta::Pixels(point(px(0.), px(dy))), ..Default::default() });
}

/// A finger scrolling up into a row the list has not measured, whose estimate (the average of the tall rows around it)
/// is far taller than the row, moves the conversation by what the finger moved: the row comes into sight from its
/// bottom edge. It used to be placed from the top of its estimate, so the place ran past the real row and the view
/// jumped down into the next one by thousands of points (2026-12-04: a phone transcript of long thinking rows with a
/// short tool step between them, opened at its end).
#[gpui_kit::test]
fn scrolling_up_into_an_overestimated_row_moves_by_the_finger(cx: &mut TestAppContext) {
    let cx = cx.add_empty_window();
    let height: Rc<dyn Fn(usize) -> f32> = Rc::new(|index| if index == 5 { 40. } else { 2000. });
    let painted: Painted = Rc::default();
    let state = ListState::new(10, ListAlignment::Top, px(0.));
    state.scroll_to(ListOffset { item_ix: 6, offset_in_item: px(0.) });
    let first = draw(cx, &state, height.clone(), &painted);
    assert_eq!(first.first().map(|row| row.0), Some(6), "{first:?}");

    scroll(cx, 30.);
    let rows = draw(cx, &state, height.clone(), &painted);
    assert_eq!(rows.first().copied(), Some((5, px(-10.), px(30.))), "row 5's last 30 points show at the top: {rows:?}");
    assert_eq!(rows.get(1).copied(), Some((6, px(30.), px(2030.))), "row 6 moved down by 30: {rows:?}");
}

/// The conversation as a phone opens it: at its end, its rows of every height (long thinking, a one-line step, a
/// picture), most never measured, with the list's real overdraw. Scrolled up to the top and down again, by a finger's
/// small steps and by a fling's large ones, and with every row measured again now and then as while the agent works
/// (`remeasure`), every frame moves what is on screen by exactly what the finger moved.
#[gpui_kit::test]
fn every_step_of_a_scroll_through_rows_of_every_height_moves_by_the_finger(cx: &mut TestAppContext) {
    let cx = cx.add_empty_window();
    const HEIGHTS: [f32; 12] = [3000., 40., 2600., 300., 1800., 40., 5000., 120., 40., 4200., 260., 900.];
    let rows = HEIGHTS.len() * 4;
    let height: Rc<dyn Fn(usize) -> f32> = Rc::new(|index| HEIGHTS[index % HEIGHTS.len()]);
    let total: f32 = (0..rows).map(|index| height(index)).sum();
    for (step, remeasure_every) in [(50., 0), (450., 0), (50., 7), (450., 3)] {
        let painted: Painted = Rc::default();
        let state = ListState::new(rows, ListAlignment::Top, px(160.));
        state.scroll_to_end();
        let mut before = draw(cx, &state, height.clone(), &painted);
        let count = ((total - 800.) / step) as usize;
        for direction in [step, -step] {
            for at in 0..count {
                if remeasure_every > 0 && at % remeasure_every == 0 {
                    state.remeasure();
                }
                scroll(cx, direction);
                let after = draw(cx, &state, height.clone(), &painted);
                // A row on screen in both frames moved by the finger's distance.
                let shared = before.iter().find_map(|was| after.iter().find(|now| now.0 == was.0).map(|now| (was, now)));
                let (was, now) = shared.unwrap_or_else(|| panic!("step {step}, remeasure {remeasure_every}: no row in both frames at {at} ({direction}): {before:?} then {after:?}"));
                assert_eq!(now.1 - was.1, px(direction), "step {step}, remeasure {remeasure_every}: row {} at {at} ({direction}): {before:?} then {after:?}", was.0);
                before = after;
            }
        }
    }
}
