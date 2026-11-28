//! The app's icon in the Dock when it runs from `target/` (`cargo run`). A bundle shows its own `icon.icns`.

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use objc::{class, msg_send, runtime::Object, sel, sel_impl};

const ICON: &[u8] = include_bytes!("../assets/icon.png");

/// Shows the icon in the Dock. Call it on the main thread, once the application has started.
pub fn show_icon() {
    // SAFETY: plain AppKit messages on the main thread; a nil image is checked before it is used.
    unsafe {
        let data: *mut Object = msg_send![class!(NSData), dataWithBytes: ICON.as_ptr() length: ICON.len()];
        let image: *mut Object = msg_send![class!(NSImage), alloc];
        let image: *mut Object = msg_send![image, initWithData: data];
        if image.is_null() {
            return;
        }
        let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
        let _: () = msg_send![app, setApplicationIconImage: image];
    }
}
