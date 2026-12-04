# lb-wry 0.53.3, patched

A copy of lb-wry 0.53.3 from crates.io, used through `[patch.crates-io]` in the root `Cargo.toml`. Three changes.

## A WebView2 page can be drawn into a visual of the host

`WebViewBuilderExtWindows::with_composition_visual_target(visual)` builds the page with a WebView2 composition
controller (`create_composition_controller` in `src/webview2/mod.rs`) whose root visual target is `visual`, an
`IDCompositionVisual` of the host, instead of a child window of its own (`WRY_WEBVIEW`). A child window always covers
what its parent draws, so on Windows a space's web page hid the notch, menus and dialogs drawn above it (2026-11-24);
GPUI Fast stacks a native surface's visual between the window's content and its overlays, and gpui-webview
(`src/windows_composition.rs`) now builds the page into that visual and hands it its mouse input.

In that mode there is no container window: `hwnd` is the host's, `set_bounds` only sizes the page (the host places
the visual), `set_visible` only tells the controller, `reparent` is refused, and `window.close()` from the page does
not destroy the host. The same idea as tauri-apps/wry#1762 (open), without its host subclass: GPUI forwards input.

Remove it when wry ships composition hosting and gpui-webview uses it.

## A page asks before it gets the camera or the microphone (macOS, iOS)

`webView:requestMediaCapturePermissionForOrigin:…` in `src/wkwebview/class/wry_web_view_ui_delegate.rs` answered
`Grant`, so every page (a space's own, and any site the browser space opens) had the camera and the microphone the
moment it asked. It answers `Prompt`: WebKit shows its own question naming the page's host, and macOS asks once for
the app (`NSCameraUsageDescription`, `NSMicrophoneUsageDescription` in `scripts/bundle.sh`, and the entitlements in
`scripts/entitlements/spaces.plist`). Keep it when updating wry: upstream still grants.

## A page gets the pointer lock it asks for (macOS)

WebKit refuses `requestPointerLock()` in an embedded page unless the UI delegate answers the private
`_webViewDidRequestPointerLock:completionHandler:` (WKUIDelegatePrivate; `UIClient::requestPointerLock` in WebKit's
`UIDelegate.mm` denies when the delegate lacks it), so a game in a space's web page had no mouse-look.
`WryWebViewUIDelegate` in `src/wkwebview/class/wry_web_view_ui_delegate.rs` now answers yes. WebKit does the rest
itself: it hides and pins the pointer, sends `movementX`/`movementY`, and lets go on Escape, on a navigation and when
the view loses focus. The lock needs a press in the page first, as in Safari. Keep it when updating wry: upstream
does not answer. It is a private selector, which is fine outside the Mac App Store.
