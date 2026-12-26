//! A phone-sized checker, never a side of the person's window. One disposable process,
//! one script runtime and one private topic store. No Brain, pairing, files or media.
use std::collections::BTreeMap;
use std::io::{BufRead, Read};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use gpui_kit::*;
use gpui_shell::{HostError, HostModule, HostValue};
use serde_json::{Value, json};

use crate::module::{from_json, to_json};

pub fn requested(entries: &[String]) -> bool {
    entries == ["--phone-preview"] || entries == ["--phone-window"]
}

#[derive(Default)]
struct Topic {
    value: Value,
    revision: u64,
    waiting: Vec<async_channel::Sender<Value>>,
}

impl Topic {
    fn snapshot(&self) -> Value {
        json!({"value": self.value, "rev": self.revision + 1})
    }

    fn set(&mut self, value: Value) {
        self.value = value;
        self.revision += 1;
        let snapshot = self.snapshot();
        for sender in self.waiting.drain(..) {
            let _ = sender.try_send(snapshot.clone());
        }
    }
}

#[derive(Default)]
pub struct Preview {
    topics: BTreeMap<String, Topic>,
    here: Value,
    ready: bool,
}

impl Preview {
    // Only the ordinary record operations are simulated. No fallback to a live method.
    fn call(&mut self, method: &str, params: &Value) -> Result<Value, HostError> {
        let key = params["key"].as_str().unwrap_or_default();
        let topic = format!("data/{key}");
        match method {
            "ui.emit" if params["name"] == "here" => self.here = params["value"].clone(),
            "data.get" => return Ok(self.topics.get(&topic).map(|t| t.value.clone()).unwrap_or_default()),
            "data.keys" => {
                let prefix = params["prefix"].as_str().unwrap_or_default();
                let mut keys = Vec::new();
                for (topic, t) in &self.topics {
                    if let Some(key) = topic.strip_prefix("data/") {
                        if !t.value.is_null() && key.starts_with(prefix) {
                            keys.push(json!({"key": key, "size": t.value.to_string().len(), "by": null, "at": null}));
                        }
                    }
                }
                return Ok(json!(keys));
            }
            "data.set" | "data.delete" => self.topics.entry(topic).or_default().set(params["value"].clone()),
            "data.add" | "data.edit" | "data.insert" => {
                let t = self.topics.entry(topic).or_default();
                let (value, result) = changed(&t.value, method, params)?;
                t.set(value);
                return Ok(result);
            }
            "data.commit" => return self.commit(params),
            _ => return Err(HostError::new(format!("{method} is unavailable in Phone Preview"))),
        }
        Ok(Value::Null)
    }

    /// As `commitData` in brain/src/data.ts: everything compared, then every write, or none.
    fn commit(&mut self, params: &Value) -> Result<Value, HostError> {
        let none = vec![];
        let held = |key: &Value| self.topics.get(&format!("data/{}", key.as_str().unwrap_or_default())).map(|t| t.value.clone()).unwrap_or_default();
        let mut conflicts = vec![];
        for one in params["expect"].as_array().unwrap_or(&none) {
            let now = held(&one["key"]);
            if one.get("id").is_none() {
                if now != one["value"] {
                    conflicts.push(json!({"key": one["key"], "now": now}));
                }
                continue;
            }
            let found: Vec<&Value> = now.as_array().unwrap_or(&none).iter().filter(|record| record["id"] == one["id"]).collect();
            let same = |record: &Value| one["fields"].as_object().is_none_or(|fields| fields.iter().all(|(field, was)| record[field] == *was));
            if found.len() != 1 || !same(found[0]) {
                conflicts.push(json!({"key": one["key"], "id": one["id"], "now": found.first()}));
            }
        }
        let mut values: BTreeMap<String, Value> = BTreeMap::new();
        for write in params["writes"].as_array().filter(|_| conflicts.is_empty()).unwrap_or(&none) {
            let key = write["key"].as_str().ok_or_else(|| HostError::new("each write names its key"))?;
            let value = values.get(key).cloned().unwrap_or_else(|| held(&write["key"]));
            let next = if let Some(set) = write.get("set") {
                set.clone()
            } else if let Some(record) = write.get("insert") {
                let there = value.as_array().and_then(|list| list.iter().find(|one| one["id"] == record["id"]));
                if let Some(there) = there {
                    conflicts.push(json!({"key": key, "id": record["id"], "now": there}));
                    continue;
                }
                changed(&value, "data.insert", &json!({"record": record}))?.0
            } else if let Some(edits) = write.get("edit") {
                changed(&value, "data.edit", &json!({"edits": edits}))?.0
            } else {
                changed(&value, "data.add", &json!({"records": write["add"]}))?.0
            };
            values.insert(key.to_owned(), next);
        }
        if !conflicts.is_empty() {
            return Ok(json!({"ok": false, "conflicts": conflicts}));
        }
        values.retain(|key, value| held(&json!(key)) != *value);
        let keys: Vec<String> = values.keys().cloned().collect();
        for (key, value) in values {
            self.topics.entry(format!("data/{key}")).or_default().set(value);
        }
        Ok(json!({"ok": true, "changed": keys}))
    }
}

