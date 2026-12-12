//! WebView2 in GPUI Fast's window composition on Windows.
//!
//! A child window always covers what the window draws, so a page shown as one hid the overlays drawn above it
//! (popovers, dialogs, menus). Here the page is drawn into the composition surface's DirectComposition visual through a
//! WebView2 composition controller (`with_composition_visual_target` in the vendored wry): the engine stacks that
//! visual between the window's base content and its overlays, as AppKit stacks the WKWebView on macOS.
//!
//! A page drawn into a visual gets no input from Windows. The engine tells which surface is under the pointer, so
//! the surface's input consumer (`on_input`) is handed only the mouse events that land on the page and not on an
//! overlay over it; they reach WebView2 through `SendMouseInput`, in device pixels from the page's top left corner.
//! A press gives the page the keyboard (`MoveFocus`): WebView2's own input window then takes keys and IME itself.
//! The cursor the page asks for is set on each move over it, after GPUI's own.

use std::{cell::Cell, rc::Rc};

use anyhow::{Context as _, Result};
use gpui::{
    AnyWindowHandle, AsyncApp, Bounds, DispatchEventResult, MouseButton, Pixels, PlatformInput, Point,
    ScrollDelta, Window, WindowCompositionSurface,
};
use webview2_com::{
    CursorChangedEventHandler,
    Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_MOUSE_EVENT_KIND, COREWEBVIEW2_MOUSE_EVENT_KIND_HORIZONTAL_WHEEL,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE, COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOUBLE_CLICK,
        COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOWN, COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_UP,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOWN, COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_UP,
        COREWEBVIEW2_MOUSE_EVENT_KIND_MOVE, COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOUBLE_CLICK,
        COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOWN, COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_UP,
        COREWEBVIEW2_MOUSE_EVENT_KIND_WHEEL, COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOWN,
        COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_UP, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_CONTROL, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_LEFT_BUTTON,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_MIDDLE_BUTTON, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE,
        COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_RIGHT_BUTTON, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_SHIFT,
        COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC, ICoreWebView2CompositionController,
    },
};
use wry::WebViewExtWindows as _;

// WebView2's interfaces are on the `windows` crate wry uses (`wry_windows`), GPUI's visuals on GPUI's. A COM object
// passes between the two as its raw pointer, with its own reference count.
use wry_windows::{
    Win32::{
        Foundation::POINT,
        UI::WindowsAndMessaging::{LoadCursorW, SetCursor, HCURSOR},
    },
    core::{IUnknown as WryUnknown, Interface as _, PCWSTR},
};

/// A wheel notch, as Windows counts it.
const WHEEL_DELTA: f32 = 120.;

/// Where a page is drawn in the window's composition, and what it needs to take the pointer.
pub(super) struct NativeWebViewSurface {
    pub(super) surface: WindowCompositionSurface,
    /// The page's top left corner in window points, which pointer positions are taken from.
    origin: Rc<Cell<Point<Pixels>>>,
    scale_factor: Rc<Cell<f32>>,
    window: AnyWindowHandle,
    cx: AsyncApp,
}

impl NativeWebViewSurface {
    /// Makes the surface, and returns with it the visual a page is to be built into (`with_composition_visual_target`).
    pub(super) fn new(window: &Window, cx: &gpui::App) -> Result<(Self, WryUnknown)> {
        let composition = window.enable_window_composition()?;
        let surface = composition.create_native_surface()?;
        window.page_input_hitbox(surface.id(), None);
        let visual = (|| {
            let handle = surface.platform_surface()?.platform_handle()?;
            let visual = handle
                .downcast::<windows::core::IUnknown>()
                .map_err(|_| anyhow::anyhow!("native surface is not a DirectComposition visual"))?;
            // SAFETY: the raw pointer is a live IUnknown; `from_raw_borrowed` takes no reference and `clone` adds one.
            let raw = windows::core::Interface::as_raw(&*visual);
            unsafe { WryUnknown::from_raw_borrowed(&raw) }
                .cloned()
                .context("native surface has no visual")
        })();
        match visual {
            Ok(visual) => Ok((
                Self {
                    surface,
                    origin: Rc::new(Cell::new(Point::default())),
                    scale_factor: Rc::new(Cell::new(window.scale_factor())),
                    window: window.window_handle(),
                    cx: cx.to_async(),
                },
                visual,
            )),
            Err(error) => {
                composition.remove_surface(surface.id())?;
                Err(error)
            }
        }
    }

