//! Development only: pointer and key input played into the window on request.
//!
//! macOS drops events a script posts to another process, so a change to the app could not be tried without a person
//! at the window. With `SPACES_DEV_APP` or `SPACES_DEV_INPUT` set, the kernel follows the brain's `dev/input` topic and
//! dispatches what arrives exactly as the platform would:
//! `node brain/bin/call.ts dev.input '{"type":"click","x":120,"y":80}'`.
//!
//! A finger: `touch` takes `x`, `y` and the `phase` ("began", "moved" or "ended") of one touch, which GPUI's own
//! recognizer turns into a tap or a pan as it does a real one; `swipe` plays a whole touch from `x`, `y` to `x2`, `y2`
//! over `ms` milliseconds (240 unless given), a sample a frame, so it flings as fast as it moved; `dismiss-keyboard` hides
//! the keyboard as iOS does when a finger drags down, keeping the focus; `paste` hands `text` to the focused field the
//! way the system paste button does when tapped (it only takes a real finger, so a script cannot tap it).
//!
//! Types: `move`, `down`, `up`, `click` and `drag` (a move with the button held) take window coordinates `x`, `y`,
//! and `button` ("right" or "middle"; the left one otherwise);
//! `scroll` takes them and `dy`, the distance to scroll down; `key` takes a `keystroke` such as `"cmd-n"` or
//! `"enter"`; `text` takes the `text` to type; `drop` takes `x`, `y` and the `paths` of files dropped there;
//! `pressure` (`stage` "normal" or "force", `pressure` 0 to 1), `exit` and `back` (a whole back swipe) take `x`, `y`.
//!
//! Every window of the brain follows the topic, a window of another computer too. `"window": "client"` plays an input
//! only into those, `"window": "host"` only into the brain's own, so a test can press in one and watch the other.

use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use gpui_kit::*;
use serde_json::Value;

use crate::brain::Brain;

