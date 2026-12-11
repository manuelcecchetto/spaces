//! Spaces: what the person had in sight survives a copy of the app loaded anew.
//!
//! A publish mounts a new application generation beside the one shown, and the host swaps them once the new one
//! is ready. GPUI keeps a scroll position, and every other piece of element state, under the element's full id
//! path, and that path holds `ElementId::View(<entity>)` for each script view on the way down: the new copy's
//! views are new entities, so every scroll area started at the top, and every field was a new `InputState`, empty
//! and without the keyboard.
//!
//! So each scroll area and each text field is also noted here under a name that does not change with the copy:
//! its id path without the views' entity ids and without the description addresses of the elements above it
//! (`NamedInteger("gpui-shell", _)`, which shift when anything earlier in a description changes), keeping the
//! element's own identity at the end. When the host swaps the copies it calls [`hand_over`], which gives each of
//! the new copy's areas and fields what the old one had under the same name: the scroll offset, the text, the
//! selection, and the keyboard if it was there.
//!
//! What the new copy draws a little later (a list whose data arrives after the swap) cannot take its offset at
//! once: the offset is clamped to what the content allows. Such an area keeps asking for it ([`Pending`]) each
//! time it is drawn, for a few seconds, until it is reached or the person scrolls it themselves.

use std::{
    cell::RefCell,
    collections::HashMap,
    hash::{DefaultHasher, Hash, Hasher},
    time::Duration,
};
use instant::Instant;

use gpui::{
    App, ElementId, Entity, EntityId, FocusHandle, Focusable as _, Pixels, Point,
    ScrollHandle, WeakEntity, Window,
};
use gpui_base::input::{InputEvent, InputState, TextareaState};

use crate::ScriptView;

/// How long an area of the new copy keeps asking for the offset it was handed.
const PATIENCE: Duration = Duration::from_secs(4);

/// A field, by its kind: single line or several.
#[derive(Clone)]
enum Field {
    Input(WeakEntity<InputState>),
    Textarea(WeakEntity<TextareaState>),
}

struct Pending {
    generation: u64,
    target: Point<Pixels>,
    until: Instant,
}

#[derive(Default)]
struct Kept {
    /// The application generation of each script view drawn, by its entity.
    views: HashMap<EntityId, u64>,
    /// Scroll areas by their lasting name: one per generation that drew it.
    scrolls: HashMap<u64, Vec<(u64, WeakEntity<ScrollHandle>)>>,
    fields: HashMap<u64, Vec<(u64, Field)>>,
    pending: HashMap<u64, Pending>,
    /// The field that had the keyboard when the new copy said it was ready, before it took the keyboard itself.
    focused: Option<FocusHandle>,
}

thread_local! {
    static KEPT: RefCell<Kept> = RefCell::default();
    /// The copy loading hidden behind the one shown, while there is one.
    static INCOMING: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) };
}

/// Names the copy of the app loading hidden behind the one shown, or none. The host says it on each frame. A native
/// view of that copy (a web page) is not placed while it is hidden: hiding is only GPUI's, and the native view would
/// stand over the page in use (`components/shell/media/webview.rs`).
pub fn incoming(view: Option<&Entity<ScriptView>>, cx: &App) {
    let generation = view.and_then(|view| view.read(cx).application_generation().map(|at| at.id()));
    INCOMING.set(generation);
}

/// The copy of the app the script view being drawn belongs to, if it is one.
pub fn drawing_generation(window: &Window) -> Option<u64> {
    drawing(window)
}

/// Whether the script view being drawn is of the copy loading hidden.
pub fn drawing_incoming(window: &Window) -> bool {
    let generation = drawing(window);
    generation.is_some() && generation == INCOMING.get()
}

/// The lasting name of the element `leaf` drawn where the window is now.
fn lasting_name(leaf: ElementId, window: &mut Window) -> u64 {
    window.with_global_id(leaf, |path, _| {
        let mut hasher = DefaultHasher::new();
        let (last, above) = path.split_last().expect("the path holds the leaf");
        for id in above {
            match id {
                ElementId::View(_) => {}
                ElementId::NamedInteger(name, _) if name.as_ref() == "gpui-shell" => {}
                other => other.hash(&mut hasher),
            }
        }
        last.hash(&mut hasher);
        hasher.finish()
    })
}

/// The generation of the script view being drawn, if it is one.
fn drawing(window: &Window) -> Option<u64> {
    let view = window.current_view();
    KEPT.with_borrow(|kept| kept.views.get(&view).copied())
}

