//! Pictures of the window, so the agent can look at what it made.
//!
//! The brain asks through the `host/look` topic and is answered with `host.looked`. The window draws its frame into
//! an image of its own, with its own renderer: nothing is read off the screen, so the picture shows the window alone
//! whatever is in front of it, and macOS has no Screen Recording permission to ask the person for. A window that is
//! entirely covered does not draw, so before the picture it is made to draw what it would have.
//!
//! A space's web page (`lib/page.js`) is a native view laid over the window, which the renderer does not draw: WebKit
//! makes a picture of each page. Insert it at its native surface, between the same paint layers as on screen.
//!
//! On Windows the frame is drawn the same way (the DirectX renderer's `render_to_image`); its web pages (WebView2)
//! and the backdrop are not laid in yet, so a space's page shows as the empty place it fills (`native` below).

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::sync::Arc;

use gpui_kit::*;
use serde_json::json;

use crate::brain::Brain;
#[cfg(target_os = "macos")]
use native::*;
#[cfg(target_os = "macos")]
pub use native::click_page;
#[cfg(not(target_os = "macos"))]
use none::*;

/// The frames a covered window is made to draw before its picture: a little over a second, which is as long as
/// the slowest thing in the app takes to come in (a chart growing to its values).
pub const DRAWS: usize = 28;
const FRAME: std::time::Duration = std::time::Duration::from_millis(45);

pub fn follow(brain: Arc<Brain>, window: &mut Window, cx: &mut App) {
    window
        .spawn(cx, async move |cx| {
            // What the topic holds now was asked of an earlier window.
            let Some(first) = brain.watch("host/look", 0).await else { return };
            let mut rev = first.rev;
            loop {
                let Some(next) = brain.watch("host/look", rev).await else { return };
                rev = next.rev;
                // A new brain's topic holds what was asked of the one before it, if anything.
                if next.again {
                    continue;
                }
                let request = next.value.clone();
                let Some(path) = request["path"].as_str().map(str::to_owned) else { continue };
                let handle = cx.window_handle();
                // `tray`: the menu bar's panel, while it is open (`tray.rs`).
                #[cfg(target_os = "macos")]
                let handle = if request["tray"].as_bool() == Some(true) { crate::tray::window().unwrap_or(handle) } else { handle };
                // `full`: for the window's own use (a space dissolving as it is deleted), of the window the person is
                // using, at once and at its own size, as a PNG that keeps what is see-through.
                let reply = if request["full"].as_bool() == Some(true) {
                    match window_snapshot(handle, &path, cx).await {
                        Ok(()) => json!({ "n": request["n"], "path": path }),
                        Err(error) => json!({ "n": request["n"], "error": error }),
                    }
                } else {
                    match picture(handle, &path, DRAWS, cx).await {
                        Ok(()) => json!({ "n": request["n"], "path": path }),
                        Err(error) => json!({ "n": request["n"], "error": error }),
                    }
                };
                drop(brain.call("host.looked", reply));
            }
        })
        .detach();
}

/// Makes a window that is not on screen draw `frames` times, a frame apart. Nothing draws such a window by itself,
/// so what the system holds of it may be from before the last change, and what the app shows comes in over several
/// frames (`motion.js`): drawn once, it would be caught at its start, which is empty.
pub async fn draw(handle: AnyWindowHandle, frames: usize, cx: &mut AsyncWindowContext) -> Result<(), String> {
    for _ in 0..frames {
        let view = match handle.update(cx, |_, window, _| {
            window.refresh();
            view(window)
        }) {
            Ok(Some(view)) => view,
            Ok(None) => return Err("the window has no view to draw".to_owned()),
            Err(_) => return Err("the window is closed".to_owned()),
        };
        // Outside `update`, so the draw this starts can take the window.
        display(view);
        cx.background_executor().timer(FRAME).await;
    }
    Ok(())
}

/// A picture of a window, the person's or the stage the agent's `look` draws a space in (`kernel.rs`), as a JPEG at
/// `path`. A window that is not on screen is made to draw `frames` times first.
pub async fn picture(handle: AnyWindowHandle, path: &str, frames: usize, cx: &mut AsyncWindowContext) -> Result<(), String> {
    let view = match handle.update(cx, |_, window, _| view(window)) {
        Ok(Some(view)) => view,
        Ok(None) => return Err("the window has no view to take a picture of".to_owned()),
        Err(_) => return Err("the window is closed".to_owned()),
    };
    if !visible(view)? {
        draw(handle, frames, cx).await?;
    }
    // A change just shown needs a frame or two to have come in.
    cx.background_executor().timer(std::time::Duration::from_millis(250)).await;
    capture(handle, path, None, SIDE, cx).await
}

