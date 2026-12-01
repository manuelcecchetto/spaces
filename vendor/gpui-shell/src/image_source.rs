//! Spaces: addresses `image()` is drawn from that are not files.
//!
//! A host registers one resolver, asked first for every path an `Image` is given that is not a web address. It answers
//! with a source of its own (a picture held in memory, the current frame of a video) or `None`, and the path is then a
//! file of the application as before. The resolver runs while the image is laid out, in the window that draws it, so
//! it may ask that window for another frame.

use std::sync::OnceLock;

use gpui::{App, ImageSource, Window};

/// What a host answers for a path: its own source, or `None` to leave it a file.
pub type Resolver = fn(&str, &mut Window, &mut App) -> Option<ImageSource>;

static RESOLVER: OnceLock<Resolver> = OnceLock::new();

/// Registers the host's resolver. The first one stays; a second call is ignored and answers `false`.
pub fn set(resolver: Resolver) -> bool {
    RESOLVER.set(resolver).is_ok()
}

pub(crate) fn resolve(path: &str, window: &mut Window, cx: &mut App) -> Option<ImageSource> {
    (RESOLVER.get()?)(path, window, cx)
}
