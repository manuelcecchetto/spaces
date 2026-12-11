//! Spaces: how often each view's script renders and how long it takes, written to the file `SPACES_RENDER_LOG`
//! names, a line every ten seconds (see `PATCH.md`). Without the variable nothing is counted.
//!
//! A line is `{"t": <ms since 1970>, "secs": 10, "views": {"<class>": [renders, ms, slowest ms]}, "draws": [n, ms]}`: `views`
//! by the class of the view (its constructor's name), `draws` every view drawn again from its last description
//! without the script (materialize), which is what each frame of an animation costs.

use std::{
    collections::HashMap,
    io::Write as _,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const EVERY: Duration = Duration::from_secs(10);

/// Spaces: how many script views and application copies are alive now, for the window's telemetry
/// (`ShellRuntime::memory`). Counted always: a view or a copy that is never dropped is the leak to find.
pub(crate) static LIVE_VIEWS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
pub(crate) static LIVE_APPLICATIONS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
pub(crate) static LIVE_RUNTIMES: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
/// Every script render since the start, and every draw from a kept description, also counted always.
pub(crate) static RENDERS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub(crate) static DRAWS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

struct Log {
    path: std::path::PathBuf,
    since: Instant,
    views: HashMap<String, (u64, Duration, Duration)>,
    draws: (u64, Duration),
}

fn log() -> Option<&'static Mutex<Log>> {
    static LOG: OnceLock<Option<Mutex<Log>>> = OnceLock::new();
    LOG.get_or_init(|| {
        let path = std::env::var_os("SPACES_RENDER_LOG")?;
        Some(Mutex::new(Log { path: path.into(), since: Instant::now(), views: HashMap::new(), draws: (0, Duration::ZERO) }))
    })
    .as_ref()
}

/// Whether renders are counted.
pub(crate) fn enabled() -> bool {
    log().is_some()
}

thread_local! {
    /// The classes of the views whose script `render` is running now, innermost last.
    static RENDERING: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Marks a view's render as running until it is dropped, so the slow-render warning can name it.
pub(crate) struct Rendering;

impl Rendering {
    pub(crate) fn enter(class: &str) -> Self {
        RENDERING.with_borrow_mut(|stack| stack.push(class.to_owned()));
        Rendering
    }
}

impl Drop for Rendering {
    fn drop(&mut self) {
        RENDERING.with_borrow_mut(|stack| {
            stack.pop();
        });
    }
}

/// The class of the view whose render is running now, if one is.
pub(crate) fn rendering() -> Option<String> {
    RENDERING.with_borrow(|stack| stack.last().cloned())
}

/// A render this long is said in the log as it ends, with its time: the warning while it runs says only "over".
const SLOW: Duration = Duration::from_millis(100);

/// One render of a view of class `class` that took `took`.
pub(crate) fn render(class: &str, took: Duration) {
    RENDERS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    if took > SLOW {
        tracing::warn!(target: "gpui_shell::render", "a script render of {class} took {} ms", took.as_millis());
    }
    let Some(log) = log() else { return };
    let Ok(mut log) = log.lock() else { return };
    let entry = log.views.entry(class.to_owned()).or_default();
    entry.0 += 1;
    entry.1 += took;
    entry.2 = entry.2.max(took);
    // A render is always followed by a draw, which writes the line.
}

/// A browser has no log file and its GPUI no layout counters.
#[cfg(target_family = "wasm")]
pub(crate) fn draw(_: Duration, _: &mut gpui::Window) {
    DRAWS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

/// One view drawn again from its description, which took `took`.
#[cfg(not(target_family = "wasm"))]
pub(crate) fn draw(took: Duration, window: &mut gpui::Window) {
    DRAWS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let Some(log) = log() else { return };
    let Ok(mut log) = log.lock() else { return };
    log.draws.0 += 1;
    log.draws.1 += took;
    if log.since.elapsed() < EVERY {
        return;
    }
    // GPUI's own counters for the window, since the last line: frames, what they rebuilt and reused, and their phases.
    let stats = window.layout_stats();
    window.reset_layout_stats();
    let ms = |d: Duration| (d.as_secs_f64() * 10_000.).round() / 10.;
    let frames = serde_json::json!({
        "frames": stats.frames,
        "build_ms": ms(stats.build_time),
        "prepaint_ms": ms(stats.prepaint_time),
        "layout_ms": ms(stats.compute_layout_time),
        "paint_ms": ms(stats.paint_time),
        "views_built": stats.views_built,
        "views_reused": stats.views_reused,
        "nodes_created": stats.nodes_created,
        "nodes_reused": stats.nodes_reused,
        "style_writes": stats.style_writes,
        "lines_shaped": stats.lines_shaped,
    });
    flush(&mut log, Some(frames));
}

fn flush(log: &mut Log, frames: Option<serde_json::Value>) {
    let secs = log.since.elapsed();
    if secs < EVERY {
        return;
    }
    let ms = |d: Duration| (d.as_secs_f64() * 10_000.).round() / 10.;
    let views: serde_json::Map<String, serde_json::Value> =
        log.views.drain().map(|(class, (n, took, max))| (class, serde_json::json!([n, ms(took), ms(max)]))).collect();
    let line = serde_json::json!({
        "t": SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_millis() as u64),
        "secs": (secs.as_secs_f64() * 10.).round() / 10.,
        "views": views,
        "draws": [log.draws.0, ms(log.draws.1)],
        "window": frames,
    });
    log.draws = (0, Duration::ZERO);
    log.since = Instant::now();
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&log.path) {
        let _ = writeln!(file, "{line}");
    }
}