/// The window's frame as it stands now, drawn once more into a texture of the window's size instead of onto the
/// screen, with its web pages laid in, and written as a JPEG at `path`; only its top `height` points when given (a
/// window that is never shown cannot be resized, so a shorter picture is cut from a whole one), and no longer than
/// `largest` pixels on its longest side.
pub async fn capture(handle: AnyWindowHandle, path: &str, height: Option<f32>, largest: u32, cx: &mut AsyncWindowContext) -> Result<(), String> {
    let mut shot = frame(handle, true, cx).await?;
    // The page can still be mounting when the first frame contains only the background.
    // Repaint, never replay the input (it may already have written data).
    if plain_interior(&shot.0) {
        cx.background_executor().timer(std::time::Duration::from_millis(550)).await;
        shot = frame(handle, true, cx).await?;
    }
    let (mut image, dark, scale) = shot;
    if let Some(height) = height {
        let rows = ((f64::from(height) * scale).ceil() as u32).clamp(1, image.height());
        image = image::imageops::crop_imm(&image, 0, 0, image.width(), rows).to_image();
    }
    let path = path.to_owned();
    cx.background_executor().spawn(async move { save(&image, dark, &path, largest) }).await
}

/// One page of a print: the window's frame from its top down to where the page breaks, laid on a page as tall as the
/// window and written at full resolution. With more of the space left below than a page holds (`room`, in points),
/// the page breaks at the lowest quiet band above its bottom (`quiet_break`), so no line of text, row or chart is cut
/// in two; the rest of the page takes the colour of the sheet. Returns the points the page holds, or `None` when
/// what is left of the space has nothing on it (the padding under its last card) and is no page of its own.
pub async fn capture_page(handle: AnyWindowHandle, path: &str, room: f32, first: bool, cx: &mut AsyncWindowContext) -> Result<Option<f32>, String> {
    let (image, dark, scale) = frame(handle, true, cx).await?;
    let page = image.height();
    let left = (f64::from(room) * scale).ceil() as u32;
    let rows = if left <= page { left.max(1) } else { quiet_break(&image, (f64::from(QUIET) * scale).round().max(2.) as u32) };
    if !first && left <= page && empty(&image, rows) {
        return Ok(None);
    }
    let mut out = image::RgbaImage::from_pixel(image.width(), page, *image.get_pixel(0, rows - 1));
    image::imageops::replace(&mut out, &image::imageops::crop_imm(&image, 0, 0, image.width(), rows).to_image(), 0, 0);
    let path = path.to_owned();
    cx.background_executor().spawn(async move { save(&out, dark, &path, u32::MAX) }).await?;
    Ok(Some((f64::from(rows) / scale) as f32))
}

/// Whether the top `rows` of a picture are all one colour: nothing is drawn there.
fn empty(image: &image::RgbaImage, rows: u32) -> bool {
    let first = *image.get_pixel(0, 0);
    (0..rows.min(image.height())).all(|y| (0..image.width()).all(|x| (0..4).map(|c| u32::from(first[c].abs_diff(image.get_pixel(x, y)[c]))).sum::<u32>() <= 24))
}

/// How tall a band without anything drawn in it must be for a page to break in it, in points.
const QUIET: f32 = 6.;
/// The most colour changes along a row that still has nothing in it: the edges of cards and columns, not text.
const EDGES: usize = 12;

/// Where a page breaks: in the middle of the lowest band `band` rows tall, in the lower half of the page, whose rows
/// are all alike and have no more than `EDGES` changes of colour across (the gap between rows of a table, between
/// cards, the padding of a card). Text, a chart's bars and pictures change colour too often to pass. A page with no
/// such band breaks at its bottom.
fn quiet_break(image: &image::RgbaImage, band: u32) -> u32 {
    let (width, height) = image.dimensions();
    let differ = |a: &image::Rgba<u8>, b: &image::Rgba<u8>| (0..4).map(|c| u32::from(a[c].abs_diff(b[c]))).sum::<u32>() > 24;
    let quiet = |y: u32| (1..width).filter(|&x| differ(image.get_pixel(x - 1, y), image.get_pixel(x, y))).take(EDGES + 1).count() <= EDGES;
    let alike = |a: u32, b: u32| (0..width).all(|x| !differ(image.get_pixel(x, a), image.get_pixel(x, b)));
    let mut run = 0;
    for y in (height / 2..height).rev() {
        run = if quiet(y) && (run == 0 || alike(y, y + 1)) { run + 1 } else { 0 };
        if run >= band {
            return y + band / 2;
        }
    }
    height
}

