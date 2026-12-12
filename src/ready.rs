//! A copy of the app saying it has loaded: `host.ready(what)` from a script.
//!
//! A copy is mounted before it has anything to show: its spaces, conversations and the place that was open load
//! afterwards, one request at a time. The kernel waits for it to say it is ready before it is shown: a copy a
//! publish loads anew is drawn hidden behind the one the person sees until then (`Kernel::mount`), and the stage
//! the agent's look draws a space in is pictured only then (`Kernel::pictures`).

use std::{collections::HashMap, sync::{Arc, Weak}};
use crate::sides::Side;

use gpui_kit::{App, Global};

/// Who waits for which copy: "window" for the copy that will take the window's place, "stage" for a look.
#[derive(Default)]
struct Waiting(HashMap<String, (Option<Weak<Side>>, Box<dyn FnOnce(&mut App)>)>);

impl Global for Waiting {}

/// Runs `then` once a copy says `what` is ready. A newer wait for the same `what` replaces this one.
pub fn wait(what: &str, then: impl FnOnce(&mut App) + 'static, cx: &mut App) {
    cx.default_global::<Waiting>().0.insert(what.to_owned(), (None, Box::new(then)));
}

/// The outgoing app must not be able to complete a different side's mount.
pub fn wait_window(side: &Arc<Side>, then: impl FnOnce(&mut App) + 'static, cx: &mut App) {
    cx.default_global::<Waiting>().0.insert("window".into(), (Some(Arc::downgrade(side)), Box::new(then)));
}

/// Forgets a wait that was settled another way.
pub fn forget(what: &str, cx: &mut App) {
    cx.default_global::<Waiting>().0.remove(what);
}

/// What a script's `host.ready(what)` does. The waiting side runs after the script's own work.
pub fn signal(what: &str, source: Option<&Arc<Side>>, cx: &mut App) {
    if let Some((Some(expected), _)) = cx.default_global::<Waiting>().0.get(what)
        && source.is_none_or(|side| expected.as_ptr() != Arc::as_ptr(side)) { return; }
    // Links that opened the app before its scripts listened are passed on once the window's copy can hear them.
    if what == "window" {
        crate::links::ready();
        crate::log::mark("app ready");
        // This computer's brain loads the rest of itself once the window is first shown (`brain/src/main.ts`).
        static SHOWN: std::sync::Once = std::sync::Once::new();
        if let Some(side) = crate::sides::shown().filter(|side| side.here) {
            SHOWN.call_once(|| drop(side.brain.call("brain.shown", serde_json::Value::Null)));
        }
        // The frame drawn after it is the first the person can use (`SPACES_START_LOG`).
        if crate::log::marking() {
            cx.defer(|cx| {
                if let Some(window) = cx.windows().first().copied() {
                    let _ = window.update(cx, |_, window, _| window.on_next_frame(|_, _| crate::log::mark("usable frame")));
                    window.update(cx, |_, window, _| window.refresh()).ok();
                }
            });
        }
    }
    if let Some((_, then)) = cx.default_global::<Waiting>().0.remove(what) {
        cx.defer(then);
    }
}
