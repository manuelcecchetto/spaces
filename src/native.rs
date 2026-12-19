//! What the system offers an app beyond its window, handed to scripts as functions of the `native` module: items of
//! the menu bar, the Dock's badge, menu and recent items, more windows of the published app, the clipboard beyond
//! text, a sound, the system's accent colour, opening at login, and shortcuts that work from any app.
//!
//! Each is a primitive with no opinion. Nothing here runs unless a script calls it, so a person who asks for nothing
//! gets the app as before: the menu bar's own items stay (`kernel::menus`), the Dock has no badge, there is one window.
//! What an item, a shortcut or a Dock entry does is a script action (`ShellAction`) or a bus message the app handles.

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::sync::Mutex;

use gpui_kit::*;
use gpui_shell::{HostError, HostModule, HostValue};
use serde_json::{Value, json};

use crate::module::to_json;

const DECLARATIONS: &str = r#"
    /** An item of a menu the app adds: `action` is a script action (`on_action` in main.js), `key` its shortcut. */
    export interface MenuSpec {
      title: string;
      /** A script action the window's root handles, as the fixed items' are ("new_chat"). */
      action?: string;
      /** Instead of an action: posts `menu` on the bus with `{ id: message }`, for any view (`on(cx, "menu", …)`). */
      message?: string;
      /** Its shortcut, as `cx.bind_keys` writes one ("cmd-shift-d"). Shown in the menu, and bound. */
      key?: string;
      /** A submenu instead of an action. */
      items?: (MenuSpec | "-")[];
      checked?: boolean;
      disabled?: boolean;
    }
    /**
     * Menus the app adds to the Mac's menu bar, after Spaces' own, which stay: `[{ title: "Diet", items: [...] }]`,
     * `"-"` for a line. Called again, it replaces what it added before; `[]` takes them away. Their keys are bound
     * while they are there. Does nothing off a Mac.
     */
    export function menus(menus: { title: string; items: (MenuSpec | "-")[] }[]): void;
    /** The Dock icon's badge: a few characters ("3", "!"), or `null` for none. Does nothing off a Mac. */
    export function dockBadge(text: string | null): void;
    /** The menu of the Dock icon (a right click): items as in `menus`. `[]` for none. */
    export function dockMenu(items: (MenuSpec | "-")[]): void;
    /** Adds a file of this computer to the Dock menu's and Finder's recent items of Spaces. */
    export function recentDocument(path: string): void;
    /**
     * Opens a window of its own on a view of the published app: `entry` is its file from the app's root
     * ("spaces/timer/main.js", or a page), given `props`. `level` "floating" stays above other windows, "normal" does
     * not. The size and place are in points; without `x`, `y` the window is centred. Resolves with the window's id.
     * The view runs in a copy of the app of its own, as the tray's panel does: it reads the same data, and the bus
     * reaches it. Mac only.
     */
    export function openWindow(options: {
      entry: string;
      props?: Record<string, unknown>;
      title?: string;
      width?: number;
      height?: number;
      x?: number;
      y?: number;
      level?: "normal" | "floating";
      resizable?: boolean;
    }): Promise<number>;
    /** Closes a window `openWindow` opened. */
    export function closeWindow(id: number): void;
    /** Moves or resizes a window `openWindow` opened, or this one with `id` 0 (the size alone). */
    export function placeWindow(id: number, place: { width?: number; height?: number; x?: number; y?: number }): void;
    /** The windows `openWindow` opened and still open: `[{ id, entry }]`. */
    export function windows(): { id: number; entry: string }[];
    /** In a window `openWindow` opened, the `props` it was given; `null` in any other. */
    export function windowProps(): Record<string, unknown> | null;
    /**
     * The Spaces icon in the menu bar: `title` beside it ("3", "12:40"), `image` a PNG in base64 drawn as a template
     * (tinted by macOS) unless `template` is false, `null` for the ring; `tooltip`. Mac only.
     */
    export function trayItem(item: { title?: string | null; image?: string | null; template?: boolean; tooltip?: string }): void;
    /**
     * A menu for a right click on the Spaces icon: `[{ id, title } | "-"]`; choosing one posts `tray-menu` on the bus
     * with `{ id }`. `[]` takes it away (a right click then does nothing, as before). A left click opens the panel.
     */
    export function trayMenu(items: ({ id: string; title: string } | "-")[]): void;
    /**
     * Writes the clipboard: text, a picture (`image`, PNG or JPEG in base64) or files (full paths of this computer),
     * one of them.
     */
    export function writeClipboard(item: { text?: string; image?: { data: string; format?: "png" | "jpeg" }; files?: string[] }): void;
    /** What the clipboard holds: `{ text?, image?: { data, format }, files? }`, or `null` when it is empty. */
    export function readClipboard(): { text?: string; image?: { data: string; format: string }; files?: string[] } | null;
    /** Plays a sound of the system ("Glass", "Ping", "Tink", "Purr"…, the files of /System/Library/Sounds), or `null` for the alert sound. */
    export function sound(name?: string | null): boolean;
    /** The accent colour chosen in System Settings › Appearance, as `#rrggbb`; `null` off a Mac. */
    export function accentColor(): string | null;
    /**
     * Opening Spaces when the person logs in, so its updaters run: `true` or `false` registers it with the system
     * (System Settings › General › Login Items lists it), `undefined` only answers. Answers "enabled", "disabled",
     * "approval" (the person must allow it there) or "unavailable" (not an installed app).
     */
    export function openAtLogin(on?: boolean): string;
    /**
     * Shortcuts that work while another app is in front: `[{ id, key }]` with `key` as "alt-space", "cmd-shift-k".
     * Each press posts `hotkey` on the bus with its `id`. Called again, it replaces them; `[]` takes them away.
     * Answers the ids that could be registered (a key another app holds cannot). Mac only.
     */
    export function hotkeys(keys: { id: string; key: string }[]): string[];