/// The window's frame as a PNG at `path`, at its own size and with what is see-through kept: what a `Dissolve` of
/// the window's app takes its pieces from.
pub async fn window_snapshot(handle: AnyWindowHandle, path: &str, cx: &mut AsyncWindowContext) -> Result<(), String> {
    // Without the backdrop: what falls apart is the space's content, and the backdrop fades as the window goes home.
    let (image, _, _) = frame(handle, false, cx).await?;
    let path = path.to_owned();
    cx.background_executor()
        .spawn(async move {
            // Premultiplied as drawn; a PNG holds each colour whole beside how see-through it is.
            let mut straight = image;
            for pixel in straight.pixels_mut() {
                let alpha = u32::from(pixel[3]);
                if alpha > 0 && alpha < 255 {
                    for channel in 0..3 {
                        pixel[channel] = (u32::from(pixel[channel]) * 255 / alpha).min(255) as u8;
                    }
                }
            }
            straight.save_with_format(&path, image::ImageFormat::Png).map_err(|error| format!("could not write the picture: {error}"))
        })
        .await
}

/// The window drawn into a texture of its own size, with its web pages laid in, and the backdrop under it when
/// `backdrop` and the window has one (`backdrop.rs`): the picture premultiplied, whether the window is dark, and how
/// many pixels a point is.
async fn frame(handle: AnyWindowHandle, backdrop: bool, cx: &mut AsyncWindowContext) -> Result<(image::RgbaImage, bool, f64), String> {
    // Drawn once first: a web page that a view makes as it draws is then there to be waited for.
    handle.update(cx, |_, window, cx| window.draw(cx).clear(cx)).map_err(|_| "the window is closed".to_owned())?;
    settle(handle, cx).await;
    let drawn = handle
        .update(cx, |_, window, cx| {
            window.draw(cx).clear(cx);
            let dark = matches!(window.appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
            let shown = view(window).map(shown).unwrap_or_default();
            let width = f64::from(window.viewport_size().width);
            // Pages are found in AppKit points, which are the window's own points times its zoom.
            let zoom = f64::from(window.zoom());
            let layers = if shown.is_empty() {
                window.render_to_image().map(|image| vec![WindowImageLayer::Paint(image)])
            } else {
                window.render_to_image_layers()
            };
            layers.map(|layers| {
                let behind = if backdrop { view(window).and_then(backdrop_of) } else { None };
                (layers, dark, shown, behind, width, zoom)
            })
        })
        .map_err(|_| "the window is closed".to_owned())?;
    let (layers, dark, mut shown, behind, width, zoom) =
        drawn.map_err(|error| format!("the window could not be drawn into a picture: {error:#}"))?;
    let mut layers = layers.into_iter();
    let Some(WindowImageLayer::Paint(mut image)) = layers.next() else {
        if let Some(behind) = behind {
            release(behind);
        }
        return Err("missing window base layer".into());
    };
    let scale = f64::from(image.width()) / width.max(1.);
    for layer in layers {
        match layer {
            WindowImageLayer::Paint(overlay) => over(&mut image, &overlay),
            WindowImageLayer::Native(handle) => {
                // AppKit attachments expose the parent NSView, not the WKWebView.
                let Some(parent) = handle.downcast_ref::<usize>() else { continue };
                if let Some(index) = shown.iter().position(|page| page.parent == *parent) {
                    let page = shown.remove(index);
                    if let Some(picture) = drawn_page(page.view, cx).await {
                        lay(&mut image, &picture, &page, scale / zoom);
                    }
                }
            }
        }
    }
    // A view not managed by the composition tree sits above the window.
    for page in shown {
        if let Some(picture) = drawn_page(page.view, cx).await {
            lay(&mut image, &picture, &page, scale / zoom);
        }
    }
    if let Some(behind) = behind {
        if let (Some(picture), Some(place)) = (snapshot(behind, cx).await, backdrop_place(behind)) {
            under(&mut image, &picture, place, scale);
        }
        release(behind);
    }
    Ok((image, dark, scale))
}

/// Both Metal images already contain premultiplied color. WebKit's straight-alpha
/// blend in lay() would darken antialiased edges and shadows a second time.
fn over(frame: &mut image::RgbaImage, overlay: &image::RgbaImage) {
    debug_assert_eq!(frame.dimensions(), overlay.dimensions());
    for (dst, src) in frame.pixels_mut().zip(overlay.pixels()) {
        match src[3] {
            0 => continue,
            255 => *dst = *src,
            alpha => {
                let clear = u16::from(255 - alpha);
                for i in 0..4 {
                    dst[i] = src[i].saturating_add(((u16::from(dst[i]) * clear + 127) / 255) as u8);
                }
            }
        }
    }
}

/// Lays the backdrop's picture under the frame where the backdrop is (`place`: left, top, width, height and the
/// radius of its corners, in points), showing where the frame is see-through. The frame's pixels carry their alpha
/// multiplied in; the backdrop's do not.
fn under(frame: &mut image::RgbaImage, picture: &image::RgbaImage, place: (f64, f64, f64, f64, f64), scale: f64) {
    let (left, top, width, height, radius) = place;
    let (x0, y0) = ((left * scale).round().max(0.) as u32, (top * scale).round().max(0.) as u32);
    let (w, h) = ((width * scale).round().max(1.) as u32, (height * scale).round().max(1.) as u32);
    let sized;
    let picture = if picture.dimensions() != (w, h) {
        sized = image::imageops::resize(picture, w, h, image::imageops::FilterType::Triangle);
        &sized
    } else {
        picture
    };
    let r = radius * scale;
    // Outside a rounded corner: how far a pixel's centre is past the corner's circle.
    let outside = |x: f64, y: f64| {
        let dx = if x < r { r - x } else if x > f64::from(w) - r { x - (f64::from(w) - r) } else { 0. };
        let dy = if y < r { r - y } else if y > f64::from(h) - r { y - (f64::from(h) - r) } else { 0. };
        dx > 0. && dy > 0. && dx.hypot(dy) > r
    };
    for (u, v, source) in picture.enumerate_pixels() {
        let (x, y) = (x0 + u, y0 + v);
        if x >= frame.width() || y >= frame.height() || outside(f64::from(u) + 0.5, f64::from(v) + 0.5) {
            continue;
        }
        let target = frame.get_pixel_mut(x, y);
        let clear = 255 - u32::from(target.0[3]);
        let alpha = u32::from(source.0[3]) * clear / 255;
        for channel in 0..3 {
            target.0[channel] = (u32::from(target.0[channel]) + u32::from(source.0[channel]) * alpha / 255).min(255) as u8;
        }
        target.0[3] = (u32::from(target.0[3]) + alpha).min(255) as u8;
    }
}

/// A web page in sight in a window: the WebKit view, where it is, and the part of it its container shows, both in
/// points from the window's top left.
struct Shown {
    view: Page,
    parent: usize,
    at: Rect,
    clip: Rect,
}

impl Drop for Shown {
    fn drop(&mut self) {
        release(self.view);
    }
}

/// Waits, three seconds at most, until no page of the window is loading, then a moment for what its scripts draw.
pub async fn settle(handle: AnyWindowHandle, cx: &mut AsyncWindowContext) {
    let mut waited = false;
    for _ in 0..100 {
        let loading = handle.update(cx, |_, window, _| loading(window)).ok().flatten();
        match loading {
            Some((true, true)) => waited = true,
            Some((true, false)) => break,
            _ => return,
        }
        cx.background_executor().timer(std::time::Duration::from_millis(30)).await;
    }
    let pause = if waited { 500 } else { 150 };
    cx.background_executor().timer(std::time::Duration::from_millis(pause)).await;
}

/// WebKit's picture of a page, once the page has drawn something: a page that has loaded may still be fetching its
/// data and decoding a picture, and a picture of one colour is taken again a moment later, two seconds at most.
async fn drawn_page(page: Page, cx: &mut AsyncWindowContext) -> Option<image::RgbaImage> {
    let mut picture = snapshot(page, cx).await;
    for _ in 0..8 {
        if !picture.as_ref().is_some_and(plain) {
            break;
        }
        cx.background_executor().timer(std::time::Duration::from_millis(250)).await;
        picture = snapshot(page, cx).await;
    }
    picture
}

/// Whether a picture is of one colour, judged on a grid of points across it.
fn plain(picture: &image::RgbaImage) -> bool {
    plain_samples(picture, 0)
}

// A stage can have transparent edges around an otherwise uniform background.
fn plain_interior(picture: &image::RgbaImage) -> bool {
    plain_samples(picture, 1)
}

fn plain_samples(picture: &image::RgbaImage, inset: u32) -> bool {
    let (width, height) = picture.dimensions();
    if width == 0 || height == 0 {
        return true;
    }
    let first = picture.get_pixel(inset * (width - 1) / 23, inset * (height - 1) / 23).0;
    (inset..24 - inset).all(|row| {
        (inset..24 - inset).all(|column| {
            let pixel = picture.get_pixel(column * (width - 1) / 23, row * (height - 1) / 23).0;
            (0..3).all(|channel| pixel[channel].abs_diff(first[channel]) < 6)
        })
    })
}

/// What only AppKit and WebKit can do for a picture: the window's view, whether it is covered, its web pages and
/// the backdrop, and WebKit's picture of each.
#[cfg(target_os = "macos")]
mod native {
    // `msg_send!` of objc 0.2 names a cfg this crate does not have.
    #![allow(unexpected_cfgs)]

    use std::ffi::c_void;

    use block::ConcreteBlock;
    use gpui_kit::*;
    use objc::{
        class, msg_send,
        runtime::{BOOL, Class, NO, Object},
        sel, sel_impl,
    };
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};

    /// `NSWindowOcclusionStateVisible`.
    const VISIBLE: usize = 1 << 1;

    pub type View = *mut Object;
    pub type Page = *mut Object;

    /// The window's view, as AppKit knows it.
    pub fn view(window: &Window) -> Option<View> {
        match HasWindowHandle::window_handle(window).ok()?.as_raw() {
            RawWindowHandle::AppKit(handle) => Some(handle.ns_view.as_ptr() as *mut c_void as *mut Object),
            _ => None,
        }
    }

    // A hidden stage has no AppKit event loop for its mouse. Hit-test in AppKit, not just
    // against page rectangles: a popup above the page must still get the GPUI click.
    pub fn click_page(window: &Window, x: f64, y: f64) -> bool {
        #[repr(C)]
        #[derive(Clone, Copy)]
        struct Point(f64, f64);
        unsafe impl objc::Encode for Point {
            fn encode() -> objc::Encoding {
                // SAFETY: CGPoint on 64-bit macOS.
                unsafe { objc::Encoding::from_str("{CGPoint=dd}") }
            }
        }
        let Some(root) = view(window) else { return false };
        let zoom = f64::from(window.zoom());
        // SAFETY: main thread, borrowed stage and AppKit views. No event is posted globally.
        unsafe {
            let native: View = msg_send![root, window];
            if native.is_null() { return false; }
            let bounds: Rect = msg_send![root, bounds];
            let flipped: BOOL = msg_send![root, isFlipped];
            let local = Point(x * zoom, if flipped != NO { y * zoom } else { bounds.height - y * zoom });
            let nil = std::ptr::null_mut::<Object>();
            let location: Point = msg_send![root, convertPoint: local toView: nil];
            let parent: View = msg_send![root, superview];
            let pos = if parent.is_null() { location } else { msg_send![parent, convertPoint: location fromView: nil] };
            let target: View = msg_send![root, hitTest: pos];
            if target.is_null() { return false; }
            let Some(page) = pages(root).into_iter().find(|page| {
                let inside: BOOL = msg_send![target, isDescendantOf: page.view];
                inside != NO
            }) else { return false };
            // Hidden WKViews don't dispatch AppKit mouse events to the document. Use a DOM
            // click, not a trusted user gesture. Only numeric coordinates enter the script.
            let local: Point = msg_send![page.view, convertPoint: location fromView: nil];
            let bounds: Rect = msg_send![page.view, bounds];
            if bounds.width <= 0. || bounds.height <= 0. { return false; }
            let flipped: BOOL = msg_send![page.view, isFlipped];
            let u = (local.0 - bounds.x) / bounds.width;
            let v = (local.1 - bounds.y) / bounds.height;
            let v = if flipped != NO { v } else { 1. - v };
            let script = std::ffi::CString::new(format!(
                "(()=>{{const x={u}*innerWidth,y={v}*innerHeight;document.elementFromPoint(x,y)?.dispatchEvent(new MouseEvent('click',{{bubbles:true,cancelable:true,composed:true,view:window,clientX:x,clientY:y}}))}})()"
            )).expect("numeric coordinates");
            let text: View = msg_send![class!(NSString), stringWithUTF8String: script.as_ptr()];
            let _: () = msg_send![page.view, evaluateJavaScript: text completionHandler: nil];
            true
        }
    }

    /// Makes the view's layer draw now.
    pub fn display(view: View) {
        // SAFETY: the view belongs to the window, which is open, and this is the main thread.
        unsafe {
            let layer: *mut Object = msg_send![view, layer];
            let _: () = msg_send![layer, setNeedsDisplay];
            let _: () = msg_send![layer, displayIfNeeded];
        }
    }

    /// Whether any of the window is on screen.
    pub fn visible(view: View) -> Result<bool, String> {
        // SAFETY: the view belongs to the window, which is open, and this is the main thread.
        unsafe {
            let window: *mut Object = msg_send![view, window];
            if window.is_null() {
                return Err("the window is closed".into());
            }
            let occlusion: usize = msg_send![window, occlusionState];
            Ok(occlusion & VISIBLE != 0)
        }
    }

    /// Lets go of a page or backdrop retained for a picture.
    pub fn release(page: Page) {
        // SAFETY: retained by `shown` or `backdrop_of` for this picture; this is the main thread.
        unsafe {
            let _: () = msg_send![page, release];
        }
    }

    /// The backdrop in sight, retained (`backdrop::behind`).
    pub fn backdrop_of(root: View) -> Option<Page> {
        crate::backdrop::behind(root)
    }

    /// Where the backdrop is and the radius of its corners, in points.
    pub fn backdrop_place(behind: Page) -> Option<(f64, f64, f64, f64, f64)> {
        // SAFETY: retained by `backdrop_of`; this is the main thread.
        unsafe { crate::backdrop::bounds(behind) }
    }

    /// Whether the window has pages, and whether one is loading.
    pub fn loading(window: &Window) -> Option<(bool, bool)> {
        let root = view(window)?;
        let kind = Class::get("WKWebView")?;
        let mut found = Vec::new();
        // SAFETY: the views belong to the window, which is open, and this is the main thread.
        unsafe {
            webviews(root, kind, &mut found);
            Some((!found.is_empty(), found.iter().any(|&page| {
                let loading: BOOL = msg_send![page, isLoading];
                loading != NO
            })))
        }
    }

    /// The pages in sight in the window whose view is `root`, each retained until its picture is laid in.
    pub fn shown(root: View) -> Vec<super::Shown> {
        // SAFETY: the views belong to the window, which is open, and this is the main thread.
        unsafe { pages(root) }
    }

    /// `NSRect`, which AppKit hands back by value.
    #[repr(C)]
    #[derive(Clone, Copy, Debug, Default)]
    pub struct Rect {
        pub x: f64,
        pub y: f64,
        pub width: f64,
        pub height: f64,
    }

    /// The web views under `view`, however deep.
    unsafe fn webviews(view: *mut Object, kind: &Class, found: &mut Vec<*mut Object>) {
        unsafe {
            let kind_of: BOOL = msg_send![view, isKindOfClass: kind];
            if kind_of != NO {
                found.push(view);
                return;
            }
            let children: *mut Object = msg_send![view, subviews];
            let count: usize = msg_send![children, count];
            for index in 0..count {
                let child: *mut Object = msg_send![children, objectAtIndex: index];
                webviews(child, kind, found);
            }
        }
    }

    /// The pages in sight in the window whose view is `root`, each retained until its picture is laid in.
    unsafe fn pages(root: *mut Object) -> Vec<super::Shown> {
        let Some(kind) = Class::get("WKWebView") else { return Vec::new() };
        let mut found = Vec::new();
        unsafe {
            webviews(root, kind, &mut found);
            let flipped: BOOL = msg_send![root, isFlipped];
            let flipped = flipped != NO;
            let bounds: Rect = msg_send![root, bounds];
            let top = |rect: Rect| if flipped { rect } else { Rect { y: bounds.height - rect.y - rect.height, ..rect } };
            found
                .into_iter()
                .filter(|&page| {
                    let hidden: BOOL = msg_send![page, isHiddenOrHasHiddenAncestor];
                    hidden == NO
                })
                .map(|page| {
                    let own: Rect = msg_send![page, bounds];
                    let at: Rect = msg_send![page, convertRect: own toView: root];
                    let container: *mut Object = msg_send![page, superview];
                    let clip = if container.is_null() {
                        at
                    } else {
                        let inner: Rect = msg_send![container, bounds];
                        msg_send![container, convertRect: inner toView: root]
                    };
                    let _: *mut Object = msg_send![page, retain];
                    super::Shown { view: page, parent: container as usize, at: top(at), clip: top(clip) }
                })
                .collect()
        }
    }

    /// WebKit's picture of a page, as it is drawn now; none when it gives none within three seconds.
    pub async fn snapshot(page: *mut Object, cx: &mut AsyncWindowContext) -> Option<image::RgbaImage> {
        let (sender, receiver) = async_channel::bounded::<Option<Vec<u8>>>(1);
        let answer = ConcreteBlock::new(move |picture: *mut Object, _error: *mut Object| {
            // SAFETY: WebKit answers on the main thread, with an NSImage or nil.
            let _ = sender.try_send(unsafe { png(picture) });
        })
        .copy();
        // SAFETY: `page` is a WKWebView, retained by `shown`; a nil configuration asks for the whole page as it is shown.
        unsafe {
            let _: () = msg_send![page, takeSnapshotWithConfiguration: std::ptr::null_mut::<Object>() completionHandler: &*answer];
        }
        for _ in 0..100 {
            if let Ok(bytes) = receiver.try_recv() {
                return image::load_from_memory_with_format(&bytes?, image::ImageFormat::Png).ok().map(|picture| picture.to_rgba8());
            }
            cx.background_executor().timer(std::time::Duration::from_millis(30)).await;
        }
        None
    }

    /// An NSImage as PNG.
    unsafe fn png(picture: *mut Object) -> Option<Vec<u8>> {
        if picture.is_null() {
            return None;
        }
        unsafe {
            let tiff: *mut Object = msg_send![picture, TIFFRepresentation];
            if tiff.is_null() {
                return None;
            }
            let bitmap: *mut Object = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
            if bitmap.is_null() {
                return None;
            }
            let properties: *mut Object = msg_send![class!(NSDictionary), dictionary];
            // `NSBitmapImageFileTypePNG`.
            let data: *mut Object = msg_send![bitmap, representationUsingType: 4usize properties: properties];
            if data.is_null() {
                return None;
            }
            let length: usize = msg_send![data, length];
            let bytes: *const u8 = msg_send![data, bytes];
            if bytes.is_null() || length == 0 {
                return None;
            }
            Some(std::slice::from_raw_parts(bytes, length).to_vec())
        }
    }


}