/// Notes that `view` belongs to `generation`. Called by each script view as it renders.
pub(crate) fn note_view(view: EntityId, generation: Option<u64>) {
    if let Some(generation) = generation {
        KEPT.with_borrow_mut(|kept| {
            kept.views.insert(view, generation);
        });
    }
}

/// Notes a scroll area named `identity` of the script view being drawn.
pub(crate) fn scroll(handle: &Entity<ScrollHandle>, identity: &ElementId, window: &mut Window) {
    let Some(generation) = drawing(window) else { return };
    let name = lasting_name(identity.clone(), window);
    KEPT.with_borrow_mut(|kept| {
        let entries = kept.scrolls.entry(name).or_default();
        if entries.iter().any(|(at, weak)| *at == generation && weak.entity_id() == handle.entity_id()) {
            return;
        }
        entries.retain(|(at, weak)| *at != generation && weak.upgrade().is_some());
        entries.push((generation, handle.downgrade()));
    });
}

/// Gives again each offset handed over that the new copy has not reached yet. Whether to try again later.
fn retry(cx: &mut App) -> bool {
    let near = |a: Point<Pixels>, b: Point<Pixels>| {
        (a.x - b.x).abs() < Pixels::from(0.5) && (a.y - b.y).abs() < Pixels::from(0.5)
    };
    let clamp = |target: Point<Pixels>, max: Point<Pixels>| Point {
        x: target.x.max(-max.x).min(Pixels::ZERO),
        y: target.y.max(-max.y).min(Pixels::ZERO),
    };
    let work: Vec<(u64, Point<Pixels>, Option<Entity<ScrollHandle>>, bool)> = KEPT.with_borrow(|kept| {
        let now = Instant::now();
        kept.pending
            .iter()
            .map(|(name, pending)| {
                let handle = kept.scrolls.get(name).and_then(|entries| {
                    entries.iter().find(|(at, _)| *at == pending.generation).and_then(|(_, weak)| weak.upgrade())
                });
                (*name, pending.target, handle, now > pending.until)
            })
            .collect()
    });
    let mut done = Vec::new();
    for (name, target, handle, late) in work {
        if late {
            done.push(name);
            continue;
        }
        let Some(handle) = handle else { continue };
        let handle = handle.read(cx);
        let now = handle.offset();
        let allowed = clamp(target, handle.max_offset());
        if near(now, target) {
            // Reached, once the layout allows the whole of it; until then it is not drawn yet.
            if near(allowed, target) {
                done.push(name);
            }
        } else if near(now, allowed) {
            // The content is still shorter than it was: asked for again, for when it has grown.
            handle.set_offset(target);
        } else {
            // Somewhere no clamp of the target puts it: the person scrolled.
            done.push(name);
        }
    }
    KEPT.with_borrow_mut(|kept| {
        for name in done {
            kept.pending.remove(&name);
        }
        !kept.pending.is_empty()
    })
}

/// Notes a single-line field drawn as `identity`.
pub(crate) fn input(state: &Entity<InputState>, identity: ElementId, window: &mut Window) {
    field(Field::Input(state.downgrade()), state.entity_id(), identity, window);
}

/// Notes a field of several lines drawn as `identity`.
pub(crate) fn textarea(state: &Entity<TextareaState>, identity: ElementId, window: &mut Window) {
    field(Field::Textarea(state.downgrade()), state.entity_id(), identity, window);
}

fn field(field: Field, entity: EntityId, identity: ElementId, window: &mut Window) {
    let Some(generation) = drawing(window) else { return };
    let name = lasting_name(identity, window);
    KEPT.with_borrow_mut(|kept| {
        let entries = kept.fields.entry(name).or_default();
        let alive = |field: &Field| match field {
            Field::Input(weak) => weak.upgrade().is_some(),
            Field::Textarea(weak) => weak.upgrade().is_some(),
        };
        let id = |field: &Field| match field {
            Field::Input(weak) => weak.entity_id(),
            Field::Textarea(weak) => weak.entity_id(),
        };
        entries.retain(|(_, field)| alive(field));
        if !entries.iter().any(|(at, known)| *at == generation && id(known) == entity) {
            entries.retain(|(at, _)| *at != generation);
            entries.push((generation, field));
        }
    });
}

