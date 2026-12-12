//! The spaces' web pages on a computer that is a window of another one's Spaces (`crate::remote`).
//!
//! The pages are served by that computer's brain on its own 127.0.0.1 (`brain/src/pages.ts`), which nothing else can
//! reach. So each request of a page shown here goes over the sealed connection as `pages.request` and its answer comes
//! back the same way. The address keeps the other computer's token, so a page asks for the same paths, and
//! `lib/spaces.js` reaches the app through it as there.
//!
//! Two ways a page's requests get here. On a Mac and an iPhone the page is loaded from a URL scheme the app answers
//! itself (`SCHEME`, `gpui_shell::page_scheme`): the web view hands each request straight to `asked`. Nothing
//! listens, so nothing is lost when iOS suspends the app: a server on the phone's 127.0.0.1 was dead after the first
//! time the app was in the background, and every page was a white sheet until the app started again (2026-12-05).
//! On Windows and Linux, and for a computer whose app is older than the scheme (its bridge builds addresses from an
//! http origin, and its `lib/page.js` does not ask with `schemes`), a server on this computer's 127.0.0.1 passes the
//! requests on instead (`start`).
//!
//! Three things a page asks are this computer's to do, not the other one's (`local.rs`): what it saves lands in this
//! computer's Downloads (a phone's: the app's folder in Files), a file it shows is shown here (a phone: the share
//! sheet), and its file dialog is this computer's (a phone: Files), the files chosen sent over as a drop on the window
//! is (`files.receive`).

use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    sync::Arc,
};

use base64::Engine;
use serde_json::{Value, json};

use crate::brain::Brain;

/// The most a page sends at once, as the brain's own limit.
const BODY_LIMIT: usize = 512 * 1024 * 1024;

/// The scheme of a page of another computer, where the web view lets the app answer one: `spaces-page://<brain>/<token>/…`.
pub const SCHEME: &str = "spaces-page";

/// The brains whose pages are shown by the scheme, by the name their addresses carry. Weak: a computer forgotten
/// leaves its pages unanswered.
static BRAINS: std::sync::Mutex<Vec<(String, std::sync::Weak<Brain>)>> = std::sync::Mutex::new(Vec::new());

fn name_of(brain: &Arc<Brain>) -> String {
    let mut brains = BRAINS.lock().unwrap();
    if let Some((name, _)) = brains.iter().find(|(_, known)| std::ptr::eq(known.as_ptr(), Arc::as_ptr(brain))) {
        return name.clone();
    }
    let name = format!("b{}", brains.len() + 1);
    brains.push((name.clone(), Arc::downgrade(brain)));
    name
}

/// The root a page is loaded from here, for the other computer's answer to `pages.root` (`root` is its
/// `http://127.0.0.1:<port>/<token>`): the same path under the scheme when this web view answers schemes and the
/// app asking ships a bridge that knows them (`schemes`), else on this computer's own server. `None` when that server
/// could not start.
pub fn local_root(brain: &Arc<Brain>, root: &str, schemes: bool) -> Option<String> {
    let path = root.strip_prefix("http://")?.split_once('/')?.1;
    if cfg!(target_vendor = "apple") && schemes {
        return Some(format!("{SCHEME}://{}/{path}", name_of(brain)));
    }
    // One server for each paired computer, since each answers for its own pages.
    let port = *brain.proxy.get_or_init(|| start(brain.clone()).unwrap_or(0));
    (port != 0).then(|| format!("http://127.0.0.1:{port}/{path}"))
}

/// Has every page made from now on ask this file for `spaces-page://` addresses. Once, before the first window.
pub fn serve_scheme() {
    gpui_shell::page_scheme::serve(SCHEME, Arc::new(asked));
}

/// `<brain>` and `/<token>/…?query` of a page's address.
fn parts(url: &str) -> Option<(&str, &str)> {
    let rest = url.strip_prefix(SCHEME)?.strip_prefix("://")?;
    let at = rest.find('/')?;
    Some((&rest[..at], rest[at..].split('#').next().unwrap_or_default()))
}

