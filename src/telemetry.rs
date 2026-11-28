//! What the window holds and does, a line a minute, so a leak can be named before anyone has to guess:
//! `~/Library/Logs/Spaces/window-telemetry.jsonl`, read by the person's Monitor space beside `footprint`.
//!
//! A line is `{"t", "pid", "js": {heap, heapUsed, objects, strings, functions, arrays, handles, callbacks, nestedViews,
//! views, applications, renders, draws}, "frames", "nodes": {created, freed, live}}`: the JavaScript heap as QuickJS
//! counts it, the script views and copies of the app alive (more than one copy long after a publish is a copy never
//! let go), every script render and draw since the start, and the frames GPUI drew in the minute. An idle window draws
//! almost none; one that draws hundreds a minute with nothing moving is a redraw loop.
//!
//! The file is cut to its last day's lines when it passes 2 MB. Nothing leaves the Mac.

use std::{io::Write as _, rc::Rc, time::Duration};

use gpui_kit::{AsyncWindowContext, WeakEntity};
use gpui_shell::ShellRuntime;

const EVERY: Duration = Duration::from_secs(60);
const LIMIT: u64 = 2 * 1024 * 1024;
const KEEP: usize = 24 * 60;

/// `runtime` reads the runtime of the copy shown from the kernel each minute: it changes with each publish.
pub fn follow<T: 'static>(this: WeakEntity<T>, runtime: fn(&T) -> Rc<ShellRuntime>, cx: &mut AsyncWindowContext) {
    // A scratch window writes into its own folder, and sooner when asked (`SPACES_TELEMETRY_EVERY`, seconds).
    let dir = match std::env::var_os("SPACES_TELEMETRY_DIR") {
        Some(dir) => std::path::PathBuf::from(dir),
        None => match crate::paths::logs() {
            Some(dir) => dir,
            None => return,
        },
    };
    let every = std::env::var("SPACES_TELEMETRY_EVERY").ok().and_then(|s| s.parse().ok()).map_or(EVERY, Duration::from_secs);
    let path = dir.join("window-telemetry.jsonl");
    let mut nodes_live: i64 = 0;
    cx.spawn(async move |cx| {
        loop {
            cx.background_executor().timer(every).await;
            let Ok(window) = cx.update(|window, _| {
                let stats = window.layout_stats();
                window.reset_layout_stats();
                stats
            }) else {
                return;
            };
            let Ok(runtime) = this.read_with(cx, |this, _| runtime(this)) else {
                return;
            };
            nodes_live += window.nodes_created as i64 - window.nodes_freed as i64;
            let line = serde_json::json!({
                "t": std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64),
                "pid": std::process::id(),
                "js": runtime.memory(),
                "frames": window.frames,
                "nodes": { "created": window.nodes_created, "freed": window.nodes_freed, "live": nodes_live },
            });
            let _ = std::fs::create_dir_all(&dir);
            if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > LIMIT) {
                if let Ok(text) = std::fs::read_to_string(&path) {
                    let lines: Vec<&str> = text.lines().collect();
                    let kept = lines[lines.len().saturating_sub(KEEP)..].join("\n");
                    let _ = std::fs::write(&path, format!("{kept}\n"));
                }
            }
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                let _ = writeln!(file, "{line}");
            }
        }
    })
    .detach();
}
