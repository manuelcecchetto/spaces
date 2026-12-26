//! Messages between the views of this app (`lib/bus.js`): `emit("open", id)` from the sidebar, `go`, `back`.
//!
//! They stay in this process. They went through the brain's `ui` topic once, which every window following the brain
//! reads: a press in a phone's sidebar showed the space on the Mac too, and waited for the Mac to answer, so with the
//! connection slow or being made again the press did nothing. What the brain itself sends (the agent showing what it
//! made, files dropped on the Mac's window) still comes through that topic, and `follow` passes it on here.
//!
//! A view waits for the next message with `after`, an asynchronous host function: its promise resolves in the view's
//! own turn, as an answer of the brain did, never inside the turn of the view that sent the message.

use std::sync::{Arc, Mutex};

use gpui_kit::App;
use gpui_shell::{HostModule, HostValue};
use serde_json::{Value, json};

use crate::brain::Brain;
use crate::module::{from_json, to_json};

/// A reader that was busy for a moment finds the messages it missed here.
const KEPT: usize = 32;

#[derive(Default)]
struct Held {
    n: u64,
    recent: Vec<(u64, String, Value)>,
    waiting: Vec<async_channel::Sender<()>>,
}

/// The messages of one copy of the app. Each Spaces a window can show has its own (`sides.rs`): the views of one
/// computer's app never hear what another's said.
#[derive(Default)]
pub struct Bus(Mutex<Held>);

/// The bus of the Spaces the window shows: what the kernel itself posts (a link opened, a menu item, a file dropped)
/// goes to the views in sight.
static SHOWN: Mutex<Option<Arc<Bus>>> = Mutex::new(None);

/// The bus of the Spaces shown; one of its own for a run that has no sides (a check, a test).
pub fn shown() -> Arc<Bus> {
    SHOWN.lock().unwrap().get_or_insert_with(Arc::default).clone()
}

/// Says which bus the kernel's own messages go to: the side the window shows now.
pub fn show(bus: Arc<Bus>) {
    *SHOWN.lock().unwrap() = Some(bus);
}

const DECLARATIONS: &str = r#"
    /** Sends a message to every view of this app that listens for its name. `lib/bus.js` is the way to use it. */
    export function post(name: string, value: unknown): void;
    /**
     * The messages after the one numbered `seen`, at once when there is one, else once there is: the number of the
     * last and the most recent few, `{ n, recent: [{ n, name, value }] }`.
     */
    export function after(seen: number): Promise<{ n: number; recent: { n: number; name: string; value: unknown }[] }>;
"#;

/// Sends a message to the views of the app in sight.
pub fn post(name: String, value: Value) {
    shown().post(name, value);
}

impl Bus {
/// Sends a message to the views of this copy of the app.
pub fn post(&self, name: String, value: Value) {
    let mut bus = self.0.lock().unwrap();
    bus.n += 1;
    let n = bus.n;
    bus.recent.push((n, name, value));
    let excess = bus.recent.len().saturating_sub(KEPT);
    bus.recent.drain(..excess);
    for waiter in bus.waiting.drain(..) {
        drop(waiter.try_send(()));
    }
}
}

/// Tests that post on the bus run one at a time: it is one for the whole process.
#[cfg(test)]
pub static SERIAL: Mutex<()> = Mutex::new(());

/// The messages kept now, by name, for tests of what posts them.
#[cfg(test)]
pub fn recent_for_tests() -> Vec<(String, Value)> {
    shown().0.lock().unwrap().recent.iter().map(|(_, name, value)| (name.clone(), value.clone())).collect()
}

fn snapshot(bus: &Held) -> Value {
    let recent: Vec<Value> = bus.recent.iter().map(|(n, name, value)| json!({ "n": n, "name": name, "value": value })).collect();
    json!({ "n": bus.n, "recent": recent })
}

/// The messages as of the first one after `seen`.
async fn after(bus: Arc<Bus>, seen: f64) -> Value {
    loop {
        let woken = {
            let mut bus = bus.0.lock().unwrap();
            if bus.n as f64 > seen {
                return snapshot(&bus);
            }
            let (waiter, woken) = async_channel::bounded(1);
            bus.waiting.push(waiter);
            woken
        };
        drop(woken.recv().await);
    }
}

pub fn export() {
    gpui_shell::export_module(module(shown())).expect("`bus` is not a reserved module name");
}

// Embedded phone pages have isolated buses. Only forward the two boolean cover notices,
// never the rest of the window's events or anything from an embedded page.
fn forward_cover(name: &str, value: &Value, pages: impl Iterator<Item = Arc<Bus>>) {
    if matches!(name, "drawer-shown" | "notch-shown") && value.is_boolean() {
        for page in pages { page.post(name.into(), value.clone()); }
    }
}

/// The module for one bus.
pub fn module(bus: Arc<Bus>) -> HostModule {
    let posting = bus.clone();
    HostModule::new("bus")
        .declarations(DECLARATIONS)
        .function("post", move |arguments| {
            let name = arguments.string(0)?.to_owned();
            let value = arguments.get(1).map_or(Value::Null, to_json);
            if !crate::DESKTOP && value.is_boolean() && Arc::ptr_eq(&posting, &shown()) {
                forward_cover(&name, &value, crate::sides::sources().into_iter().map(|s| s.bus.clone()));
            }
            posting.post(name, value);
            Ok(HostValue::Null)
        })
        .async_function("after", move |arguments| {
            let seen = arguments.get(0).map(to_json).and_then(|seen| seen.as_f64()).unwrap_or(-1.);
            let bus = bus.clone();
            Ok(async move { Ok(from_json(after(bus, seen).await)) })
        })
}

