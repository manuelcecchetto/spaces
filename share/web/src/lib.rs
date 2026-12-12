//! A shared link: one space of the published app, drawn in a browser by the app's own renderer and script runtime.
//! The build is the same for every space. What it draws comes at run time: `boot.js` fetches the share that
//! `../share.py` exported (the space's scripts and their imports, its data as it was, its pictures, the fonts), hands
//! the binary files to `put_file`, and calls `run` with the rest. A live share would follow the data through the relay.
use std::{
    borrow::Cow,
    collections::HashMap,
    path::Path,
    sync::{Arc, Mutex},
};

use gpui::{App, AppContext, WindowAppearance, WindowOptions};
use gpui_component::{Root, Theme, ThemeMode};
use gpui_shell::{AppAssets, HostError, HostModule, HostValue, ShellRoot, ShellRuntime, plugin::PluginManifest};
use serde_json::Value;
use wasm_bindgen::{JsCast as _, prelude::*};

const ENTRY: &str = include_str!("entry.js");
const ROOT: &str = "/app";

/// The one thing QuickJS asks of its host in a browser: the time, in microseconds.
#[unsafe(no_mangle)]
pub extern "C" fn __rquickjs_host_now_us() -> f64 {
    js_sys::Date::now() * 1000.
}

/// And the time zone: minutes east of UTC at a moment (seconds since the epoch), the reader's, from `Date`.
#[unsafe(no_mangle)]
pub extern "C" fn __rquickjs_host_tz_offset_min(seconds: f64) -> f64 {
    -js_sys::Date::new(&wasm_bindgen::JsValue::from_f64(seconds * 1000.)).get_timezone_offset()
}

fn host(value: &Value) -> HostValue {
    match value {
        Value::Null => HostValue::Null,
        Value::Bool(it) => HostValue::Bool(*it),
        Value::Number(it) => HostValue::Number(it.as_f64().unwrap_or(0.)),
        Value::String(it) => HostValue::Str(it.clone()),
        Value::Array(items) => HostValue::Array(items.iter().map(host).collect()),
        Value::Object(fields) => HostValue::Object(fields.iter().map(|(name, value)| (name.clone(), host(value))).collect()),
    }
}

fn json(value: &HostValue) -> Value {
    match value {
        HostValue::Null => Value::Null,
        HostValue::Bool(it) => Value::Bool(*it),
        HostValue::Number(it) => serde_json::json!(it),
        HostValue::Str(it) => Value::String(it.clone()),
        HostValue::Array(items) => Value::Array(items.iter().map(json).collect()),
        HostValue::Object(fields) => Value::Object(fields.iter().map(|(name, value)| (name.clone(), json(value))).collect()),
        _ => Value::Null,
    }
}

fn dark(cx: &App) -> bool {
    matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark)
}

/// A file of the share, before `run`: a picture, an icon or a font, at its path in the page's memory.
#[wasm_bindgen]
pub fn put_file(path: &str, bytes: &[u8]) {
    cap_std::memory::insert(Path::new(path), bytes.to_vec());
}

/// Tells the page a step was reached (`window.spacesMark`), for measuring how long it took to draw.
fn mark(name: &str) {
    let global = js_sys::global();
    if let Ok(callback) = js_sys::Reflect::get(&global, &"spacesMark".into()) {
        if let Ok(callback) = callback.dyn_into::<js_sys::Function>() {
            drop(callback.call1(&global, &name.into()));
        }
    }
}

/// What the brain would hold: each topic's value and how often it changed, and who waits for the next change.
#[derive(Default)]
struct Topics {
    values: HashMap<String, (u64, Value)>,
    waiting: Vec<async_channel::Sender<()>>,
}

static TOPICS: Mutex<Option<Topics>> = Mutex::new(None);

/// A topic's value changed: what the relay would deliver from the Mac. Every view following it draws again.
#[wasm_bindgen]
pub fn push(topic: &str, value: &str) {
    let Ok(value) = serde_json::from_str(value) else { return };
    let mut topics = TOPICS.lock().unwrap();
    let topics = topics.get_or_insert_with(Topics::default);
    let rev = topics.values.get(topic).map_or(0, |(rev, _)| *rev) + 1;
    topics.values.insert(topic.to_owned(), (rev, value));
    for waiter in topics.waiting.drain(..) {
        drop(waiter.try_send(()));
    }
}

