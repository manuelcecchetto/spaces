//! The part of the app that scripts cannot change: the window, the script runtime, the link to the brain, and the way
//! back when a script breaks.
//!
//! Everything the window draws comes from the published copy of the app (see `brain/src/app.ts`). The kernel mounts
//! its entry, mounts it again when the brain publishes a new copy, and keeps the last one that loaded when a new one
//! does not. If nothing ever loaded, it draws the one screen that is its own: what went wrong, and two ways back.

use std::{
    borrow::Cow,
    path::{Path, PathBuf},
    rc::Rc,
    sync::Arc,
};

use anyhow::{Context as _, anyhow};
use gpui_kit::component::{
    ActiveTheme as _, Disableable as _, Root, StyledExt as _, WindowExt as _,
    button::{Button, ButtonVariants as _},
    h_flex,
    v_flex,
};
use gpui_kit::*;
use gpui_kit::prelude::FluentBuilder;
use gpui_shell::{AppAssets, FrozenComponentRegistry, ScriptView, ShellRoot, ShellRuntime, plugin::PluginManifest};
use serde_json::{Value, json};

use crate::{
    brain::Brain,
    dev, files, log, look,
    sides::{self, Side},
    theme,
};

actions!(
    spaces,
    [Quit, UndoLastChange, ResetApp, ReloadApp, ShowIntroduction, About, Hide, HideOthers, ShowAll, Minimize, Zoom, ConnectFromClipboard, Disconnect]
);

/// The entry the stage mounts: one space alone, for the agent's `look` (see `follow_stage`).
const STAGE: &str = "look.js";
/// A phone stage's size in points: an iPhone 17 Pro, standing.
pub(crate) const PHONE: (f64, f64) = (402., 874.);
/// The most steps of input one look plays, and how long each is given to be drawn, in milliseconds.
const STEPS: usize = 40;
const STEP_PAUSE: u64 = 180;

/// What a stage holds: the app's `look.js` at its whole height, measured as it is laid out, in a window one sheet
/// high. The content is moved up a page at a time between pictures, so a tall space is pictured whole, page by page.
struct Stage {
    content: AnyView,
    /// How tall the space is, in points.
    height: Rc<std::cell::Cell<f32>>,
    /// How far the content is moved up, in points.
    offset: f32,
}

impl Render for Stage {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        let height = self.height.clone();
        div().size_full().overflow_hidden().child(
            div()
                .w_full()
                .relative()
                .top(px(-self.offset))
                .on_children_prepainted(move |bounds, _, _| {
                    if let Some(bounds) = bounds.first() {
                        height.set(f32::from(bounds.size.height));
                    }
                })
                .child(self.content.clone()),
        )
    }
}

/// What a stage shows when the app could not be mounted in it.
struct Blank;

impl Render for Blank {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        div()
    }
}

/// The other computer whose Spaces the window shows now, by its name; `None` while it shows this computer's own.
pub fn connected_to() -> Option<String> {
    sides::shown().filter(|side| !side.here).map(|side| side.name())
}

/// The app's identity to the system: its bundle id on a Mac, its AppUserModelID on Windows (notifications, the
/// taskbar), the same string.
pub const IDENTITY: &str = "dev.pigna.spaces";

/// Development: a source directory to run instead of the published copy, mounted again on every change to it.
/// `SPACES_DEV_APP=seed` runs the original app straight from the repository.
fn dev_app() -> Option<PathBuf> {
    let source = PathBuf::from(std::env::var_os("SPACES_DEV_APP")?);
    crate::paths::real(&source).ok()
}

/// Changes whenever a file of the directory is written, added or removed. The runtime's own generated files and
/// hidden directories do not count.
fn source_stamp(directory: &Path) -> (usize, u128) {
    let mut stamp = (0, 0);
    let Ok(entries) = std::fs::read_dir(directory) else { return stamp };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with('.') || name == "node_modules" || name == "gpui-kit.d.ts" || name == "jsconfig.json" {
            continue;
        }
        let Ok(metadata) = entry.metadata() else { continue };
        if metadata.is_dir() {
            let inner = source_stamp(&entry.path());
            stamp = (stamp.0 + inner.0, stamp.1 + inner.1);
        } else if let Ok(modified) = metadata.modified()
            && let Ok(since) = modified.duration_since(std::time::UNIX_EPOCH)
        {
            stamp = (stamp.0 + 1, stamp.1 + since.as_nanos());
        }
    }
    stamp
}

/// Every Lucide icon as `icons/<name>.svg`, what the person uploaded as `uploads/<file>`, then the published app's
/// own files. A path a script named starts with its side (`@<side>/`, `sides::of_path`): each Spaces the window can
/// show has its own app and uploads, and a path without one is of the side in sight.
struct Assets;

/// What the window draws its icons and pictures from, for a native piece that draws one too (`phone.rs`).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn assets() -> impl AssetSource {
    Assets
}

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        let (side, path) = sides::of_path(path);
        if let Ok(Some(found)) = gpui_kit::assets::AllAssets.load(path) {
            return Ok(Some(found));
        }
        let Some(side) = side else { return Ok(None) };
        // Uploads are in the home, not in the app: a publish replaces the app's directory as a whole.
        if let Some(file) = path.strip_prefix("uploads/") {
            let uploads = side.home.join("uploads");
            // `uploads/tile/<file>` is the square cut of a picture, kept beside the uploads.
            let (directory, file) = match file.strip_prefix("tile/") {
                Some(file) => (uploads.join(".tile"), file),
                None => (uploads.clone(), file),
            };
            let plain = !file.is_empty() && !file.starts_with('.') && !file.contains(['/', '\\']);
            if !plain {
                return Ok(None);
            }
            if let Ok(bytes) = std::fs::read(directory.join(file)) {
                return Ok(Some(Cow::Owned(bytes)));
            }
            // A picture made since a paired computer's uploads were copied is fetched from it now.
            if side.here {
                return Ok(None);
            }
            let relative = if directory == uploads { file.to_owned() } else { format!(".tile/{file}") };
            return Ok(crate::mirror::upload(&side.brain, &uploads, &relative).map(Cow::Owned));
        }
        AppAssets::new(side.files()).load(path)
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let (side, path) = sides::of_path(path);
        let mut all = gpui_kit::assets::AllAssets.list(path).unwrap_or_default();
        if let Some(side) = side {
            all.extend(AppAssets::new(side.files()).list(path)?);
        }
        Ok(all)
    }
}

pub struct Kernel {
    /// The runtime of the copy shown. Each copy of the app is loaded into a runtime of its own (`fresh`), which is
    /// freed with the copy's last view: a runtime never unloads a module, so one runtime for every publish kept every
    /// copy of the app's scripts until the app quit (`telemetry.rs`, 2026-11-22).
    runtime: Rc<ShellRuntime>,
    /// What a fresh runtime is made with.
    components: FrozenComponentRegistry,
    /// The runtime of the copy loaded hidden, until it takes the window.
    incoming_runtime: Option<Rc<ShellRuntime>>,
    /// Since when a new copy waits for a dialog of the shown one to close (`take_over`).
    dialog_wait: Option<std::time::Instant>,
    /// Whether a mouse button is held on the window (`take_over` waits for it).
    pressing: bool,
    /// The window's root, where the scripts' dialogs are open (`take_over`).
    shell: Option<WeakEntity<ShellRoot>>,
    /// The Spaces the window shows (`sides.rs`): this computer's own, or a paired computer's. `brain` and `home` are
    /// its own, kept beside it for what the window does with them.
    side: Arc<Side>,
    brain: Arc<Brain>,
    home: PathBuf,
    content: Option<Entity<ScriptView>>,
    /// A copy loaded anew that is drawn hidden until it says it is ready, then takes `content`'s place: the count it
    /// was mounted at, and the side it is of. After a publish that is the side shown; when the person picked another
    /// Spaces it is that one, and taking the window is the swap (`show_side`).
    incoming: Option<(Entity<ScriptView>, u64, Arc<Side>)>,
    /// Counts the copies mounted, so a late signal from one that was replaced does nothing.
    mounted: u64,
    /// Why there is no content.
    problem: Option<SharedString>,
    /// A way back is running.
    recovering: bool,
    /// The brain stopped and is not started again (`Brain::supervised`): the window says so over what it shows.
    stopped: bool,
    /// Tells the app the window's size once it has stopped changing.
    sizing: Option<Task<()>>,
    /// On a phone: since when it waits for the app, and the task that draws the wait again (`watch_phone`).
    waiting_since: Option<std::time::Instant>,
    waiting_poll: Option<Task<()>>,
    /// The ring is in what was just drawn (`ring.rs`): the next frame is asked for, so it goes on turning.
    turning: bool,
    phone_chats: bool,
    recent_limit: usize,
    /// On a phone: why the last scan could not open the camera, under the button.
    scan_problem: Option<SharedString>,
    /// The panel under the Spaces icon in the menu bar, while it is open (`tray.rs`).
    #[cfg(target_os = "macos")]
    tray: Option<AnyWindowHandle>,
    /// When the panel last closed, so the click on the icon that closed it (the panel lost the keyboard first) does
    /// not open it again (`toggle_tray`).
    #[cfg(target_os = "macos")]
    tray_closed: Option<std::time::Instant>,
}

/// Starts this computer's own brain when its Spaces is shown or was used before (`start_side`); once, and it is
/// asked first thing at start (`run`), so Node loads while the window and the runtime are made.
fn wake_own(side: &Arc<Side>) {
    if side.here
        && (side.shown() || side.home.join("app").is_dir())
        && let Err(error) = side.brain.wake()
    {
        eprintln!("spaces: {error:#}");
        if side.shown() {
            std::process::exit(1);
        }
    }
}

/// Whether the wait shows only a spinner (the first seconds of reaching the Mac): no button under it yet.
fn busy_only(copying: bool, title: &str) -> bool {
    copying || title.is_empty()
}

/// The colours of the screens a phone draws before it has a copy of the app to draw with (the welcome, the wait for
/// the Mac, the scan button): the system's own greys, in one place. Once a copy is there, the app's `theme.js` draws
/// everything; these screens come before any script exists, so they cannot be scripts.
struct Paper {
    fg: Rgba,
    muted: Rgba,
    faint: Rgba,
    line: Rgba,
    /// What a quiet button is filled with.
    quiet: Rgba,
    paper: Rgba,
}

impl Paper {
    fn of(dark: bool) -> Self {
        if dark {
            Self { fg: rgb(0xf5f5f7), muted: rgb(0xa1a1a6), faint: rgb(0x6e6e73), line: rgb(0x2c2c2e), quiet: rgb(0x1c1c1e), paper: rgb(0x000000) }
        } else {
            Self { fg: rgb(0x1d1d1f), muted: rgb(0x6e6e73), faint: rgb(0xa1a1a6), line: rgb(0xe5e5ea), quiet: rgb(0xf2f2f7), paper: rgb(0xffffff) }
        }
    }
}

#[cfg(target_os = "macos")]
thread_local! {
    /// The main window, for the Dock's reopen to bring back once its red button put it away (`run`).
    static MAIN: std::cell::Cell<Option<AnyWindowHandle>> = const { std::cell::Cell::new(None) };
}

/// How long a phone's app is away before its connection to the Mac is not trusted any more.
const ASLEEP: std::time::Duration = std::time::Duration::from_secs(20);
/// How long a phone back from a shorter absence waits for its Mac to answer before it connects anew (`probe`).
const PROBE: std::time::Duration = std::time::Duration::from_secs(4);

fn time_away(since: &mut Option<std::time::Instant>, phase: AppLifecyclePhase, now: std::time::Instant) -> Option<std::time::Duration> {
    match phase {
        AppLifecyclePhase::Background | AppLifecyclePhase::Disconnected => { since.get_or_insert(now); None }
        AppLifecyclePhase::Foreground => since.take().map(|start| now.duration_since(start)),
        _ => None,
    }
}

#[cfg(test)]
mod lifecycle_tests {
    #[test]
    fn phone_recents_show_only_main_conversations() {
        let rows = super::recent_chats(&serde_json::json!([
            {"id":4,"title":"Train","updatedAt":9}, {"id":5,"parent":4}, {"id":6,"archived":18}, {"title":"missing"}
        ]));
        assert_eq!(rows.len(), 1);
        assert_eq!((rows[0].id, rows[0].title.as_str(), rows[0].updated), (4, "Train", 9));
    }

    use super::{time_away, AppLifecyclePhase::*};
    use std::time::{Duration, Instant};

    #[test]
    fn inactivity_is_not_sleep_and_foreground_recovers_only_once() {
        let t = Instant::now();
        let later = t + Duration::from_secs(30);
        let mut since = None;
        assert_eq!(time_away(&mut since, Inactive, t), None);
        assert_eq!(time_away(&mut since, Active, later), None);
        assert_eq!(since, None);
        time_away(&mut since, Background, t);
        time_away(&mut since, Disconnected, later);
        assert_eq!(time_away(&mut since, Foreground, later), Some(Duration::from_secs(30)));
        assert_eq!(time_away(&mut since, Active, later), None);
    }
}