/// One request the web view hands over. It is answered from a thread of its own: the other computer may take a while,
/// and a follow is held until a value changes.
fn asked(request: gpui_shell::page_scheme::Request, reply: gpui_shell::page_scheme::Reply) {
    use gpui_shell::page_scheme::Response;
    let refuse = |status: u16, why: &str| Response { status, headers: vec![("content-type".into(), "application/json; charset=utf-8".into())], body: json!({ "error": why }).to_string().into_bytes() };
    let Some((name, path)) = parts(&request.url).map(|(name, path)| (name.to_owned(), path.to_owned())) else {
        return reply(refuse(404, "not found"));
    };
    let brain = BRAINS.lock().unwrap().iter().find(|(known, _)| *known == name).and_then(|(_, brain)| brain.upgrade());
    let Some(brain) = brain else { return reply(refuse(502, "that computer is not paired any more")) };
    if request.body.len() > BODY_LIMIT {
        return reply(refuse(400, "a page sent more than the brain takes"));
    }
    let work = move || {
        let headers = request.headers.iter().map(|(name, value)| (name.clone(), Value::String(value.clone()))).collect();
        let (status, mut headers, body) = forward(&brain, &request.method, &path, headers, &request.body);
        // The web view takes the whole answer at once: a part of a file is still told as the part it is.
        headers.retain(|(name, _)| !name.eq_ignore_ascii_case("content-length"));
        reply(Response { status: status as u16, headers, body: if request.method == "HEAD" { Vec::new() } else { body } });
    };
    if std::thread::Builder::new().name("pages-request".into()).spawn(work).is_err() {
        eprintln!("a page's request could not be answered: no thread");
    }
}

fn start(brain: Arc<Brain>) -> std::io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    std::thread::Builder::new().name("pages-proxy".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let brain = brain.clone();
            let _ = std::thread::Builder::new().name("pages-request".into()).spawn(move || {
                if let Err(error) = serve(stream, &brain) {
                    eprintln!("a page's request failed: {error}");
                }
            });
        }
    })?;
    Ok(port)
}

/// One request, then the connection is closed.
fn serve(stream: TcpStream, brain: &Brain) -> anyhow::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut line = String::new();
    reader.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let (Some(method), Some(path)) = (parts.next(), parts.next()) else { return Ok(()) };
    let (method, path) = (method.to_owned(), path.to_owned());
    let mut headers = serde_json::Map::new();
    let mut length = 0usize;
    loop {
        let mut header = String::new();
        if reader.read_line(&mut header)? == 0 || header.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = header.split_once(':') {
            let (name, value) = (name.trim().to_ascii_lowercase(), value.trim().to_owned());
            if name == "content-length" {
                length = value.parse().unwrap_or(0);
            }
            headers.insert(name, Value::String(value));
        }
    }
    anyhow::ensure!(length <= BODY_LIMIT, "a page sent more than the brain takes");
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    let mut stream = stream;
    let (status, headers, body) = forward(brain, &method, &path, headers, &body);
    let mut head = format!("HTTP/1.1 {status} {}\r\n", reason(status));
    for (name, value) in &headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str(&format!("content-length: {}\r\nconnection: close\r\n\r\n", body.len()));
    stream.write_all(head.as_bytes())?;
    if method != "HEAD" {
        stream.write_all(&body)?;
    }
    stream.flush()?;
    Ok(())
}

/// One request of a page, answered: by this computer for what is its own to do (`here`), else by the other one over
/// the sealed connection. Blocks until then, so it is called from a thread of its own.
fn forward(brain: &Brain, method: &str, path: &str, headers: serde_json::Map<String, Value>, body: &[u8]) -> (u64, Vec<(String, String)>, Vec<u8>) {
    let json_type = || vec![("content-type".to_owned(), "application/json; charset=utf-8".to_owned()), ("cache-control".to_owned(), "no-store".to_owned())];
    if method == "POST"
        && let Some(answer) = here(path, body, brain)
    {
        let (status, body) = match answer {
            Ok(result) => (200, json!({ "result": result })),
            Err(error) => (400, json!({ "error": error })),
        };
        return (status, json_type(), body.to_string().into_bytes());
    }
    let request = json!({
        "method": method,
        "path": path,
        "headers": headers,
        "body": base64::engine::general_purpose::STANDARD.encode(body),
    });
    match pollster::block_on(brain.call("pages.request", request)) {
        Ok(answer) => (
            answer["status"].as_u64().unwrap_or(502),
            answer["headers"].as_object().map(|headers| headers.iter().filter_map(|(name, value)| Some((name.clone(), value.as_str()?.to_owned()))).collect()).unwrap_or_default(),
            base64::engine::general_purpose::STANDARD.decode(answer["body"].as_str().unwrap_or_default()).unwrap_or_default(),
        ),
        // The other computer refused it (no page there by that token or path): not found, as there.
        Err(error) if error == "not a page" => (404, json_type(), json!({ "error": "not found" }).to_string().into_bytes()),
        Err(error) => (502, json_type(), json!({ "error": error }).to_string().into_bytes()),
    }
}