async fn watch(topic: String, seen: u64) -> Value {
    loop {
        let woken = {
            let mut topics = TOPICS.lock().unwrap();
            let topics = topics.get_or_insert_with(Topics::default);
            let (rev, value) = topics.values.get(&topic).cloned().unwrap_or((1, Value::Null));
            if rev > seen {
                return serde_json::json!({ "value": value, "rev": rev, "epoch": "web" });
            }
            let (waiter, woken) = async_channel::bounded(1);
            topics.waiting.push(waiter);
            woken
        };
        drop(woken.recv().await);
    }
}

/// Calls the page answers (`window.spacesCall(n, method, params)`), each waiting for `answer(n, value)`. A JS
/// promise cannot cross into a host function's future (it is not `Send`), so the answer comes back on a channel.
#[derive(Default)]
struct Calls {
    n: u64,
    waiting: HashMap<u64, async_channel::Sender<Value>>,
}

static CALLS: Mutex<Option<Calls>> = Mutex::new(None);

/// The page answered call `n` with `value` (JSON).
#[wasm_bindgen]
pub fn answer(n: f64, value: &str) {
    let value = serde_json::from_str(value).unwrap_or(Value::Null);
    let waiter = CALLS.lock().unwrap().as_mut().and_then(|calls| calls.waiting.remove(&(n as u64)));
    if let Some(waiter) = waiter {
        drop(waiter.try_send(value));
    }
}

/// Hands a call to the page's script; null when the page has no `spacesCall`.
async fn page_call(method: &str, params: &Value) -> Value {
    let global = js_sys::global();
    let Some(callback) = js_sys::Reflect::get(&global, &"spacesCall".into()).ok().and_then(|it| it.dyn_into::<js_sys::Function>().ok()) else {
        return Value::Null;
    };
    let (n, woken) = {
        let mut calls = CALLS.lock().unwrap();
        let calls = calls.get_or_insert_with(Calls::default);
        calls.n += 1;
        let (waiter, woken) = async_channel::bounded(1);
        calls.waiting.insert(calls.n, waiter);
        (calls.n, woken)
    };
    drop(callback.call3(&global, &JsValue::from_f64(n as f64), &method.into(), &params.to_string().into()));
    woken.recv().await.unwrap_or(Value::Null)
}

/// The brain a shared space talks to: it answers `watch` from the share's data, again whenever `push` changes a
/// topic, and hands everything else (writes, who is here) to the page's script, which talks to the relay.
fn brain(share: Value) -> HostModule {
    HostModule::new("brain").async_function("call", move |arguments| {
        let method = arguments.string(0)?.to_owned();
        let params = arguments.get(1).map(json).unwrap_or(Value::Null);
        let share = share.clone();
        Ok(async move {
            Ok(host(&match method.as_str() {
                "watch" => watch(params["topic"].as_str().unwrap_or_default().to_owned(), params["rev"].as_f64().unwrap_or(0.) as u64).await,
                // A value read once is the same packed value a follower gets.
                "data.get" => {
                    let topic = format!("data/{}", params["key"].as_str().unwrap_or_default());
                    TOPICS.lock().unwrap().as_ref().and_then(|topics| topics.values.get(&topic).map(|(_, value)| value.clone())).unwrap_or(Value::Null)
                }
                "share.what" => serde_json::json!({
                    "space": share["space"], "within": share["within"], "name": share["name"],
                    "page": share["page"], "id": share["id"], "title": share["title"], "previewed": share["previewed"],
                }),
                "share.drawn" => {
                    mark(params["what"].as_str().unwrap_or("drawn"));
                    Value::Null
                }
                _ => page_call(&method, &params).await,
            }))
        })
    })
}

/// Messages between the views of this page (`lib/bus.js`): a choice picked in one place redraws another.
#[derive(Default)]
struct Bus {
    n: u64,
    recent: Vec<Value>,
    waiting: Vec<async_channel::Sender<()>>,
}

fn bus() -> HostModule {
    let bus: Arc<Mutex<Bus>> = Arc::default();
    let posting = bus.clone();
    HostModule::new("bus")
        .function("post", move |arguments| {
            let mut bus = posting.lock().unwrap();
            bus.n += 1;
            let message = serde_json::json!({ "n": bus.n, "name": arguments.string(0)?, "value": arguments.get(1).map(json) });
            bus.recent.push(message);
            let excess = bus.recent.len().saturating_sub(64);
            bus.recent.drain(..excess);
            for waiter in bus.waiting.drain(..) {
                drop(waiter.try_send(()));
            }
            Ok(HostValue::Null)
        })
        .async_function("after", move |arguments| {
            let seen = arguments.number(0).unwrap_or(-1.);
            let bus = bus.clone();
            Ok(async move {
                loop {
                    let woken = {
                        let mut bus = bus.lock().unwrap();
                        if bus.n as f64 > seen {
                            return Ok(host(&serde_json::json!({ "n": bus.n, "recent": bus.recent })));
                        }
                        let (waiter, woken) = async_channel::bounded(1);
                        bus.waiting.push(waiter);
                        woken
                    };
                    drop(woken.recv().await);
                }
            })
        })
}

