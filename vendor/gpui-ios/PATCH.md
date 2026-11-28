# gpui-fast-ios, patched

## The app decides which orientations it turns to

`set_orientations(mask)` in `src/ios/window.rs` (re-exported from `src/ios.rs`) sets the `UIInterfaceOrientationMask`
the window's controller answers from `supportedInterfaceOrientations`, and asks UIKit to read it again
(`setNeedsUpdateOfSupportedInterfaceOrientations`). It starts at portrait, so an app that never calls it stays as it
was; Spaces' `ios/Info.plist` lists portrait and both landscapes, and `host.orientations` (`src/theme.rs`) calls this.
The window is laid out again at its new size through `viewDidLayoutSubviews` as for any change. Tried in the iPhone 18
Pro simulator: `["landscape"]` turned the window at once and the app drew at 874 points wide.


## A pasted picture is not made a PNG

`read_from_clipboard` gave every picture as `UIImage.pngData`. For a photo that is seconds on the main thread and tens
of megabytes. It now hands the clipboard's own `public.jpeg` or `public.png` bytes when it holds them, and otherwise
(HEIC, a picture an app drew) a JPEG at 0.85 (`PASTED_QUALITY`). Compiled for the simulator; not yet timed on a phone.
