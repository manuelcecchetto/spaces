//! The Spaces icon in the Mac's menu bar, and the notch it drops.
//!
//! A click on the icon opens a small panel hanging under it, which mounts the published copy's `tray.js`: the notch
//! (`notch.js`) standing alone, open, writing to a conversation of its own. A second click, a click elsewhere or Esc
//! closes it (`host.tray("close")`). The panel is a pop-up that does not make Spaces the active app, as Spotlight's:
//! the app in front stays in front, and the panel takes the keyboard while it is open.
//!
//! The panel is as tall as what the notch shows: `tray.js` measures itself and says so (`host.tray("size")`), and the
//! panel's top stays under the icon.

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::{cell::RefCell, ffi::c_void};

use gpui_kit::*;
use objc::{
    class,
    declare::ClassDecl,
    msg_send,
    runtime::{Class, NO, Object, Sel, YES},
    sel, sel_impl,
};

/// The icon: the ring of the app's icon, black on clear, which macOS tints for the menu bar (`setTemplate`).
const ICON: &[u8] = include_bytes!("../assets/tray.png");
/// How wide the panel is, and how tall before `tray.js` measured itself, in points.
pub const WIDTH: f32 = 560.;
const HEIGHT: f32 = 120.;
/// How far below the menu bar the panel starts, in points.
const GAP: f64 = 4.;

