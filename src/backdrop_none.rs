//! The backdrop (`backdrop.rs` on a Mac: a space's web page behind its sheet) is not drawn on Windows yet: a space
//! that asks for one shows its sheet's own colour. The WebView2 page would go under the window's DirectComposition
//! content, which the Windows renderer does not offer a place for yet.

use gpui_kit::*;

/// Where a backdrop lies: its distances from the window's edges in points and the radius of its corners.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Area {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub radius: f64,
}

pub fn adopt(_window: &Window) {}

pub fn set(_url: Option<String>, _retheme: Option<String>, _area: Option<Area>, _cx: &mut App) {}