fn window_host() -> HostModule {
    let mut module = HostModule::new("host")
        .function("theme", |arguments| {
            let palettes = json(arguments.value(0)?);
            gpui_shell::with_current_app(|cx| {
                let dark = dark(cx);
                Theme::change(if dark { ThemeMode::Dark } else { ThemeMode::Light }, None, cx);
                let document = serde_json::json!({ "tokens": palettes[if dark { "dark" } else { "light" }] }).to_string();
                Theme::update(cx, |theme| {
                    if let Err(error) = theme.apply_semantic_config_str(&document) {
                        web_log(&format!("host.theme: {error}"));
                    }
                });
                gpui_shell::repaint_scripts(cx);
            });
            Ok(HostValue::Null)
        })
        .function("away", |_| Ok(HostValue::Bool(true)))
        .function("linked", |_| Ok(HostValue::Bool(true)))
        .function("reducedMotion", |_| Ok(HostValue::Bool(false)));
    for name in [
        "after", "backdrop", "connect", "connectFromClipboard", "connection", "disconnect", "forget", "haptic", "location", "menu", "open",
        "orientations", "phone", "photos", "pick", "pointer", "post", "ready", "reveal", "save", "scanPairing", "share", "show", "sides",
        "spaces", "switchTo", "tabBar", "tray",
    ] {
        module = module.function(name, |_| Ok(HostValue::Null));
    }
    module
}

fn boot(cx: &mut App, bundle: Value) -> anyhow::Result<()> {
    cap_std::memory::insert(&Path::new(ROOT).join("web-entry.js"), ENTRY.as_bytes().to_vec());

    // The fonts the share brought (`/fonts/*`): a page has none of the system's.
    let fonts: Vec<Cow<'static, [u8]>> = cap_std::memory::list(Path::new("/fonts"))
        .into_iter()
        .filter_map(|(name, _)| cap_std::memory::read(&Path::new("/fonts").join(name)))
        .map(Cow::Owned)
        .collect();
    cx.text_system().add_fonts(fonts)?;

    let components = gpui_shell::components::components().map_err(|error| anyhow::anyhow!("{error}"))?;
    gpui_shell::init_with_components(cx, &components);
    gpui_shell::export_module(brain(bundle.clone()));
    gpui_shell::export_module(bus());
    gpui_shell::export_module(window_host());
    gpui_shell::set_storage_path("/data/store.json".into());
    let root = Path::new(ROOT);
    let manifest = PluginManifest::read(root).map_err(|error| anyhow::anyhow!("{error}"))?;
    gpui_shell::set_capabilities(manifest.capabilities(root, Path::new("/data")));

    let runtime = ShellRuntime::new_with_components(cx, components)?;
    runtime.set_editor_files(false);
    let application = runtime.load_application(root, "web-entry.js")?;
    cx.open_window(WindowOptions::default(), move |window, cx| {
        let view = runtime.mount_application(&application, window, cx).expect("the space mounts");
        let shell = cx.new(|cx| ShellRoot::new(view.into(), window, cx));
        cx.new(|cx| Root::new(shell, window, cx))
    })?;
    Ok(())
}

/// Draws the share, once `put_file` was given its binary files: `share` is its `share.json`.
#[wasm_bindgen]
pub fn run(share: &str) {
    gpui_platform::web_init();
    let bundle: Value = match serde_json::from_str(share) {
        Ok(bundle) => bundle,
        Err(error) => return web_log(&format!("spaces: the share is not JSON: {error}")),
    };
    gpui_platform::single_threaded_web().with_assets(AppAssets::new(ROOT.into())).run(move |cx: &mut App| {
        if let Err(error) = boot(cx, bundle) {
            web_log(&format!("spaces: {error:#}"));
        }
    });
}

fn web_log(text: &str) {
    js_sys::Reflect::get(&js_sys::global(), &"console".into())
        .ok()
        .and_then(|console| js_sys::Reflect::get(&console, &"error".into()).ok().map(|log| (console, log)))
        .map(|(console, log)| js_sys::Function::from(log).call1(&console, &text.into()));
}
