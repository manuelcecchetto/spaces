//! Where the window was: its frame, the display it was on, and whether it was maximized (zoomed to fill the screen)
//! or full screen, kept in `<home>/window.json` and given back when the app opens. The frame is relative to its
//! display, as GPUI reports and takes it, so the display is named by its UUID, which stays the same across restarts.
//! At the first start, and when the display is gone or the frame no longer fits it, the window opens maximized on
//! the main display, with its first size in the middle as the frame to come back to. A maximized or full screen
//! window keeps the frame it had before, which it goes back to when the person zooms it out again.

use std::path::Path;

use gpui_kit::*;
use serde_json::{Value, json};

const FILE: &str = "window.json";
const FIRST: (f32, f32) = (1040., 720.);

/// The window's place when it was last moved, resized, zoomed or put full screen; at first maximized on the main
/// display (zoomed to fill it, not full screen), so the introduction and the first space have the whole screen.
pub fn load(home: &Path, cx: &App) -> (WindowBounds, Option<DisplayId>) {
    if let Some(found) = restore(home, cx) {
        return found;
    }
    let frame = Bounds::centered(None, size(px(FIRST.0), px(FIRST.1)), cx);
    // Kept now as the frame to come back to: the first save sees a zoomed window and keeps the frame kept before it.
    if let Some(display) = cx.primary_display()
        && let Ok(uuid) = display.uuid()
    {
        keep(home, &uuid.to_string(), "maximized", frame);
    }
    (WindowBounds::Maximized(frame), None)
}

fn restore(home: &Path, cx: &App) -> Option<(WindowBounds, Option<DisplayId>)> {
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(home.join(FILE)).ok()?).ok()?;
    let uuid = saved["display"].as_str()?;
    let display = cx.displays().into_iter().find(|display| display.uuid().is_ok_and(|id| id.to_string() == uuid))?;
    let number = |key: &str| saved[key].as_f64().map(|value| value as f32);
    let frame = Bounds { origin: point(px(number("x")?), px(number("y")?)), size: size(px(number("width")?), px(number("height")?)) };
    // The frame must still be on the display: a smaller screen or a changed resolution leaves it off.
    let screen = display.bounds().size;
    let fits = frame.size.width <= screen.width
        && frame.size.height <= screen.height
        && frame.origin.x >= px(0.)
        && frame.origin.y >= px(0.)
        && frame.origin.x + frame.size.width <= screen.width
        && frame.origin.y + frame.size.height <= screen.height;
    if !fits {
        return None;
    }
    let bounds = match saved["state"].as_str()? {
        "fullscreen" => WindowBounds::Fullscreen(frame),
        "maximized" => WindowBounds::Maximized(frame),
        _ => WindowBounds::Windowed(frame),
    };
    Some((bounds, Some(display.id())))
}

/// Keeps the window's place. Called once a move or resize has settled.
pub fn save(home: &Path, window: &Window, cx: &App) {
    let Some(display) = window.display(cx) else { return };
    let Ok(uuid) = display.uuid() else { return };
    // GPUI on macOS reports a zoomed window as windowed at the zoomed frame; the frame to come back to is the one
    // kept before it was zoomed.
    let (state, frame) = match window.window_bounds() {
        WindowBounds::Fullscreen(frame) => ("fullscreen", frame),
        WindowBounds::Maximized(frame) => ("maximized", frame),
        WindowBounds::Windowed(frame) if window.is_maximized() => ("maximized", kept(home).unwrap_or(frame)),
        WindowBounds::Windowed(frame) => ("windowed", frame),
    };
    keep(home, &uuid.to_string(), state, frame);
}

fn keep(home: &Path, display: &str, state: &str, frame: Bounds<Pixels>) {
    let saved = json!({
        "display": display,
        "state": state,
        "x": f32::from(frame.origin.x),
        "y": f32::from(frame.origin.y),
        "width": f32::from(frame.size.width),
        "height": f32::from(frame.size.height),
    });
    if let Err(error) = std::fs::write(home.join(FILE), format!("{saved:#}\n")) {
        eprintln!("spaces: the window's place could not be kept: {error}");
    }
}

/// The frame kept last, whatever the state it was kept with.
fn kept(home: &Path) -> Option<Bounds<Pixels>> {
    let saved: Value = serde_json::from_str(&std::fs::read_to_string(home.join(FILE)).ok()?).ok()?;
    let number = |key: &str| saved[key].as_f64().map(|value| px(value as f32));
    Some(Bounds { origin: point(number("x")?, number("y")?), size: size(number("width")?, number("height")?) })
}