/// What a page asks that this computer does itself: `<token>/save?path=`, `<token>/reveal?path=` and
/// `<token>/call/files.pick`. `None` for anything else, which goes to the other computer.
fn here(path: &str, body: &[u8], brain: &Brain) -> Option<Result<Value, String>> {
    let (route, query) = path.split_once('?').unwrap_or((path, ""));
    // The first part is the other computer's token, which only a page it served knows.
    let what = route.trim_start_matches('/').split_once('/')?.1;
    let asked = || {
        query.split('&').find_map(|field| field.strip_prefix("path=")).and_then(|value| crate::remote::unescape(&value.replace('+', " "))).unwrap_or_default()
    };
    match what {
        "save" => Some(save(&asked(), body)),
        "reveal" => Some(reveal(&asked())),
        "call/files.pick" => Some(pick(body, brain)),
        _ => None,
    }
}

/// The files this page saved, which are the ones it may show.
static SAVED: std::sync::Mutex<Vec<std::path::PathBuf>> = std::sync::Mutex::new(Vec::new());

/// A page's file goes to this computer's Downloads under its own name. A path beside a file the person handed over
/// means a place on the other computer, which this one does not have: the name is kept and the folder is not.
fn save(asked: &str, bytes: &[u8]) -> Result<Value, String> {
    if asked.is_empty() {
        return Err("save needs a file name".into());
    }
    let path = crate::local::download(asked, bytes).map_err(|error| format!("the file could not be saved: {error}"))?;
    SAVED.lock().unwrap().push(path.clone());
    // A phone's Downloads is the app's folder in Files, which nobody looks in: what a page saves is offered in the
    // share sheet at once (AirDrop, Mail, Save to Files), as "reveal" offers it (`local.rs`).
    #[cfg(target_os = "ios")]
    crate::local::reveal(path.clone());
    Ok(json!(path.to_string_lossy()))
}

fn reveal(asked: &str) -> Result<Value, String> {
    let path = std::path::PathBuf::from(asked);
    if !SAVED.lock().unwrap().contains(&path) || !path.exists() {
        return Err("a page shows in the file manager only a file it saved".into());
    }
    crate::local::reveal(path);
    Ok(Value::Null)
}

/// This computer's dialog, and the files chosen kept by the other computer as its own dialog's would be.
fn pick(body: &[u8], brain: &Brain) -> Result<Value, String> {
    let options: Value = serde_json::from_slice(body).unwrap_or_default();
    let chosen = crate::local::pick(options["multiple"].as_bool().unwrap_or(true), options["prompt"].as_str().map(str::to_owned));
    let paths = pollster::block_on(chosen.recv()).map_err(|_| "the dialog did not open".to_owned())??;
    let files: Vec<Value> = crate::local::read(&paths).into_iter().map(|(name, data)| json!({ "name": name, "data": data })).collect();
    if files.is_empty() {
        return Ok(json!([]));
    }
    pollster::block_on(brain.call("files.receive", json!({ "files": files })))
}

fn reason(status: u64) -> &'static str {
    match status {
        200 => "OK",
        206 => "Partial Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        416 => "Range Not Satisfiable",
        500 => "Internal Server Error",
        _ => "Bad Gateway",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_address_names_its_brain_and_keeps_its_path() {
        assert_eq!(parts("spaces-page://b1/tok/spaces/deck/web/index.html?v=3#theme=x"), Some(("b1", "/tok/spaces/deck/web/index.html?v=3")));
        assert_eq!(parts("spaces-page://b2/tok/call/data.get"), Some(("b2", "/tok/call/data.get")));
        for other in ["http://127.0.0.1:1/tok/x", "spaces-page://b1", "spaces-page:/b1/x", "spaces-pages://b1/x"] {
            assert_eq!(parts(other), None, "{other}");
        }
    }

    #[test]
    fn a_web_view_may_load_the_scheme_and_nothing_like_it() {
        serve_scheme();
        assert!(gpui_shell::page_scheme::serves("spaces-page://b1/tok/spaces/deck/web/index.html"));
        for other in ["spaces-page://", "file:///etc/passwd", "spaces-pages://b1/x", "http://spaces-page/x"] {
            assert!(!gpui_shell::page_scheme::serves(other), "{other}");
        }
    }

    #[test]
    fn a_page_of_a_computer_no_longer_paired_is_refused() {
        let (sent, got) = std::sync::mpsc::channel();
        let request = gpui_shell::page_scheme::Request { method: "GET".into(), url: "spaces-page://gone/tok/x".into(), headers: Vec::new(), body: Vec::new() };
        asked(request, Box::new(move |response| sent.send(response.status).unwrap()));
        assert_eq!(got.recv().unwrap(), 502);
    }
}