"#;

/// What a menu item, a Dock menu item or a key of the app's own sends when it names a `message` instead of an action:
/// `menu` on the bus with `{ id }`, which any view can hear (`on(cx, "menu", …)`). It is an action type of its own,
/// heard by one listener of the whole app, so the fixed items' actions are routed as before.
#[derive(Clone, Debug, PartialEq)]
pub struct MenuMessage(pub String);

impl Action for MenuMessage {
    fn boxed_clone(&self) -> Box<dyn Action> {
        Box::new(self.clone())
    }
    fn partial_eq(&self, action: &dyn Action) -> bool {
        action.as_any().downcast_ref::<Self>().is_some_and(|other| other == self)
    }
    fn name(&self) -> &'static str {
        Self::name_for_type()
    }
    fn name_for_type() -> &'static str {
        "spaces::MenuMessage"
    }
    fn build(value: Value) -> anyhow::Result<Box<dyn Action>> {
        Ok(Box::new(Self(value["id"].as_str().unwrap_or_default().to_owned())))
    }
}

/// Posts each `MenuMessage` on the bus. Once, at start.
pub fn listen(cx: &mut App) {
    cx.on_action(|message: &MenuMessage, _| crate::bus::post("menu".into(), json!({ "id": message.0 })));
}

/// The keys of added items already bound, so a menu set again does not bind them twice.
static BOUND: Mutex<Vec<(String, String)>> = Mutex::new(Vec::new());

/// The menus the app added, kept to be laid after the kernel's own each time either changes.
static ADDED: Mutex<Option<Value>> = Mutex::new(None);

/// A menu item as a script describes it, or `None` for one that is not whole.
fn item(spec: &Value, bindings: &mut Vec<KeyBinding>, cx: &App) -> Option<MenuItem> {
    if spec.as_str() == Some("-") {
        return Some(MenuItem::separator());
    }
    let title = spec["title"].as_str()?.chars().take(80).collect::<String>();
    if let Some(items) = spec["items"].as_array() {
        let items = items.iter().filter_map(|one| item(one, bindings, cx)).collect();
        return Some(MenuItem::submenu(Menu { name: title.into(), items, disabled: spec["disabled"].as_bool() == Some(true) }));
    }
    // A script action (as the fixed items'), or a message on the bus.
    let action: Box<dyn Action> = match (spec["action"].as_str().filter(|one| !one.is_empty()), spec["message"].as_str().filter(|one| !one.is_empty())) {
        (Some(action), _) => Box::new(gpui_shell::action::ShellAction::new(action.to_owned())),
        (None, Some(message)) => Box::new(MenuMessage(message.to_owned())),
        (None, None) => return None,
    };
    if let Some(key) = spec["key"].as_str() {
        let named = format!("{}{}", spec["action"].as_str().unwrap_or_default(), spec["message"].as_str().map(|one| format!("message:{one}")).unwrap_or_default());
        let mut bound = BOUND.lock().unwrap();
        if !bound.iter().any(|(one, what)| one == key && *what == named)
            && let Ok(binding) = KeyBinding::load(key, action.boxed_clone(), None, false, None, cx)
        {
            bound.push((key.to_owned(), named));
            bindings.push(binding);
        }
    }
    Some(MenuItem::Action {
        name: title.into(),
        action,
        os_action: None,
        checked: spec["checked"].as_bool() == Some(true),
        disabled: spec["disabled"].as_bool() == Some(true),
    })
}