pub fn follow_input(brain: Arc<Brain>, window: &mut Window, cx: &mut App) {
    // Two computers on one Mac are tried with `{ "window": "client" | "host" }`: the first is played only by the window
    // that reached this brain over a pairing, the second only by the brain's own.
    let away = brain.away();
    window
        .spawn(cx, async move |cx| {
            // What the topic holds now was played by an earlier window.
            let Some(first) = brain.watch("dev/input", 0).await else { return };
            let mut rev = first.rev;
            loop {
                let Some(next) = brain.watch("dev/input", rev).await else { return };
                rev = next.rev;
                // A new brain's topic holds what was asked of the one before it, if anything.
                if next.again {
                    continue;
                }
                match next.value["window"].as_str() {
                    Some("client") if !away => continue,
                    Some("host") if away => continue,
                    _ => {}
                }
                if cx.update(|window, cx| play(&next.value, window, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
}

/// Plays one input into `window`, as the platform would. The agent's look plays its steps into a stage with it.
pub fn play(event: &Value, window: &mut Window, cx: &mut App) {
    let number = |name: &str| event[name].as_f64().unwrap_or(0.) as f32;
    let position = point(px(number("x")), px(number("y")));
    let modifiers = Modifiers::default();
    let button = match event["button"].as_str() {
        Some("right") => MouseButton::Right,
        Some("middle") => MouseButton::Middle,
        _ => MouseButton::Left,
    };
    let click_count = event["count"].as_u64().unwrap_or(1) as usize;
    let moved = |pressed_button| PlatformInput::MouseMove(MouseMoveEvent { position, pressed_button, modifiers });
    let down = || PlatformInput::MouseDown(MouseDownEvent { button, position, modifiers, click_count, first_mouse: false });
    let up = || PlatformInput::MouseUp(MouseUpEvent { button, position, modifiers, click_count });

    // `"tray": true` plays it into the menu bar's panel instead, while it is open; `{"type":"tray"}` is a click on
    // the menu bar's icon.
    #[cfg(target_os = "macos")]
    {
        if event["type"].as_str() == Some("tray") {
            let _ = crate::tray::ASKS.0.try_send(crate::tray::Ask::Toggle);
            return;
        }
        if event["tray"].as_bool() == Some(true) {
            let mut event = event.clone();
            event["tray"] = Value::Bool(false);
            if let Some(panel) = crate::tray::window() {
                cx.defer(move |cx| drop(panel.update(cx, |_, window, cx| play(&event, window, cx))));
            }
            return;
        }
    }
    match event["type"].as_str().unwrap_or_default() {
        "move" => drop(window.dispatch_platform_event(moved(None), cx)),
        "drag" => drop(window.dispatch_platform_event(moved(Some(button)), cx)),
        "down" => {
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(down(), cx);
        }
        "up" => drop(window.dispatch_platform_event(up(), cx)),
        "click" => {
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(down(), cx);
            window.dispatch_platform_event(up(), cx);
        }
        "scroll" => {
            let delta = ScrollDelta::Pixels(point(px(0.), px(-number("dy"))));
            let scroll = ScrollEvent { position, delta, modifiers, touch_phase: TouchPhase::Moved, source: ScrollSource::Pointer };
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(PlatformInput::Scroll(scroll), cx);
        }
        "touch" => {
            let phase = match event["phase"].as_str().unwrap_or_default() {
                "began" => TouchPhase::Started,
                "ended" => TouchPhase::Ended,
                "cancelled" => TouchPhase::Cancelled,
                _ => TouchPhase::Moved,
            };
            if phase == TouchPhase::Started {
                TOUCH.fetch_add(1, Ordering::Relaxed);
            }
            window.dispatch_platform_event(touch(phase, position), cx);
        }
        "swipe" => {
            let to = point(px(number("x2")), px(number("y2")));
            let span = event["ms"].as_u64().unwrap_or(240).max(16);
            let steps = (span / 16).max(1);
            TOUCH.fetch_add(1, Ordering::Relaxed);
            window.dispatch_platform_event(touch(TouchPhase::Started, position), cx);
            window
                .spawn(cx, async move |cx| {
                    for step in 1..=steps {
                        cx.background_executor().timer(Duration::from_millis(16)).await;
                        let along = step as f32 / steps as f32;
                        let at = point(position.x + (to.x - position.x) * along, position.y + (to.y - position.y) * along);
                        let _ = cx.update(|window, cx| drop(window.dispatch_platform_event(touch(TouchPhase::Moved, at), cx)));
                    }
                    let _ = cx.update(|window, cx| {
                        window.dispatch_platform_event(touch(TouchPhase::Ended, to), cx);
                        window.refresh();
                    });
                })
                .detach();
        }
        // What iOS does by itself when a finger drags down over the keyboard's field: the keyboard goes, and GPUI's
        // focus stays where it was (`handle_keyboard_dismiss_touch` in gpui-ios), which a played touch does not do.
        "dismiss-keyboard" => window.dismiss_virtual_keyboard(),
        "paste" => paste(event["text"].as_str().unwrap_or_default()),
        // A `spaces://` link as the system would open it: a pairing is kept without the question (a system dialog,
        // which input cannot answer), any other goes to the app.
        "link" => crate::links::opened(event["url"].as_str().unwrap_or_default(), "system", |pairing| {
            crate::sides::ask(crate::sides::Ask::Connect(pairing, false))
        }),
        "key" => {
            let keys = event["keystroke"].as_str().unwrap_or_default();
            match Keystroke::parse_with_os(keys, cx.platform_info().os) {
                Ok(keystroke) => drop(window.dispatch_keystroke(keystroke, cx)),
                Err(error) => tracing::warn!("dev.input: {keys:?} is not a keystroke: {error}"),
            }
        }
        "text" => {
            for character in event["text"].as_str().unwrap_or_default().chars() {
                let key = if character == ' ' { "space".to_owned() } else { character.to_string() };
                let keystroke = Keystroke { modifiers, key, key_char: Some(character.to_string()) };
                window.dispatch_keystroke(keystroke, cx);
            }
        }
        "drop" => {
            let dropped = event["paths"].as_array().into_iter().flatten().filter_map(|path| path.as_str()).map(Into::into).collect();
            let entered = FileDropEvent::Entered { position, paths: ExternalPaths(dropped) };
            // The pointer goes there first, as it would: a drop on what the pointer never entered is not taken.
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(PlatformInput::FileDrop(entered), cx);
            window.dispatch_platform_event(PlatformInput::FileDrop(FileDropEvent::Submit { position }), cx);
        }
        // A force touch press, the pointer leaving the window and a back swipe, as the platform reports them.
        "pressure" => {
            let stage = match event["stage"].as_str().unwrap_or("normal") {
                "force" => PressureStage::Force,
                "zero" => PressureStage::Zero,
                _ => PressureStage::Normal,
            };
            let pressure = event["pressure"].as_f64().unwrap_or(0.5) as f32;
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(PlatformInput::MousePressure(MousePressureEvent { pressure, stage, position, modifiers }), cx);
        }
        "exit" => {
            window.dispatch_platform_event(moved(None), cx);
            window.dispatch_platform_event(PlatformInput::MouseExited(MouseExitEvent { position, pressed_button: None, modifiers }), cx);
        }
        "back" => {
            window.dispatch_platform_event(moved(None), cx);
            for (phase, progress) in [(BackGesturePhase::Started, 0.0), (BackGesturePhase::Progressed, 0.6), (BackGesturePhase::Committed, 1.0)] {
                window.dispatch_platform_event(PlatformInput::BackGesture(BackGestureEvent { phase, start_position: position, progress }), cx);
            }
        }
        // A forced crash of the window, to try crash reports (`crash.rs`): a scratch window only, since dev input is.
        // Its message names the home on purpose: the report made of it must not.
        "panic" => panic!("dev.input asked for a panic (home {})", crate::sides::own_home().display()),
        other => tracing::warn!("dev.input: unknown type {other:?}"),
    }
    window.refresh();
}

/// The touch being played: each `began` and `swipe` is a new finger, as UIKit's are.
static TOUCH: AtomicU64 = AtomicU64::new(0);

fn touch(phase: TouchPhase, position: Point<Pixels>) -> PlatformInput {
    let id = TouchId(TOUCH.load(Ordering::Relaxed));
    PlatformInput::Touch(TouchEvent { id, phase, position, predicted_position: None, force: None })
}

/// Hands `text` to UIKit's first responder (the window's text input) as the system paste button does on a tap.
#[cfg(target_os = "ios")]
fn paste(text: &str) {
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::AnyObject;
    use objc2::{Message as _, class, msg_send};
    use objc2_foundation::{MainThreadMarker, NSArray, NSString};
    use objc2_ui_kit::{UIApplication, UIView, UIWindowScene};

    fn responder(view: &UIView) -> Option<Retained<UIView>> {
        if view.isFirstResponder() {
            return Some(view.retain());
        }
        view.subviews().iter().find_map(|child| responder(&child))
    }
    let Some(mtm) = MainThreadMarker::new() else { return };
    let window = UIApplication::sharedApplication(mtm)
        .connectedScenes()
        .iter()
        .filter_map(|scene| scene.downcast::<UIWindowScene>().ok())
        .find_map(|scene| scene.keyWindow());
    let Some(target) = window.and_then(|window| responder(&window)) else {
        tracing::warn!("dev.input paste: no field has the keyboard");
        return;
    };
    let words = NSString::from_str(text);
    let provider: Retained<AnyObject> = unsafe {
        let blank: Allocated<AnyObject> = msg_send![class!(NSItemProvider), alloc];
        msg_send![blank, initWithObject: &*words]
    };
    let providers = NSArray::from_retained_slice(&[provider]);
    let _: () = unsafe { msg_send![&*target, pasteItemProviders: &*providers] };
}

#[cfg(not(target_os = "ios"))]
fn paste(_text: &str) {
    tracing::warn!("dev.input paste: only the phone has a system paste button");
}
