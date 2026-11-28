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

struct Bus {
    n: u64,
    recent: Vec<(u64, String, Value)>,
    waiting: Vec<async_channel::Sender<()>>,
}

static BUS: Mutex<Bus> = Mutex::new(Bus { n: 0, recent: Vec::new(), waiting: Vec::new() });

const DECLARATIONS: &str = r#"
    /** Sends a message to every view of this app that listens for its name. `lib/bus.js` is the way to use it. */
    export function post(name: string, value: unknown): void;
    /**
     * The messages after the one numbered `seen`, at once when there is one, else once there is: the number of the
     * last and the most recent few, `{ n, recent: [{ n, name, value }] }`.
     */
    export function after(seen: number): Promise<{ n: number; recent: { n: number; name: string; value: unknown }[] }>;
"#;

/// Sends a message to the views of this app.
pub fn post(name: String, value: Value) {
    let mut bus = BUS.lock().unwrap();
    bus.n += 1;
    let n = bus.n;
    bus.recent.push((n, name, value));
    let excess = bus.recent.len().saturating_sub(KEPT);
    bus.recent.drain(..excess);
    for waiter in bus.waiting.drain(..) {
        drop(waiter.try_send(()));
    }
}

/// Tests that post on the bus run one at a time: it is one for the whole process.
#[cfg(test)]
pub static SERIAL: Mutex<()> = Mutex::new(());

/// The messages kept now, by name, for tests of what posts them.
#[cfg(test)]
pub fn recent_for_tests() -> Vec<(String, Value)> {
    BUS.lock().unwrap().recent.iter().map(|(_, name, value)| (name.clone(), value.clone())).collect()
}

fn snapshot(bus: &Bus) -> Value {
    let recent: Vec<Value> = bus.recent.iter().map(|(n, name, value)| json!({ "n": n, "name": name, "value": value })).collect();
    json!({ "n": bus.n, "recent": recent })
}

/// The messages as of the first one after `seen`.
async fn after(seen: f64) -> Value {
    loop {
        let woken = {
            let mut bus = BUS.lock().unwrap();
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
    let module = HostModule::new("bus")
        .declarations(DECLARATIONS)
        .function("post", |arguments| {
            let name = arguments.string(0)?.to_owned();
            post(name, arguments.get(1).map_or(Value::Null, to_json));
            Ok(HostValue::Null)
        })
        .async_function("after", |arguments| {
            let seen = arguments.get(0).map(to_json).and_then(|seen| seen.as_f64()).unwrap_or(-1.);
            Ok(async move { Ok(from_json(after(seen).await)) })
        });
    gpui_shell::export_module(module).expect("`bus` is not a reserved module name");
}

/// Passes on what the brain sends the views (the agent's `show`, files dropped on the Mac's window), from the moment
/// this app follows it: what was sent before is not for it.
pub fn follow(brain: Arc<Brain>, cx: &mut App) {
    cx.spawn(async move |cx| {
        // A failed wait is the connection going (a phone that slept): wait, and follow again from what is there now.
        let retry = || cx.background_executor().timer(std::time::Duration::from_secs(1));
        let (mut rev, mut seen) = loop {
            match brain.call("watch", json!({ "topic": "ui", "rev": 0 })).await {
                Ok(first) => break (first["rev"].as_u64().unwrap_or(0), first["value"]["n"].as_u64().unwrap_or(0)),
                Err(_) => retry().await,
            }
        };
        loop {
            let Ok(next) = brain.call("watch", json!({ "topic": "ui", "rev": rev })).await else {
                retry().await;
                // The brain may have started again, counting from the beginning: what it holds now is the start.
                if let Ok(first) = brain.call("watch", json!({ "topic": "ui", "rev": 0 })).await {
                    rev = first["rev"].as_u64().unwrap_or(0);
                    seen = first["value"]["n"].as_u64().unwrap_or(0);
                }
                continue;
            };
            rev = next["rev"].as_u64().unwrap_or(rev);
            for message in next["value"]["recent"].as_array().into_iter().flatten() {
                let n = message["n"].as_u64().unwrap_or(0);
                if n > seen {
                    post(message["name"].as_str().unwrap_or_default().to_owned(), message["value"].clone());
                }
            }
            seen = next["value"]["n"].as_u64().unwrap_or(seen);
        }
    })
    .detach();
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let before = BUS.lock().unwrap().n;
        post("open".into(), json!("diet"));
        post("back".into(), Value::Null);
        let seen = block_on(after(before as f64));
        assert_eq!(seen["n"], json!(before + 2));
        let names: Vec<_> = seen["recent"].as_array().unwrap().iter().filter(|m| m["n"].as_u64().unwrap() > before).map(|m| m["name"].clone()).collect();
        assert_eq!(names, [json!("open"), json!("back")]);
        // One that saw everything waits for the next.
        let waiting = std::thread::spawn(move || block_on(after((before + 2) as f64)));
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(!waiting.is_finished(), "nothing new: it waits");
        post("go".into(), json!({ "space": "life" }));
        let woken = waiting.join().unwrap();
        assert_eq!(woken["n"], json!(before + 3));
    }
}