/// Notes which field has the keyboard now, for the hand-over that follows. The host calls it before it loads a new
/// copy, because the copy takes the keyboard for its window as soon as it starts, hidden or not.
pub fn note_focus(window: &Window, cx: &App) {
    let focused = window.focused(cx);
    KEPT.with_borrow_mut(|kept| kept.focused = focused);
}

/// Gives the view `to`, a copy of the app that takes the place of `from`, what `from` had: each scroll area's
/// offset, each field's text, selection and keyboard, matched by their lasting names.
pub fn hand_over(from: &Entity<ScriptView>, to: &Entity<ScriptView>, window: &mut Window, cx: &mut App) {
    let generation = |view: &Entity<ScriptView>, cx: &App| view.read(cx).application_generation().map(|at| at.id());
    let (Some(old), Some(new)) = (generation(from, cx), generation(to, cx)) else { return };
    if old == new {
        return;
    }
    let (scrolls, fields, focused) = KEPT.with_borrow_mut(|kept| {
        let focused = kept.focused.take().or_else(|| window.focused(cx));
        // What belongs to neither copy (a look's stage, a copy before these) is forgotten.
        kept.views.retain(|_, at| *at != old);
        kept.pending.clear();
        let scrolls: Vec<_> = kept
            .scrolls
            .iter()
            .map(|(name, entries)| (*name, entries.clone()))
            .collect();
        let fields: Vec<_> = kept
            .fields
            .iter()
            .map(|(name, entries)| (*name, entries.clone()))
            .collect();
        (scrolls, fields, focused)
    });
    let until = Instant::now() + PATIENCE;
    let mut pending = Vec::new();
    for (name, entries) in scrolls {
        let find = |at: u64| entries.iter().find(|(g, _)| *g == at).and_then(|(_, weak)| weak.upgrade());
        let Some(before) = find(old) else { continue };
        let target = before.read(cx).offset();
        if target == Point::default() {
            continue;
        }
        if let Some(after) = find(new) {
            after.read(cx).set_offset(target);
        }
        pending.push((name, Pending { generation: new, target, until }));
    }
    for (_, entries) in fields {
        let find = |at: u64| entries.iter().find(|(g, _)| *g == at).map(|(_, field)| field.clone());
        let (Some(before), Some(after)) = (find(old), find(new)) else { continue };
        match (before, after) {
            (Field::Input(before), Field::Input(after)) => {
                carry(before.upgrade(), after.upgrade(), focused.as_ref(), window, cx)
            }
            (Field::Textarea(before), Field::Textarea(after)) => {
                carry(before.upgrade(), after.upgrade(), focused.as_ref(), window, cx)
            }
            _ => {}
        }
    }
    KEPT.with_borrow_mut(|kept| {
        kept.pending.extend(pending);
        for entries in kept.scrolls.values_mut() {
            entries.retain(|(at, weak)| *at != old && weak.upgrade().is_some());
        }
        kept.scrolls.retain(|_, entries| !entries.is_empty());
        for entries in kept.fields.values_mut() {
            entries.retain(|(at, _)| *at != old);
        }
        kept.fields.retain(|_, entries| !entries.is_empty());
    });
    window
        .spawn(cx, async move |cx| {
            loop {
                cx.background_executor().timer(Duration::from_millis(50)).await;
                if !cx.update(|_, cx| retry(cx)).unwrap_or(false) {
                    break;
                }
            }
        })
        .detach();
}

/// One field's text, selection and keyboard, from the old copy's state to the new one's.
fn carry<M: gpui_base::input::InputModeKind>(
    before: Option<Entity<gpui_base::input::InputBaseState<M>>>,
    after: Option<Entity<gpui_base::input::InputBaseState<M>>>,
    focused: Option<&FocusHandle>,
    window: &mut Window,
    cx: &mut App,
) {
    let (Some(before), Some(after)) = (before, after) else { return };
    let (text, range, reversed, had_keyboard) = {
        let state = before.read(cx);
        (
            state.value(),
            state.selected_range(),
            state.is_selection_reversed(),
            focused.is_some_and(|focused| *focused == state.focus_handle(cx)),
        )
    };
    after.update(cx, |state, cx| {
        if state.value() != text {
            state.set_value(text.clone(), window, cx);
            // The script follows its fields through their events: a search narrows its list on a change.
            cx.emit(InputEvent::Change);
        }
        if range.end <= text.len() {
            state.set_selected_range_with_direction(range, reversed, cx);
        }
        if had_keyboard {
            state.focus(window, cx);
        }
    });
}
