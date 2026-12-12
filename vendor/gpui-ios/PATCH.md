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


## iOS's own text selection (2026-12-03)

`text_input.rs`: a focused field gets `UITextInteraction` (editable) and `UITextSelectionDisplayInteraction` on the
window's view while `PlatformWindow::native_text_interaction()` is true (unless `SPACES_DRAWN_SELECTION` is set), begun
only inside the field's bounds; the display is told to update after each selection change and each draw
(`selection_layout_changed`). `textInRange:` takes an optional range (the edit menu passes nil). The hidden view also
answers a read-only menu (`copy:`, `selectAll:` only, no keyboard) and runs `UITextLoupeSession` for a dragged handle
(`set_loupe`). Cargo features for the UIKit classes are added. Drop when upstream gpui-ios hands selection to UIKit.


## A file handed over by another app can be read (2026-12-11)

`open_urls` in `src/ios/application.rs` opens the security scope of a `file://` URL before handing its address on
(`startAccessingSecurityScopedResource`), since the app declares document types (`ios/Info.plist`) with
`LSSupportsOpeningDocumentsInPlace`: a file opened from Files in place is the other app's, readable only inside that
scope, and the address alone cannot open it later. Spaces copies it to its Mac at once (`src/links.rs`). Drop when
upstream hands the `NSURL`s, not their strings.