/// Windows: the renderer draws the window into a picture by itself; its WebView2 pages and the backdrop are not laid
/// in yet, and a window there is drawn whether or not it is covered.
#[cfg(not(target_os = "macos"))]
mod none {
    use gpui_kit::*;

    pub type View = ();
    pub type Page = ();

    /// A point-based rectangle, as AppKit's on a Mac.
    #[derive(Clone, Copy, Debug, Default)]
    pub struct Rect {
        pub x: f64,
        pub y: f64,
        pub width: f64,
        pub height: f64,
    }

    pub fn view(_window: &Window) -> Option<View> {
        Some(())
    }
    pub fn display(_view: View) {}
    pub fn visible(_view: View) -> Result<bool, String> {
        Ok(false)
    }
    pub fn release(_page: Page) {}
    pub fn backdrop_of(_root: View) -> Option<Page> {
        None
    }
    pub fn backdrop_place(_behind: Page) -> Option<(f64, f64, f64, f64, f64)> {
        None
    }
    pub fn loading(_window: &Window) -> Option<(bool, bool)> {
        None
    }
    pub fn shown(_root: View) -> Vec<super::Shown> {
        Vec::new()
    }
    pub async fn snapshot(_page: Page, _cx: &mut AsyncWindowContext) -> Option<image::RgbaImage> {
        None
    }
}

