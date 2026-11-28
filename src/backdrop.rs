//! The backdrop: a space's own web page drawn behind the space's sheet, or behind the whole window, while the space
//! is open, for what a colour cannot be (a photograph, a gradient of many stops, a shader, a video).
//!
//! The window's content view holds the blur of the desktop at the bottom and the renderer's view above it, which is
//! clear wherever the app draws glass. The backdrop is a WebKit view put between the two, so it shows through what the
//! app draws see-through over it: the sheet's colour, or the glass of the whole window. It is under everything the
//! renderer draws, takes no clicks (the renderer's view covers it) and costs the app's drawing nothing: a page that
//! moves is composed by the system, not redrawn by the app.
//!
//! The app's scripts say which page with `host.backdrop` (`theme.rs`). A new page comes in over the one before,
//! fading in once it has loaded, so a change of space never shows the bare glass in between.

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::{
    cell::{Cell, RefCell},
    ffi::c_void,
    time::Duration,
};

use gpui_kit::*;
use objc::{
    class, msg_send,
    runtime::{BOOL, NO, Object},
    sel, sel_impl,
};
use raw_window_handle::{HasWindowHandle, RawWindowHandle};

/// `NSWindowBelow`.
const BELOW: isize = -1;
/// `NSViewWidthSizable | NSViewHeightSizable`.
const SIZABLE: usize = 2 | 16;
/// How long a backdrop takes to fade in or out, in seconds.
const FADE: f64 = 0.28;
/// How long a backdrop takes to glide to another area (the sidebar narrowed or widened), in seconds: `motion.glide`.
const GLIDE: f64 = 0.32;

/// A backdrop in the window: the view that holds it, retained, which lies where it goes and rounds its corners, the
/// WebKit view in it, the address it was given without its fragment and with it, and where it lies.
struct Shown {
    view: *mut Object,
    web: *mut Object,
    page: String,
    full: String,
    area: Option<Area>,
}

/// Where a backdrop lies: its distances from the window's edges in points, kept as the window is resized, and the
/// radius of its corners. None is the whole window.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Area {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub radius: f64,
}

thread_local! {
    /// The renderer's view of the person's window, retained: the backdrop goes under it.
    static ROOT: Cell<*mut Object> = const { Cell::new(std::ptr::null_mut()) };
    /// The backdrop the window shows, or is fading in.
    static SHOWN: RefCell<Option<Shown>> = const { RefCell::new(None) };
    /// Backdrops on their way out, removed once the one after them is in.
    static LEAVING: RefCell<Vec<*mut Object>> = const { RefCell::new(Vec::new()) };
    /// Counts the pages asked for, so a page that loads after another was asked for does not come in.
    static TURN: Cell<u64> = const { Cell::new(0) };
}

/// Remembers the person's window, which is the one the backdrop is drawn in. Call it once, as the window opens.
pub fn adopt(window: &Window) {
    let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
    let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
    let view = handle.ns_view.as_ptr() as *mut c_void as *mut Object;
    // SAFETY: the window's own view, on the main thread; kept for as long as the app runs.
    unsafe {
        let _: *mut Object = msg_send![view, retain];
    }
    let before = ROOT.with(|root| root.replace(view));
    if !before.is_null() {
        // SAFETY: retained above by an earlier call.
        unsafe {
            let _: () = msg_send![before, release];
        }
    }
}

/// The backdrop of the window whose view is `root`, retained for the caller to release, while one is in sight: for
/// the agent's picture of the window (`look.rs`).
pub fn behind(root: *mut Object) -> Option<*mut Object> {
    if ROOT.with(Cell::get) != root {
        return None;
    }
    let view = SHOWN.with(|shown| shown.borrow().as_ref().map(|shown| shown.web))?;
    // SAFETY: the current backdrop, alive while it is current; the main thread.
    unsafe {
        let _: *mut Object = msg_send![view, retain];
    }
    Some(view)
}