thread_local! {
    /// The status item, retained for as long as the app runs.
    static ITEM: RefCell<*mut Object> = const { RefCell::new(std::ptr::null_mut()) };
    /// The panel's window while it is open, for development's played input and pictures (`dev.rs`, `look.rs`).
    pub static OPEN: std::cell::Cell<Option<AnyWindowHandle>> = const { std::cell::Cell::new(None) };
    /// What a click on the icon does: the kernel opens or closes the panel.
    static PRESSED: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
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

unsafe impl objc::Encode for Rect {
    fn encode() -> objc::Encoding {
        // SAFETY: `{CGRect={CGPoint=dd}{CGSize=dd}}` is the encoding of `NSRect` on 64-bit macOS.
        unsafe { objc::Encoding::from_str("{CGRect={CGPoint=dd}{CGSize=dd}}") }
    }
}

/// Puts the icon in the menu bar. `pressed` runs on the main thread at each click on it. Call it once, on the main
/// thread, once the application has started.
pub fn install(pressed: impl Fn() + 'static) {
    PRESSED.with(|slot| *slot.borrow_mut() = Some(Box::new(pressed)));
    // SAFETY: AppKit on the main thread; the item and its target live as long as the app.
    unsafe {
        let bar: *mut Object = msg_send![class!(NSStatusBar), systemStatusBar];
        // `NSSquareStatusItemLength`.
        let item: *mut Object = msg_send![bar, statusItemWithLength: -2.0f64];
        let _: *mut Object = msg_send![item, retain];
        let button: *mut Object = msg_send![item, button];
        if button.is_null() {
            return;
        }
        let data: *mut Object = msg_send![class!(NSData), dataWithBytes: ICON.as_ptr() as *const c_void length: ICON.len()];
        let image: *mut Object = msg_send![class!(NSImage), alloc];
        let image: *mut Object = msg_send![image, initWithData: data];
        if !image.is_null() {
            // The PNG is 36 pixels: 18 points on a Retina screen.
            let _: () = msg_send![image, setSize: (18.0f64, 18.0f64)];
            let _: () = msg_send![image, setTemplate: YES];
            let _: () = msg_send![button, setImage: image];
        }
        let tip = string("Ask Spaces");
        let _: () = msg_send![button, setToolTip: tip];
        let target: *mut Object = msg_send![target_class(), new];
        let _: () = msg_send![button, setTarget: target];
        let _: () = msg_send![button, setAction: sel!(pressed:)];
        // A right click too, for the app's own menu (`set_menu`); with none it does nothing, as before.
        // `NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp`.
        let _: isize = msg_send![button, sendActionOn: (1usize << 2) | (1usize << 4)];
        TARGET.with(|slot| slot.set(target));
        ITEM.with(|slot| *slot.borrow_mut() = item);
    }
}

/// Where the panel goes: its top left corner in GPUI's screen points (from the top left of the main display), under
/// the icon, centred on it and kept on its screen. None before the icon is in the menu bar.
pub fn place() -> Option<Point<Pixels>> {
    let item = ITEM.with(|slot| *slot.borrow());
    if item.is_null() {
        return None;
    }
    // SAFETY: the status item's button and its window, on the main thread.
    unsafe {
        let button: *mut Object = msg_send![item, button];
        let window: *mut Object = msg_send![button, window];
        if window.is_null() {
            return None;
        }
        let icon: Rect = msg_send![window, frame];
        let screen: *mut Object = msg_send![window, screen];
        let screen: *mut Object = if screen.is_null() { msg_send![class!(NSScreen), mainScreen] } else { screen };
        let visible: Rect = msg_send![screen, frame];
        // AppKit counts up from the bottom of the main display; GPUI down from its top.
        let main: *mut Object = msg_send![class!(NSScreen), mainScreen];
        let screens: *mut Object = msg_send![class!(NSScreen), screens];
        let first: *mut Object = msg_send![screens, firstObject];
        let primary: Rect = msg_send![if first.is_null() { main } else { first }, frame];
        let centre = icon.x + icon.width / 2.;
        let width = WIDTH as f64;
        let left = (centre - width / 2.).clamp(visible.x + 8., visible.x + visible.width - width - 8.);
        let top = primary.height - icon.y + GAP;
        Some(point(px(left as f32), px(top as f32)))
    }
}

/// The options of the panel's window, at `origin`.
pub fn options(origin: Point<Pixels>) -> WindowOptions {
    WindowOptions {
        window_bounds: Some(WindowBounds::Windowed(Bounds { origin, size: size(px(WIDTH), px(HEIGHT)) })),
        titlebar: None,
        focus: true,
        show: true,
        // A panel above other windows that leaves the app in front in front (`NSNonactivatingPanelMask`).
        kind: WindowKind::PopUp,
        is_movable: false,
        is_resizable: false,
        is_minimizable: false,
        window_background: WindowBackgroundAppearance::Transparent,
        ..Default::default()
    }
}

/// Lets the panel's window take the keyboard while Spaces stays in the background, and round its corners with a
/// shadow of the system's own around what the notch draws.
pub fn dress(window: &Window) {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
    let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
    let view = handle.ns_view.as_ptr() as *mut c_void as *mut Object;
    // SAFETY: the panel's own window, on the main thread.
    unsafe {
        let panel: *mut Object = msg_send![view, window];
        if panel.is_null() {
            return;
        }
        let _: () = msg_send![panel, setHasShadow: YES];
        let _: () = msg_send![panel, setOpaque: NO];
        let _: () = msg_send![panel, setHidesOnDeactivate: NO];
        let _: () = msg_send![panel, makeKeyAndOrderFront: std::ptr::null_mut::<Object>()];
    }
}

/// Sets the panel's height, keeping its top where it is.
pub fn fit(window: &mut Window, height: f32) {
    let height = height.clamp(80., 760.);
    window.resize(size(px(WIDTH), px(height)));
}

/// The class whose `pressed:` is the icon's action.
fn target_class() -> &'static Class {
    static CLASS: std::sync::OnceLock<usize> = std::sync::OnceLock::new();
    let class = *CLASS.get_or_init(|| {
        let mut declared = ClassDecl::new("SpacesTrayTarget", class!(NSObject)).expect("the class is declared once");
        // SAFETY: an action method's signature.
        unsafe {
            declared.add_method(sel!(pressed:), pressed as extern "C" fn(&Object, Sel, *mut Object));
            declared.add_method(sel!(chosen:), chosen as extern "C" fn(&Object, Sel, *mut Object));
        }
        declared.register() as *const Class as usize
    });
    // SAFETY: registered above and never disposed.
    unsafe { &*(class as *const Class) }
}

extern "C" fn pressed(_: &Object, _: Sel, _sender: *mut Object) {
    // A right click with a menu of the app's shows it instead of the panel.
    // SAFETY: the event AppKit is handling, on the main thread.
    let right = unsafe {
        let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
        let event: *mut Object = msg_send![app, currentEvent];
        // `NSEventTypeRightMouseUp`, or a control-click.
        let kind: usize = if event.is_null() { 0 } else { msg_send![event, type] };
        let flags: usize = if event.is_null() { 0 } else { msg_send![event, modifierFlags] };
        kind == 4 || (kind == 2 && flags & (1 << 18) != 0)
    };
    if right {
        if MENU.with_borrow(|menu| !menu.is_empty()) {
            show_menu();
        }
        return;
    }
    PRESSED.with(|slot| {
        if let Some(pressed) = slot.borrow().as_ref() {
            pressed();
        }
    });
}