/// Lays a page's picture into the frame where the page is, only the part its container shows. The frame's pixels
/// carry their alpha multiplied in; the page's do not.
fn lay(frame: &mut image::RgbaImage, picture: &image::RgbaImage, page: &Shown, scale: f64) {
    let width = (page.at.width * scale).round().max(1.) as u32;
    let height = (page.at.height * scale).round().max(1.) as u32;
    let sized;
    let picture = if picture.width() != width || picture.height() != height {
        sized = image::imageops::resize(picture, width, height, image::imageops::FilterType::Triangle);
        &sized
    } else {
        picture
    };
    let left = (page.at.x * scale).round() as i64;
    let top = (page.at.y * scale).round() as i64;
    let x0 = ((page.clip.x.max(page.at.x)) * scale).round().max(0.) as i64;
    let y0 = ((page.clip.y.max(page.at.y)) * scale).round().max(0.) as i64;
    let x1 = (((page.clip.x + page.clip.width).min(page.at.x + page.at.width)) * scale).round() as i64;
    let y1 = (((page.clip.y + page.clip.height).min(page.at.y + page.at.height)) * scale).round() as i64;
    for y in y0..y1.min(i64::from(frame.height())) {
        for x in x0..x1.min(i64::from(frame.width())) {
            let (u, v) = (x - left, y - top);
            if u < 0 || v < 0 || u >= i64::from(picture.width()) || v >= i64::from(picture.height()) {
                continue;
            }
            let source = picture.get_pixel(u as u32, v as u32).0;
            let target = frame.get_pixel_mut(x as u32, y as u32);
            let alpha = u32::from(source[3]);
            for channel in 0..3 {
                let over = u32::from(source[channel]) * alpha / 255 + u32::from(target.0[channel]) * (255 - alpha) / 255;
                target.0[channel] = over.min(255) as u8;
            }
            target.0[3] = (alpha + u32::from(target.0[3]) * (255 - alpha) / 255).min(255) as u8;
        }
    }
}

