//! Light or dark as the person chose in Settings › App (`appearance` in config.json: "system", "light" or "dark"),
//! set on the application itself (`NSApp.appearance`). Everything follows the app's effective appearance: GPUI's
//! theme (`theme.rs`, through `observe_window_appearance`), the window's glass, and the pages of backdrops and spaces
//! (`prefers-color-scheme`). "system", or nothing, leaves it to the system.

//! On Windows the window follows the system's light or dark mode; the app's own choice is not applied there yet.

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::{path::Path, sync::Arc};

use gpui_kit::*;
#[cfg(target_os = "macos")]
use objc::{class, msg_send, runtime::Object, sel, sel_impl};
use serde_json::Value;

use crate::brain::Brain;

/// Sets the app's appearance: "light", "dark", or anything else for the system's.
#[cfg(not(target_os = "macos"))]
fn set(_choice: &str) {}

#[cfg(target_os = "macos")]
fn set(choice: &str) {
    use std::ffi::CString;
    let name = match choice {
        "light" => Some("NSAppearanceNameAqua"),
        "dark" => Some("NSAppearanceNameDarkAqua"),
        _ => None,
    };
    unsafe {
        let appearance: *mut Object = match name {
            Some(name) => {
                let name = CString::new(name).expect("no NUL in an appearance name");
                let name: *mut Object = msg_send![class!(NSString), stringWithUTF8String: name.as_ptr()];
                msg_send![class!(NSAppearance), appearanceNamed: name]
            }
            None => std::ptr::null_mut(),
        };
        let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, setAppearance: appearance];
    }
}

/// Whether the person asked the system to reduce motion (System Settings › Accessibility › Display). Read when it is
/// asked, so a change applies to what is drawn next.
pub fn reduced_motion() -> bool {
    if !cfg!(target_os = "macos") {
        return false;
    }
    #[cfg(target_os = "macos")]
    unsafe {
        let workspace: *mut Object = msg_send![class!(NSWorkspace), sharedWorkspace];
        let reduced: objc::runtime::BOOL = msg_send![workspace, accessibilityDisplayShouldReduceMotion];
        return reduced != objc::runtime::NO;
    }
    #[allow(unreachable_code)]
    false
}

/// The choice in config.json, read before the window opens so it never shows in the other appearance first.
pub fn at_start(home: &Path) {
    let choice = std::fs::read_to_string(home.join("config.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|config| config["appearance"].as_str().map(str::to_owned));
    if let Some(choice) = choice {
        set(&choice);
    }
}

/// What each Spaces the window can show chose, by its side's id.
static CHOICES: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());

/// Wears the choice of the side the window shows now, or the system's when it made none.
pub fn wear(side: &crate::sides::Side) {
    let choice = CHOICES.lock().unwrap().iter().find(|(id, _)| *id == side.id).map(|(_, choice)| choice.clone());
    set(choice.as_deref().unwrap_or("system"));
}

/// Follows a side's choice as its Settings change it: its brain's `settings` topic carries it. The window wears the
/// choice of the Spaces it shows (`sides.rs`), so one that is not shown only keeps its own for when it is.
pub fn follow(side: Arc<crate::sides::Side>, window: &mut Window, cx: &mut App) {
    let brain: Arc<Brain> = side.brain.clone();
    window
        .spawn(cx, async move |cx| {
            let mut rev = 0;
            let mut applied: Option<String> = None;
            loop {
                let Some(next) = brain.watch("settings", rev).await else { return };
                rev = next.rev;
                let choice = next.value["appearance"].as_str().unwrap_or("system").to_owned();
                if applied.as_deref() == Some(choice.as_str()) {
                    continue;
                }
                // AppKit is touched on the main thread, where the window's tasks run.
                {
                    let mut choices = CHOICES.lock().unwrap();
                    choices.retain(|(id, _)| *id != side.id);
                    choices.push((side.id.clone(), choice.clone()));
                }
                if side.shown() {
                    let _ = cx.update(|_, _| set(&choice));
                }
                applied = Some(choice);
            }
        })
        .detach();
}

/// Shows the Mac's standard About panel, which reads the app's name, version and icon from its bundle.
pub fn about_panel() {
    #[cfg(target_os = "macos")]
    unsafe {
        let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, orderFrontStandardAboutPanel: std::ptr::null_mut::<Object>()];
        let _: () = msg_send![app, activateIgnoringOtherApps: objc::runtime::YES];
    }
}