/// Shows the page at `url` behind the window, in `area` or over all of it, or none. The same page with only its
/// fragment changed (the look it is told, in `#theme=`) is not loaded again: `retheme`, a script, is run in it
/// instead; given another area, it glides there.
pub fn set(url: Option<String>, retheme: Option<String>, area: Option<Area>, cx: &mut App) {
    let root = ROOT.with(Cell::get);
    if root.is_null() {
        return;
    }
    let Some(full) = url else {
        TURN.with(|turn| turn.set(turn.get() + 1));
        if let Some(gone) = SHOWN.with(|shown| shown.borrow_mut().take()) {
            LEAVING.with(|leaving| leaving.borrow_mut().push(gone.view));
        }
        let leaving = LEAVING.with(|leaving| std::mem::take(&mut *leaving.borrow_mut()));
        // SAFETY: views this module made and retained; the main thread.
        unsafe { leaving.iter().for_each(|&view| fade(view, 0.)) };
        cx.spawn(async move |cx| {
            cx.background_executor().timer(Duration::from_secs_f64(FADE + 0.05)).await;
            // SAFETY: as above; each was taken out of the lists, so only this removes it.
            unsafe { leaving.into_iter().for_each(|view| remove(view)) };
        })
        .detach();
        return;
    };
    let page = full.split('#').next().unwrap_or_default().to_owned();
    let same = SHOWN.with(|shown| {
        let mut shown = shown.borrow_mut();
        match shown.as_mut() {
            Some(shown) if shown.page == page => {
                if shown.area != area {
                    shown.area = area;
                    // SAFETY: the view is this module's and alive; the main thread.
                    unsafe { place(shown.view, area, true) };
                }
                if shown.full != full {
                    shown.full = full.clone();
                    if let Some(script) = &retheme {
                        // SAFETY: the view is this module's and alive; the main thread.
                        unsafe { evaluate(shown.web, script) };
                    }
                }
                true
            }
            _ => false,
        }
    });
    if same {
        return;
    }
    // SAFETY: the main thread; `root` is the window's view, retained by `adopt`.
    let Some((view, web)) = (unsafe { make(root, &full, area) }) else { return };
    let turn = TURN.with(|turn| {
        turn.set(turn.get() + 1);
        turn.get()
    });
    if let Some(before) = SHOWN.with(|shown| shown.borrow_mut().replace(Shown { view, web, page, full, area })) {
        LEAVING.with(|leaving| leaving.borrow_mut().push(before.view));
    }
    cx.spawn(async move |cx| {
        // Loaded, three seconds at most, then a moment for its first frame.
        for _ in 0..100 {
            cx.background_executor().timer(Duration::from_millis(30)).await;
            if TURN.with(Cell::get) != turn {
                return;
            }
            // SAFETY: the current backdrop, alive while it is current; the main thread.
            let loading: BOOL = unsafe { msg_send![web, isLoading] };
            if loading == NO {
                break;
            }
        }
        cx.background_executor().timer(Duration::from_millis(90)).await;
        if TURN.with(Cell::get) != turn {
            return;
        }
        // SAFETY: as above.
        unsafe { fade(view, 1.) };
        cx.background_executor().timer(Duration::from_secs_f64(FADE + 0.05)).await;
        if TURN.with(Cell::get) != turn {
            return;
        }
        let leaving = LEAVING.with(|leaving| std::mem::take(&mut *leaving.borrow_mut()));
        // SAFETY: views this module made and retained, taken out of the list, so only this removes them.
        unsafe { leaving.into_iter().for_each(|view| remove(view)) };
    })
    .detach();
}

/// A WebKit view loading `url`, in a view of its own that places it and rounds its corners (WebKit's own layer is
/// not to be masked), see-through until it fades in, under the window's view and over any backdrop there: the holder,
/// retained, and the WebKit view, which the holder keeps.
unsafe fn make(root: *mut Object, url: &str, area: Option<Area>) -> Option<(*mut Object, *mut Object)> {
    unsafe {
        let content: *mut Object = msg_send![root, superview];
        let kind = objc::runtime::Class::get("WKWebView")?;
        if content.is_null() {
            return None;
        }
        let bounds: Rect = msg_send![content, bounds];
        let holder: *mut Object = msg_send![class!(NSView), alloc];
        let holder: *mut Object = msg_send![holder, initWithFrame: bounds];
        if holder.is_null() {
            return None;
        }
        let _: () = msg_send![holder, setWantsLayer: objc::runtime::YES];
        let _: () = msg_send![holder, setAutoresizingMask: SIZABLE];
        let _: () = msg_send![holder, setAlphaValue: 0f64];
        let configuration: *mut Object = msg_send![class!(WKWebViewConfiguration), new];
        let web: *mut Object = msg_send![kind, alloc];
        let web: *mut Object = msg_send![web, initWithFrame: Rect { x: 0., y: 0., ..bounds } configuration: configuration];
        let _: () = msg_send![configuration, release];
        if web.is_null() {
            let _: () = msg_send![holder, release];
            return None;
        }
        let _: () = msg_send![web, setAutoresizingMask: SIZABLE];
        // A page that leaves its background out shows the glass, as the window does.
        let no: *mut Object = msg_send![class!(NSNumber), numberWithBool: NO];
        let key = string("drawsBackground");
        let _: () = msg_send![web, setValue: no forKey: key];
        let _: () = msg_send![key, release];
        let _: () = msg_send![holder, addSubview: web];
        let _: () = msg_send![web, release];
        let _: () = msg_send![content, addSubview: holder positioned: BELOW relativeTo: root];
        // Placed once it is in the window: where it lies is measured from the window's content.
        place(holder, area, false);
        let text = string(url);
        let address: *mut Object = msg_send![class!(NSURL), URLWithString: text];
        let _: () = msg_send![text, release];
        if address.is_null() {
            remove(holder);
            return None;
        }
        let request: *mut Object = msg_send![class!(NSURLRequest), requestWithURL: address];
        let _: *mut Object = msg_send![web, loadRequest: request];
        Some((holder, web))
    }
}