/// A list after `data.add`, `data.edit` or `data.insert`, and what the call answers.
fn changed(list: &Value, method: &str, params: &Value) -> Result<(Value, Value), HostError> {
    let mut records = if list.is_null() { vec![] } else { list.as_array().ok_or_else(|| HostError::new("expected a list"))?.clone() };
    let result = if method == "data.add" {
        records.extend_from_slice(params["records"].as_array().ok_or_else(|| HostError::new("expected records"))?);
        json!(records.len())
    } else if method == "data.insert" {
        let new = !records.iter().any(|record| record["id"] == params["record"]["id"]);
        if new {
            records.push(params["record"].clone());
        }
        json!(new)
    } else {
        let edits = &params["edits"];
        let edits = edits.as_array().map(Vec::as_slice).unwrap_or(std::slice::from_ref(edits));
        let mut count = 0;
        records.retain_mut(|record| {
            let Some(id) = record["id"].as_str() else { return true };
            let Some(edit) = edits.iter().rev().find(|e| e["id"] == id) else { return true };
            if edit["remove"] == true {
                count += 1;
                return false;
            }
            let before = record.clone();
            if let Some(fields) = edit["set"].as_object() {
                for (field, value) in fields {
                    if field == "id" {
                        continue;
                    }
                    if value.is_null() {
                        record.as_object_mut().unwrap().remove(field);
                    } else {
                        record[field] = value.clone();
                    }
                }
            }
            if *record != before {
                count += 1;
            }
            true
        });
        json!(count)
    };
    Ok((Value::Array(records), result))
}

type State = Arc<Mutex<Preview>>;

/// The functions of `native` (src/native.rs) that answer at once.
const NATIVE: [&str; 16] = [
    "menus", "dockBadge", "dockMenu", "recentDocument", "closeWindow", "placeWindow", "windows", "windowProps", "trayItem",
    "trayMenu", "writeClipboard", "readClipboard", "sound", "accentColor", "openAtLogin", "hotkeys",
];

pub fn modules(directory: &Path, visible: bool) -> anyhow::Result<State> {
    let topics: BTreeMap<String, Value> = serde_json::from_slice(&std::fs::read(directory.join("topics.json"))?)?;
    let state = State::default();
    for (name, value) in topics {
        state.lock().unwrap().topics.entry(name).or_default().value = value;
    }
    let ready = state.clone();
    gpui_shell::export_module(
        crate::theme::themed(None)
            .function("phone", |_| Ok(crate::theme::phone_edges(crate::theme::IPHONE)))
            .function("reducedMotion", move |_| Ok(HostValue::Bool(!visible)))
            .function("ready", move |_| {
                ready.lock().unwrap().ready = true;
                Ok(HostValue::Null)
            })
            .function("connection", |_| Ok(HostValue::Null))
            .function("backdrop", |_| Ok(HostValue::Null))
            .function("orientations", |_| Ok(HostValue::Null))
            .async_function("photos", |_| Ok(async { Ok(HostValue::Array(vec![])) })),
    )?;
    // What the Mac's own surfaces offer does nothing on a phone; without the module, a view that imports it does not load.
    let mut native = HostModule::new("native");
    for name in NATIVE {
        native = native.function(name, |_| Ok(HostValue::Null));
    }
    gpui_shell::export_module(native.async_function("openWindow", |_| Ok(async { Ok(HostValue::Null) })))?;
    let store = state.clone();
    gpui_shell::export_module(HostModule::new("brain").async_function("call", move |args| {
        let method = args.string(0)?;
        let params = args.get(1).map(to_json).unwrap_or_default();
        let mut store = store.lock().unwrap();
        let (send, receive) = async_channel::bounded(1);
        if method == "watch" {
            let t = store.topics.entry(params["topic"].as_str().unwrap_or_default().into()).or_default();
            if params["rev"] == t.revision + 1 {
                t.waiting.retain(|s| !s.is_closed());
                t.waiting.push(send);
            } else {
                let _ = send.try_send(t.snapshot());
            }
        } else {
            let _ = send.try_send(store.call(method, &params)?);
        }
        Ok(async move { Ok(from_json(receive.recv().await.unwrap_or_default())) })
    }))?;
    Ok(state)
}