/// The menus the app added, as GPUI's, with the keys they bind.
pub fn added(cx: &App) -> (Vec<Menu>, Vec<KeyBinding>) {
    let mut bindings = Vec::new();
    let menus = ADDED
        .lock()
        .unwrap()
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|menu| {
            let name = menu["title"].as_str()?.chars().take(40).collect::<String>();
            let items = menu["items"].as_array()?.iter().filter_map(|one| item(one, &mut bindings, cx)).collect();
            Some(Menu { name: name.into(), items, disabled: false })
        })
        .collect();
    (menus, bindings)
}

/// The windows `openWindow` opened, by id, with their entry and props.
#[derive(Default)]
struct Opened(Vec<(u64, String, AnyWindowHandle, Value)>);
impl Global for Opened {}

// The permanent registration needs the returned handle, but init runs before open_window returns.
#[derive(Default)]
pub struct Mounting(pub Option<(AnyWindowHandle, Value)>);
impl Global for Mounting {}

/// What opens a window of the published app: the kernel's, which has the runtime's components and the published copy.
pub type Opener = Box<dyn Fn(&Value, &mut App) -> anyhow::Result<AnyWindowHandle>>;
struct OpenWith(Opener);
impl Global for OpenWith {}

/// Gives `openWindow` the kernel's way to open a window.
pub fn set_opener(opener: Opener, cx: &mut App) {
    cx.set_global(OpenWith(opener));
}

static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Opens the window after the script's turn: mounting a copy of the app runs scripts, which may not start inside
/// another's call.
fn open_window(options: Value, cx: &mut App) -> Result<async_channel::Receiver<Result<u64, String>>, String> {
    let entry = options["entry"].as_str().ok_or("openWindow needs the `entry` of a view")?.to_owned();
    if !entry_is_plain(&entry) {
        return Err(format!("{entry:?} is not a file of the app: a path from its root, ending in .js"));
    }
    if !cx.has_global::<OpenWith>() {
        return Err("no window can be opened here".into());
    }
    let (send, answer) = async_channel::bounded(1);
    cx.defer(move |cx| {
        let opened = cx.try_global::<OpenWith>().map(|open| &open.0 as *const Opener).ok_or_else(|| "no window can be opened here".to_owned()).and_then(|opener| {
            // SAFETY: the global lives as long as the app and is not replaced while it runs.
            unsafe { (*opener)(&options, cx) }.map_err(|error| format!("{error:#}"))
        });
        let opened = opened.map(|handle| {
            let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            cx.default_global::<Opened>().0.push((id, entry, handle, options["props"].clone()));
            id
        });
        drop(send.try_send(opened));
    });
    Ok(answer)
}

/// Whether `entry` names a script inside the app: relative, no `..`, ending in `.js`.
pub fn entry_is_plain(entry: &str) -> bool {
    !entry.is_empty()
        && entry.ends_with(".js")
        && !entry.starts_with('/')
        && !entry.contains('\\')
        && entry.split('/').all(|part| !part.is_empty() && part != ".." && part != "." && !part.starts_with('.'))
}

/// Forgets a window the person closed.
pub fn closed(handle: AnyWindowHandle, cx: &mut App) {
    cx.default_global::<Opened>().0.retain(|(_, _, one, _)| *one != handle);
}

fn find(id: u64, cx: &mut App) -> Option<AnyWindowHandle> {
    forget_closed(cx);
    cx.default_global::<Opened>().0.iter().find(|(one, _, _, _)| *one == id).map(|(_, _, handle, _)| *handle)
}

/// Forgets the windows the person closed.
fn forget_closed(cx: &mut App) {
    let open = cx.windows();
    cx.default_global::<Opened>().0.retain(|(_, _, handle, _)| open.contains(handle));
}

/// Takes the main window off the screen without closing it (`kernel::run`, its red button).
#[cfg(target_os = "macos")]
pub fn put_away(window: &Window) {
    mac::put_away(window);
}

pub fn export() {
    gpui_shell::export_module(module()).expect("`native` is not a reserved module name");
}

