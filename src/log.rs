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

/// A line in the phone's startup log (`spaces.log`, see `main.rs`); nothing on a Mac.
pub fn step(what: &str) {
    if !crate::DESKTOP {
        eprintln!("{:?} {what}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default());
    }
}