// The component registry installs its own title bar even for an untitled window.
// Retain the same Root for inputs but choose the phone's content bounds ourselves.
pub fn open(
    state: State,
    runtime: std::rc::Rc<gpui_shell::ShellRuntime>,
    directory: PathBuf,
    visible: bool,
    cx: &mut App,
) -> anyhow::Result<()> {
    let (width, height) = crate::kernel::PHONE;
    // Bounds::centered clips even a hidden window to the Mac's available height.
    // The test surface is always 1:1. Scale a visible one down to fit above the Dock.
    let mut zoom = 1.0_f32;
    if visible && let Some(display) = cx.primary_display() {
        let room = display.visible_bounds().size;
        zoom = zoom.min((f32::from(room.height) - 52.) / height as f32).min(f32::from(room.width) / width as f32).max(0.25);
    }
    let bounds = size(px(width as f32 * zoom), px(height as f32 * zoom));
    let frame = if visible { Bounds::centered(None, bounds, cx) } else { Bounds { origin: point(px(-30000.), px(-30000.)), size: bounds } };
    let options = WindowOptions {
        show: visible,
        focus: visible,
        is_resizable: false,
        kind: if visible { WindowKind::Normal } else { WindowKind::PopUp },
        window_bounds: Some(WindowBounds::Windowed(frame)),
        titlebar: visible.then(|| TitlebarOptions { title: Some("Phone Preview · Temporary data".into()), ..Default::default() }),
        ..Default::default()
    };
    let handle = cx.open_window(options, |window, cx| {
        let view = runtime.try_load(&directory, window, cx).unwrap_or_else(|e| {
            eprintln!("Phone Preview: {e:#}");
            std::process::exit(1)
        });
        cx.new(|cx| gpui_kit::component::Root::new(view, window, cx))
    })?;
    if visible {
        // Initial bounds on macOS include the title bar; resize takes the content size.
        handle.update(cx, |_, w, cx| {
            if w.viewport_size() != bounds {
                w.resize(bounds);
            }
            w.set_zoom(zoom, cx);
        })?;
    }
    serve(state, handle.into(), directory, cx);
    Ok(())
}

// The parent owns the pipe. Closing the window or losing the parent ends even a busy checker.
fn serve(state: State, handle: AnyWindowHandle, directory: PathBuf, cx: &mut App) {
    cx.on_window_closed(|_, _| std::process::exit(0)).detach();
    let (send, commands) = async_channel::bounded(1);
    std::thread::spawn(move || {
        let mut input = std::io::stdin().lock();
        loop {
            let mut line = String::new();
            if input.by_ref().take(65537).read_line(&mut line).is_err()
                || !line.ends_with('\n')
                || line.len() > 65536
                || send.send_blocking(line).is_err()
            {
                std::process::exit(0);
            }
        }
    });
    cx.spawn(async move |cx| {
        for _ in 0..150 {
            if state.lock().unwrap().ready {
                break;
            }
            cx.background_executor().timer(Duration::from_millis(20)).await;
        }
        if !state.lock().unwrap().ready {
            eprintln!("Phone Preview: the window did not finish loading");
            std::process::exit(1);
        }
        while let Ok(line) = commands.recv().await {
            let result = picture(&line, handle, &directory, cx).await;
            let response = match result {
                Ok(()) => {
                    let state = state.lock().unwrap();
                    let changed: Vec<_> =
                        state.topics.iter().filter(|(_, t)| t.revision > 0).filter_map(|(k, _)| k.strip_prefix("data/")).collect();
                    json!({"here": state.here, "changed": changed})
                }
                Err(error) => json!({"error": error.to_string()}),
            };
            println!("phone-preview {response}");
        }
    })
    .detach();
}

fn pause(step: &Value) -> anyhow::Result<u64> {
    anyhow::ensure!(step["tray"] != true, "not a phone input");
    let ms = step["ms"].as_u64().unwrap_or(240);
    anyhow::ensure!(ms <= 2000, "input takes at most 2 seconds");
    Ok(match step["type"].as_str().unwrap_or_default() {
        "wait" => ms,
        "swipe" => ms + 160,
        "click" | "move" | "down" | "up" | "drag" | "touch" | "scroll" => 140,
        "text" if step["text"].as_str().is_some_and(|s| s.len() <= 2048) => 140,
        "key"
            if matches!(step["keystroke"].as_str(), Some("enter" | "backspace" | "escape" | "tab" | "up" | "down" | "left" | "right")) =>
        {
            140
        }
        _ => anyhow::bail!("unsupported phone input"),
    })
}

