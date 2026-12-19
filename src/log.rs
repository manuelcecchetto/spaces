//! Where the runtime's reports go: to stderr, and the errors also to the brain, so the agent that wrote a script can
//! read what it did when it ran.

use std::{
    fmt::{self, Write as _},
    sync::{Arc, mpsc},
    time::Duration,
};

use serde_json::json;
use tracing::{
    Event, Level, Metadata, Subscriber,
    field::{Field, Visit},
    level_filters::LevelFilter,
    span,
};

use crate::brain::Brain;

struct Sink {
    errors: Option<mpsc::Sender<(Option<Arc<Brain>>, String)>>,
}

impl Subscriber for Sink {
    fn enabled(&self, metadata: &Metadata<'_>) -> bool {
        *metadata.level() <= Level::INFO
    }

    fn max_level_hint(&self) -> Option<LevelFilter> {
        Some(LevelFilter::INFO)
    }

    // Spans are not recorded, so they can share one id.
    fn new_span(&self, _: &span::Attributes<'_>) -> span::Id {
        span::Id::from_u64(1)
    }

    fn record(&self, _: &span::Id, _: &span::Record<'_>) {}

    fn record_follows_from(&self, _: &span::Id, _: &span::Id) {}

    fn event(&self, event: &Event<'_>) {
        let mut fields = Fields::default();
        event.record(&mut fields);
        let metadata = event.metadata();
        eprintln!("{:<5} {}: {}", metadata.level(), metadata.target(), fields.0);
        // Only what scripts did: the rest of the process logs through `tracing` too, and none of it is the agent's.
        if *metadata.level() <= Level::WARN
            && metadata.target().contains("shell")
            // Slow frames stay in stderr. They are timings, not exceptions in a newly loaded script.
            && !render_timing(*metadata.level(), metadata.target(), &fields.0)
            && let Some(errors) = &self.errors
        {
            let _ = errors.send((ROUTE.lock().unwrap().clone(), fields.0));
        }
    }

    fn enter(&self, _: &span::Id) {}

    fn exit(&self, _: &span::Id) {}
}

/// One event's fields as a line: the message bare, the rest by name.
#[derive(Default)]
struct Fields(String);

impl Visit for Fields {
    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        if !self.0.is_empty() {
            self.0.push(' ');
        }
        let _ = if field.name() == "message" {
            write!(self.0, "{value:?}")
        } else {
            write!(self.0, "{}={value:?}", field.name())
        };
    }
}

/// The brain script errors are sent to: the one whose app is being loaded, or else the one whose app is in sight.
static ROUTE: std::sync::Mutex<Option<Arc<Brain>>> = std::sync::Mutex::new(None);

/// Sends script errors to `brain` from now on, and gives back where they went before.
pub fn route(brain: Option<Arc<Brain>>) -> Option<Arc<Brain>> {
    std::mem::replace(&mut *ROUTE.lock().unwrap(), brain)
}

/// Installs the sink. Script errors are sent in batches to the brain `route` names.
pub fn install() {
    let errors = Some(()).map(|()| {
        let (send, receive) = mpsc::channel::<(Option<Arc<Brain>>, String)>();
        let forward = move || {
            let mut held = None;
            while let Some((brain, first)) = held.take().or_else(|| receive.recv().ok()) {
                let mut lines = vec![first];
                // A failing render usually reports several lines at once; send them together, those of one brain.
                while let Ok((next, line)) = receive.recv_timeout(Duration::from_millis(50)) {
                    let same = match (&brain, &next) {
                        (Some(a), Some(b)) => Arc::ptr_eq(a, b),
                        (None, None) => true,
                        _ => false,
                    };
                    if !same {
                        held = Some((next, line));
                        break;
                    }
                    lines.push(line);
                }
                // The request is written by `call`; nothing needs the answer.
                if let Some(brain) = brain {
                    drop(brain.call("host.errors", json!({ "lines": lines })));
                }
            }
        };
        std::thread::Builder::new().name("script-errors".into()).spawn(forward).expect("a thread can be started");
        send
    });
    // An error means a subscriber is already installed, which is a sink too.
    let _ = tracing::subscriber::set_global_default(Sink { errors });
}

/// A line in the phone's startup log (`spaces.log`, see `main.rs`); on any device also a line in `SPACES_START_LOG`.
pub fn step(what: &str) {
    if !crate::DESKTOP {
        eprintln!("{:?} {what}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default());
    }
    mark(what);
}

/// With `SPACES_START_LOG=<file>`, appends "<unix ms> <what>" to it: the steps of a start, from the process to the
/// first frame the window takes input in (`scripts/cold-start.sh`). Nothing without it.
pub fn mark(what: &str) {
    use std::io::Write as _;
    if let Some(file) = start_log() {
        let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis();
        if let Ok(mut file) = file.lock() {
            let _ = writeln!(file, "{ms} {what}");
        }
    }
}

fn start_log() -> Option<&'static std::sync::Mutex<std::fs::File>> {
    static FILE: std::sync::OnceLock<Option<std::sync::Mutex<std::fs::File>>> = std::sync::OnceLock::new();
    FILE.get_or_init(|| {
        let path = std::env::var_os("SPACES_START_LOG")?;
        std::fs::OpenOptions::new().create(true).append(true).open(path).ok().map(std::sync::Mutex::new)
    })
    .as_ref()
}

/// Whether the steps of this start are being written (`SPACES_START_LOG`).
pub fn marking() -> bool {
    start_log().is_some()
}

fn render_timing(level: Level, target: &str, message: &str) -> bool {
    level == Level::WARN && target == "gpui_shell::render" && message.starts_with("a script render of ") && message.ends_with(" ms")
}

#[test]
fn timing_is_not_a_publish_error() {
    for ms in [101, 109, 128, 193, 231] {
        let line = format!("a script render of Window took {ms} ms");
        assert!(render_timing(Level::WARN, "gpui_shell::render", &line));
        assert!(!render_timing(Level::ERROR, "gpui_shell::render", &line));
    }
    assert!(!render_timing(Level::WARN, "gpui_shell::render", "TypeError: not a function"));
}
