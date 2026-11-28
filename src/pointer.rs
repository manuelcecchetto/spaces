//! The pointer, as a script asks for it (`host.pointer`): hidden until shown again, and put back where a game wants
//! it. GPUI hides the cursor only until the mouse moves (after typing), which a game or a drawing space cannot use,
//! and has no way to move it. A real pointer lock is not offered: GPUI's mouse events carry positions only, so a
//! locked pointer would tell a script nothing; hide and warp are what an aim game builds one from.

/// Applies `what` ("hide", "show", "warp" with `at` in the key window's points) and answers whether it was done.
pub fn apply(what: &str, at: (Option<f64>, Option<f64>)) -> bool {
    // A window of another computer (a client) is the person's own Spaces, so the pointer is theirs too: this
    // runs where the press was, always.
    imp::apply(what, at)
}

#[cfg(target_os = "macos")]
mod imp {
    #![allow(unexpected_cfgs)]
    use objc::{
        class, msg_send,
        runtime::Object,
        sel, sel_impl,
    };
    use std::sync::atomic::{AtomicBool, Ordering};

    /// Whether this app hid the pointer: `NSCursor hide` counts, so each hide is shown once and only once.
    static HIDDEN: AtomicBool = AtomicBool::new(false);

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Point {
        x: f64,
        y: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Size {
        width: f64,
        height: f64,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Rect {
        origin: Point,
        size: Size,
    }

    unsafe extern "C" {
        fn CGWarpMouseCursorPosition(point: Point) -> i32;
        fn CGAssociateMouseAndMouseCursorPosition(connected: u8) -> i32;
    }

    pub fn apply(what: &str, at: (Option<f64>, Option<f64>)) -> bool {
        unsafe {
            match what {
                "hide" => {
                    if !HIDDEN.swap(true, Ordering::SeqCst) {
                        let _: () = msg_send![class!(NSCursor), hide];
                    }
                    true
                }
                "show" => {
                    if HIDDEN.swap(false, Ordering::SeqCst) {
                        let _: () = msg_send![class!(NSCursor), unhide];
                    }
                    true
                }
                "warp" => {
                    let (Some(x), Some(y)) = at else { return false };
                    if !x.is_finite() || !y.is_finite() {
                        return false;
                    }
                    let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
                    let window: *mut Object = msg_send![app, keyWindow];
                    if window.is_null() {
                        return false;
                    }
                    let content: *mut Object = msg_send![window, contentView];
                    if content.is_null() {
                        return false;
                    }
                    // The content view's corner on screen, in AppKit's bottom-up coordinates, then turned into the
                    // top-down ones of the display the warp takes (the primary screen's top is 0).
                    let bounds: Rect = msg_send![content, bounds];
                    let in_window: Rect = msg_send![content, convertRect: bounds toView: std::ptr::null_mut::<Object>()];
                    let on_screen: Rect = msg_send![window, convertRectToScreen: in_window];
                    let screens: *mut Object = msg_send![class!(NSScreen), screens];
                    let primary: *mut Object = msg_send![screens, firstObject];
                    if primary.is_null() {
                        return false;
                    }
                    let primary_frame: Rect = msg_send![primary, frame];
                    // `y` counts down from the content's top, as GPUI's points do.
                    let top = on_screen.origin.y + on_screen.size.height;
                    let point = Point { x: on_screen.origin.x + x, y: primary_frame.size.height - top + y };
                    CGWarpMouseCursorPosition(point);
                    // A warp holds back the pointer's own movement for a moment; this lets it go at once.
                    CGAssociateMouseAndMouseCursorPosition(1);
                    true
                }
                _ => false,
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    pub fn apply(_what: &str, _at: (Option<f64>, Option<f64>)) -> bool {
        false
    }
}
