//! Spaces: URL schemes the host answers itself for the pages a `WebView` shows (PATCH.md, "A page from the host").
//!
//! A `WebView` loads only `http` and `https` documents the application's network grant allows. A host that has a
//! page's bytes without a server to load them from (Spaces showing another computer's pages over its sealed link)
//! names a scheme here before the first page is made: every page then asks the handler for `<scheme>://…` addresses,
//! and such an address loads as a granted one does. Nothing here knows the web view: the types are plain, so the
//! crate builds the same without the `webview` feature.

use std::sync::{Arc, RwLock};

/// One request of a page, as the web view made it.
pub struct Request {
    pub method: String,
    /// The whole address, scheme included.
    pub url: String,
    /// Header names in lower case.
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

pub struct Response {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

/// Answers the request, once, from any thread. Dropped unanswered, the page is told 502.
pub type Reply = Box<dyn FnOnce(Response) + Send>;
/// Called on the window's thread for each request: hand slow work to another thread and answer from there.
pub type Handler = Arc<dyn Fn(Request, Reply) + Send + Sync>;

static SCHEMES: RwLock<Vec<(String, Handler)>> = RwLock::new(Vec::new());

/// Has pages made from now on ask `handler` for every `<scheme>://` address. A scheme named again takes the new handler.
pub fn serve(scheme: &str, handler: Handler) {
    let mut schemes = SCHEMES.write().unwrap();
    schemes.retain(|(known, _)| known != scheme);
    schemes.push((scheme.to_owned(), handler));
}

pub fn schemes() -> Vec<(String, Handler)> {
    SCHEMES.read().unwrap().clone()
}

/// Whether the host answers this address itself.
pub fn serves(url: &str) -> bool {
    url.split_once("://").is_some_and(|(scheme, rest)| !rest.is_empty() && SCHEMES.read().unwrap().iter().any(|(known, _)| known == scheme))
}