thread_local! {
    /// The button's target, which the app's menu items also go to.
    static TARGET: std::cell::Cell<*mut Object> = const { std::cell::Cell::new(std::ptr::null_mut()) };
    /// The app's menu for a right click on the icon, by id; empty for none.
    static MENU: RefCell<Vec<Option<(String, String)>>> = const { RefCell::new(Vec::new()) };
}

/// The icon's title, image and tooltip, as `native.trayItem` gives them. A field left out stays as it is; an image of
/// `null` is the ring again.
pub fn set_item(item: &serde_json::Value) -> Result<(), String> {
    use base64::Engine as _;
    let item_ptr = ITEM.with(|slot| *slot.borrow());
    if item_ptr.is_null() {
        return Err("the icon is not in the menu bar".into());
    }
    let image = match item.get("image") {
        None => None,
        Some(serde_json::Value::Null) => Some(ICON.to_vec()),
        Some(value) => Some(
            base64::engine::general_purpose::STANDARD
                .decode(value.as_str().unwrap_or_default())
                .map_err(|_| "native.trayItem: the image is not base64".to_owned())?,
        ),
    };
    let template = item.get("template").and_then(serde_json::Value::as_bool).unwrap_or(true);
    // SAFETY: the status item's button, on the main thread.
    unsafe {
        let button: *mut Object = msg_send![item_ptr, button];
        if button.is_null() {
            return Err("the icon has no button".into());
        }
        if let Some(title) = item.get("title") {
            let title = title.as_str().unwrap_or_default().chars().take(40).collect::<String>();
            let _: () = msg_send![button, setTitle: string(&title)];
            // Square while it has no words; as wide as they are once it has.
            let length: f64 = if title.is_empty() { -2. } else { -1. };
            let _: () = msg_send![item_ptr, setLength: length];
            // `NSImageLeft`: the picture before the words.
            let _: () = msg_send![button, setImagePosition: if title.is_empty() { 1isize } else { 2isize }];
        }
        if let Some(bytes) = image {
            let data: *mut Object = msg_send![class!(NSData), dataWithBytes: bytes.as_ptr() as *const c_void length: bytes.len()];
            let picture: *mut Object = msg_send![class!(NSImage), alloc];
            let picture: *mut Object = msg_send![picture, initWithData: data];
            if picture.is_null() {
                return Err("native.trayItem: the image is not a picture".into());
            }
            let _: () = msg_send![picture, setSize: (18.0f64, 18.0f64)];
            let _: () = msg_send![picture, setTemplate: if template { YES } else { NO }];
            let _: () = msg_send![button, setImage: picture];
        }
        if let Some(tip) = item.get("tooltip").and_then(serde_json::Value::as_str) {
            let _: () = msg_send![button, setToolTip: string(tip)];
        }
    }
    Ok(())
}

/// The menu a right click on the icon shows: `[{ id, title } | "-"]`.
pub fn set_menu(items: &serde_json::Value) {
    let items = items
        .as_array()
        .into_iter()
        .flatten()
        .take(40)
        .filter_map(|item| {
            if item.as_str() == Some("-") {
                return Some(None);
            }
            Some(Some((item["id"].as_str()?.to_owned(), item["title"].as_str()?.chars().take(80).collect())))
        })
        .collect();
    MENU.with_borrow_mut(|menu| *menu = items);
}

