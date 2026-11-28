//! The spaces' web pages on a computer that is a window of another one's Spaces (`crate::remote`).
//!
//! The pages are served by that computer's brain on its own 127.0.0.1 (`brain/src/pages.ts`), which nothing else can
//! reach, and a WebView here loads only an http address. So this serves them on this computer's 127.0.0.1: each request
//! goes over the sealed connection as `pages.request` and its answer comes back the same way. The address keeps the
//! other computer's token, so a page asks for the same paths, and `lib/spaces.js` reaches the app through it as
//! there. A phone starts it too: its WKWebView loads the page from the phone's own 127.0.0.1, and the brain's computer
//! answers each request over the sealed link (`seed/lib/page.js` steps the page aside under the drawer and the Ask
//! panel, since a native view stands over everything the app draws there).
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

/// The root a page is loaded from here, for the other computer's `root` (`http://127.0.0.1:<port>/<token>`): the same
/// path on this computer's server. `None` when the server could not start.
pub fn local_root(brain: &Arc<Brain>, root: &str) -> Option<String> {
    let path = root.strip_prefix("http://")?.split_once('/')?.1;
    // One server for each paired computer, since each answers for its own pages.
    let port = *brain.proxy.get_or_init(|| start(brain.clone()).unwrap_or(0));
    (port != 0).then(|| format!("http://127.0.0.1:{port}/{path}"))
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
    if method == "POST"
        && let Some(answer) = here(&path, &body, brain)
    {
        let (status, body) = match answer {
            Ok(result) => (200, json!({ "result": result })),
            Err(error) => (400, json!({ "error": error })),
        };
        let body = body.to_string().into_bytes();
        let head = format!(
            "HTTP/1.1 {status} {}\r\ncontent-type: application/json; charset=utf-8\r\ncache-control: no-store\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
            reason(status),
            body.len()
        );
        stream.write_all(head.as_bytes())?;
        stream.write_all(&body)?;
        stream.flush()?;
        return Ok(());
    }
    let request = json!({
        "method": method,
        "path": path,
        "headers": headers,
        "body": base64::engine::general_purpose::STANDARD.encode(&body),
    });
    let answer = pollster::block_on(brain.call("pages.request", request));
    let (status, headers, body) = match answer {
        Ok(answer) => (
            answer["status"].as_u64().unwrap_or(502),
            answer["headers"].as_object().cloned().unwrap_or_default(),
            base64::engine::general_purpose::STANDARD.decode(answer["body"].as_str().unwrap_or_default()).unwrap_or_default(),
        ),
        // The other computer refused it (no page there by that token or path): not found, as there.
        Err(error) if error == "not a page" => (404, serde_json::Map::new(), json!({ "error": "not found" }).to_string().into_bytes()),
        Err(error) => (502, serde_json::Map::new(), json!({ "error": error }).to_string().into_bytes()),
    };
    let mut head = format!("HTTP/1.1 {status} {}\r\n", reason(status));
    for (name, value) in &headers {
        if let Some(value) = value.as_str() {
            head.push_str(&format!("{name}: {value}\r\n"));
        }
    }
    head.push_str(&format!("content-length: {}\r\nconnection: close\r\n\r\n", body.len()));
    stream.write_all(head.as_bytes())?;
    if method != "HEAD" {
        stream.write_all(&body)?;
    }
    stream.flush()?;
    Ok(())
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
