# gpui-webview 0.9.1, patched

A copy of gpui-webview 0.9.1 from crates.io, used through `[patch.crates-io]` in the root `Cargo.toml`. Two changes.

## A page on iOS stays in its place

`WebView::set_geometry` in `src/lib.rs` frames the WKWebView itself on iOS (`ios_frame`), at the part of the page that
can be seen. wry's `set_bounds` does nothing on iOS, and iOS has no window composition, so a space's web page covered
the whole phone, the menu button with it, and there was no way out of the space (2026-11-18). A page partly scrolled
out of sight is drawn shorter rather than clipped; what covers a page (the phone's drawer, the open notch) hides it
(`seed/lib/page.js`).

Remove it when wry sets a child webview's bounds on iOS and gpui-webview composes the native view there.

## A press on what covers a page takes the keyboard back from it (macOS)

`paint` in `src/lib.rs` gave the keyboard back to the window (`focus_parent`) only for a press outside the page's
rectangle. The notch, a menu or a dialog drawn over the page is inside it, so after a click in the page the WKWebView
stayed first responder while the person typed in the notch's field: GPUI's field got the keys the page passed on, and
the page kept those it handles (space, arrows, Page Up/Down), so "go implement this" arrived as "goimplementthis"
(2026-11-24). Now the press is also hit-tested by AppKit (`press_reaches_page` in `src/composition.rs`), and one that
does not land on the page itself gives the keyboard back. The listener acts in the capture phase only.

Tried in a scratch window with a page logging its `keydown`s and real clicks: click in the page, then in the notch's
field, type "a b": before, the page logged the space and the field showed "ab"; after, the field showed "a b" and the
page logged only what was typed while it was clicked. Remove when gpui-webview hit-tests overlays itself.

## The window's zoom on Linux

`prepaint` in `src/lib.rs` matched the page's zoom to the window's through `NativeWebViewSurface::set_zoom`, which only
the Mac's surface (`composition.rs`) has, so the crate did not build for Linux (2026-11-28, Spaces' Linux port). On
Linux the window's zoom is already part of its scale factor, which `linux::match_scale_factor` hands WebKitGTK, so the
Linux branch only passes the scale factor on. Remove it with the zoom patch of gpui-fast.

## Windows: input after leaving a page

Keep this patch together with gpui-fast's composition and page_input modules.
WebView2 surfaces can survive an omitted element. Only accept pointer input
when the final frame contains the surface's nonempty hitbox, including a
cached replay. Parked views must not take focus. After vendor updates run
`cargo build --release --locked` and `node tests/webview-input/run.cjs` on
an interactive Windows desktop with brain dependencies installed. The two
clicks behind the omitted and zero-sized views must reach the native space.