/// Numbered events belong to one brain process. A network failure is not a new process.
#[derive(Default)]
pub struct Cursor {
    rev: u64,
    epoch: Option<String>,
    seen: u64,
}

impl Cursor {
    pub async fn next(&mut self, brain: &Brain, topic: &str, list: &str, executor: &gpui_kit::BackgroundExecutor) -> Option<Vec<Value>> {
        loop {
            let mut params = json!({ "topic": topic, "rev": self.rev });
            if let Some(epoch) = &self.epoch { params["epoch"] = json!(epoch); }
            match brain.call("watch", params).await {
                Ok(snapshot) => return Some(self.accept(&snapshot, list)),
                Err(_) if brain.gone() => return None,
                Err(_) => {
                    // An older brain cannot identify its run. Preserve its previous reconnect baseline.
                    if self.epoch.is_none() { self.rev = 0; }
                    executor.timer(std::time::Duration::from_secs(1)).await;
                }
            }
        }
    }

    fn accept(&mut self, snapshot: &Value, list: &str) -> Vec<Value> {
        let epoch = snapshot["epoch"].as_str().map(str::to_owned);
        let baseline = self.rev == 0 || self.epoch != epoch;
        self.rev = snapshot["rev"].as_u64().unwrap_or(0);
        self.epoch = epoch;
        if baseline { self.seen = 0; }
        let mut events = Vec::new();
        for item in snapshot["value"][list].as_array().into_iter().flatten() {
            let n = item["n"].as_u64().unwrap_or(0);
            if n > self.seen {
                self.seen = n;
                if !baseline { events.push(item.clone()); }
            }
        }
        events
    }
}

/// The agent's show and other retained messages go to this side only.
pub fn follow(brain: Arc<Brain>, bus: Arc<Bus>, cx: &mut App) {
    let executor = cx.background_executor().clone();
    cx.spawn(async move |_| {
        let mut cursor = Cursor::default();
        while let Some(events) = cursor.next(&brain, "ui", "recent", &executor).await {
            for message in events {
                bus.post(message["name"].as_str().unwrap_or_default().into(), message["value"].clone());
            }
        }
    }).detach();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_pages_hear_only_cover_changes() {
        let page = Arc::new(Bus::default());
        for name in ["drawer-shown", "notch-shown", "here"] {
            for value in [json!(true), json!(false), json!({"private":1})] {
                forward_cover(name, &value, std::iter::once(page.clone()));
            }
        }
        let recent = &page.0.lock().unwrap().recent;
        assert_eq!(recent.iter().map(|(_, n, v)| (n.as_str(), v.as_bool().unwrap())).collect::<Vec<_>>(),
            [("drawer-shown", true), ("drawer-shown", false), ("notch-shown", true), ("notch-shown", false)]);
    }

    #[test]
    fn retained_events_cross_connection_loss_but_not_a_brain_restart() {
        let mut cursor = Cursor::default();
        let snap = |epoch, numbers: &[u64]| json!({"epoch":epoch, "rev":4,
            "value":{"recent": numbers.iter().map(|n| json!({"n":n})).collect::<Vec<_>>()}});
        assert!(cursor.accept(&snap("first", &[7,8]), "recent").is_empty());
        assert_eq!(cursor.accept(&snap("first", &[8,9,10]), "recent"), [json!({"n":9}), json!({"n":10})]);
        assert!(cursor.accept(&snap("first", &[9,10]), "recent").is_empty());
        assert!(cursor.accept(&snap("second", &[1]), "recent").is_empty());
        assert_eq!(cursor.accept(&snap("second", &[1,2]), "recent"), [json!({"n":2})]);
    }

    /// Runs a future on this thread, parking it until the future is woken.
    fn block_on<F: std::future::Future>(future: F) -> F::Output {
        struct Unpark(std::thread::Thread);
        impl std::task::Wake for Unpark {
            fn wake(self: Arc<Self>) {
                self.0.unpark();
            }
        }
        let waker = Arc::new(Unpark(std::thread::current())).into();
        let mut context = std::task::Context::from_waker(&waker);
        let mut future = std::pin::pin!(future);
        loop {
            if let std::task::Poll::Ready(value) = future.as_mut().poll(&mut context) {
                return value;
            }
            std::thread::park();
        }
    }

    #[test]
    fn a_reader_finds_what_was_posted_after_what_it_saw() {
        let _alone = SERIAL.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let bus: Arc<Bus> = Arc::default();
        let before = 0u64;
        bus.post("open".into(), json!("diet"));
        bus.post("back".into(), Value::Null);
        let seen = block_on(after(bus.clone(), before as f64));
        assert_eq!(seen["n"], json!(before + 2));
        let names: Vec<_> = seen["recent"].as_array().unwrap().iter().filter(|m| m["n"].as_u64().unwrap() > before).map(|m| m["name"].clone()).collect();
        assert_eq!(names, [json!("open"), json!("back")]);
        // One that saw everything waits for the next.
        let waiter = bus.clone();
        let waiting = std::thread::spawn(move || block_on(after(waiter, (before + 2) as f64)));
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(!waiting.is_finished(), "nothing new: it waits");
        bus.post("go".into(), json!({ "space": "life" }));
        let woken = waiting.join().unwrap();
        assert_eq!(woken["n"], json!(before + 3));
    }
}