impl Kernel {
    fn new(runtime: Rc<ShellRuntime>, components: FrozenComponentRegistry, side: Arc<Side>, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_window_appearance(window, |_, _, cx| theme::apply(cx)).detach();
        cx.observe_window_bounds(window, |this, window, cx| this.sized(window, cx)).detach();
        if !crate::DESKTOP {
            theme::keep_safe_area(window);
        }
        // A system overlay makes the scene inactive without putting it to sleep.
        if !crate::DESKTOP {
            let mut background = None;
            cx.on_app_lifecycle(move |phase, cx| {
                if let Some(absence) = time_away(&mut background, phase, std::time::Instant::now()) {
                    for side in sides::all() {
                        if absence >= ASLEEP { side.brain.drop_link(); }
                        else { Self::probe(side.brain.clone(), cx); }
                    }
                }
            }).detach();
        }
        cx.observe_window_activation(window, move |this, window, cx| {
            let active = window.is_window_active();
            // Notifications may have been allowed or turned off in System Settings while the window was behind it.
            // The brain is told too: the agent notifies only a person who is not looking (`seed/brain/alerts.mjs`).
            this.tell_active(active, cx);
            if crate::DESKTOP {
                // A desktop's connections do not sleep.
                if active && sides::here().is_some() {
                    crate::notify::check();
                }
            }
        })
        .detach();
        // AppKit's appearance and WebKit backdrop are not on a phone.
        if crate::DESKTOP {
            crate::backdrop::adopt(window);
        }
        let this = Self {
            runtime,
            components,
            incoming_runtime: None,
            dialog_wait: None,
            pressing: false,
            shell: None,
            brain: side.brain.clone(),
            home: side.home.clone(),
            side,
            content: None,
            incoming: None,
            mounted: 0,
            problem: None,
            recovering: false,
            stopped: false,
            sizing: None,
            waiting_since: None,
            waiting_poll: Some(Self::watch_phone(cx)),
            turning: false,
            phone_chats: false,
            recent_limit: 100,
            scan_problem: None,
            #[cfg(target_os = "macos")]
            tray: None,
            #[cfg(target_os = "macos")]
            tray_closed: None,
        };
        for side in sides::all() {
            this.start_side(side, window, cx);
        }
        this.tell_active(window.is_window_active(), cx);
        this
    }

    /// Asks a paired computer's brain something small, and connects anew when no answer, of any kind, comes within
    /// `PROBE`: its connection is held by a network path that is gone.
    fn probe(brain: Arc<Brain>, cx: &mut App) {
        if !brain.away() || !brain.connected() {
            return;
        }
        let answered = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let request = brain.call("remote.me", Value::Null);
        let heard = answered.clone();
        cx.background_spawn(async move {
            // An error is an answer too (an older Mac without the method): the connection is alive.
            let _ = request.await;
            heard.store(true, std::sync::atomic::Ordering::Relaxed);
        })
        .detach();
        let timer = cx.background_executor().timer(PROBE);
        cx.background_spawn(async move {
            timer.await;
            if !answered.load(std::sync::atomic::Ordering::Relaxed) && brain.connected() {
                crate::log::step("the connection did not answer after a short absence: connecting anew");
                brain.drop_link();
            }
        })
        .detach();
    }

    /// Tells each Spaces whether the person is looking at it: the window in front, and that side the one shown. Every
    /// window says it, a paired one too: its request goes over the sealed link stamped with the device's id, and
    /// only the brain's own computer's moves `here.active` (`setActive` in `brain/src/ui.ts`).
    fn tell_active(&self, active: bool, cx: &mut Context<Self>) {
        for side in sides::all().into_iter().filter(|side| side.brain.awake()) {
            let request = side.brain.call("host.active", json!({ "active": active && side.id == self.side.id }));
            cx.background_spawn(async move { drop(request.await) }).detach();
        }
    }