fn show_menu() {
    let item_ptr = ITEM.with(|slot| *slot.borrow());
    let target = TARGET.with(std::cell::Cell::get);
    if item_ptr.is_null() {
        return;
    }
    // SAFETY: AppKit on the main thread; the menu lives until it is closed.
    unsafe {
        let menu: *mut Object = msg_send![class!(NSMenu), new];
        MENU.with_borrow(|items| {
            for (index, item) in items.iter().enumerate() {
                let entry: *mut Object = match item {
                    None => msg_send![class!(NSMenuItem), separatorItem],
                    Some((_, title)) => {
                        let entry: *mut Object = msg_send![class!(NSMenuItem), alloc];
                        let entry: *mut Object = msg_send![entry, initWithTitle: string(title) action: sel!(chosen:) keyEquivalent: string("")];
                        let _: () = msg_send![entry, setTarget: target];
                        let _: () = msg_send![entry, setTag: index as isize];
                        msg_send![entry, autorelease]
                    }
                };
                let _: () = msg_send![menu, addItem: entry];
            }
        });
        let _: () = msg_send![item_ptr, popUpStatusItemMenu: menu];
        let _: () = msg_send![menu, release];
    }
}

extern "C" fn chosen(_: &Object, _: Sel, sender: *mut Object) {
    // SAFETY: the menu item AppKit hands its action.
    let index: isize = unsafe { msg_send![sender, tag] };
    let id = MENU.with_borrow(|menu| menu.get(index as usize).cloned().flatten().map(|(id, _)| id));
    if let Some(id) = id {
        crate::bus::post("tray-menu".into(), serde_json::json!({ "id": id }));
    }
}

/// An NSString, autoreleased.
unsafe fn string(text: &str) -> *mut Object {
    unsafe {
        let made: *mut Object = msg_send![class!(NSString), alloc];
        let made: *mut Object = msg_send![made, initWithBytes: text.as_ptr() as *const c_void length: text.len() encoding: 4usize];
        msg_send![made, autorelease]
    }
}

/// What the kernel is asked to do with the panel: open or close it (a click on the icon), close it (a click elsewhere,
/// Esc, a message sent).
pub enum Ask {
    Toggle,
    Close,
    /// Close it and bring the window to the front: the notch's "Open it in the window".
    Open,
}

/// The asks, from the icon's action and `host.tray`, which run outside GPUI's own turn: the kernel reads them in one.
pub static ASKS: std::sync::LazyLock<(async_channel::Sender<Ask>, async_channel::Receiver<Ask>)> = std::sync::LazyLock::new(async_channel::unbounded);

/// The panel's view: the notch's copy of the app, measured as it lays out, so the panel is as tall as what it shows.
pub struct Panel {
    pub content: AnyView,
    pub height: f32,
    /// This computer's own Spaces, which keeps what is pasted or dropped on the panel.
    pub side: std::sync::Arc<crate::sides::Side>,
}

impl Render for Panel {
    fn render(&mut self, _window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let this = cx.entity().downgrade();
        // Files dropped on the panel, and a picture or files pasted into its field, go to its notch, as they go to the
        // field in sight in the main window (`Kernel::render`). The field alone inserts nothing for a picture.
        let hand = |side: std::sync::Arc<crate::sides::Side>, paths: Vec<std::path::PathBuf>, folder: Option<std::path::PathBuf>, cx: &mut App| {
            cx.spawn(async move |_| {
                crate::files::hand_to(&side.brain, &side.bus, "tray", &paths).await;
                if let Some(folder) = folder {
                    drop(std::fs::remove_dir_all(folder));
                }
            })
            .detach();
        };
        let dropped = cx.listener(move |panel, dropped: &ExternalPaths, _, cx| hand(panel.side.clone(), dropped.paths().to_vec(), None, cx));
        let paste = cx.listener(move |panel, _: &gpui_kit::base::input::Paste, _, cx| {
            let Some((paths, folder)) = cx.read_from_clipboard().as_ref().and_then(crate::files::pasted) else { return };
            cx.stop_propagation();
            hand(panel.side.clone(), paths, folder, cx);
        });
        div().size_full().on_drop(dropped).capture_action(paste).child(
            div()
                .w_full()
                .on_children_prepainted(move |bounds, window, cx| {
                    let Some(bounds) = bounds.first() else { return };
                    let tall = f32::from(bounds.size.height).ceil();
                    let _ = this.update(cx, |panel, _| {
                        if tall > 0. && (tall - panel.height).abs() >= 1. {
                            panel.height = tall;
                            fit(window, tall);
                        }
                    });
                })
                .child(self.content.clone()),
        )
    }
}

/// The panel's window, while it is open.
pub fn window() -> Option<AnyWindowHandle> {
    OPEN.with(std::cell::Cell::get)
}