async fn picture(line: &str, handle: AnyWindowHandle, directory: &Path, cx: &mut AsyncApp) -> anyhow::Result<()> {
    let steps: Vec<Value> = serde_json::from_str(line)?;
    anyhow::ensure!(steps.len() <= 40, "at most 40 steps");
    let delays = steps.iter().map(pause).collect::<anyhow::Result<Vec<_>>>()?;
    anyhow::ensure!(delays.iter().sum::<u64>() <= 12000, "split this input into shorter batches");
    for (step, delay) in steps.iter().zip(delays) {
        if step["type"] != "wait" {
            handle.update(cx, |_, window, cx| {
                window.draw(cx).clear(cx);
                crate::dev::play(step, window, cx);
            })?;
        }
        cx.background_executor().timer(Duration::from_millis(delay)).await;
    }
    // Occluded windows get no display ticks. Lay out the first frame and follow-up
    // invalidations before reading the surface, even on requests without input.
    for delay in [30, 60, 180] {
        handle.update(cx, |_, window, cx| window.draw(cx).clear(cx))?;
        cx.background_executor().timer(Duration::from_millis(delay)).await;
    }
    handle.update(cx, |_, window, cx| -> anyhow::Result<()> {
        window.draw(cx).clear(cx);
        window.render_to_image()?.save(directory.join("phone.png"))?;
        Ok(())
    })?
}

#[cfg(test)]
mod tests {
    use super::{Preview, pause};
    use gpui_kit::{ClipboardItem, TestAppContext};
    use serde_json::json;

    #[test]
    fn only_phone_input() {
        for kind in ["link", "drop", "paste", "panic", "tray", "other"] {
            assert!(pause(&json!({"type":kind})).is_err());
        }
        assert!(pause(&json!({"type":"click","tray":true})).is_err());
        assert!(pause(&json!({"type":"key","keystroke":"cmd-v"})).is_err());
        assert!(pause(&json!({"type":"swipe","ms":60000})).is_err());
        assert!(pause(&json!({"type":"swipe","ms":300})).is_ok());
    }

    #[test]
    fn records_and_watchers_are_private() {
        let mut a = Preview::default();
        let mut b = Preview::default();
        let key = json!({"key":"a/list"});
        assert_eq!(a.call("data.add", &json!({"key":"a/list","records":[{"id":"a","x":1},{"id":"b"}]})).unwrap(), 2);
        let (send, receive) = async_channel::bounded(1);
        a.topics.get_mut("data/a/list").unwrap().waiting.push(send);
        let edits = json!({"key":"a/list","edits":[{"id":"a","set":{"id":"b","x":null,"done":true}},{"id":"b","remove":true}]});
        assert_eq!(a.call("data.edit", &edits).unwrap(), 2);
        let expected = json!([{"id":"a","done":true}]);
        assert_eq!(receive.try_recv().unwrap(), json!({"rev":3,"value":expected}));
        assert_eq!(a.call("data.get", &key).unwrap(), expected);
        assert!(b.call("data.get", &key).unwrap().is_null());
        let commit = |was: serde_json::Value| json!({"expect":[{"key":"a/list","id":"a","fields":{"done":was}}],"writes":[{"key":"a/list","edit":{"id":"a","remove":true}},{"key":"a/n","set":1}]});
        let refused = json!({"ok":false,"conflicts":[{"key":"a/list","id":"a","now":{"id":"a","done":true}}]});
        assert_eq!(a.call("data.commit", &commit(json!(null))).unwrap(), refused);
        assert!(a.call("data.get", &json!({"key":"a/n"})).unwrap().is_null());
        assert_eq!(a.call("data.commit", &commit(json!(true))).unwrap(), json!({"ok":true,"changed":["a/list","a/n"]}));
        assert_eq!(a.call("data.get", &key).unwrap(), json!([]));
        assert_eq!(a.call("data.insert", &json!({"key":"a/list","record":{"id":"c"}})).unwrap(), true);
        assert_eq!(a.call("data.insert", &json!({"key":"a/list","record":{"id":"c"}})).unwrap(), false);
        for method in ["app.publish", "updates.run", "agent.run", "files.pick", "phone.open", "chat.send", "connections.action"] {
            assert!(a.call(method, &key).is_err());
        }
    }

    #[gpui_kit::test]
    fn native_controls_cannot_leave_the_preview(cx: &mut TestAppContext) {
        cx.write_to_clipboard(ClipboardItem::new_string("outside".into()));
        cx.update(|app| {
            assert!(app.read_from_clipboard().is_some());
            app.block_clipboard_and_links();
            assert!(app.read_from_clipboard().is_none());
            app.write_to_clipboard(ClipboardItem::new_string("inside".into()));
            app.open_url("https://example.invalid/");
        });
        assert!(cx.opened_url().is_none());
        assert_eq!(cx.read_from_clipboard().unwrap().text().as_deref(), Some("outside"));
    }
}