    /// Starts what the window does for one of its sides for as long as it has it: passing on what its brain sends its
    /// views, its notifications, and keeping the copy of its app at hand (this computer's own where its brain
    /// publishes it, a paired computer's mirrored into its home), mounted when that side is the one shown.
    fn start_side(&self, side: Arc<Side>, window: &mut Window, cx: &mut Context<Self>) {
        if !side.paired() { return; }
        // On a client-only device there is no personal side to wake.
        wake_own(&side);
        if !crate::DESKTOP {
            let owner = side.clone();
            cx.spawn_in(window, async move |this, cx| {
                let mut rev = 0;
                while let Some(next) = owner.brain.watch("chats", rev).await {
                    rev = next.rev;
                    if owner.brain.closed() { break; }
                    *owner.recent.lock().unwrap() = recent_chats(&next.value);
                    if this.update(cx, |this, cx| { if this.phone_chats { cx.notify(); } }).is_err() { break; }
                }
            }).detach();
        }
        // That computer's agent showing one of its spaces to this device's window (`ui/<device>`, a brain with no
        // window of its own): told to the views of the window's own side as `shown-open`, { side, space, page?, id?,
        // title?, chat }, for the app to open the shown space however it likes. The window never switches to it.
        if let Some(device) = side.device.clone().filter(|_| !side.here) {
            let (owner, brain) = (side.clone(), side.brain.clone());
            let executor = cx.background_executor().clone();
            let topic = format!("ui/{device}");
            cx.spawn(async move |_, _| {
                let mut cursor = crate::bus::Cursor::default();
                let mut chat = Value::Null;
                while let Some(events) = cursor.next(&brain, &topic, "recent", &executor).await {
                    for message in events {
                        let value = &message["value"];
                        match message["name"].as_str() {
                            Some("beside") => chat = value["chat"].clone(),
                            Some("open") => {
                                let mut told = if value.is_string() { json!({ "space": value }) } else { value.clone() };
                                told["side"] = json!(owner.id);
                                told["chat"] = chat.clone();
                                let own = sides::shown().filter(|one| one.here).or_else(sides::here);
                                if let Some(own) = own { own.bus.post("shown-open".into(), told); }
                            }
                            _ => {}
                        }
                    }
                }
            }).detach();
            Self::follow_device_looks(cx.entity().downgrade(), side.clone(), device.clone(), window, cx);
        }
        // What that computer shows on this device: kept on its side, and each change told to the views of every
        // side's window as `shown`, for the app to list however it likes (`host.shown()`).
        if let Some(device) = side.device.clone().filter(|_| !side.here) {
            let owner = side.clone();
            cx.spawn_in(window, async move |_, cx| {
                let topic = format!("shown/{device}");
                let mut rev = 0;
                while let Some(next) = owner.brain.watch(&topic, rev).await {
                    rev = next.rev;
                    if owner.brain.closed() { break; }
                    let value = if next.value.is_array() { next.value } else { json!([]) };
                    let changed = *owner.shown.lock().unwrap() != value;
                    *owner.shown.lock().unwrap() = value;
                    if changed {
                        for one in sides::all() { one.bus.post("shown".into(), json!({ "side": owner.id })); }
                    }
                    if cx.update(|_, _| ()).is_err() { break; }
                }
            }).detach();
        }
        crate::bus::follow(side.brain.clone(), side.bus.clone(), cx);
        if crate::DESKTOP {
            crate::appearance::follow(side.clone(), window, cx);
        }
        // This computer's own brain is answered the agent's pictures, its file dialogs and its notifications here.
        if side.here {
            look::follow(side.brain.clone(), window, cx);
            files::follow(side.brain.clone(), window, cx);
            crate::notify::follow(side.clone(), window, cx);
        }
        // A window of another computer posts what is aimed at this device (`device`: its id, or "all"), while it runs.
        #[cfg(target_vendor = "apple")]
        if !side.here {
            crate::notify::follow_device(side.clone(), window, cx);
        }
        if dev_app().is_some() || std::env::var_os("SPACES_DEV_INPUT").is_some() {
            dev::follow_input(side.brain.clone(), window, cx);
        }

        let link = side.brain.clone();
        cx.spawn_in(window, async move |this, cx| {
            let failed = |problem: String, cx: &mut AsyncWindowContext| {
                let side = side.clone();
                let _ = this.update(cx, |this, cx| if Arc::ptr_eq(&side, &this.side) { this.fail(problem, cx) } else { eprintln!("{}: {problem}", side.id) });
            };
            // A brain that ended before it answered is started again (`Brain::supervised`), or a paired computer's
            // connection made again: it is asked again, and the window says what happened meanwhile. Giving up at the
            // first failure left the window on "could not start" for good, with nobody following the brain that did.
            let ready = loop {
                match link.call("ready", Value::Null).await {
                    Ok(ready) => {
                        if side.here { crate::log::mark("brain ready"); }
                        break ready;
                    }
                    // Its pairing was forgotten meanwhile.
                    Err(_) if link.closed() => return,
                    Err(error) if link.gone() => return failed(format!("The brain did not start: {error}"), cx),
                    Err(error) => {
                        // A phone's wait for its Mac already says what it waits for.
                        if side.here {
                            failed(format!("The brain did not start: {error}. Trying again…"), cx);
                        }
                        cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
                    }
                }
            };
            if !side.here {
                // Adopt a verified legacy copy before the first refresh. Hash off the UI thread.
                let (home, brain) = (side.home.clone(), link.clone());
                if let Err(e) = cx.background_executor().spawn(async move { crate::mirror::migrate(&brain, &home) }).await {
                    eprintln!("could not reuse the previous app copy: {e:#}");
                }
                if link.closed() { return; }
                if side.live().is_some() {
                    let _ = this.update_in(cx, |this, window, cx| this.arrived(&side, None, window, cx));
                }
            }
            let mut rev = if side.here { ready["app"].as_u64().unwrap_or(0) } else { 0 };
            if side.here {
                side.set_live(dev_app().unwrap_or_else(|| PathBuf::from(ready["live"].as_str().unwrap_or_default())));
                let _ = this.update_in(cx, |this, window, cx| this.arrived(&side, None, window, cx));
                if let Some(source) = dev_app() {
                    Self::follow_source(source, this.clone(), cx);
                }
                // This computer draws its own agent's looks and a PDF's pages: a phone that answered drew them at its
                // own size and in its own layout, so an export made on the Mac came out as the phone shows the space.
                Self::follow_stage(this.clone(), link.clone(), cx);
                // A line a minute of what the window holds and draws, for finding leaks (`telemetry.rs`).
                if crate::DESKTOP {
                    crate::telemetry::follow(this.clone(), |this: &Kernel| this.runtime.clone(), cx);
                }
            }
            // Every publish, undo and reset replaces the published copy and moves this topic.
            let mut resync = !side.here;
            let mut pictures_started = false;
            let mut epoch = None::<String>;
            let mut backoff = 1u64;
            loop {
                let mut params = json!({ "topic": "app", "rev": rev });
                if let Some(epoch) = &epoch { params["epoch"] = json!(epoch); }
                let next = match link.call("watch", params).await {
                    Ok(next) => next,
                    // On its own computer a brain that stopped is started again (`Brain::supervised`); only one that
                    // will not be is the end.
                    Err(error) if side.here && link.gone() => {
                        eprintln!("the brain stopped for good: {error}");
                        let _ = this.update(cx, |this, cx| {
                            this.stopped = true;
                            cx.notify();
                        });
                        return;
                    }
                    // A paired computer that was forgotten.
                    Err(_) if link.gone() => return,
                    // A connection goes and comes back (the phone slept, it changed networks): it follows again
                    // from what is there now, and takes what was published meanwhile. Stopping here left it on the
                    // app it had until it was started again.
                    Err(_) => {
                        cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
                        rev = 0;
                        resync = true;
                        continue;
                    }
                };
                let next_rev = next["rev"].as_u64().unwrap_or(0);
                let next_epoch = next["epoch"].as_str().map(str::to_owned);
                let commit = next["value"]["commit"].as_str().map(str::to_owned);
                let mut quiet = next["value"]["window"] == false;
                if !side.here {
                    // A snapshot can cover several publishes. Swap only the named spaces when
                    // we followed its immediate predecessor; otherwise reload the complete app.
                    let contiguous = !resync && epoch == next_epoch && next_rev == rev + 1;
                    let changed = match cx.background_executor().spawn(crate::mirror::app(link.clone(), side.home.clone(), next.clone())).await {
                        Ok(changed) => changed,
                        Err(_) if link.closed() => return,
                        Err(error) => {
                            eprintln!("{}", crate::mirror::describe(&error));
                            cx.background_executor().timer(std::time::Duration::from_secs(backoff)).await;
                            backoff = (2 * backoff).min(8);
                            rev = 0; // request the latest snapshot; no later publish needed
                            resync = true;
                            continue;
                        }
                    };
                    if link.closed() { return; }
                    backoff = 1;
                    *side.mirrored.lock().unwrap() = commit.clone();
                    if !pictures_started {
                        pictures_started = true;
                        let (link, uploads) = (link.clone(), side.home.join("uploads"));
                        cx.background_executor().spawn(async move {
                            if let Err(error) = crate::mirror::uploads(link, uploads).await { eprintln!("could not copy the pictures: {error:#}"); }
                        }).detach();
                    }
                    // An old Windows runtime imports from its previous slot. Its successor will
                    // load the new slot; do not ask the old runtime to import from the old copy.
                    if quiet && !(cfg!(windows) && changed) { side.bus.post("mirrored".into(), json!({"commit":commit})); }
                    quiet = (!changed && resync) || (quiet && contiguous && !(cfg!(windows) && changed));
                    resync = false;
                }
                // GPUI caches decoded resources across script generations, including offscreen stages.
                if let Some(paths) = next["value"]["images"].as_array().filter(|paths| !paths.is_empty()) {
                    let _ = cx.update(|_, cx| {
                        for path in paths.iter().filter_map(Value::as_str) {
                            let source: ImageSource = SharedString::from(format!("@{}/{path}", side.id)).into();
                            source.remove_asset(cx);
                        }
                    });
                }
                rev = next_rev;
                epoch = next_epoch;
                if quiet && this.update(cx, |this, _| this.content.is_some() && Arc::ptr_eq(&this.side, &side)).unwrap_or(false) {
                    continue;
                }
                if this.update_in(cx, |this, window, cx| this.arrived(&side, commit, window, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
    }

    /// A side has a copy of its app, or a newer one. The side shown mounts it; any other keeps it for when the
    /// person shows it, and a publish there is told it loaded, since no window will (the agent's publish waits for
    /// that word).
    fn arrived(&mut self, side: &Arc<Side>, commit: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        if Arc::ptr_eq(side, &self.side) {
            // The person is on the way to another side: this one is loaded anew when they come back.
            if self.incoming.as_ref().is_some_and(|(_, _, to)| to.id != side.id) {
                return;
            }
            self.mount(side.clone(), commit, window, cx);
        } else if !side.here {
            // Its spaces shown inside this window start again from the new copy (`embed.rs`).
            crate::embed::arrived(side, window, cx);
        } else if let Some(commit) = commit
            && side.here
        {
            drop(side.brain.call("host.loaded", json!({ "commit": commit, "error": Value::Null })));
        }
    }

    /// Shows another of the window's sides, in place: its app is loaded behind what is shown and takes the window
    /// once it has drawn (`mount`, `take_over`), where the person left it, since its `sessionStorage` is kept for as
    /// long as the program runs. A side with no copy of its app yet shows its wait at once.
    fn show_side(&mut self, side: Arc<Side>, window: &mut Window, cx: &mut Context<Self>) {
        self.phone_chats = false;
        cx.notify();
        // Also covers older editable interfaces calling host.show or host.switchTo directly.
        if !self.side.can_open(&side) { return; }
        if Arc::ptr_eq(&side, &self.side) {
            // Back to where they are: a side on its way in is let go.
            if self.incoming.as_ref().is_some_and(|(_, _, to)| to.id != side.id) {
                self.incoming = None;
                self.incoming_runtime = None;
                crate::ready::forget("window", cx);
            }
            return;
        }
        if side.here
            && let Err(error) = side.brain.wake()
        {
            eprintln!("spaces: {error:#}");
            return;
        }
        if side.live().is_some() {
            return self.mount(side, None, window, cx);
        }
        self.incoming = None;
        self.incoming_runtime = None;
        self.content = None;
        self.problem = None;
        self.side = side;
        self.shown(window, cx);
    }

    /// The window shows another side now: what belongs to the window and not to a copy of an app follows it. Its
    /// theme and backdrop, light or dark as it chose, the menus, where the kernel's own messages and script errors
    /// go, and which Spaces is told the person is looking.
    fn shown(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let side = self.side.clone();
        sides::show(&side);
        self.brain = side.brain.clone();
        self.home = side.home.clone();
        self.waiting_since = None;
        self.scan_problem = None;
        self.recovering = false;
        if crate::DESKTOP {
            crate::appearance::wear(&side);
        }
        theme::shown_changed(cx);
        set_menus(cx);
        self.tell_active(window.is_window_active(), cx);
        cx.notify();
    }

    /// What scripts, the menu and links ask about the window's sides (`sides::ask`), answered after their turn.
    fn asked(&mut self, ask: sides::Ask, window: &mut Window, cx: &mut Context<Self>) {
        match ask {
            sides::Ask::PhoneChats(open) => {
                self.recent_limit = 100;
                self.phone_chats = open && !self.phone_chats && multiple_hosts();
                cx.notify();
            }
            sides::Ask::Show(id) => {
                if let Some(side) = sides::get(&id) {
                    self.show_side(side, window, cx);
                }
            }
            sides::Ask::Forget(id) => {
                if let Some(side) = sides::get(&id) {
                    self.forget_side(side, window, cx);
                }
            }
            sides::Ask::Connect(pairing, false) => self.keep_pairing(pairing, window, cx),
            sides::Ask::Connect(pairing, true) => self.connect(pairing, window, cx),
            sides::Ask::Clipboard => self.connect_from_clipboard(window, cx),
            sides::Ask::Scan => self.start_scan(cx),
        }
        Self::computers_changed();
    }

    fn computers_changed() {
        for side in sides::all() {
            side.bus.post("computers".into(), Value::Null);
        }
    }

    /// Device pairing trusts a whole computer. It is not a shared-space invitation.
    fn connect(&mut self, pairing: crate::remote::Pairing, window: &mut Window, cx: &mut Context<Self>) {
        let whom = pairing.name.clone().unwrap_or_else(|| "another computer".to_owned());
        let title = format!("Connect to Spaces on {whom}?");
        let detail = format!("Only pair a computer you trust. This device will connect to {whom} and keep a local copy of its interface. Pairing does not add shared spaces to your home.");
        let answer = window.prompt(PromptLevel::Info, &title, Some(&detail), &[PromptButton::ok("Connect"), PromptButton::cancel("Cancel")], cx);
        cx.spawn_in(window, async move |this, cx| {
            if answer.await == Ok(0) {
                let _ = this.update_in(cx, |this, window, cx| {
                    this.keep_pairing(pairing, window, cx);
                    // The original request finished before this native prompt was answered.
                    Self::computers_changed();
                });
            }
        })
        .detach();
    }

    /// Keeps a pairing without replacing a personal home: a side of its own for a computer not known yet, the side it
    /// has for one that is (a new code of the same computer).
    fn keep_pairing(&mut self, pairing: crate::remote::Pairing, window: &mut Window, cx: &mut Context<Self>) {
        match sides::add(&pairing) {
            Ok((side, new)) => {
                log::step("paired with a computer");
                if new {
                    self.start_side(side.clone(), window, cx);
                }
                self.waiting_since = None;
                self.scan_problem = None;
                // A client stays a client: a new computer's spaces come in as rows (`host.shown`), and the window
                // moves to it only when it had nothing to show yet (a phone's first pairing).
                if !self.side.here && self.content.is_none() { self.show_side(side, window, cx); }
                cx.notify();
            }
            Err(error) => {
                eprintln!("could not keep the pairing: {error:#}");
                self.pairing_problem("Could not save this pairing. Check the device's storage and try again.".into());
                cx.notify();
            }
        }
    }

    /// A client whose host is forgotten falls back to another pairing or its own setup screen.
    fn forget_side(&mut self, side: Arc<Side>, window: &mut Window, cx: &mut Context<Self>) {
        if side.here {
            return;
        }
        let shown = side.id == self.side.id;
        let leaving = self.incoming.as_ref().is_some_and(|(_, _, to)| to.id == side.id);
        if let Err(error) = sides::forget(&side) {
            self.pairing_problem(format!("Could not clear this computer’s local files: {error}. Try Forget again."));
            return;
        }
        if leaving {
            self.incoming = None;
            self.incoming_runtime = None;
            crate::ready::forget("window", cx);
        }
        if shown {
            self.content = None;
            self.incoming = None;
            self.incoming_runtime = None;
            self.problem = None;
            self.waiting_since = None;
            if let Some(next) = sides::all().first().cloned() {
                self.show_side(next, window, cx);
            }
        }
        set_menus(cx);
        cx.notify();
    }

    /// Connects to the computer whose link is on the clipboard, or says how to get one. The menu's way, for a person
    /// who copied the link rather than opened it.
    fn connect_from_clipboard(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let copied = cx.read_from_clipboard().and_then(|item| item.text()).unwrap_or_default();
        if let Some(pairing) = crate::remote::Pairing::from_link(copied.trim()) {
            return self.connect(pairing, window, cx);
        }
        drop(window.prompt(
            PromptLevel::Info,
            "Copy the link on the other computer first",
            Some("On the computer with your spaces, open Spaces, then Settings › Devices, and choose Copy link. Open the link here, or choose this again."),
            &[PromptButton::ok("OK")],
            cx,
        ));
    }

    /// Development: mounts the source directory again whenever one of its files changes.
    fn follow_source(source: PathBuf, this: WeakEntity<Self>, cx: &mut AsyncWindowContext) {
        cx.spawn(async move |cx| {
            let mut seen = source_stamp(&source);
            loop {
                cx.background_executor().timer(std::time::Duration::from_millis(300)).await;
                let now = source_stamp(&source);
                if now == seen {
                    continue;
                }
                seen = now;
                let Some(here) = sides::here() else { return };
                if this.update_in(cx, |this, window, cx| this.arrived(&here, None, window, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
    }

    /// A paired computer's agent looking at one of its spaces through this window (`look/<device>`, asked by a brain
    /// with no window of its own, `takeOn` in brain/src/look.ts): drawn on a stage from the copy of its app this
    /// device mirrors, only when that copy is the commit the request names, and answered with the pictures' bytes,
    /// never paths of this device. No steps are played: they would run live handlers on someone else's data.
    fn follow_device_looks(this: WeakEntity<Self>, side: Arc<Side>, device: String, window: &mut Window, cx: &mut Context<Self>) {
        cx.spawn_in(window, async move |_, cx| {
            let topic = format!("look/{device}");
            let brain = side.brain.clone();
            let mut rev = 0;
            let mut seen = None::<u64>;
            while let Some(next) = brain.watch(&topic, rev).await {
                rev = next.rev;
                if brain.closed() { return; }
                let request = next.value.clone();
                let Some(n) = request["n"].as_u64() else { continue };
                // The first value is what was asked before this window followed: whoever asked has given up on it.
                if seen.is_none() || next.again { seen = Some(n); continue; }
                if seen == Some(n) { continue; }
                seen = Some(n);
                let wanted = request["commit"].as_str().map(str::to_owned);
                let have = side.mirrored.lock().unwrap().clone();
                if wanted.is_some() && wanted != have {
                    drop(brain.call("host.looked", json!({ "n": n, "error": "this device's copy of the app is not the one just published yet: look again in a moment" })));
                    continue;
                }
                let phone = request["phone"].as_bool().unwrap_or(false);
                let width = request["width"].as_f64().unwrap_or(if phone { PHONE.0 } else { 780. }) as f32;
                let page = request["height"].as_f64().unwrap_or(if phone { PHONE.1 } else { 660. }) as f32;
                let most = request["pages"].as_u64().unwrap_or(6).clamp(1, 6) as usize;
                let stem = std::env::temp_dir().join(format!("spaces-look-{}-{n}.jpg", std::process::id()));
                let path = stem.to_string_lossy().into_owned();
                let answer = match this.update(cx, |this, cx| this.open_stage(width, page, Some(side.clone()), cx)) {
                    Ok(Ok((stage, measured, content, arrived))) => {
                        if phone { theme::pose(stage, Some(theme::IPHONE)); }
                        let taken = Self::pictures(stage, &measured, &content, &arrived, page, most, false, &path, &[], cx).await;
                        theme::pose(stage, None);
                        let _ = cx.update(|_, cx| crate::ready::forget("stage", cx));
                        let _ = stage.update(cx, |_, window, _| window.remove_window());
                        taken
                    }
                    Ok(Err(error)) => Err(format!("{error:#}")),
                    Err(_) => return,
                };
                let reply = match answer {
                    Ok((paths, cut)) => {
                        let pictures: Vec<String> = paths.iter().filter_map(|file| std::fs::read(file).ok())
                            .map(|bytes| base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes)).collect();
                        for file in &paths { let _ = std::fs::remove_file(file); }
                        json!({ "n": n, "pictures": pictures, "cut": cut })
                    }
                    Err(error) => json!({ "n": n, "error": error }),
                };
                drop(brain.call("host.looked", reply));
            }
        }).detach();
    }

    /// Pictures of one space for the agent's `look`, drawn in a window of their own that is never on screen, so the
    /// person's window stays where it is. The brain sets the `stage` topic to the space and then asks here, through
    /// `host/stage`, with the size; the window lives for one picture.
    fn follow_stage(this: WeakEntity<Self>, brain: Arc<Brain>, cx: &mut AsyncWindowContext) {
        cx.spawn(async move |cx| {
            let Some(first) = brain.watch("host/stage", 0).await else { return };
            let mut rev = first.rev;
            loop {
                let Some(next) = brain.watch("host/stage", rev).await else { return };
                rev = next.rev;
                // A new brain's topic holds what was asked of the one before it, if anything.
                if next.again {
                    continue;
                }
                let request = next.value.clone();
                let Some(path) = request["path"].as_str().map(str::to_owned) else { continue };
                // A phone stage answers `host.phone()` as an iPhone does, at an iPhone's size unless the brain says.
                let phone = request["phone"].as_bool().unwrap_or(false);
                let width = request["width"].as_f64().unwrap_or(if phone { PHONE.0 } else { 780. }) as f32;
                let page = request["height"].as_f64().unwrap_or(if phone { PHONE.1 } else { 660. }) as f32;
                let steps: Vec<Value> = request["steps"].as_array().cloned().unwrap_or_default();
                let most = request["pages"].as_u64().unwrap_or(6).max(1) as usize;
                // A print breaks its pages where nothing is cut (`look::capture_page`), at full resolution.
                let print = request["print"].as_bool().unwrap_or(false);
                let answer = match this.update(cx, |this, cx| this.open_stage(width, page, None, cx)) {
                    Ok(Ok((stage, measured, content, arrived))) => {
                        if phone {
                            theme::pose(stage, Some(theme::IPHONE));
                        }
                        let taken = Self::pictures(stage, &measured, &content, &arrived, page, most, print, &path, &steps, cx).await;
                        theme::pose(stage, None);
                        let _ = cx.update(|_, cx| crate::ready::forget("stage", cx));
                        let _ = stage.update(cx, |_, window, _| window.remove_window());
                        taken
                    }
                    Ok(Err(error)) => Err(format!("{error:#}")),
                    Err(_) => return,
                };
                let reply = match answer {
                    Ok((paths, cut)) => json!({ "n": request["n"], "path": path, "paths": paths, "cut": cut }),
                    Err(error) => json!({ "n": request["n"], "error": error }),
                };
                drop(brain.call("host.looked", reply));
            }
        })
        .detach();
    }

    /// The pictures of a stage, once the space is in: one a page, top first, the last as tall as what is left, so no
    /// part of the space is pictured twice. A space shorter than a page is pictured at its own height. Returns the
    /// files, and whether the space went on below.
    #[allow(clippy::too_many_arguments)]
    async fn pictures(
        stage: AnyWindowHandle,
        measured: &std::cell::Cell<f32>,
        content: &Entity<Stage>,
        arrived: &async_channel::Receiver<()>,
        page: f32,
        most: usize,
        print: bool,
        path: &str,
        steps: &[Value],
        cx: &mut AsyncWindowContext,
    ) -> Result<(Vec<String>, bool), String> {
        // `look.js` says when the space is in (`host.ready("stage")`), drawn as it ends up: it holds the motion.
        // An older look.js never says so; three seconds is more than any space takes.
        let wait = std::time::Duration::from_millis(30);
        for _ in 0..100 {
            if arrived.try_recv().is_ok() {
                break;
            }
            cx.background_executor().timer(wait).await;
        }
        // Drawn once, the pictures the space shows are asked for; a moment later they have been read from disk.
        stage.update(cx, |_, window, cx| window.draw(cx).clear(cx)).map_err(|_| "the stage closed".to_owned())?;
        // The steps the agent asked for, played into the stage as the platform would (`dev::play`): a hover, a click
        // that opens a menu, typing, a scroll. Each is given a moment to be drawn; `{ "type": "wait", "ms": n }` waits.
        for step in steps.iter().take(STEPS) {
            if step["type"].as_str() == Some("wait") {
                let ms = step["ms"].as_u64().unwrap_or(300).min(5_000);
                cx.background_executor().timer(std::time::Duration::from_millis(ms)).await;
                continue;
            }
            #[cfg(target_os = "macos")]
            if step["type"] == "click" && step["button"].as_str().unwrap_or("left") == "left"
                && let (Some(x), Some(y)) = (step["x"].as_f64(), step["y"].as_f64())
            {
                look::settle(stage, cx).await;
                if stage.update(cx, |_, window, _| look::click_page(window, x, y)).unwrap_or(false) {
                    cx.background_executor().timer(std::time::Duration::from_millis(STEP_PAUSE)).await;
                    continue;
                }
            }
            let step = step.clone();
            stage
                .update(cx, move |_, window, cx| {
                    crate::dev::play(&step, window, cx);
                    window.draw(cx).clear(cx);
                })
                .map_err(|_| "the stage closed".to_owned())?;
            cx.background_executor().timer(std::time::Duration::from_millis(STEP_PAUSE)).await;
            stage.update(cx, |_, window, cx| window.draw(cx).clear(cx)).map_err(|_| "the stage closed".to_owned())?;
        }
        cx.background_executor().timer(std::time::Duration::from_millis(250)).await;
        stage.update(cx, |_, window, cx| window.draw(cx).clear(cx)).map_err(|_| "the stage closed".to_owned())?;
        let total = measured.get().max(1.);
        // A sliver of a point under the last page is rounding, not a page of its own.
        let count = ((total - 1.) / page).ceil().max(1.) as usize;
        let stem = path.strip_suffix(".jpg").unwrap_or(path);
        let mut paths = Vec::new();
        if print {
            // Each page starts where the one before broke.
            let mut top = 0.;
            while total - top > 1. && paths.len() < most {
                let _ = content.update(cx, |stage, cx| {
                    stage.offset = top;
                    cx.notify();
                });
                let file = format!("{stem}-{}.jpg", paths.len() + 1);
                let Some(held) = look::capture_page(stage, &file, total - top, paths.is_empty(), cx).await? else {
                    // Only the padding under the last card was left.
                    top = total;
                    break;
                };
                top += held.max(1.);
                paths.push(file);
            }
            return Ok((paths, total - top > 1.));
        }
        for index in 0..count.min(most) {
            let top = index as f32 * page;
            let rest = total - top;
            let _ = content.update(cx, |stage, cx| {
                stage.offset = top;
                cx.notify();
            });
            let file = if count == 1 { path.to_owned() } else { format!("{stem}-{}.jpg", index + 1) };
            look::capture(stage, &file, (rest < page).then_some(rest), look::SIDE, cx).await?;
            paths.push(file);
        }
        Ok((paths, count > most))
    }

    /// Opens a stage: a window that is never shown and takes no focus, with `look.js` of the published copy mounted
    /// in it. The app's modules are loaded anew for it, so nothing of the person's window is shared or disturbed.
    fn open_stage(
        &mut self,
        width: f32,
        height: f32,
        of: Option<Arc<Side>>,
        cx: &mut Context<Self>,
    ) -> anyhow::Result<(AnyWindowHandle, Rc<std::cell::Cell<f32>>, Entity<Stage>, async_channel::Receiver<()>)> {
        // The agent that looks is this computer's own, so the stage is of its app, whatever the window shows; a
        // paired computer's brain with no window asks for one of its own spaces, drawn from its copy here.
        let side = match of { Some(side) => side, None => sides::here().ok_or_else(|| anyhow!("this window has no Spaces of its own"))? };
        let live = side.live().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        // A runtime of its own, freed with the stage: loaded into the window's, each look kept a copy of the app.
        let runtime = self.fresh()?;
        let application = sides::under(&side, || runtime.load_application(&live, STAGE)).context("loading look.js")?;
        let failed: Rc<std::cell::RefCell<Option<anyhow::Error>>> = Rc::default();
        let failure = failed.clone();
        let measured: Rc<std::cell::Cell<f32>> = Rc::new(std::cell::Cell::new(height));
        let measuring = measured.clone();
        let made: Rc<std::cell::RefCell<Option<Entity<Stage>>>> = Rc::default();
        let making = made.clone();
        let (said, arrived) = async_channel::bounded::<()>(1);
        crate::ready::wait("stage", move |_| {
            let _ = said.try_send(());
        }, cx);
        let options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: point(px(-30000.), px(-30000.)), size: size(px(width), px(height)) })),
            titlebar: None,
            focus: false,
            // Never shown: the pictures are drawn by the window's own renderer (`look.rs`). Shown, macOS pulls a
            // window this far off screen back until an edge of it is on the display, over everything else.
            show: false,
            kind: WindowKind::PopUp,
            is_movable: false,
            is_resizable: false,
            is_minimizable: false,
            // The hidden Mac stage also renders overlay layers in isolation for WebKit snapshots.
            window_background: if cfg!(target_os = "macos") { WindowBackgroundAppearance::Transparent } else { WindowBackgroundAppearance::Opaque },
            ..Default::default()
        };
        let stage = cx.open_window(options, move |window, cx| {
            theme::apply(cx);
            let content: AnyView = match sides::under(&side, || runtime.mount_application(&application, window, cx)) {
                Ok(view) => view.into(),
                Err(error) => {
                    *failure.borrow_mut() = Some(error);
                    cx.new(|_| Blank).into()
                }
            };
            let stage = cx.new(|_| Stage { content, height: measuring, offset: 0. });
            *making.borrow_mut() = Some(stage.clone());
            let shell = cx.new(|cx| ShellRoot::new(stage.into(), window, cx));
            cx.new(|cx| Root::new(shell, window, cx))
        })?;
        let stage: AnyWindowHandle = stage.into();
        if let Some(error) = failed.borrow_mut().take() {
            let _ = stage.update(cx, |_, window, _| window.remove_window());
            return Err(error.context("starting look.js"));
        }
        let content = made.borrow_mut().take().ok_or_else(|| anyhow!("the stage was not made"))?;
        Ok((stage, measured, content, arrived))
    }

    fn fail(&mut self, problem: String, cx: &mut Context<Self>) {
        self.problem = Some(problem.into());
        self.recovering = false;
        cx.notify();
    }

    /// Loads the published copy's fonts, so a script can name a font it ships in `fonts/`.
    /// Tells the app how large the window is, so its layout can follow: scripts are not told of a resize, and a
    /// view that chooses between layouts by width has to be drawn again. Sent once the size has settled, after a move
    /// too, when the window's place is kept for the next start (`place.rs`).
    fn sized(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        // A phone turned on its side moves its safe area.
        self.keep_safe_area(window, cx);
        // The window's place is this device's, whatever Spaces it shows.
        let home = sides::own_home();
        self.sizing = Some(cx.spawn_in(window, async move |_, cx| {
            cx.background_executor().timer(std::time::Duration::from_millis(120)).await;
            let Ok(size) = cx.update(|window, cx| {
                if crate::DESKTOP {
                    crate::place::save(&home, window, cx);
                }
                (window.viewport_size(), window.is_fullscreen())
            }) else {
                return;
            };
            let (size, fullscreen) = size;
            // The size a brain keeps is its own computer's window's: it sizes the agent's looks and a PDF's pages.
            if let Some(here) = sides::here().filter(|here| here.brain.awake()) {
                let report = serde_json::json!({ "width": f32::from(size.width), "height": f32::from(size.height), "fullscreen": fullscreen });
                drop(here.brain.call("host.window", report));
            }
        }));
    }

    /// On a phone, keeps the safe area and the keyboard's height for `host.phone` and, when either changed, has every
    /// view's script run again: views read them (the window's layout, the first screen, the notch), and a redraw
    /// alone runs no script.
    fn keep_safe_area(&mut self, window: &Window, cx: &mut Context<Self>) {
        if !crate::DESKTOP && theme::keep_safe_area(window) {
            cx.defer(gpui_shell::repaint_scripts);
        }
    }

    fn load_fonts(live: &Path, cx: &mut App) {
        thread_local! {
            /// The fonts already handed to the text system, by their bytes: each publish and look loads the copy's
            /// fonts again, and the text system keeps every font it is given.
            static LOADED: std::cell::RefCell<std::collections::HashSet<u64>> = Default::default();
        }
        let Ok(entries) = std::fs::read_dir(live.join("fonts")) else { return };
        let fonts: Vec<Cow<'static, [u8]>> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| matches!(path.extension().and_then(|it| it.to_str()), Some("ttf" | "otf" | "ttc")))
            .filter_map(|path| std::fs::read(path).ok())
            .filter(|bytes| {
                use std::hash::{Hash, Hasher};
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                bytes.hash(&mut hasher);
                LOADED.with_borrow_mut(|loaded| loaded.insert(hasher.finish()))
            })
            .map(Cow::Owned)
            .collect();
        if !fonts.is_empty()
            && let Err(error) = cx.text_system().add_fonts(fonts)
        {
            tracing::warn!(target: "gpui_kit::shell::script", "a font in fonts/ could not be loaded: {error}");
        }
    }

    /// A new runtime for one copy of the app (or one stage), as the first was made.
    fn fresh(&self) -> anyhow::Result<Rc<ShellRuntime>> {
        let runtime = ShellRuntime::new_isolated_with_components(self.components.clone()).context("starting a script runtime")?;
        runtime.set_editor_files(dev_app().is_some());
        Ok(runtime)
    }

    /// Loads a side's published copy into `runtime` and mounts it, under that side's policy: its own brain, bus and
    /// storage, and its own files (`sides::under`).
    fn load(&self, side: &Arc<Side>, runtime: &Rc<ShellRuntime>, live: &Path, window: &mut Window, cx: &mut App) -> anyhow::Result<Entity<ScriptView>> {
        let manifest = PluginManifest::read(live).map_err(|error| anyhow!("{error}"))?;
        Self::load_fonts(live, cx);
        sides::under(side, || {
            // The manifest is the app's own, so what it asks for is what that app is allowed.
            gpui_shell::set_capabilities(manifest.capabilities(live, &side.data));
            let application = runtime.load_application(live, manifest.entry()).context("loading the app")?;
            runtime.mount_application(&application, window, cx).context("starting the app")
        })
    }

    /// Mounts a side's published copy: the side shown, after a publish, or another one the person picked. A copy
    /// that does not load leaves what is shown running. While a copy is shown, the new one is drawn hidden behind it
    /// and takes its place once it says it is ready (`ready.rs`): what it shows loads after it is mounted, and shown
    /// at once it would be empty for a moment and come in again from nothing.
    fn mount(&mut self, side: Arc<Side>, commit: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(live) = side.live() else { return };
        let swap = !Arc::ptr_eq(&side, &self.side);
        // The new copy takes the keyboard as it starts: which field had it is noted first, for the hand-over.
        gpui_shell::keep::note_focus(window, cx);
        // The first copy goes into the runtime made at start; every later one into a runtime of its own.
        let runtime = if self.content.is_none() && self.incoming.is_none() && self.mounted == 0 { Ok(self.runtime.clone()) } else { self.fresh() };
        let loaded = runtime.and_then(|runtime| self.load(&side, &runtime, &live, window, cx).map(|view| (view, runtime)));
        let error = match loaded {
            Ok((view, runtime)) if self.content.is_some() && self.problem.is_none() => {
                self.mounted += 1;
                let n = self.mounted;
                self.incoming = Some((view, n, side.clone()));
                self.incoming_runtime = Some(runtime);
                let this = cx.entity().downgrade();
                let shown = this.clone();
                let handle = window.window_handle();
                crate::ready::wait_window(
                    &side,
                    move |cx| drop(handle.update(cx, |_, window, cx| shown.update(cx, |this, cx| this.take_over(n, window, cx)))),
                    cx,
                );
                // A copy that never says so (its main.js was rewritten without it) is shown anyway.
                cx.spawn_in(window, async move |_, cx| {
                    cx.background_executor().timer(std::time::Duration::from_secs(10)).await;
                    let _ = cx.update(|window, cx| this.update(cx, |this, cx| this.take_over(n, window, cx)));
                })
                .detach();
                None
            }
            Ok((view, runtime)) => {
                crate::log::mark("app mounted");
                // A copy of the app from before `host.ready("window")` never says it is ready: links wait ten seconds
                // at most, counted from when the first copy was mounted, so its views already listen for them. Counted
                // from the window's opening, a slow start (a login shell, many spaces) posted them before `main.js`
                // listened, and the link opened the app on home.
                if self.content.is_none() && self.incoming.is_none() {
                    let mounted = side.clone();
                    cx.spawn(async move |_, cx| {
                        cx.background_executor().timer(std::time::Duration::from_secs(10)).await;
                        if mounted.shown() && !mounted.brain.closed() { mounted.listening(); }
                        crate::links::ready();
                    })
                    .detach();
                }
                self.mounted += 1;
                self.incoming = None;
                self.incoming_runtime = None;
                runtime.make_default(cx);
                self.runtime = runtime;
                self.content = Some(view);
                self.problem = None;
                if swap {
                    self.side = side.clone();
                    self.shown(window, cx);
                }
                None
            }
            Err(error) => {
                let error = format!("{error:#}");
                tracing::error!(target: "gpui_kit::shell::script", "the published app did not load: {error}");
                if swap {
                    // The Spaces the person picked cannot be shown: they stay where they are, and are told.
                    self.pairing_problem(format!("{} could not be shown: {error}", side.name()));
                } else if self.content.is_none() {
                    self.problem = Some(error.clone().into());
                }
                Some(error)
            }
        };
        self.recovering = false;
        if let Some(commit) = commit {
            // Tells the agent's publish what became of it.
            drop(side.brain.call("host.loaded", json!({ "commit": commit, "error": error })));
        }
        cx.notify();
    }

    /// The copy mounted `n`th takes the place of the one shown, if it is still the newest.
    /// A newer copy of the same Spaces is handed what the person had in sight (scroll positions, typed text, the field
    /// with the keyboard). Another Spaces is not: it comes back as it was left, from what it kept itself.
    fn take_over(&mut self, n: u64, window: &mut Window, cx: &mut Context<Self>) {
        if self.incoming.as_ref().is_none_or(|(_, mounted, _)| *mounted != n) {
            return;
        }
        if let Some((_, _, side)) = &self.incoming && (side.brain.closed() || side.brain.forgotten()) {
            theme::retire(side);
            self.incoming = None;
            self.incoming_runtime = None;
            crate::ready::forget("window", cx);
            cx.notify();
            return;
        }
        // Not under a press held or a drag under way: the new copy comes in when it ends, ten seconds at most.
        if (self.pressing || cx.has_active_drag())
            && self.dialog_wait.get_or_insert_with(std::time::Instant::now).elapsed() < std::time::Duration::from_secs(10)
        {
            cx.spawn_in(window, async move |this, cx| {
                cx.background_executor().timer(std::time::Duration::from_millis(100)).await;
                let _ = this.update_in(cx, |this, window, cx| this.take_over(n, window, cx));
            })
            .detach();
            return;
        }
        self.pressing = false;
        // A dialog open on the window belongs to the copy shown: its buttons are that copy's, and would do nothing once
        // it is gone (swap-7). The new copy waits until it is closed, a minute at most, after which it is closed.
        let root = self.shell.as_ref().and_then(|shell| shell.upgrade());
        if let Some(root) = root.as_ref()
            && root.read(cx).dialog_count() > 0
        {
            let since = *self.dialog_wait.get_or_insert_with(std::time::Instant::now);
            if since.elapsed() < std::time::Duration::from_secs(60) {
                cx.spawn_in(window, async move |this, cx| {
                    cx.background_executor().timer(std::time::Duration::from_millis(300)).await;
                    let _ = this.update_in(cx, |this, window, cx| this.take_over(n, window, cx));
                })
                .detach();
                return;
            }
            root.update(cx, |root, cx| root.close_all_dialogs(window, cx));
        }
        self.dialog_wait = None;
        crate::ready::forget("window", cx);
        let mut swapped = false;
        if let Some((view, _, side)) = self.incoming.take() {
            swapped = !Arc::ptr_eq(&side, &self.side);
            if !swapped && let Some(shown) = self.content.as_ref() {
                gpui_shell::keep::hand_over(shown, &view, window, cx);
            }
            self.content = Some(view);
            side.listening();
            self.side = side;
        }
        if let Some(runtime) = self.incoming_runtime.take() {
            runtime.make_default(cx);
            self.runtime = runtime;
        }
        if swapped {
            self.shown(window, cx);
        }
        // What lies under the pointer is the new copy's, and knows nothing of it until the pointer moves: the
        // notch opened by the pointer would fold and a row's actions fade (views-8). Once the new copy is drawn, it is
        // told where the pointer rests, as a move there would.
        if window.is_window_hovered() {
            cx.spawn_in(window, async move |_, cx| {
                cx.background_executor().timer(std::time::Duration::from_millis(32)).await;
                let _ = cx.update(|window, cx| {
                    let position = window.mouse_position();
                    let modifiers = window.modifiers();
                    window.dispatch_platform_event(
                        PlatformInput::MouseMove(MouseMoveEvent { position, pressed_button: None, modifiers }),
                        cx,
                    );
                });
            })
            .detach();
        }
        cx.notify();
    }

    /// Asks the brain for a way back. Success arrives as a new published copy, through the `app` topic.
    /// Asks the app to show the introduction again (`seed/onboarding.js`), as Settings › App does: a message on the
    /// brain's `ui` topic, which the window follows.
    /// Opens the panel under the menu bar's icon, or closes it when it is open.
    #[cfg(target_os = "macos")]
    fn toggle_tray(&mut self, cx: &mut Context<Self>) {
        // A click on the icon while the panel is open takes the keyboard from it, which closes it (`open_tray`), and
        // only then is the icon's own action told: that click was to close it, not to open it again.
        let just_closed = self.tray_closed.is_some_and(|at| at.elapsed() < std::time::Duration::from_millis(400));
        if self.tray.is_some() {
            self.close_tray(cx);
        } else if !just_closed
            && let Err(error) = self.open_tray(cx) {
            eprintln!("spaces: the menu bar's notch did not open: {error:#}");
        }
    }

    /// Opens the panel: a pop-up window under the icon with the published copy's `tray.js` mounted in a runtime of
    /// its own, as a stage is. It closes when it is no longer the key window (a click anywhere else).
    #[cfg(target_os = "macos")]
    fn open_tray(&mut self, cx: &mut Context<Self>) -> anyhow::Result<()> {
        // The menu bar's notch is this computer's own Spaces, whatever the window shows.
        let side = sides::here().ok_or_else(|| anyhow!("this window has no Spaces of its own"))?;
        side.brain.wake()?;
        let live = side.live().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        if !live.join("tray.js").is_file() {
            return Err(anyhow!("this copy of the app has no tray.js"));
        }
        let origin = crate::tray::place().ok_or_else(|| anyhow!("the icon is not in the menu bar"))?;
        let runtime = self.fresh()?;
        let application = sides::under(&side, || runtime.load_application(&live, "tray.js")).context("loading tray.js")?;
        let failed: Rc<std::cell::RefCell<Option<anyhow::Error>>> = Rc::default();
        let failure = failed.clone();
        let held = side.clone();
        let handle = cx.open_window(crate::tray::options(origin), move |window, cx| {
            theme::apply(cx);
            let content: AnyView = match sides::under(&side, || runtime.mount_application(&application, window, cx)) {
                Ok(view) => view.into(),
                Err(error) => {
                    *failure.borrow_mut() = Some(error);
                    cx.new(|_| Blank).into()
                }
            };
            crate::tray::dress(window);
            let panel = cx.new(|cx| {
                // Clicked elsewhere, it goes, as a menu does.
                cx.observe_window_activation(window, |_, window, _| {
                    if !window.is_window_active() {
                        let _ = crate::tray::ASKS.0.try_send(crate::tray::Ask::Close);
                    }
                })
                .detach();
                crate::tray::Panel { content, height: 0., side: held }
            });
            let shell = cx.new(|cx| ShellRoot::new(panel.into(), window, cx));
            cx.new(|cx| Root::new(shell, window, cx))
        })?;
        let handle: AnyWindowHandle = handle.into();
        if let Some(error) = failed.borrow_mut().take() {
            let _ = handle.update(cx, |_, window, _| window.remove_window());
            return Err(error.context("starting tray.js"));
        }
        self.tray = Some(handle);
        crate::tray::OPEN.with(|open| open.set(Some(handle)));
        Ok(())
    }

    /// Opens a window of its own on a view of the published copy (`native.openWindow`): the file `entry` mounted in a
    /// runtime of its own, as the tray's panel is, in a normal or floating window. Its props are `native.windowProps()`.
    fn open_view(&mut self, options: &Value, cx: &mut Context<Self>) -> anyhow::Result<AnyWindowHandle> {
        let side = self.side.clone();
        let live = side.live().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        let entry = options["entry"].as_str().unwrap_or_default();
        if !crate::native::entry_is_plain(entry) || !live.join(entry).is_file() {
            return Err(anyhow!("{entry} is not a file of the published app"));
        }
        let runtime = self.fresh()?;
        let application = sides::under(&side, || runtime.load_application(&live, entry)).with_context(|| format!("loading {entry}"))?;
        let number = |key: &str| options[key].as_f64().map(|value| value as f32);
        let size = size(px(number("width").unwrap_or(420.).clamp(160., 4000.)), px(number("height").unwrap_or(520.).clamp(120., 4000.)));
        let bounds = match (number("x"), number("y")) {
            (Some(x), Some(y)) => Bounds { origin: point(px(x), px(y)), size },
            _ => Bounds::centered(None, size, cx),
        };
        let floating = options["level"].as_str() == Some("floating");
        let title: SharedString = options["title"].as_str().unwrap_or("Spaces").chars().take(80).collect::<String>().into();
        let window_options = WindowOptions {
            window_bounds: Some(WindowBounds::Windowed(bounds)),
            titlebar: Some(TitlebarOptions { title: Some(title), appears_transparent: false, traffic_light_position: None }),
            kind: if floating { WindowKind::Floating } else { WindowKind::Normal },
            is_resizable: options["resizable"].as_bool() != Some(false),
            window_background: WindowBackgroundAppearance::Opaque,
            window_min_size: Some(gpui_kit::size(px(160.), px(120.))),
            ..Default::default()
        };
        let failed: Rc<std::cell::RefCell<Option<anyhow::Error>>> = Rc::default();
        let failure = failed.clone();
        let props = options["props"].clone();
        let handle = cx.open_window(window_options, move |window, cx| {
            cx.default_global::<crate::native::Mounting>().0 = Some((window.window_handle(), props));
            theme::apply(cx);
            let content: AnyView = match sides::under(&side, || runtime.mount_application(&application, window, cx)) {
                Ok(view) => view.into(),
                Err(error) => {
                    *failure.borrow_mut() = Some(error);
                    cx.new(|_| Blank).into()
                }
            };
            cx.default_global::<crate::native::Mounting>().0 = None;
            let shell = cx.new(|cx| ShellRoot::new(content, window, cx));
            cx.new(|cx| Root::new(shell, window, cx))
        })?;
        let handle: AnyWindowHandle = handle.into();
        if let Some(error) = failed.borrow_mut().take() {
            let _ = handle.update(cx, |_, window, _| window.remove_window());
            return Err(error.context(format!("starting {entry}")));
        }
        Ok(handle)
    }

    #[cfg(target_os = "macos")]
    fn close_tray(&mut self, cx: &mut Context<Self>) {
        crate::tray::OPEN.with(|open| open.set(None));
        if let Some(handle) = self.tray.take() {
            self.tray_closed = Some(std::time::Instant::now());
            let _ = handle.update(cx, |_, window, _| window.remove_window());
        }
    }

    fn introduce(&mut self, cx: &mut Context<Self>) {
        // To this window's own views, not through the brain: every window of the brain would show it (`local.rs`).
        self.side.bus.post("onboarding".into(), serde_json::json!("open"));
        let _ = cx;
    }

    fn recover(&mut self, method: &'static str, window: &mut Window, cx: &mut Context<Self>) {
        self.recovering = true;
        cx.notify();
        let request = self.brain.call(method, Value::Null);
        cx.spawn_in(window, async move |this, cx| {
            if let Err(error) = request.await {
                let _ = this.update_in(cx, |this, window, cx| {
                    this.recovering = false;
                    if this.content.is_none() {
                        this.problem = Some(error.into());
                    } else {
                        window.push_notification(error, cx);
                    }
                    cx.notify();
                });
            }
        })
        .detach();
    }

    /// On a phone, draws the window again each second while it waits for the app or the Mac forgot it, and when
    /// that changes: what the wait says depends on the time and the pairing.
    fn watch_phone(cx: &mut Context<Self>) -> Task<()> {
        cx.spawn(async move |this, cx| {
            let mut forgotten: Option<Arc<Side>> = None;
            let mut links = Vec::new();
            loop {
                // A quarter of a second, for the progress of a first copy.
                cx.background_executor().timer(std::time::Duration::from_millis(250)).await;
                let Ok(()) = this.update(cx, |this, cx| {
                    if this.phone_chats {
                        let current: Vec<_> = sides::all().iter().map(|s| (s.device.clone(), s.brain.connected(), s.brain.forgotten())).collect();
                        if links != current { links = current; cx.notify(); }
                    }
                    let now = this.side.brain.forgotten();
                    if now && forgotten.as_ref().is_none_or(|old| !Arc::ptr_eq(old, &this.side)) {
                        theme::retire(&this.side);
                        theme::shown_changed(cx);
                    }
                    if now != forgotten.is_some() || (!this.side.here && (now || (this.content.is_none() && this.problem.is_none()))) {
                        cx.notify();
                    }
                    forgotten = now.then(|| this.side.clone());
                }) else {
                    return;
                };
            }
        })
    }

    /// A phone with no app yet: how to pair it with the Mac; paired, that it is reaching the Mac (at once a spinner
    /// under the icon, after a few seconds what it needs), or how far the first copy of the app has come; or that the
    /// Mac forgot it.
    fn waiting(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let paired = self.side.pairing().is_file();
        let since = *self.waiting_since.get_or_insert_with(std::time::Instant::now);
        let forgotten = self.side.brain.forgotten();
        let (fetched, wanted) =
            (self.side.brain.fetched.load(std::sync::atomic::Ordering::Relaxed), self.side.brain.wanted.load(std::sync::atomic::Ordering::Relaxed));
        // The first copy of the app is coming over: the Mac answered, and only the time it takes is left.
        let copying = paired && self.side.brain.connected() && !forgotten && wanted > 0 && fetched < wanted;
        // A desktop installed as a window of another computer's Spaces says so in its own words.
        let desk = crate::DESKTOP;
        if (!paired || forgotten) && !desk {
            return self.welcome(forgotten, cx).into_any_element();
        }
        let (title, words) = if !paired {
            if desk {
                (
                    if forgotten { "Connect to your Spaces again" } else { "Connect to your Spaces" },
                    "The other computer no longer knows this one. On it, open Spaces, then Settings › Devices, and choose Copy link. Open the link here.",
                )
            } else {
                (
                    if forgotten { "Pair with your Mac again" } else { "Pair with your Mac" },
                    "On your Mac, open Spaces, then Settings › Devices, and choose Pair iPhone. Point this iPhone's Camera at the code, then tap the Spaces link it shows.",
                )
            }
        } else if copying {
            if desk {
                ("Bringing your spaces over", "From the other computer, this once. Next time Spaces opens with them at once.")
            } else {
                ("Bringing your spaces over", "From your computer, this once. Next time Spaces opens with them at once.")
            }
        } else if forgotten || since.elapsed() > std::time::Duration::from_secs(4) {
            if desk {
                ("Reaching your Spaces", "Spaces needs to be open on the other computer, and both on the same network, or both on Tailscale.")
            } else {
                ("Reconnecting", "Keep Spaces open on your computer. Use the same Wi-Fi on both devices, or connect both to Tailscale.")
            }
        } else {
            ("", "")
        };
        // Paired and not forgotten, it is working on it: a spinner says so from the first moment, or a bar the copy.
        let busy = paired && !forgotten && !copying;
        // The paper of the appearance, as under the app on a phone (`seed/main.js`): the theme's background is the
        // glass's tint once the app has run, which shows nothing behind it here.
        let dark = matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let Paper { fg, muted, paper, .. } = Paper::of(dark);
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .px(px(32.))
            .bg(paper)
            // Working on it: the ring, turning (a bar under it while the first copy comes over).
            .children((busy || copying).then(|| div().pb(px(if title.is_empty() { 0. } else { 24. })).child(self.ring(fg, cx))))
            // Else the app's icon, which the bundle carries (`ios/Info.plist`): there is no app to draw it with yet.
            .children(
                (!title.is_empty() && !busy && !copying)
                    .then(|| std::env::current_exe().ok()?.parent().map(|bundle| bundle.join("AppIcon60x60@3x.png")))
                    .flatten()
                    .filter(|icon| icon.is_file())
                    .map(|icon| img(icon).size(px(60.)).rounded(px(14.)).mb(px(20.))),
            )
            .children((!title.is_empty()).then(|| div().text_size(px(22.)).font_weight(FontWeight::MEDIUM).text_color(fg).child(title)))
            .children((!title.is_empty()).then(|| {
                div().pt(px(10.)).max_w(px(340.)).text_size(px(15.)).line_height(relative(1.45)).text_center().text_color(muted).child(words)
            }))
            .children(copying.then(|| {
                let done = fetched as f32 / wanted as f32;
                v_flex()
                    .pt(px(24.))
                    .gap(px(8.))
                    .items_center()
                    .child(
                        div()
                            .w(px(200.))
                            .h(px(4.))
                            .rounded_full()
                            .bg(muted.opacity(0.25))
                            .child(div().h_full().w(px(200. * done)).rounded_full().bg(fg)),
                    )
                    .child(div().text_size(px(13.)).text_color(muted).child(format!("{fetched} of {wanted}")))
            }))
            // Keep Chats above the scanner. The scanner appears after four seconds and must not take its tap.
            .children(multiple_hosts().then(|| self.others(dark, cx)).flatten())
            // Paired, the computer out of reach for a while: the code may be an old one, so the scanner is a way on too.
            .children((!desk && paired && !busy_only(copying, &title)).then(|| {
                div().pt(px(28.)).child(self.scan_button("scan-again", "Scan a new code", false, dark, cx))
            }))
            .children(self.scan_problem.clone().map(|problem| {
                div().pt(px(12.)).max_w(px(320.)).text_size(px(13.)).text_center().text_color(muted).child(problem)
            }))
            .children((!multiple_hosts()).then(|| self.others(dark, cx)).flatten())
            .into_any_element()
    }

    /// The ring of a wait (`ring.rs`), which goes on turning while it is drawn.
    fn ring(&mut self, color: Rgba, cx: &mut Context<Self>) -> impl IntoElement + use<> {
        let since = *self.waiting_since.get_or_insert_with(std::time::Instant::now);
        self.turning = true;
        crate::ring::ring(since, 84., color, cx.reduce_motion())
    }

    /// This computer's own Spaces is starting: nothing for a moment, then the ring in the middle of the glass.
    fn starting(&mut self, cx: &mut Context<Self>) -> AnyElement {
        let dark = matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let fg = Paper::of(dark).fg;
        div().size_full().flex().items_center().justify_center().child(self.ring(fg, cx)).into_any_element()
    }

    /// The window's other sides, under a wait: a way out of a computer that does not answer, in place.
    fn others(&self, dark: bool, cx: &mut Context<Self>) -> Option<AnyElement> {
        let others: Vec<Arc<Side>> = sides::all().into_iter()
            .filter(|side| self.side.can_open(side) && side.id != self.side.id && side.paired()).collect();
        if others.is_empty() {
            return None;
        }
        let Paper { fg, quiet, .. } = Paper::of(dark);
        Some(
            v_flex()
                .pt(px(28.))
                .when(multiple_hosts(), |el| el.child(div().id("paired-chats").p_3().text_color(fg).font_semibold().child("Chats")
                    .on_click(cx.listener(|this, _, _, cx| { this.phone_chats = true; cx.notify(); }))))
                .gap(px(8.))
                .items_center()
                .children(others.into_iter().enumerate().map(|(index, side)| {
                    let label = if side.here { "Show this computer's Spaces".to_owned() } else { format!("Show {}", side.name()) };
                    div()
                        .id(("other-side", index))
                        .px(px(16.))
                        .h(px(36.))
                        .rounded(px(18.))
                        .bg(quiet)
                        .flex()
                        .items_center()
                        .text_size(px(14.))
                        .text_color(fg)
                        .child(label)
                        .on_click(cx.listener(move |this, _, window, cx| this.show_side(side.clone(), window, cx)))
                }))
                .into_any_element(),
        )
    }

    /// A phone that has never been paired: what Spaces on an iPhone is, how to pair it, and the button that scans the
    /// Mac's code in the app. The App Store's reviewer sees this too, so it says what the app is for on its own.
    fn welcome(&mut self, forgotten: bool, cx: &mut Context<Self>) -> impl IntoElement {
        let dark = matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let Paper { fg, muted, faint, line, paper, .. } = Paper::of(dark);
        let icon = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|bundle| bundle.join("AppIcon60x60@2x.png")))
            .filter(|icon| icon.is_file());
        let step = |n: &'static str, title: &'static str, words: &'static str| {
            h_flex()
                .w_full()
                .gap(px(14.))
                .items_start()
                .child(
                    div()
                        .flex_none()
                        .size(px(26.))
                        .rounded_full()
                        .border_1()
                        .border_color(line)
                        .flex()
                        .items_center()
                        .justify_center()
                        .text_size(px(13.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(muted)
                        .child(n),
                )
                .child(
                    v_flex()
                        .flex_1()
                        .min_w_0()
                        .gap(px(2.))
                        .child(div().text_size(px(16.)).font_weight(FontWeight::MEDIUM).text_color(fg).child(title))
                        .child(div().text_size(px(14.)).line_height(relative(1.4)).text_color(muted).child(words)),
                )
        };
        v_flex()
            .size_full()
            .bg(paper)
            .px(px(28.))
            .pt(px(96.))
            .pb(px(40.))
            .child(
                v_flex()
                    .flex_1()
                    .w_full()
                    .max_w(px(420.))
                    .mx_auto()
                    .children(icon.map(|icon| img(icon).size(px(72.)).rounded(px(16.)).mb(px(24.))))
                    .child(
                        div()
                            .text_size(px(32.))
                            .font_weight(FontWeight::BOLD)
                            .text_color(fg)
                            .child(if forgotten { "Pair again" } else { "Spaces" }),
                    )
                    .child(
                        div().pt(px(10.)).text_size(px(17.)).line_height(relative(1.4)).text_color(muted).child(if forgotten {
                            "Check the pairing on your Mac. If this iPhone is no longer listed, show a new code and scan it."
                        } else {
                            "Your spaces live on your Mac, with its AI. This app is a window onto them: the same spaces and conversations, in your pocket."
                        }),
                    )
                    .child(
                        v_flex()
                            .pt(px(36.))
                            .gap(px(20.))
                            .child(step("1", "Open Spaces on your Mac", "Get it free at usespaces.app if you don't have it yet."))
                            .child(step("2", "Show the code", "Settings › Devices › Pair iPhone."))
                            .child(step("3", "Scan it", "Point this iPhone at the code. Both need the same Wi-Fi, or Tailscale.")),
                    ),
            )
            .child(
                v_flex()
                    .w_full()
                    .max_w(px(420.))
                    .mx_auto()
                    .gap(px(14.))
                    .items_center()
                    .children(self.others(dark, cx))
                    .child(self.scan_button("scan", "Scan the code", true, dark, cx))
                    .children(self.scan_problem.clone().map(|problem| {
                        div().max_w(px(320.)).text_size(px(13.)).text_center().text_color(muted).child(problem)
                    }))
                    .child(
                        div()
                            .id("get-mac")
                            .text_size(px(14.))
                            .text_color(faint)
                            .child("No Mac app yet? usespaces.app")
                            .on_click(|_, _, cx| cx.open_url("https://usespaces.app/download/")),
                    ),
            )
    }

    /// The button that opens the camera to read the Mac's code (`scan.rs`) and keeps the pairing it names.
    fn scan_button(&self, id: &'static str, label: &'static str, main: bool, dark: bool, cx: &mut Context<Self>) -> impl IntoElement {
        let colours = Paper::of(dark);
        let (fill, ink) = if main { (colours.fg, colours.paper) } else { (colours.quiet, colours.fg) };
        h_flex()
            .id(id)
            .w_full()
            .max_w(px(360.))
            .h(px(52.))
            .rounded(px(26.))
            .bg(fill)
            .items_center()
            .justify_center()
            .gap(px(8.))
            .text_size(px(17.))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(ink)
            .child(svg().path("icons/scan-line.svg").size(px(20.)).text_color(ink))
            .child(label)
            .on_click(cx.listener(|this, _, _, cx| this.start_scan(cx)))
    }

    // The device request can arrive while the native root is already updating. Let the mounted
    // app post its own toast; the unmounted recovery screen draws the same problem itself.
    fn pairing_problem(&mut self, problem: String) {
        self.side.bus.post("action-error".into(), json!({"text": problem}));
        self.scan_problem = Some(problem.into());
    }

    fn start_scan(&mut self, cx: &mut Context<Self>) {
        let answer = match crate::scan::scan() {
            Ok(answer) => answer,
            Err(problem) => {
                self.pairing_problem(problem);
                cx.notify();
                return;
            }
        };
        self.scan_problem = None;
        cx.notify();
        let handle = cx.active_window().or_else(|| cx.windows().first().copied());
        cx.spawn(async move |this, cx| {
            let found = match answer.recv().await {
                Ok(Ok(Some(link))) => crate::remote::Pairing::from_link(&link).ok_or_else(|| "Scan a Spaces pairing code from Settings › Devices.".to_owned()),
                Ok(Err(problem)) => Err(problem),
                _ => return,
            };
            let Some(handle) = handle else { return };
            let _ = handle.update(cx, |_, window, cx| {
                this.update(cx, |this, cx| match found {
                    Ok(pairing) => this.keep_pairing(pairing, window, cx),
                    Err(problem) => {
                        this.pairing_problem(problem);
                        cx.notify();
                    }
                })
            });
        })
        .detach();
    }

    /// What the window shows once the brain stopped for good: nothing the person made is lost (it is all on disk),
    /// and starting the app again is the way on. Over whatever was shown, which can no longer do anything.
    fn stopped_screen(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let log = crate::paths::logs().map(|logs| logs.join("brain.log"));
        // Its own paper, as the phone's wait (`waiting`): the theme's background is the glass's tint, see-through.
        let dark = matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
        let (fg, muted) = if dark { (rgb(0xf5f5f7), rgb(0xa1a1a6)) } else { (rgb(0x1d1d1f), rgb(0x6e6e73)) };
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .p_8()
            .bg(if dark { rgb(0x0a0a0a) } else { rgb(0xf5f5f5) })
            .child(
                v_flex()
                    .w_full()
                    .max_w(px(480.))
                    .gap_4()
                    .child(div().text_xl().font_semibold().text_color(fg).child("Spaces stopped working"))
                    .child(
                        div()
                            .text_sm()
                            .text_color(muted)
                            .child("Your spaces and conversations are safe. Start Spaces again to go on where you were."),
                    )
                    .child(
                        h_flex()
                            .gap_2()
                            .child(Button::new("start-again").primary().label("Start again").on_click(|_, _, cx| restart(cx)))
                            .children(log.filter(|log| log.is_file()).map(|log| {
                                Button::new("show-log").label("Show details").on_click(move |_, _, _| crate::paths::reveal(&log))
                            })),
                    ),
            )
    }

    fn way_back(&self, problem: &SharedString, cx: &mut Context<Self>) -> impl IntoElement {
        v_flex()
            .size_full()
            .items_center()
            .justify_center()
            .p_8()
            .child(
                v_flex()
                    .w_full()
                    .max_w(px(560.))
                    .gap_4()
                    .child(div().text_xl().font_semibold().child("The app could not start"))
                    .child(
                        div()
                            .id("problem")
                            .max_h(px(260.))
                            .overflow_y_scroll()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child(problem.clone()),
                    )
                    .child(
                        h_flex()
                            .gap_2()
                            .child(
                                Button::new("undo")
                                    .primary()
                                    .label("Undo last change")
                                    .loading(self.recovering)
                                    .on_click(cx.listener(|this, _, window, cx| this.recover("app.undo", window, cx))),
                            )
                            .child(
                                Button::new("reset")
                                    .label("Reset to the original app")
                                    .disabled(self.recovering)
                                    .on_click(cx.listener(|this, _, window, cx| this.recover("app.reset", window, cx))),
                            ),
                    ),
            )
    }
}

// Only the phone sees the combined list. A paired app cannot read another pairing's titles or choose its chat.
pub(crate) struct RecentChat { id: u64, title: String, updated: u64 }

pub(crate) fn multiple_hosts() -> bool {
    !crate::DESKTOP && sides::all().len() > 1
}

fn recent_chats(value: &Value) -> Vec<RecentChat> {
    value.as_array().into_iter().flatten().filter_map(|row| {
        if !row["parent"].is_null() || !row["archived"].is_null() { return None; }
        Some(RecentChat {
            id: row["id"].as_u64()?,
            title: row["title"].as_str().unwrap_or("New chat").chars().take(180).collect(),
            updated: row["updatedAt"].as_u64().unwrap_or_default(),
        })
    }).collect()
}

impl Kernel {
    fn conversation_picker(&self, window: &Window, cx: &mut Context<Self>) -> AnyElement {
        let Paper { fg, muted, line, paper, .. } = Paper::of(matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark));
        let safe = window.insets().safe_area;
        let mut rows = Vec::new();
        let mut offline = Vec::new();
        for side in sides::all() {
            if !side.paired() || side.brain.forgotten() { continue; }
            let name = side.name();
            let online = side.brain.connected();
            if !online { offline.push(name.clone()); }
            for chat in side.recent.lock().unwrap().iter() {
                rows.push((chat.updated, side.clone(), chat.id, chat.title.clone(), name.clone(), online));
            }
        }
        rows.sort_by_key(|row| std::cmp::Reverse(row.0));
        let mut list = v_flex().id("phone-conversations").flex_1().min_h_0().overflow_y_scroll();
        for name in offline { list = list.child(div().py_2().text_sm().text_color(muted).child(format!("{name} is offline"))); }
        if rows.is_empty() { list = list.child(div().py_3().text_color(muted).child("No recent chats")); }
        let older = rows.len() > self.recent_limit;
        for (_, owner, id, title, name, online) in rows.into_iter().take(self.recent_limit) {
            list = list.child(v_flex().id(SharedString::from(format!("recent-{}-{id}",owner.id))).flex_none().py_3().gap_1()
                .border_b_1().border_color(line).text_color(if online { fg } else { muted })
                .child(div().truncate().child(title)).child(div().truncate().text_sm().text_color(muted).child(name))
                .when(online, |el| el.on_click(cx.listener(move |this, _, window, cx| {
                    if !this.phone_chats || !sides::get(&owner.id).is_some_and(|s| Arc::ptr_eq(&s, &owner))
                        || !owner.brain.connected() || owner.brain.forgotten() || !owner.paired()
                        || !owner.recent.lock().unwrap().iter().any(|chat| chat.id == id) { cx.notify(); return; }
                    owner.navigate("select", json!(id));
                    this.show_side(owner.clone(), window, cx);
                    cx.notify();
                }))));
        }
        if older {
            list = list.child(div().id("earlier-chats").py_3().child("Show older chats")
                .on_click(cx.listener(|this, _, _, cx| { this.recent_limit += 100; cx.notify(); })));
        }
        v_flex().absolute().inset_0().occlude().bg(paper).text_color(fg).text_size(px(16.))
            .pt(safe.top + px(8.)).pb(safe.bottom + px(76.)).pl(safe.left + px(20.)).pr(safe.right + px(20.))
            .child(h_flex().flex_none().items_center().justify_between().h(px(48.))
                .child(div().text_xl().font_semibold().child("Chats"))
                .when(self.content.is_some() && self.side.brain.connected(), |el| el.child(div().id("local-chats").py_3().text_sm().child("Manage").on_click(cx.listener(|this, _, _, cx| {
                    this.phone_chats = false;
                    this.side.bus.post("tab-bar".into(), json!({"id":"chats"})); cx.notify();
                }))))
                .child(div().id("close-chats").py_3().child("Done").on_click(cx.listener(|this, _, _, cx| { this.phone_chats = false; cx.notify(); }))))
            .child(list).into_any_element()
    }
}

impl Render for Kernel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        static FIRST: std::sync::Once = std::sync::Once::new();
        FIRST.call_once(|| crate::log::mark("first frame"));
        // The keyboard coming up or going down changes only the window's insets, which redraws the window.
        self.keep_safe_area(window, cx);
        self.turning = false;
        // Which copy loads hidden behind, whose web pages stay where the shown copy puts them (`keep::incoming`).
        gpui_shell::keep::incoming(self.incoming.as_ref().map(|(view, _, _)| view), cx);
        // A phone the Mac forgot asks to be paired again, over whatever it showed.
        let body = match (&self.content, &self.problem) {
            _ if !self.side.here && self.side.brain.forgotten() => self.waiting(cx).into_any_element(),
            _ if self.stopped && self.side.here => self.stopped_screen(cx).into_any_element(),
            // A copy loading anew is drawn too, hidden behind, so it has laid itself out when it takes over. Hidden,
            // it takes no pointer.
            (Some(content), _) => div()
                .size_full()
                .relative()
                .child(div().size_full().child(content.clone()))
                .children(
                    self.incoming
                        .as_ref()
                        .map(|(incoming, _, _)| div().absolute().top_0().left_0().size_full().invisible().child(incoming.clone())),
                )
                .into_any_element(),
            (None, Some(problem)) => self.way_back(&problem.clone(), cx).into_any_element(),
            // Waiting for the brain: the empty glass window, or on a phone what it waits for.
            (None, None) if self.side.here => self.starting(cx),
            (None, None) => self.waiting(cx).into_any_element(),
        };
        if self.turning && !cx.reduce_motion() {
            window.request_animation_frame();
        }
        // Files dropped anywhere on the window are the app's to take.
        let dropped = cx.listener(|this, dropped: &ExternalPaths, _, cx| {
            let (side, paths) = (this.side.clone(), dropped.paths().to_vec());
            cx.spawn(async move |_, _| files::hand_over(&side, &paths).await).detach();
        });
        // A picture or files pasted into a field go where dropped ones go. Caught before the field, which would
        // insert nothing: it takes only text.
        let paste = cx.listener(|this, _: &gpui_kit::base::input::Paste, _, cx| {
            let Some((paths, folder)) = cx.read_from_clipboard().as_ref().and_then(files::pasted) else { return };
            cx.stop_propagation();
            let side = this.side.clone();
            cx.spawn(async move |_, _| {
                files::hand_over(&side, &paths).await;
                if let Some(folder) = folder {
                    drop(std::fs::remove_dir_all(folder));
                }
            })
            .detach();
        });
        // Whether a press is held: a new copy waits for it to end before it takes over (design-6, swap-8), since the
        // element under the pointer would be replaced mid-drag (a slider, a canvas, the notch pulled bigger).
        let down = cx.listener(|this, _: &MouseDownEvent, _, _| this.pressing = true);
        let up = cx.listener(|this, _: &MouseUpEvent, _, _| this.pressing = false);
        div()
            .size_full()
            .on_drop(dropped)
            .capture_action(paste)
            .capture_any_mouse_down(down)
            .capture_any_mouse_up(up)
            .child(body)
            .when(self.phone_chats, |el| el.relative().child(self.conversation_picker(window, cx)))
    }
}

/// A shortcut with the system's own modifier: ⌘ on a Mac, Ctrl on Windows, where ⌘'s place is taken by the Windows
/// key. `key!("alt-z")` is ⌥⌘Z on a Mac and Ctrl+Alt+Z on Windows.
macro_rules! key {
    ($rest:literal) => {
        if cfg!(target_vendor = "apple") { concat!("cmd-", $rest) } else { concat!("ctrl-", $rest) }
    };
}

/// One of the app's own actions (`cx.bind_keys` in `main.js`), for a menu item. The window's root handles it.
fn script(id: &'static str) -> gpui_shell::action::ShellAction {
    gpui_shell::action::ShellAction::new(id)
}

/// The menu bar of a Mac app: the app's own menu, File, Edit, View, Go, Window and Help, each item an action the
/// window already has. The app's shortcuts are bound here too, so each menu shows its own: a menu reads its key
/// equivalents from the keymap when it is set, before the app's `main.js` binds them. Edit's items are the fields'
/// own actions (gpui-base's input), with the system's names so macOS greys them out where they do not apply.
fn menus(cx: &mut App) {
    cx.bind_keys([
        KeyBinding::new(if cfg!(windows) { "alt-f4" } else if cfg!(target_vendor = "apple") { "cmd-q" } else { "ctrl-q" }, Quit, None),
        KeyBinding::new(key!("alt-z"), UndoLastChange, None),
        KeyBinding::new(key!("alt-r"), ReloadApp, None),
        KeyBinding::new(key!("h"), Hide, None),
        KeyBinding::new(key!("alt-h"), HideOthers, None),
        KeyBinding::new(key!("m"), Minimize, None),
        KeyBinding::new(key!("n"), script("new_chat"), None),
        KeyBinding::new(key!("p"), script("export_pdf"), None),
        KeyBinding::new(key!(","), script("open_settings"), None),
        KeyBinding::new(key!("b"), script("toggle_sidebar"), None),
        KeyBinding::new(key!("k"), script("ask"), None),
        KeyBinding::new(key!("r"), script("update_space"), None),
        KeyBinding::new(key!("["), script("go_back"), None),
        KeyBinding::new(key!("="), script("zoom_in"), None),
        KeyBinding::new(key!("-"), script("zoom_out"), None),
        KeyBinding::new(key!("0"), script("zoom_reset"), None),
    ]);
    cx.on_action(|_: &About, _| about());
    cx.on_action(|_: &Disconnect, _| {
        if let Some(side) = sides::shown().filter(|side| !side.here) {
            sides::ask(sides::Ask::Forget(side.id.clone()));
        }
    });
    cx.on_action(|_: &ConnectFromClipboard, _| sides::ask(sides::Ask::Clipboard));
    cx.on_action(|_: &Hide, cx| cx.hide());
    cx.on_action(|_: &HideOthers, cx| cx.hide_other_apps());
    cx.on_action(|_: &ShowAll, cx| cx.unhide_other_apps());
    let on_window = |cx: &mut App, act: fn(&mut Window)| {
        if let Some(window) = cx.active_window() {
            let _ = window.update(cx, |_, window, _| act(window));
        }
    };
    cx.on_action(move |_: &Minimize, cx| on_window(cx, |window| window.minimize_window()));
    cx.on_action(move |_: &Zoom, cx| on_window(cx, |window| window.zoom_window()));
    crate::native::listen(cx);
    // A view that throws while drawn has no script left to offer a way out: main.js has the agent fix it.
    gpui_shell::on_fix_request(|error, _, _| crate::bus::post("fix-view".into(), json!({ "error": error })));
    set_menus(cx);
}

/// Sets the menu bar: Spaces' own menus, which stay, then those the app added (`native.menus`), whose keys are bound.
pub fn set_menus(cx: &mut App) {
    let (added, bindings) = crate::native::added(cx);
    cx.bind_keys(bindings);
    let mut all = fixed_menus();
    // Window and Help stay last, where macOS puts them.
    let tail = all.split_off(all.len() - 2);
    all.extend(added);
    all.extend(tail);
    cx.set_menus(all);
}

/// Spaces' own menus.
fn fixed_menus() -> Vec<Menu> {
    use gpui_kit::base::input::{Copy, Cut, Paste, Redo, SelectAll, Undo};
    vec![
        Menu {
            name: "Spaces".into(),
            items: vec![
                MenuItem::action("About Spaces", About),
                MenuItem::separator(),
                MenuItem::action("Settings…", script("open_settings")),
                MenuItem::separator(),
                // Another computer's Spaces is paired from a link copied there; the one shown can be forgotten.
                MenuItem::action("Connect to Another Computer…", ConnectFromClipboard),
            ]
            .into_iter()
            .chain(connected_to().map(|name| MenuItem::action(format!("Disconnect from {name}"), Disconnect)))
            .chain([
                MenuItem::separator(),
                MenuItem::os_submenu("Services", SystemMenuType::Services),
                MenuItem::separator(),
                MenuItem::action("Hide Spaces", Hide),
                MenuItem::action("Hide Others", HideOthers),
                MenuItem::action("Show All", ShowAll),
                MenuItem::separator(),
                MenuItem::action("Quit Spaces", Quit),
            ])
            .collect(),
            disabled: false,
        },
        Menu {
            name: "File".into(),
            items: vec![MenuItem::action("New Chat", script("new_chat")), MenuItem::separator(), MenuItem::action("Export as PDF…", script("export_pdf"))],
            disabled: false,
        },
        Menu {
            name: "Edit".into(),
            items: vec![
                MenuItem::os_action("Undo", Undo, OsAction::Undo),
                MenuItem::os_action("Redo", Redo, OsAction::Redo),
                MenuItem::separator(),
                MenuItem::os_action("Cut", Cut, OsAction::Cut),
                MenuItem::os_action("Copy", Copy, OsAction::Copy),
                MenuItem::os_action("Paste", Paste, OsAction::Paste),
                MenuItem::os_action("Select All", SelectAll, OsAction::SelectAll),
                MenuItem::separator(),
                MenuItem::action("Undo Last Change to the App", UndoLastChange),
            ],
            disabled: false,
        },
        Menu {
            name: "View".into(),
            items: vec![
                MenuItem::action("Show or Hide the Sidebar", script("toggle_sidebar")),
                MenuItem::action("Ask", script("ask")),
                MenuItem::action("Update Space", script("update_space")),
                MenuItem::separator(),
                // The whole window, as a browser zooms a page (`zoomBy` in main.js, `Window::set_zoom`).
                MenuItem::action("Actual Size", script("zoom_reset")),
                MenuItem::action("Zoom In", script("zoom_in")),
                MenuItem::action("Zoom Out", script("zoom_out")),
                MenuItem::separator(),
                MenuItem::action("Reload", ReloadApp),
                // macOS adds Enter Full Screen to a menu named View by itself.
            ],
            disabled: false,
        },
        Menu { name: "Go".into(), items: vec![MenuItem::action("Back", script("go_back"))], disabled: false },
        Menu {
            name: "Window".into(),
            items: vec![MenuItem::action("Minimize", Minimize), MenuItem::action("Zoom", Zoom)],
            disabled: false,
        },
        Menu {
            name: "Help".into(),
            items: vec![MenuItem::action("Show Introduction", ShowIntroduction), MenuItem::separator(), MenuItem::action("Reset to the Original App", ResetApp)],
            disabled: false,
        },
    ]
}

/// Where a second start of the app leaves the link it was started with for the window already open on the home.
const HANDED: &str = "opened.link";

/// A desktop started with a link as its argument: Windows opens a `spaces://` link that way (the installer claims the
/// scheme), a new start each time. When a window already has this home, the link is left for it (`HANDED`) and this
/// start ends; otherwise this window asks about it once it is open.
fn hand_over_link(home: &Path) {
    // Any link of Spaces: a pairing, or one for the app (`links.rs`).
    let Some(link) = std::env::args().skip(1).map(|argument| argument.trim().to_owned()).find(|argument| crate::links::classify(argument) != crate::links::Opened::Foreign) else { return };
    if crate::home_lock::held(home) {
        if let Err(error) = std::fs::write(home.join(HANDED), &link) {
            eprintln!("could not hand the link to the open window: {error}");
        }
        // Its window may be put away behind the icon in the notification area.
        #[cfg(windows)]
        crate::tray_windows::raise(home);
        std::process::exit(0);
    }
    crate::links::opened(&link, "start", |pairing| sides::ask(sides::Ask::Connect(pairing, true)));
}

/// Takes the links a later start left for this window (`hand_over_link`), once a second.
fn follow_handed(home: PathBuf, cx: &mut App) {
    cx.spawn(async move |cx| {
        loop {
            cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
            let path = home.join(HANDED);
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let _ = std::fs::remove_file(&path);
            crate::links::opened(text.trim(), "handed", |pairing| sides::ask(sides::Ask::Connect(pairing, true)));
        }
    })
    .detach();
}

/// The Mac's own About panel: the app's icon, name and version, from its bundle.
fn about() {
    if !crate::DESKTOP {
        return;
    }
    crate::appearance::about_panel();
}

pub fn run(components: FrozenComponentRegistry) {
    // The window's place, the links handed to it and its lock are this device's, whatever Spaces it shows.
    let own = sides::own_home();
    if crate::DESKTOP {
        hand_over_link(&own);
    }
    // Spaces started again while it runs behind its icon in the notification area (`tray_windows.rs`): the window
    // already on this home comes back, and this start ends. Before, it ended with nothing shown.
    #[cfg(windows)]
    if crate::home_lock::held(&own) && crate::tray_windows::raise(&own) {
        std::process::exit(0);
    }
    let handed_home = own.clone();

    crate::log::step("opening the application");
    let application = crate::app().with_assets(Assets);
    // A device is paired by the link another computer shows (its QR code read by a phone's Camera, or copied and
    // opened on a desktop), which opens Spaces with it, at launch or while it runs. A desktop asks first; a phone's
    // Camera already did. Any other link of Spaces is the app's (`links.rs`).
    application.on_open_urls(|links| {
        for link in links {
            crate::links::opened(&link, "system", |pairing| sides::ask(sides::Ask::Connect(pairing, crate::DESKTOP)));
        }
    });
    // The window's red button puts it away instead of closing it (below), and a click on Spaces in the Dock or in
    // Applications brings it back. Before, the window closed for good while the app, its brain and its menu bar icon
    // went on, and nothing but Quit and opening it again brought it back.
    #[cfg(target_os = "macos")]
    application.on_reopen(|cx| {
        if let Some(window) = MAIN.with(std::cell::Cell::get) {
            let _ = window.update(cx, |_, window, _| window.activate_window());
        }
    });
    application.run(move |cx| {
        crate::log::step("the application runs");
        // The Apple Watch reaches the Mac through this phone (`watch.rs`).
        #[cfg(target_os = "ios")]
        crate::watch::start();
        gpui_shell::init_with_components(cx, &components);
        crate::embed::set_catalog(&components);
        crate::log::step("components ready");
        #[cfg(target_os = "macos")]
        if crate::brain::resources().is_none() {
            crate::dock::show_icon();
        }
        // Windows shows notifications and groups the taskbar under this identity; Linux names the app in its
        // notifications.
        #[cfg(not(target_vendor = "apple"))]
        cx.set_app_identity(IDENTITY, "Spaces");

        // Every Spaces this window can show, each with its own brain or link, and the one to open with (`sides.rs`).
        let side = match sides::open() {
            Ok(side) => side,
            Err(error) => {
                eprintln!("spaces: {error:#}");
                std::process::exit(1);
            }
        };
        log::install();
        sides::show(&side);
        crate::log::step("sides found");
        // The brain takes the longest to answer its first request: it starts before the window and its runtime are
        // made, instead of after (about 60 ms sooner, `scripts/cold-start.sh`).
        if let Some(here) = sides::here() {
            wake_own(&here);
        }
        // Pushes while the app is closed: a token from Apple, given to each paired Mac (`push.rs`).
        #[cfg(target_os = "ios")]
        crate::push::start();
        crate::local::follow(cx);
        crate::pages_proxy::serve_scheme();

        let runtime = match ShellRuntime::new_with_components(cx, components.clone()) {
            Ok(runtime) => runtime,
            Err(error) => {
                eprintln!("spaces: the script runtime did not start: {error:#}");
                std::process::exit(1);
            }
        };

        // The editor's declarations (`gpui-kit.d.ts`, a megabyte in each folder of the app, 35 of a 44 MB published
        // app) are for someone editing: the agent's are written into the app's source by the brain. A published copy
        // is never edited, and a phone mirrors it; only a development source folder gets them.
        runtime.set_editor_files(dev_app().is_some());
        crate::log::step("script runtime ready");
        cx.on_action(|_: &Quit, cx| cx.quit());
        menus(cx);

        if crate::DESKTOP {
            crate::appearance::at_start(&side.home);
        }
        // The native spinners and shimmer stand still for a person who asked the system for less motion.
        cx.set_reduce_motion(crate::appearance::reduced_motion());
        let (bounds, display) = crate::place::load(&own, cx);
        let options = WindowOptions {
            window_bounds: Some(bounds),
            display_id: display,
            titlebar: Some(TitlebarOptions {
                title: Some("Spaces".into()),
                // On Windows and Linux the system's own title bar, with its buttons to move, size and close the window:
                // the app draws none of its own there yet.
                appears_transparent: cfg!(target_os = "macos"),
                traffic_light_position: Some(point(px(18.), px(15.))),
            }),
            window_background: WindowBackgroundAppearance::Blurred,
            window_min_size: Some(size(px(420.), px(360.))),
            // Linux matches a window to its launcher and icon by this (`StartupWMClass` in the desktop entry).
            app_id: Some(IDENTITY.to_owned()),
            ..Default::default()
        };
        let kernel: Rc<std::cell::OnceCell<WeakEntity<Kernel>>> = Rc::default();
        let created = kernel.clone();
        let window = cx
            .open_window(options, move |window, cx| {
                theme::apply(cx);
                #[cfg(target_os = "macos")]
                window.on_window_should_close(cx, |window, cx| {
                    // Full screen has a Space of its own, which a window taken off the screen would leave empty:
                    // the app is hidden instead, and shown again the same way.
                    if window.is_fullscreen() {
                        cx.hide();
                    } else {
                        crate::native::put_away(window);
                    }
                    false
                });
                // Off a Mac an app ends with its last window, and the brain with it. On Windows the close button puts
                // the window away behind the icon in the notification area instead, which brings it back and quits.
                #[cfg(windows)]
                window.on_window_should_close(cx, |window, _| {
                    if !crate::tray_windows::installed() {
                        return true;
                    }
                    crate::tray_windows::put_away(window);
                    false
                });
                let kernel = cx.new(|cx| Kernel::new(runtime, components, side, window, cx));
                let _ = created.set(kernel.downgrade());
                // Script dialogs, sheets and toasts live on the runtime's root; the component library's on its own.
                let shell = cx.new(|cx| ShellRoot::new(kernel.clone().into(), window, cx));
                let held = shell.downgrade();
                kernel.update(cx, |kernel, _| kernel.shell = Some(held));
                cx.new(|cx| Root::new(shell, window, cx))
            })
            .expect("the window opens");
        crate::log::step("window open");
        #[cfg(target_os = "macos")]
        MAIN.with(|main| main.set(Some(window.into())));
        // More windows of the published app, for `native.openWindow`.
        {
            let kernel = kernel.clone();
            crate::native::set_opener(
                Box::new(move |options, cx| {
                    let entity = kernel.get().and_then(|weak| weak.upgrade()).ok_or_else(|| anyhow!("the window is not open"))?;
                    entity.update(cx, |kernel, cx| kernel.open_view(options, cx))
                }),
                cx,
            );
        }
        // The Spaces icon in the menu bar, which drops the notch (`tray.rs`): this computer's own Spaces, when it has
        // been used.
        #[cfg(target_os = "macos")]
        if sides::here().is_some_and(|here| here.brain.awake()) {
            crate::tray::install(|| drop(crate::tray::ASKS.0.try_send(crate::tray::Ask::Toggle)));
            let kernel = kernel.clone();
            cx.spawn(async move |cx| {
                while let Ok(ask) = crate::tray::ASKS.1.recv().await {
                    let Some(entity) = kernel.get().and_then(|weak| weak.upgrade()) else { continue };
                    let _ = window.update(cx, |_, main, cx| {
                        entity.update(cx, |kernel, cx| match ask {
                            crate::tray::Ask::Toggle => kernel.toggle_tray(cx),
                            crate::tray::Ask::Close => kernel.close_tray(cx),
                            crate::tray::Ask::Open => {
                                kernel.close_tray(cx);
                                cx.activate(true);
                                main.activate_window();
                            }
                        })
                    });
                }
            })
            .detach();
        }
        // The Spaces icon in Windows' notification area, which the window is put away behind (`tray_windows.rs`).
        #[cfg(windows)]
        if crate::tray_windows::install(&handed_home) {
            cx.on_app_quit(|_| {
                crate::tray_windows::remove();
                async {}
            })
            .detach();
            cx.spawn(async move |cx| {
                while let Ok(ask) = crate::tray_windows::ASKS.1.recv().await {
                    match ask {
                        crate::tray_windows::Ask::Open => {
                            let _ = window.update(cx, |_, window, _| {
                                crate::tray_windows::bring_back(window);
                                window.activate_window();
                            });
                        }
                        crate::tray_windows::Ask::Quit => cx.update(|cx| cx.quit()),
                    }
                }
            })
            .detach();
        }
        if crate::DESKTOP {
            follow_handed(handed_home.clone(), cx);
        }
        // What scripts, the menu and links ask about the window's sides, each after the turn that asked.
        {
            let kernel = kernel.clone();
            cx.spawn(async move |cx| {
                while let Ok(ask) = sides::ASKS.1.recv().await {
                    let Some(entity) = kernel.get().and_then(|weak| weak.upgrade()) else { continue };
                    let _ = window.update(cx, |_, window, cx| entity.update(cx, |kernel, cx| kernel.asked(ask, window, cx)));
                }
            })
            .detach();
        }

        // The ways back are the app's, not an element's: they must work whatever has the keyboard, and when
        // nothing has, which is the state a broken script leaves the window in.
        let way_back = move |act: fn(&mut Kernel, &mut Window, &mut Context<Kernel>), cx: &mut App| {
            let Some(kernel) = kernel.get().cloned() else { return };
            // The action arrives while the window is handling the key or the menu, so it is acted on after that.
            cx.defer(move |cx| {
                let _ = window.update(cx, |_, window, cx| kernel.update(cx, |kernel, cx| act(kernel, window, cx)));
            });
        };
        let act = way_back.clone();
        cx.on_action(move |_: &UndoLastChange, cx| act(|kernel, window, cx| kernel.recover("app.undo", window, cx), cx));
        let act = way_back.clone();
        cx.on_action(move |_: &ResetApp, cx| act(|kernel, window, cx| kernel.recover("app.reset", window, cx), cx));
        let act = way_back.clone();
        cx.on_action(move |_: &ShowIntroduction, cx| act(|kernel, _window, cx| kernel.introduce(cx), cx));
        cx.on_action(move |_: &ReloadApp, cx| way_back(|kernel, window, cx| kernel.mount(kernel.side.clone(), None, window, cx), cx));
        cx.activate(true);
    });
}

/// Opens this app again once this one has ended (`crash::again`), and ends it.
fn restart(cx: &mut App) {
    match crate::crash::again() {
        Ok(_) => cx.quit(),
        Err(error) => eprintln!("spaces: could not start again: {error}"),
    }
}
