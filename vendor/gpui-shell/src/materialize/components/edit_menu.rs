//! The edit menu of a text field on a touch screen: Cut, Copy, Paste and Select All over what a long press selected.
//!
//! gpui-base runs the gesture and says where the selection is and whether its menu is open
//! (`InputBaseState::touch_selection`), and leaves drawing it to a styled layer. gpui-component's own `Input` draws one,
//! but a script's `Input` and `Textarea` are gpui-base's, and gpui-component keeps its drawing to itself: without this,
//! a long press on a phone selected and showed nothing, and there was no way to paste.
//!
//! The menu stands above the selection (below it where there is no room) in the layer over the window, and does what
//! it offers on the press: a tap is already a finished gesture when its press arrives, and the press must not reach
//! what lies behind the menu, where it would take the focus from the field and the menu with it.

use gpui::{
    Anchor, App, Entity, Focusable as _, NativeEditMenu, PasteControl, canvas, prelude::FluentBuilder as _, InteractiveElement as _, IntoElement, MouseButton, ParentElement as _, RenderOnce,
    StatefulInteractiveElement as _, Styled as _, Window, anchored, deferred, div, point, px,
};
use gpui_base::input::{Copy, Cut, InputBaseState, InputModeKind, Paste};
use gpui_base::Theme;

/// The menu of `state`'s touch selection, drawn while it is open.
#[derive(IntoElement)]
pub(crate) struct EditMenu<M: InputModeKind> {
    state: Entity<InputBaseState<M>>,
}

impl<M: InputModeKind> EditMenu<M> {
    pub(crate) fn new(state: Entity<InputBaseState<M>>) -> Self {
        Self { state }
    }
}

type Act<M> = fn(&Entity<InputBaseState<M>>, &mut Window, &mut App);

/// Sends `action` down the field's own dispatch path. The window's focused path is not enough: the press on the menu
/// lands outside the field, and by then the action may not reach it.
fn to_field<M: InputModeKind>(state: &Entity<InputBaseState<M>>, action: &dyn gpui::Action, window: &mut Window, cx: &mut App) {
    let focus = state.read(cx).focus_handle(cx);
    focus.dispatch_action(action, window, cx);
}

impl<M: InputModeKind> RenderOnce for EditMenu<M> {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let owner = self.state.entity_id();
        // The platform's own menu went away by itself (a tap elsewhere, or one of its items was chosen): the field's
        // menu is closed too, once this frame is drawn.
        if window.take_edit_menu_dismissed(owner) {
            let state = self.state.clone();
            window.defer(cx, move |_, cx| state.update(cx, |state, cx| state.close_edit_menu(cx)));
            return div().into_any_element();
        }
        let Some(snapshot) = self.state.read(cx).touch_selection() else {
            window.hide_paste_control(owner);
            window.hide_edit_menu(owner);
            return div().into_any_element();
        };
        if !snapshot.is_menu_open() || snapshot.dragging().is_some() {
            window.hide_paste_control(owner);
            window.hide_edit_menu(owner);
            return div().into_any_element();
        }
        let selected = !snapshot.is_empty();
        let around = snapshot.bounds().unwrap_or(snapshot.start());
        // Where the platform has its own edit menu (iOS), it is the one shown: the system's look, its Paste reading
        // the clipboard without asking, pictures included. Only elsewhere is the menu drawn here.
        if window.show_edit_menu(owner, NativeEditMenu { around, selected, editable: true }) {
            return div().into_any_element();
        }

        let mut items: Vec<(&'static str, Act<M>)> = Vec::new();
        if selected {
            items.push(("Cut", |state, window, cx| to_field(state, &Cut, window, cx)));
            items.push(("Copy", |state, window, cx| to_field(state, &Copy, window, cx)));
        }
        items.push(("Paste", |state, window, cx| to_field(state, &Paste, window, cx)));
        items.push(("Select All", |state, window, cx| {
            state.update(cx, |state, cx| state.select_all_from_edit_menu(window, cx));
        }));

        let colors = Theme::global(cx).tokens.colors;
        let (surface, text, line, pressed) = (colors.surface, colors.surface_foreground, colors.border, colors.accent);
        let row = gpui::div()
            .id(("gpui-shell-edit-menu", self.state.entity_id()))
            .flex()
            .flex_row()
            .items_center()
            .p(px(4.))
            .gap(px(2.))
            .rounded(px(12.))
            .bg(surface)
            .border_1()
            .border_color(line)
            .shadow_lg()
            .text_size(px(17.))
            .text_color(text)
            .children(items.into_iter().map(|(label, act)| {
                let state = self.state.clone();
                div()
                    .id(label)
                    .relative()
                    .px(px(12.))
                    .py(px(8.))
                    .rounded(px(8.))
                    .active(move |style| style.bg(pressed))
                    .on_mouse_down(MouseButton::Left, move |_, window, cx| {
                        cx.stop_propagation();
                        act(&state, window, cx);
                        // Select All opens the menu again over its new range; the others are done.
                        if label != "Select All" {
                            state.update(cx, |state, cx| state.close_edit_menu(cx));
                        }
                    })
                    .child(label)
                    .when(label == "Paste", |item| {
                        // The platform's own paste button lies over this one where there is one (iOS), because
                        // only its tap may read the clipboard without asking. Its look is this item's.
                        item.child(
                            canvas(
                                move |bounds, window, _| {
                                    window.show_paste_control(
                                        owner,
                                        PasteControl { bounds, background: surface, foreground: text, corner_radius: px(8.) },
                                    )
                                },
                                |_, _, _, _| {},
                            )
                            .absolute()
                            .top_0()
                            .left_0()
                            .size_full(),
                        )
                    })
            }));

        // Above the selection, or below it when the top of the window is too near.
        let room_above = around.top() > px(64.);
        let (at, corner) = if room_above {
            (point(around.left(), around.top() - px(8.)), Anchor::BottomLeft)
        } else {
            (point(around.left(), around.bottom() + px(8.)), Anchor::TopLeft)
        };
        deferred(anchored().position(at).anchor(corner).snap_to_window_with_margin(px(8.)).child(row))
            .with_priority(2)
            .into_any_element()
    }
}
