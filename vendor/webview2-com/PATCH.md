# webview2-com 0.38.2, patched

A copy of webview2-com 0.38.2 from crates.io, used through `[patch.crates-io]` in the root `Cargo.toml`. One change.

## The wait for WebView2 does not run GPUI's work

`wait_with_pump` in `src/lib.rs` pumps the thread's messages while WebView2 creates its environment and controller,
which wry does synchronously inside `WebViewBuilder::build_as_child`. GPUI's Windows platform posts itself a message
(`WM_GPUI_TASK_DISPATCHED_ON_MAIN_THREAD`, `WM_USER + 3`) when a foreground task is ready; dispatched here, it ran
GPUI's tasks inside the script render that was creating the page, while the app was borrowed, and a task's
`update_entity` panicked ("AppBorrowError") in a function that cannot unwind, which aborted Spaces the moment a
space with a web page opened (2026-11-22). Messages from `WM_USER` up to the registered range that go to a window of
GPUI's own classes (`GpuiFast::…`) are now held and posted again once the result is in; everything else (paint, input,
WebView2's own messages, which use the same ranges for its windows) is dispatched as before. Holding the whole range
starved WebView2 and the window never came back.
Wide (`W`) calls instead of `A`, as GPUI's windows are Unicode.

Remove it when wry creates a child webview without a nested message loop, or GPUI tolerates one.