/// The longest side of a picture, in pixels: enough to read a window's text, and what the model is given.
pub const SIDE: u32 = 1400;

/// Writes a frame as a JPEG, no larger than `SIDE`. The window is glass: its colours are laid over whatever the
/// system blurs behind it, and in a frame drawn on its own there is nothing behind it, so it is laid over the plain grey of a desktop in the
/// window's appearance. The renderer's pixels carry their alpha multiplied in.
fn save(image: &image::RgbaImage, dark: bool, path: &str, largest: u32) -> Result<(), String> {
    // Made smaller first, so there is less to lay over the grey. Premultiplied pixels resize correctly as they are.
    let longest = image.width().max(image.height());
    let small;
    let image = if longest > largest {
        let scale = f64::from(largest) / f64::from(longest);
        let (width, height) = ((f64::from(image.width()) * scale).round() as u32, (f64::from(image.height()) * scale).round() as u32);
        small = image::imageops::resize(image, width.max(1), height.max(1), image::imageops::FilterType::Triangle);
        &small
    } else {
        image
    };
    let behind: [u32; 3] = if dark { [30, 30, 32] } else { [236, 236, 238] };
    let mut bytes = Vec::with_capacity(image.as_raw().len() / 4 * 3);
    for pixel in image.as_raw().chunks_exact(4) {
        let clear = 255 - u32::from(pixel[3]);
        for channel in 0..3 {
            bytes.push((u32::from(pixel[channel]) + behind[channel] * clear / 255).min(255) as u8);
        }
    }
    let flat = image::RgbImage::from_raw(image.width(), image.height(), bytes).ok_or("the picture has no pixels")?;
    let file = std::fs::File::create(path).map_err(|error| format!("could not write the picture: {error}"))?;
    image::codecs::jpeg::JpegEncoder::new_with_quality(std::io::BufWriter::new(file), 90)
        .encode_image(&flat)
        .map_err(|error| format!("could not write the picture: {error}"))
}

#[cfg(test)]
mod tests {
    use super::over;

    #[test]
    fn overlay_preserves_clear_pixels_and_blends_premultiplied_edges() {
        use image::{Rgba, RgbaImage};
        let base = Rgba([40, 80, 120, 160]);
        let mut frame = RgbaImage::from_pixel(3, 1, base);
        let mut paint = RgbaImage::new(3, 1);
        paint.put_pixel(1, 0, Rgba([100, 50, 0, 128]));
        paint.put_pixel(2, 0, Rgba([240, 20, 0, 255]));
        over(&mut frame, &paint);
        assert_eq!(*frame.get_pixel(0, 0), base);
        assert_eq!(*frame.get_pixel(1, 0), Rgba([120, 90, 60, 208]));
        assert_eq!(frame.get_pixel(2, 0), paint.get_pixel(2, 0));
    }
}