    /// Hands the page the pointer while it is over it, and the keyboard when it is pressed.
    pub(super) fn take_input(&self, webview: &wry::WebView, window: &Window) -> Result<()> {
        let controller = webview.controller();
        let composition: ICoreWebView2CompositionController = controller.cast()?;
        // The cursor the page asks for, by the system's id when it has one (crisp at any scale).
        let cursor = Rc::new(Cell::new(None::<HCURSOR>));
        let mut token = 0i64;
        unsafe {
            let cursor = cursor.clone();
            composition.add_CursorChanged(
                &CursorChangedEventHandler::create(Box::new(move |sender, _| {
                    if let Some(sender) = sender {
                        let wanted = page_cursor(&sender);
                        cursor.set(wanted);
                        if let Some(wanted) = wanted {
                            let _ = SetCursor(Some(wanted));
                        }
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        }
        let origin = self.origin.clone();
        let scale = self.scale_factor.clone();
        window.enable_window_composition()?.on_input(self.surface.id(), move |event| {
            let at = |position: Point<Pixels>| {
                let local = position - origin.get();
                let scale = scale.get();
                POINT { x: (f32::from(local.x) * scale).round() as i32, y: (f32::from(local.y) * scale).round() as i32 }
            };
            let send = |kind: COREWEBVIEW2_MOUSE_EVENT_KIND, keys, data: i32, point: POINT| unsafe {
                let _ = composition.SendMouseInput(kind, keys, data as u32, point);
            };
            match event {
                PlatformInput::MouseMove(event) => {
                    send(COREWEBVIEW2_MOUSE_EVENT_KIND_MOVE, keys(event.modifiers, event.pressed_button), 0, at(event.position));
                    if let Some(wanted) = cursor.get() {
                        unsafe { SetCursor(Some(wanted)) };
                    }
                }
                PlatformInput::MouseExited(_) => {
                    send(COREWEBVIEW2_MOUSE_EVENT_KIND_LEAVE, COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE, 0, POINT::default());
                }
                PlatformInput::MouseDown(event) => {
                    let (kind, data) = button_kind(event.button, true, event.click_count);
                    unsafe {
                        let _ = controller.MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                    }
                    send(kind, keys(event.modifiers, Some(event.button)), data, at(event.position));
                }
                PlatformInput::MouseUp(event) => {
                    let (kind, data) = button_kind(event.button, false, 1);
                    send(kind, keys(event.modifiers, None), data, at(event.position));
                }
                PlatformInput::Scroll(event) => {
                    // Windows' notches, as the platform turned them into lines; pixels from a touchpad at 40 a notch.
                    let (x, y) = match event.delta {
                        ScrollDelta::Lines(lines) => (lines.x * WHEEL_DELTA / 3., lines.y * WHEEL_DELTA / 3.),
                        ScrollDelta::Pixels(pixels) => {
                            (f32::from(pixels.x) * WHEEL_DELTA / 40., f32::from(pixels.y) * WHEEL_DELTA / 40.)
                        }
                    };
                    let point = at(event.position);
                    let flags = keys(event.modifiers, None);
                    if y.abs() >= 1. {
                        send(COREWEBVIEW2_MOUSE_EVENT_KIND_WHEEL, flags, y.round() as i32, point);
                    }
                    if x.abs() >= 1. {
                        send(COREWEBVIEW2_MOUSE_EVENT_KIND_HORIZONTAL_WHEEL, flags, -x.round() as i32, point);
                    }
                }
                _ => return DispatchEventResult { propagate: true, default_prevented: false },
            }
            DispatchEventResult { propagate: false, default_prevented: false }
        })?;
        Ok(())
    }

    pub(super) fn set_scale_factor(&self, scale_factor: f32) {
        self.scale_factor.set(scale_factor);
    }

    /// Places the page: its visual where it can be seen, the page itself at `document`, of which `visible` is shown.
    pub(super) fn set_geometry(
        &self,
        webview: &wry::WebView,
        document: Bounds<Pixels>,
        visible: Bounds<Pixels>,
    ) -> Result<()> {
        let scale = self.scale_factor.get();
        self.origin.set(document.origin);
        // The visual is clipped to what can be seen; the page inside it starts at the document's corner.
        let platform = self.surface.platform_surface()?;
        platform.set_bounds(visible.to_device_pixels(scale))?;
        let controller = webview.controller();
        let offset = (document.origin - visible.origin) * scale;
        let size = gpui::size(document.size.width * scale, document.size.height * scale);
        unsafe {
            controller.SetBounds(wry_windows::Win32::Foundation::RECT {
                left: f32::from(offset.x).round() as i32,
                top: f32::from(offset.y).round() as i32,
                right: (f32::from(offset.x) + f32::from(size.width)).round() as i32,
                bottom: (f32::from(offset.y) + f32::from(size.height)).round() as i32,
            })?;
        }
        Ok(())
    }

    /// Places the page at `rect` (loading bounds, perhaps far off the window), all of it shown.
    pub(super) fn set_bounds(&self, webview: &wry::WebView, rect: wry::Rect) -> Result<()> {
        let scale = f64::from(self.scale_factor.get());
        let position = rect.position.to_logical::<f64>(scale);
        let size = rect.size.to_logical::<f64>(scale);
        let bounds = Bounds::new(
            gpui::point(gpui::px(position.x as f32), gpui::px(position.y as f32)),
            gpui::size(gpui::px(size.width as f32), gpui::px(size.height as f32)),
        );
        self.set_geometry(webview, bounds, bounds)
    }

    pub(super) fn set_visible(&self, visible: bool) -> Result<()> {
        self.surface.platform_surface()?.set_visible(visible)
    }

    pub(super) fn release(self, webview: Rc<wry::WebView>) {
        // As on macOS: the surface goes once the app is free, keeping the page alive until then.
        self.cx
            .clone()
            .spawn(async move |cx| {
                let result = self.window.update(cx, |_, window, _| {
                    window.enable_window_composition()?.remove_surface(self.surface.id())
                });
                drop(webview);
                if let Ok(Err(error)) = result {
                    log::warn!("cannot release WebView composition surface: {error:#}");
                }
            })
            .detach();
    }
}

fn button_kind(button: MouseButton, down: bool, clicks: usize) -> (COREWEBVIEW2_MOUSE_EVENT_KIND, i32) {
    match (button, down) {
        (MouseButton::Left, true) if clicks == 2 => (COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOUBLE_CLICK, 0),
        (MouseButton::Left, true) => (COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_DOWN, 0),
        (MouseButton::Left, false) => (COREWEBVIEW2_MOUSE_EVENT_KIND_LEFT_BUTTON_UP, 0),
        (MouseButton::Right, true) if clicks == 2 => (COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOUBLE_CLICK, 0),
        (MouseButton::Right, true) => (COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_DOWN, 0),
        (MouseButton::Right, false) => (COREWEBVIEW2_MOUSE_EVENT_KIND_RIGHT_BUTTON_UP, 0),
        (MouseButton::Middle, true) => (COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_DOWN, 0),
        (MouseButton::Middle, false) => (COREWEBVIEW2_MOUSE_EVENT_KIND_MIDDLE_BUTTON_UP, 0),
        (MouseButton::Navigate(direction), down) => {
            let which = if matches!(direction, gpui::NavigationDirection::Back) { 1 } else { 2 };
            (
                if down { COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_DOWN } else { COREWEBVIEW2_MOUSE_EVENT_KIND_X_BUTTON_UP },
                which,
            )
        }
    }
}

fn keys(modifiers: gpui::Modifiers, button: Option<MouseButton>) -> COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS {
    let mut keys = COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_NONE.0;
    if modifiers.control {
        keys |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_CONTROL.0;
    }
    if modifiers.shift {
        keys |= COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_SHIFT.0;
    }
    keys |= match button {
        Some(MouseButton::Left) => COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_LEFT_BUTTON.0,
        Some(MouseButton::Right) => COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_RIGHT_BUTTON.0,
        Some(MouseButton::Middle) => COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS_MIDDLE_BUTTON.0,
        _ => 0,
    };
    COREWEBVIEW2_MOUSE_EVENT_VIRTUAL_KEYS(keys)
}

/// The cursor a page asks for: the system's own by its id, else the one WebView2 made (a CSS cursor).
fn page_cursor(controller: &ICoreWebView2CompositionController) -> Option<HCURSOR> {
    let mut id = 0u32;
    if unsafe { controller.SystemCursorId(&mut id) }.is_ok() && id != 0 {
        if let Ok(cursor) = unsafe { LoadCursorW(None, PCWSTR(id as usize as *const u16)) } {
            return Some(cursor);
        }
    }
    let mut cursor = HCURSOR::default();
    unsafe { controller.Cursor(&mut cursor) }.ok().map(|_| cursor)
}
