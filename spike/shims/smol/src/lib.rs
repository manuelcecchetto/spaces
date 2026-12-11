//! Spike shim: the parts of smol gpui-shell uses that need no threads or sockets.
pub use futures_lite::{future, io};
/// There is one thread in a page: the work runs where it is asked.
pub async fn unblock<T>(work: impl FnOnce() -> T) -> T {
    work()
}