/// Lays a backdrop over `area` of the window, its corners rounded, gliding there when `glide`. Its distances from the
/// window's edges stay as the window is resized (`SIZABLE`).
unsafe fn place(view: *mut Object, area: Option<Area>, glide: bool) {
    unsafe {
        let content: *mut Object = msg_send![view, superview];
        if content.is_null() {
            return;
        }
        let bounds: Rect = msg_send![content, bounds];
        let flipped: BOOL = msg_send![content, isFlipped];
        let target = match area {
            None => bounds,
            Some(area) => Rect {
                x: area.left,
                // Unflipped, y counts from the bottom.
                y: if flipped != NO { area.top } else { area.bottom },
                width: (bounds.width - area.left - area.right).max(0.),
                height: (bounds.height - area.top - area.bottom).max(0.),
            },
        };
        let layer: *mut Object = msg_send![view, layer];
        if !layer.is_null() {
            let _: () = msg_send![layer, setCornerRadius: area.map_or(0., |area| area.radius)];
            let _: () = msg_send![layer, setMasksToBounds: area.is_some()];
        }
        if glide {
            let _: () = msg_send![class!(NSAnimationContext), beginGrouping];
            let context: *mut Object = msg_send![class!(NSAnimationContext), currentContext];
            let _: () = msg_send![context, setDuration: GLIDE];
            let animator: *mut Object = msg_send![view, animator];
            let _: () = msg_send![animator, setFrame: target];
            let _: () = msg_send![class!(NSAnimationContext), endGrouping];
        } else {
            let _: () = msg_send![view, setFrame: target];
        }
    }
}

/// Where a backdrop's WebKit view is in its window, in points from the window's top left, and the radius of its
/// corners: those of the view that holds it.
pub unsafe fn bounds(web: *mut Object) -> Option<(f64, f64, f64, f64, f64)> {
    unsafe {
        let view: *mut Object = msg_send![web, superview];
        if view.is_null() {
            return None;
        }
        let content: *mut Object = msg_send![view, superview];
        if content.is_null() {
            return None;
        }
        let outer: Rect = msg_send![content, bounds];
        let frame: Rect = msg_send![view, frame];
        let flipped: BOOL = msg_send![content, isFlipped];
        let top = if flipped != NO { frame.y } else { outer.height - frame.y - frame.height };
        let layer: *mut Object = msg_send![view, layer];
        let radius: f64 = if layer.is_null() { 0. } else { msg_send![layer, cornerRadius] };
        Some((frame.x, top, frame.width, frame.height, radius))
    }
}

/// Fades a view to `alpha`.
unsafe fn fade(view: *mut Object, alpha: f64) {
    unsafe {
        let _: () = msg_send![class!(NSAnimationContext), beginGrouping];
        let context: *mut Object = msg_send![class!(NSAnimationContext), currentContext];
        let _: () = msg_send![context, setDuration: FADE];
        let animator: *mut Object = msg_send![view, animator];
        let _: () = msg_send![animator, setAlphaValue: alpha];
        let _: () = msg_send![class!(NSAnimationContext), endGrouping];
    }
}

/// Takes a backdrop out of the window and lets it go.
unsafe fn remove(view: *mut Object) {
    unsafe {
        let _: () = msg_send![view, removeFromSuperview];
        let _: () = msg_send![view, release];
    }
}

/// Runs a script in the page, without waiting for what it returns.
unsafe fn evaluate(view: *mut Object, script: &str) {
    unsafe {
        let text = string(script);
        let _: () = msg_send![view, evaluateJavaScript: text completionHandler: std::ptr::null_mut::<c_void>()];
        let _: () = msg_send![text, release];
    }
}

/// An NSString, retained.
unsafe fn string(text: &str) -> *mut Object {
    unsafe {
        let made: *mut Object = msg_send![class!(NSString), alloc];
        // `NSUTF8StringEncoding`.
        msg_send![made, initWithBytes: text.as_ptr() as *const c_void length: text.len() encoding: 4usize]
    }
}

/// `NSRect`, which AppKit hands back by value.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}