pub fn module() -> HostModule {
    HostModule::new("native")
        .declarations(DECLARATIONS)
        .function("menus", |arguments| {
            let spec = to_json(arguments.value(0)?);
            if !spec.is_array() {
                return Err(HostError::new("native.menus takes a list of menus"));
            }
            *ADDED.lock().unwrap() = Some(spec);
            gpui_shell::with_current_app(|cx| cx.defer(crate::kernel::set_menus)).ok_or_else(|| HostError::new("native.menus must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .function("dockBadge", |arguments| {
            let text = arguments.get(0).map(to_json).and_then(|text| text.as_str().map(|text| text.chars().take(8).collect::<String>()));
            mac::badge(text.as_deref());
            Ok(HostValue::Null)
        })
        .function("dockMenu", |arguments| {
            let spec = to_json(arguments.value(0)?);
            gpui_shell::with_current_app(move |cx| {
                let mut bindings = Vec::new();
                let items = spec.as_array().into_iter().flatten().filter_map(|one| item(one, &mut bindings, cx)).collect();
                cx.set_dock_menu(items);
            })
            .ok_or_else(|| HostError::new("native.dockMenu must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .function("recentDocument", |arguments| {
            let path = std::path::PathBuf::from(arguments.string(0)?);
            if !path.is_absolute() || !path.exists() {
                return Err(HostError::new("native.recentDocument takes the full path of a file that is there"));
            }
            gpui_shell::with_current_app(|cx| cx.add_recent_document(&path)).ok_or_else(|| HostError::new("native.recentDocument must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .async_function("openWindow", |arguments| {
            let options = to_json(arguments.value(0)?);
            let answer = gpui_shell::with_current_app(|cx| open_window(options, cx))
                .ok_or_else(|| HostError::new("native.openWindow must be called from a script"))?
                .map_err(HostError::new)?;
            Ok(async move {
                let opened = answer.recv().await.map_err(|_| HostError::new("the window did not open"))?;
                opened.map(|id| HostValue::Number(id as f64)).map_err(HostError::new)
            })
        })
        .function("closeWindow", |arguments| {
            let id = arguments.integer(0)? as u64;
            gpui_shell::with_current_app(|cx| {
                if let Some(handle) = find(id, cx) {
                    closed(handle, cx);
                    cx.defer(move |cx| drop(handle.update(cx, |_, window, _| window.remove_window())));
                }
            });
            Ok(HostValue::Null)
        })
        .function("placeWindow", |arguments| {
            let id = arguments.integer(0)? as u64;
            let place = to_json(arguments.value(1)?);
            let number = move |key: &str| place[key].as_f64().map(|value| value as f32);
            gpui_shell::with_current_app(|cx| {
                let handle = if id == 0 { cx.active_window() } else { find(id, cx) };
                let Some(handle) = handle else { return };
                cx.defer(move |cx| {
                    drop(handle.update(cx, |_, window, _| {
                        let now = window.bounds();
                        let width = number("width").map_or(now.size.width, px);
                        let height = number("height").map_or(now.size.height, px);
                        if width != now.size.width || height != now.size.height {
                            window.resize(size(width, height));
                        }
                        if let (Some(x), Some(y)) = (number("x"), number("y")) {
                            mac::move_to(window, x, y);
                        }
                    }))
                });
            });
            Ok(HostValue::Null)
        })
        .function("windows", |_| {
            let list = gpui_shell::with_current_app(|cx| {
                forget_closed(cx);
                cx.default_global::<Opened>().0.iter().map(|(id, entry, _, _)| json!({ "id": id, "entry": entry })).collect::<Vec<_>>()
            })
            .unwrap_or_default();
            Ok(crate::module::from_json(Value::Array(list)))
        })
        .function("windowProps", |_| {
            let props = gpui_shell::with_current(|window, cx| {
                let handle = window.window_handle();
                cx.default_global::<Opened>().0.iter().find(|(_, _, one, _)| *one == handle).map(|(_, _, _, props)| props.clone())
                    .or_else(|| cx.try_global::<Mounting>()?.0.as_ref().filter(|(one, _)| *one == handle).map(|(_, props)| props.clone()))
            })
            .flatten();
            Ok(props.map_or(HostValue::Null, crate::module::from_json))
        })
        .function("trayItem", |arguments| {
            let item = to_json(arguments.value(0)?);
            #[cfg(target_os = "macos")]
            crate::tray::set_item(&item).map_err(HostError::new)?;
            #[cfg(not(target_os = "macos"))]
            let _ = item;
            Ok(HostValue::Null)
        })
        .function("trayMenu", |arguments| {
            let items = to_json(arguments.value(0)?);
            #[cfg(target_os = "macos")]
            crate::tray::set_menu(&items);
            #[cfg(not(target_os = "macos"))]
            let _ = items;
            Ok(HostValue::Null)
        })
        .function("writeClipboard", |arguments| {
            let given = to_json(arguments.value(0)?);
            let item = clipboard_item(&given).map_err(HostError::new)?;
            gpui_shell::with_current_app(|cx| cx.write_to_clipboard(item)).ok_or_else(|| HostError::new("native.writeClipboard must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .function("readClipboard", |_| {
            let read = gpui_shell::with_current_app(|cx| cx.read_from_clipboard()).flatten();
            Ok(read.map_or(HostValue::Null, |item| crate::module::from_json(describe_clipboard(&item))))
        })
        .function("sound", |arguments| {
            let name = arguments.get(0).map(to_json).and_then(|name| name.as_str().map(str::to_owned));
            Ok(HostValue::Bool(mac::sound(name.as_deref())))
        })
        .function("accentColor", |_| Ok(mac::accent().map_or(HostValue::Null, HostValue::Str)))
        .function("openAtLogin", |arguments| {
            let on = arguments.get(0).map(to_json).and_then(|on| on.as_bool());
            Ok(HostValue::Str(mac::login(on).into()))
        })
        .function("hotkeys", |arguments| {
            let keys = to_json(arguments.value(0)?);
            let keys: Vec<(String, String)> = keys
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|one| Some((one["id"].as_str()?.to_owned(), one["key"].as_str()?.to_owned())))
                .collect();
            let registered = mac::hotkeys(&keys);
            Ok(HostValue::Array(registered.into_iter().map(HostValue::Str).collect()))
        })
}

/// The clipboard item a script describes: text, a picture in base64, or files.
fn clipboard_item(given: &Value) -> Result<ClipboardItem, String> {
    use base64::Engine as _;
    if let Some(text) = given["text"].as_str() {
        return Ok(ClipboardItem::new_string(text.to_owned()));
    }
    if let Some(image) = given.get("image").filter(|image| image.is_object()) {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(image["data"].as_str().unwrap_or_default())
            .map_err(|_| "native.writeClipboard: the picture's data is not base64")?;
        let format = match image["format"].as_str().unwrap_or("png") {
            "png" => ImageFormat::Png,
            "jpeg" | "jpg" => ImageFormat::Jpeg,
            other => return Err(format!("native.writeClipboard takes a png or jpeg picture, not {other:?}")),
        };
        return Ok(ClipboardItem { entries: vec![ClipboardEntry::Image(Image::from_bytes(format, bytes))] });
    }
    if let Some(files) = given["files"].as_array() {
        let paths: Vec<std::path::PathBuf> = files.iter().filter_map(Value::as_str).map(std::path::PathBuf::from).collect();
        if paths.is_empty() || paths.iter().any(|path| !path.is_absolute() || !path.exists()) {
            return Err("native.writeClipboard takes the full paths of files that are there".into());
        }
        return Ok(mac::files_item(&paths));
    }
    Err("native.writeClipboard takes { text }, { image } or { files }".into())
}

/// What a clipboard item holds, for a script.
fn describe_clipboard(item: &ClipboardItem) -> Value {
    use base64::Engine as _;
    let mut out = serde_json::Map::new();
    for entry in item.entries() {
        match entry {
            ClipboardEntry::String(text) => {
                out.entry("text").or_insert_with(|| Value::String(text.text().to_owned()));
            }
            ClipboardEntry::Image(image) => {
                out.entry("image").or_insert_with(|| {
                    json!({ "data": base64::engine::general_purpose::STANDARD.encode(&image.bytes), "format": image.format.extension() })
                });
            }
            ClipboardEntry::ExternalPaths(paths) => {
                out.entry("files").or_insert_with(|| json!(paths.paths().iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>()));
            }
        }
    }
    if out.is_empty() { Value::Null } else { Value::Object(out) }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::{CStr, CString, c_void};

    use gpui_kit::*;
    use objc::{class, msg_send, runtime::Object, sel, sel_impl};

    unsafe fn nsstring(text: &str) -> *mut Object {
        let text = CString::new(text.replace('\0', "")).unwrap_or_default();
        unsafe { msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()] }
    }

    pub fn badge(text: Option<&str>) {
        // SAFETY: AppKit on the main thread, where host functions run.
        unsafe {
            let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
            let tile: *mut Object = msg_send![app, dockTile];
            let label: *mut Object = match text.filter(|text| !text.is_empty()) {
                Some(text) => nsstring(text),
                None => std::ptr::null_mut(),
            };
            let _: () = msg_send![tile, setBadgeLabel: label];
        }
    }

    /// Moves a window's top left corner to `x`, `y` in screen points from the top left of the main display.
    pub fn move_to(window: &Window, x: f32, y: f32) {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
        let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
        let view = handle.ns_view.as_ptr() as *mut c_void as *mut Object;
        // SAFETY: the window's own view and window, on the main thread.
        unsafe {
            let native: *mut Object = msg_send![view, window];
            if native.is_null() {
                return;
            }
            let screens: *mut Object = msg_send![class!(NSScreen), screens];
            let first: *mut Object = msg_send![screens, firstObject];
            if first.is_null() {
                return;
            }
            #[repr(C)]
            #[derive(Clone, Copy)]
            struct Rect(f64, f64, f64, f64);
            unsafe impl objc::Encode for Rect {
                fn encode() -> objc::Encoding {
                    // SAFETY: the encoding of `NSRect` on 64-bit macOS.
                    unsafe { objc::Encoding::from_str("{CGRect={CGPoint=dd}{CGSize=dd}}") }
                }
            }
            #[repr(C)]
            #[derive(Clone, Copy)]
            struct Point(f64, f64);
            unsafe impl objc::Encode for Point {
                fn encode() -> objc::Encoding {
                    // SAFETY: the encoding of `NSPoint` on 64-bit macOS.
                    unsafe { objc::Encoding::from_str("{CGPoint=dd}") }
                }
            }
            let primary: Rect = msg_send![first, frame];
            // AppKit counts up from the bottom of the main display.
            let _: () = msg_send![native, setFrameTopLeftPoint: Point(f64::from(x), primary.3 - f64::from(y))];
        }
    }

    /// Takes a window off the screen without closing it, as the red button does in most Mac apps: it comes back
    /// with `activate_window`.
    pub fn put_away(window: &Window) {
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        let Ok(handle) = HasWindowHandle::window_handle(window) else { return };
        let RawWindowHandle::AppKit(handle) = handle.as_raw() else { return };
        let view = handle.ns_view.as_ptr() as *mut c_void as *mut Object;
        // SAFETY: the window's own view and window, on the main thread.
        unsafe {
            let native: *mut Object = msg_send![view, window];
            if !native.is_null() {
                let _: () = msg_send![native, orderOut: std::ptr::null_mut::<Object>()];
            }
        }
    }

    pub fn files_item(paths: &[std::path::PathBuf]) -> ClipboardItem {
        // GPUI's pasteboard does not write files: they go on the general pasteboard as file URLs, which Finder pastes.
        // SAFETY: plain AppKit on the main thread.
        unsafe {
            let board: *mut Object = msg_send![class!(NSPasteboard), generalPasteboard];
            let _: isize = msg_send![board, clearContents];
            let urls: *mut Object = msg_send![class!(NSMutableArray), array];
            for path in paths {
                let url: *mut Object = msg_send![class!(NSURL), fileURLWithPath: nsstring(&path.to_string_lossy())];
                let _: () = msg_send![urls, addObject: url];
            }
            let _: bool = msg_send![board, writeObjects: urls];
        }
        // Written already: an empty item would clear it again, so the caller writes nothing more.
        ClipboardItem { entries: vec![ClipboardEntry::ExternalPaths(ExternalPaths(paths.iter().cloned().collect()))] }
    }

    pub fn sound(name: Option<&str>) -> bool {
        // SAFETY: AppKit on the main thread.
        unsafe {
            match name {
                None => {
                    unsafe extern "C" {
                        fn NSBeep();
                    }
                    NSBeep();
                    true
                }
                Some(name) => {
                    // Only a name: a sound of the system, never a path.
                    if name.is_empty() || name.contains(['/', '\\']) {
                        return false;
                    }
                    let sound: *mut Object = msg_send![class!(NSSound), soundNamed: nsstring(name)];
                    if sound.is_null() {
                        return false;
                    }
                    let played: bool = msg_send![sound, play];
                    played
                }
            }
        }
    }

    pub fn accent() -> Option<String> {
        // SAFETY: AppKit colours, read on the main thread.
        unsafe {
            let color: *mut Object = msg_send![class!(NSColor), controlAccentColor];
            let space: *mut Object = msg_send![class!(NSColorSpace), sRGBColorSpace];
            let color: *mut Object = msg_send![color, colorUsingColorSpace: space];
            if color.is_null() {
                return None;
            }
            let (r, g, b): (f64, f64, f64) = (msg_send![color, redComponent], msg_send![color, greenComponent], msg_send![color, blueComponent]);
            let byte = |c: f64| (c.clamp(0., 1.) * 255.).round() as u8;
            Some(format!("#{:02x}{:02x}{:02x}", byte(r), byte(g), byte(b)))
        }
    }

    #[link(name = "ServiceManagement", kind = "framework")]
    unsafe extern "C" {}

    pub fn login(on: Option<bool>) -> &'static str {
        // `SMAppService.mainApp` needs macOS 13 and an app bundle.
        // SAFETY: plain messages; a missing class is checked.
        unsafe {
            let Some(class) = objc::runtime::Class::get("SMAppService") else { return "unavailable" };
            let bundle: *mut Object = msg_send![class!(NSBundle), mainBundle];
            let path: *mut Object = msg_send![bundle, bundlePath];
            let utf8: *const std::os::raw::c_char = msg_send![path, UTF8String];
            if utf8.is_null() || !CStr::from_ptr(utf8).to_string_lossy().ends_with(".app") {
                return "unavailable";
            }
            let service: *mut Object = msg_send![class, mainAppService];
            if let Some(on) = on {
                let mut error: *mut Object = std::ptr::null_mut();
                let _: bool = if on { msg_send![service, registerAndReturnError: &mut error] } else { msg_send![service, unregisterAndReturnError: &mut error] };
            }
            // `SMAppServiceStatus`: not registered, enabled, requires approval, not found.
            let status: isize = msg_send![service, status];
            match status {
                1 => "enabled",
                2 => "approval",
                3 => "unavailable",
                _ => "disabled",
            }
        }
    }

    // Carbon's hot keys: the one system way for an app to hear a shortcut while another is in front, with no
    // accessibility permission.
    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        fn GetApplicationEventTarget() -> *mut c_void;
        fn RegisterEventHotKey(code: u32, modifiers: u32, id: HotKeyId, target: *mut c_void, options: u32, out: *mut *mut c_void) -> i32;
        fn UnregisterEventHotKey(key: *mut c_void) -> i32;
        fn InstallEventHandler(target: *mut c_void, handler: extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> i32, count: u32, types: *const EventType, data: *mut c_void, out: *mut *mut c_void) -> i32;
        fn GetEventParameter(event: *mut c_void, name: u32, kind: u32, actual: *mut u32, size: usize, actual_size: *mut usize, out: *mut c_void) -> i32;
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct HotKeyId {
        signature: u32,
        id: u32,
    }

    #[repr(C)]
    struct EventType {
        class: u32,
        kind: u32,
    }

    const fn four(code: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*code)
    }

    thread_local! {
        static KEYS: std::cell::RefCell<Vec<(String, *mut c_void)>> = const { std::cell::RefCell::new(Vec::new()) };
        static HANDLER: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    }

    extern "C" fn pressed(_: *mut c_void, event: *mut c_void, _: *mut c_void) -> i32 {
        let mut id = HotKeyId { signature: 0, id: 0 };
        // SAFETY: the event Carbon hands its handler, read for its hot key id.
        let status = unsafe {
            GetEventParameter(event, four(b"hkid"), four(b"hkid"), std::ptr::null_mut(), std::mem::size_of::<HotKeyId>(), std::ptr::null_mut(), &mut id as *mut HotKeyId as *mut c_void)
        };
        if status == 0 {
            let name = KEYS.with_borrow(|keys| keys.get(id.id as usize).map(|(name, _)| name.clone()));
            if let Some(name) = name {
                crate::bus::post("hotkey".into(), serde_json::json!({ "id": name }));
            }
        }
        0
    }

    /// The virtual key code of a key name, on a US layout (what Carbon's hot keys take).
    fn code(key: &str) -> Option<u32> {
        const LETTERS: &str = "asdfhgzxcv_bqweryt123465=97-80]ou[ip_lj'k;\\,/nm.";
        if key.len() == 1 {
            let at = LETTERS.find(key)?;
            return (LETTERS.as_bytes()[at] != b'_').then_some(at as u32);
        }
        Some(match key {
            "space" => 49,
            "enter" | "return" => 36,
            "tab" => 48,
            "escape" => 53,
            "left" => 123,
            "right" => 124,
            "down" => 125,
            "up" => 126,
            "f1" => 122,
            "f2" => 120,
            "f3" => 99,
            "f4" => 118,
            "f5" => 96,
            "f6" => 97,
            "f7" => 98,
            "f8" => 100,
            "f9" => 101,
            "f10" => 109,
            "f11" => 103,
            "f12" => 111,
            _ => return None,
        })
    }

    /// Carbon's modifier mask and key code of a keystroke such as "cmd-shift-k".
    pub fn parse(keys: &str) -> Option<(u32, u32)> {
        let mut parts: Vec<&str> = keys.split('-').collect();
        let key = parts.pop()?;
        let mut mask = 0;
        for part in parts {
            mask |= match part {
                "cmd" | "secondary" => 1 << 8,
                "shift" => 1 << 9,
                "alt" | "option" => 1 << 11,
                "ctrl" | "control" => 1 << 12,
                _ => return None,
            };
        }
        Some((mask, code(&key.to_ascii_lowercase())?))
    }

    pub fn hotkeys(wanted: &[(String, String)]) -> Vec<String> {
        // SAFETY: Carbon's event target of the application, on the main thread.
        unsafe {
            if !HANDLER.get() {
                let kind = EventType { class: four(b"keyb"), kind: 5 };
                let mut out = std::ptr::null_mut();
                InstallEventHandler(GetApplicationEventTarget(), pressed, 1, &kind, std::ptr::null_mut(), &mut out);
                HANDLER.set(true);
            }
            KEYS.with_borrow_mut(|keys| {
                for (_, key) in keys.drain(..) {
                    if !key.is_null() {
                        UnregisterEventHotKey(key);
                    }
                }
                let mut registered = Vec::new();
                for (index, (name, keystroke)) in wanted.iter().take(32).enumerate() {
                    let mut key = std::ptr::null_mut();
                    if let Some((mask, code)) = parse(keystroke) {
                        let id = HotKeyId { signature: four(b"SPCS"), id: index as u32 };
                        if RegisterEventHotKey(code, mask, id, GetApplicationEventTarget(), 0, &mut key) == 0 {
                            registered.push(name.clone());
                        } else {
                            key = std::ptr::null_mut();
                        }
                    }
                    keys.push((name.clone(), key));
                }
                registered
            })
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    use gpui_kit::*;
    pub fn badge(_: Option<&str>) {}
    pub fn move_to(_: &Window, _: f32, _: f32) {}
    pub fn files_item(paths: &[std::path::PathBuf]) -> ClipboardItem {
        ClipboardItem::new_string(paths.iter().map(|path| path.to_string_lossy()).collect::<Vec<_>>().join("\n"))
    }
    pub fn sound(_: Option<&str>) -> bool {
        false
    }
    pub fn accent() -> Option<String> {
        None
    }
    pub fn login(_: Option<bool>) -> &'static str {
        "unavailable"
    }
    pub fn hotkeys(_: &[(String, String)]) -> Vec<String> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    // Not `super::*`: GPUI's own `test` attribute would come with it.
    use super::{clipboard_item, describe_clipboard, entry_is_plain};
    use gpui_kit::{ClipboardEntry, ClipboardItem, ClipboardString};
    use serde_json::json;

    #[test]
    fn a_window_opens_only_a_script_inside_the_app() {
        assert!(entry_is_plain("spaces/timer/main.js"));
        assert!(entry_is_plain("tray.js"));
        for wrong in ["/etc/passwd.js", "../x.js", "spaces/../../x.js", "spaces/timer/main.ts", "", ".hidden/x.js", "a\\b.js", "spaces//x.js"] {
            assert!(!entry_is_plain(wrong), "{wrong}");
        }
    }

    #[test]
    fn the_clipboard_takes_text_pictures_and_files_and_refuses_the_rest() {
        assert!(clipboard_item(&json!({ "text": "milk" })).is_ok());
        assert!(clipboard_item(&json!({ "image": { "data": "iVBORw0KGgo=", "format": "png" } })).is_ok());
        assert!(clipboard_item(&json!({ "image": { "data": "!!", "format": "png" } })).is_err());
        assert!(clipboard_item(&json!({ "image": { "data": "AA==", "format": "bmp" } })).is_err());
        assert!(clipboard_item(&json!({ "files": ["relative.txt"] })).is_err());
        assert!(clipboard_item(&json!({ "files": ["/surely/not/there.txt"] })).is_err());
        assert!(clipboard_item(&json!({})).is_err());
        let item = ClipboardItem { entries: vec![ClipboardEntry::String(ClipboardString::new("hi".into()))] };
        assert_eq!(describe_clipboard(&item), json!({ "text": "hi" }));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_hot_key_is_read_as_carbon_takes_it() {
        assert_eq!(super::mac::parse("alt-space"), Some((1 << 11, 49)));
        assert_eq!(super::mac::parse("cmd-shift-k"), Some(((1 << 8) | (1 << 9), 40)));
        assert_eq!(super::mac::parse("cmd-a"), Some((1 << 8, 0)));
        assert_eq!(super::mac::parse("hyper-k"), None);
        assert_eq!(super::mac::parse("cmd-§"), None);
    }
}
