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
    spinner::Spinner,
    v_flex,
};
use gpui_kit::*;
use gpui_shell::{AppAssets, FrozenComponentRegistry, ScriptView, ShellRoot, ShellRuntime, plugin::PluginManifest};
use serde_json::{Value, json};

use crate::{brain::Brain, dev, files, log, look, module, theme};

actions!(
    spaces,
    [Quit, UndoLastChange, ResetApp, ReloadApp, ShowIntroduction, About, Hide, HideOthers, ShowAll, Minimize, Zoom, ConnectFromClipboard, Disconnect]
);

/// The entry the stage mounts: one space alone, for the agent's `look` (see `follow_stage`).
const STAGE: &str = "look.js";
/// A phone stage's size in points: an iPhone 17 Pro, standing.
const PHONE: (f64, f64) = (402., 874.);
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

/// Where the app keeps its state. The brain is told the same directory. The installed app keeps the person's own
/// copy of the app; a run from the repository has a home of its own, so trying a change never touches the app they
/// use and have made theirs.
pub fn home() -> PathBuf {
    let own = own_home();
    // A desktop that is a window of another computer's Spaces keeps its copy of that app in a home of its own, so the
    // person's own spaces on this computer, if any, are left as they are.
    if crate::DESKTOP {
        let client = client_home();
        if paired(&client) && !client.join(ASIDE).is_file() {
            return client;
        }
    }
    own
}

/// In the client home of a desktop that keeps its pairing while the window shows this computer's own Spaces: the
/// sidebar's switcher (`switch_to`) puts it there and takes it away. Without it a paired home is shown, as before.
const ASIDE: &str = "aside";

/// The two sides a desktop window can show, for the sidebar's switcher: which one it shows, and the other computer it
/// was paired with, by name, when it was (`None` on a phone, which has one side only).
pub fn sides() -> Option<(bool, Option<String>)> {
    if !crate::DESKTOP {
        return None;
    }
    let client = client_home();
    let there = paired(&client).then(|| {
        crate::remote::Pairing::read(&client.join("pairing.json"))
            .ok()
            .and_then(|pairing| pairing.name)
            .unwrap_or_else(|| "Another computer".to_owned())
    });
    Some((crate::remote(), there))
}

/// Shows the other side in this window: the connected computer's Spaces (`there`) or this one's own. This computer's
/// brain is asked to stay first (`brain.stay` in `brain/src/main.ts`), so its updaters, phone and agents go on while
/// the window shows the other one, and the window of its own home that comes back reaches it instead of starting
/// another (`Brain::spawn`). The window keeps its place and size across, and starts again on the other home.
pub fn switch_to(there: bool, brain: Arc<Brain>, cx: &mut App) {
    let client = client_home();
    if there == crate::remote() || (there && !paired(&client)) {
        return;
    }
    let (from, to) = if there { (own_home(), client.clone()) } else { (client.clone(), own_home()) };
    let _ = std::fs::create_dir_all(&to);
    if let Ok(place) = std::fs::read(from.join("window.json")) {
        let _ = std::fs::write(to.join("window.json"), place);
    }
    if there {
        let _ = std::fs::remove_file(client.join(ASIDE));
    } else if let Err(error) = std::fs::write(client.join(ASIDE), "") {
        eprintln!("could not switch back: {error}");
        return;
    }
    let asked = there.then(|| brain.call("brain.stay", json!({})));
    cx.spawn(async move |cx| {
        if let Some(asked) = asked {
            match asked.await {
                Ok(_) => brain.release(),
                Err(error) => eprintln!("this computer's brain could not stay ({error}); it stops while the window is away"),
            }
        }
        // The other side is a home of its own, with a lock of its own: it starts beside this window, which says
        // "Switching to …" (`seed/main.js`) until the new one holds its home and has had a moment to draw.
        if !start_beside() {
            return cx.update(restart);
        }
        for _ in 0..75 {
            cx.background_executor().timer(std::time::Duration::from_millis(200)).await;
            if crate::home_lock::held(&to) {
                break;
            }
        }
        cx.background_executor().timer(std::time::Duration::from_millis(1500)).await;
        cx.update(|cx| cx.quit());
    })
    .detach();
}

/// Starts another copy of this app now, beside this one: an installed app as a new instance of its bundle, one run
/// from `target/` its program with the same environment. Whether it started.
fn start_beside() -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    #[cfg(not(windows))]
    let bundle = exe.ancestors().nth(3).filter(|bundle| bundle.extension().is_some_and(|ext| ext == "app")).map(Path::to_path_buf);
    #[cfg(windows)]
    let bundle: Option<PathBuf> = None;
    let started = match bundle {
        Some(bundle) => std::process::Command::new("open").arg("-n").arg(bundle).spawn(),
        None => std::process::Command::new(&exe).spawn(),
    };
    started.is_ok()
}

/// A window of another computer holds this computer's own brain, when it stayed for it (`switch_to`), for as long as
/// the window runs: quitting the app then ends it too.
#[cfg(unix)]
fn hold_own_brain() {
    use std::io::Write as _;
    let socket = own_home().join("brain.sock");
    let Ok(mut stream) = std::os::unix::net::UnixStream::connect(socket) else { return };
    let line = json!({ "id": 1, "method": "brain.hold", "params": { "pid": std::process::id() } });
    let _ = writeln!(stream, "{line}");
    let _ = stream.flush();
    // Read the answer, so the request is not cut off by the stream closing.
    let mut answer = String::new();
    let _ = std::io::BufRead::read_line(&mut std::io::BufReader::new(stream), &mut answer);
}
#[cfg(not(unix))]
fn hold_own_brain() {}

/// This computer's own home: `SPACES_HOME` when it is set (a scratch run), else the installed app's or a run's from
/// the repository.
fn own_home() -> PathBuf {
    if let Some(home) = std::env::var_os("SPACES_HOME") {
        return PathBuf::from(home);
    }
    let name = if crate::brain::resources().is_some() || !crate::DESKTOP { "Spaces" } else { "Spaces-dev" };
    crate::paths::support(name)
}

/// Whether a desktop's home was paired with another computer's Spaces: it holds the pairing, the link the installer
/// was given for it (`pairing.link`, read at start), or the pairing that computer forgot (it asks for a new one).
pub fn paired(home: &Path) -> bool {
    ["pairing.json", "pairing.link", "pairing.forgotten.json"].iter().any(|file| home.join(file).is_file())
}

/// Takes in a pairing link left in the home by the installer, once: it becomes the pairing the connection reads.
fn take_pairing_link(home: &Path) {
    let link = home.join("pairing.link");
    let Ok(text) = std::fs::read_to_string(&link) else { return };
    match crate::remote::Pairing::from_link(text.trim()) {
        Some(pairing) => match pairing.write(&home.join("pairing.json")) {
            Ok(()) => {
                let _ = std::fs::remove_file(home.join("pairing.forgotten.json"));
                let _ = std::fs::remove_file(&link);
            }
            Err(error) => eprintln!("could not keep the pairing: {error:#}"),
        },
        None => {
            eprintln!("the pairing link given at install is not one");
            let _ = std::fs::rename(&link, home.join("pairing.forgotten.json"));
        }
    }
}

/// The pairings of the links a desktop was opened with, in the order they came, for the window to ask about.
static OPENED: std::sync::LazyLock<(async_channel::Sender<crate::remote::Pairing>, async_channel::Receiver<crate::remote::Pairing>)> =
    std::sync::LazyLock::new(async_channel::unbounded);

/// The home of a window of another computer's Spaces: kept apart from this computer's own (`home`).
fn client_home() -> PathBuf {
    let own = own_home();
    let name = own.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "Spaces".to_owned());
    own.with_file_name(format!("{name} Client"))
}

/// The other computer a desktop window is connected to, by its name: `None` when it runs its own brain, or the
/// link it was given had no name.
pub fn connected_to() -> Option<String> {
    if !crate::DESKTOP || !crate::remote() {
        return None;
    }
    let home = home();
    crate::remote::Pairing::read(&home.join("pairing.json")).ok().and_then(|pairing| pairing.name)
}

/// Asks before a link makes this desktop a window of another computer's Spaces, and does it when the person agrees:
/// a link can come from anyone, and once followed this window shows and runs what that computer says. The pairing is
/// kept in the client home, and the app starts again there with no brain of its own. This computer's own spaces stay
/// as they are, in their own home, for Disconnect (`disconnect`) to come back to.
pub fn connect(pairing: crate::remote::Pairing, ask: bool, cx: &mut App) {
    if !ask {
        return keep_pairing(pairing, cx);
    }
    let Some(window) = cx.active_window().or_else(|| cx.windows().first().copied()) else { return };
    let whom = pairing.name.clone().unwrap_or_else(|| "another computer".to_owned());
    let title = format!("Connect to Spaces on {whom}?");
    let detail = if crate::remote() {
        "This window shows the spaces of the computer it is connected to now. It will show these instead.".to_owned()
    } else {
        format!(
            "This window will show the spaces of {whom} and work there, while Spaces is open on it. Your own spaces here stay as they are, and Disconnect in Settings › Devices brings them back."
        )
    };
    let Ok(answer) = window.update(cx, |_, window, cx| {
        window.prompt(PromptLevel::Info, &title, Some(&detail), &[PromptButton::ok("Connect"), PromptButton::cancel("Cancel")], cx)
    }) else {
        return;
    };
    cx.spawn(async move |cx| {
        if answer.await == Ok(0) {
            cx.update(|cx| keep_pairing(pairing, cx));
        }
    })
    .detach();
}

/// Keeps the pairing in the client home and starts the app again there, as a window of that computer.
fn keep_pairing(pairing: crate::remote::Pairing, cx: &mut App) {
    let home = client_home();
    if let Err(error) = pairing.write(&home.join("pairing.json")) {
        eprintln!("could not keep the pairing: {error:#}");
        return;
    }
    let _ = std::fs::remove_file(home.join("pairing.forgotten.json"));
    let _ = std::fs::remove_file(home.join("pairing.link"));
    let _ = std::fs::remove_file(home.join(ASIDE));
    match BRAIN.get() {
        Some(brain) if !crate::remote() => {
            let _ = std::fs::write(home.join(ASIDE), "");
            switch_to(true, brain.clone(), cx);
        }
        _ => restart(cx),
    }
}

/// The window's brain, for what the kernel does outside the window (`keep_pairing`, the host module's switcher).
pub static BRAIN: std::sync::OnceLock<Arc<Brain>> = std::sync::OnceLock::new();

/// Makes this desktop its own Spaces again: the pairing goes, so the next start runs this computer's own brain on
/// its own home, and the app starts again. The copy of the other computer's app stays in the client home, unused.
pub fn disconnect(cx: &mut App) {
    let home = client_home();
    for file in ["pairing.json", "pairing.link", "pairing.forgotten.json", ASIDE] {
        let _ = std::fs::remove_file(home.join(file));
    }
    restart(cx);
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
/// own files.
struct Assets {
    app: AppAssets,
    uploads: PathBuf,
}

impl AssetSource for Assets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        if let Ok(Some(found)) = gpui_kit::assets::AllAssets.load(path) {
            return Ok(Some(found));
        }
        // Uploads are in the home, not in the app: a publish replaces the app's directory as a whole.
        if let Some(file) = path.strip_prefix("uploads/") {
            // `uploads/tile/<file>` is the square cut of a picture, kept beside the uploads.
            let (directory, file) = match file.strip_prefix("tile/") {
                Some(file) => (self.uploads.join(".tile"), file),
                None => (self.uploads.clone(), file),
            };
            let plain = !file.is_empty() && !file.starts_with('.') && !file.contains(['/', '\\']);
            if !plain {
                return Ok(None);
            }
            if let Ok(bytes) = std::fs::read(directory.join(file)) {
                return Ok(Some(Cow::Owned(bytes)));
            }
            // On a phone, a picture made since the uploads were copied is fetched from the Mac now.
            if !crate::remote() {
                return Ok(None);
            }
            let relative = if directory == self.uploads { file.to_owned() } else { format!(".tile/{file}") };
            return Ok(crate::mirror::upload(&self.uploads, &relative).map(Cow::Owned));
        }
        self.app.load(path)
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        let mut all = gpui_kit::assets::AllAssets.list(path).unwrap_or_default();
        all.extend(self.app.list(path)?);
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
    brain: Arc<Brain>,
    home: PathBuf,
    /// The published copy, once the brain said where it is.
    live: Option<PathBuf>,
    content: Option<Entity<ScriptView>>,
    /// A copy loaded anew that is drawn hidden until it says it is ready, then takes `content`'s place, and the
    /// commit it is of.
    incoming: Option<(Entity<ScriptView>, u64)>,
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
    /// On a phone: why the last scan could not open the camera, under the button.
    scan_problem: Option<SharedString>,
    /// The panel under the Spaces icon in the menu bar, while it is open (`tray.rs`).
    #[cfg(target_os = "macos")]
    tray: Option<AnyWindowHandle>,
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

/// How long a phone's app is away before its connection to the Mac is not trusted any more.
const ASLEEP: std::time::Duration = std::time::Duration::from_secs(20);

impl Kernel {
    fn new(runtime: Rc<ShellRuntime>, components: FrozenComponentRegistry, brain: Arc<Brain>, home: PathBuf, window: &mut Window, cx: &mut Context<Self>) -> Self {
        cx.observe_window_appearance(window, |_, _, cx| theme::apply(cx)).detach();
        cx.observe_window_bounds(window, |this, window, cx| this.sized(window, cx)).detach();
        if !crate::DESKTOP {
            theme::keep_safe_area(window);
        }
        // Notifications may have been allowed or turned off in System Settings while the window was behind it. The
        // brain is told too: the agent notifies only a person who is not looking (`brain/src/alerts.ts`).
        let teller = brain.clone();
        let tell = move |active: bool, cx: &mut Context<Self>| {
            let request = teller.call("host.active", serde_json::json!({ "active": active }));
            cx.background_spawn(async move { drop(request.await) }).detach();
        };
        // Every window says it, a client's too: its request goes over the sealed link stamped with the device's id,
        // and only this computer's moves `here.active` (`setActive` in `brain/src/ui.ts`).
        tell(window.is_window_active(), cx);
        // A copy of the app from before `host.ready("window")` never says it is ready: links wait ten seconds at most.
        cx.spawn(async |_, cx| {
            cx.background_executor().timer(std::time::Duration::from_secs(10)).await;
            crate::links::ready();
        })
        .detach();
        // When the phone's app went to sleep. A connection to the Mac can die while it sleeps without either side
        // hearing of it (iOS suspends the app, a network or NAT forgets the connection), and a read on it then waits
        // for ever: the chats stood still at what they showed before, until the app was killed. Coming back after
        // `ASLEEP`, the phone drops it and connects anew, and every view reads its topics afresh (`follow` in
        // `seed/lib/brain.js`).
        let mut slept: Option<std::time::Instant> = None;
        cx.observe_window_activation(window, move |_, window, cx| {
            let active = window.is_window_active();
            tell(active, cx);
            if !crate::remote() {
                if active {
                    crate::notify::check();
                }
            } else if crate::DESKTOP {
                // A desktop that is a window of another computer: its connection does not sleep.
            } else if !active {
                slept.get_or_insert_with(std::time::Instant::now);
            } else if slept.take().is_some_and(|since| since.elapsed() >= ASLEEP) {
                crate::log::step("back from sleep: connecting to the Mac anew");
                crate::remote::drop_link();
            }
        })
        .detach();
        // A phone is a remote of the Mac's brain: the Mac's window answers the agent's pictures, file dialogs and
        // notifications, and AppKit's appearance and WebKit backdrop are not on a phone.
        // A desktop that is a window of another computer's brain is one too: that computer's window answers them.
        if crate::DESKTOP {
            crate::backdrop::adopt(window);
            crate::appearance::follow(brain.clone(), window, cx);
        }
        if !crate::remote() {
            look::follow(brain.clone(), window, cx);
            files::follow(brain.clone(), window, cx);
            crate::notify::follow(brain.clone(), window, cx);
        }
        // A window of another computer posts what is aimed at this device (`device`: its id, or "all"), while it runs.
        #[cfg(target_vendor = "apple")]
        if crate::remote() {
            crate::notify::follow_device(brain.clone(), home.join("pairing.json"), window, cx);
        }
        if dev_app().is_some() || std::env::var_os("SPACES_DEV_INPUT").is_some() {
            dev::follow_input(brain.clone(), window, cx);
        }

        let link = brain.clone();
        if crate::remote() {
            crate::mirror::link(brain.clone());
        }
        let copy = home.join("live");
        let uploads = home.join("uploads");
        cx.spawn_in(window, async move |this, cx| {
            let ready = match link.call("ready", Value::Null).await {
                Ok(ready) => ready,
                Err(error) => {
                    let _ = this.update(cx, |this, cx| this.fail(format!("The brain did not start: {error}"), cx));
                    return;
                }
            };
            // A phone runs its own copy of the Mac's published app, brought up to date before it is mounted.
            let live = if !crate::remote() {
                dev_app().unwrap_or_else(|| PathBuf::from(ready["live"].as_str().unwrap_or_default()))
            } else {
                let refresh = cx.background_executor().spawn(crate::mirror::mirror(link.clone(), "live", copy.clone()));
                if copy.join("main.js").is_file() {
                    // It opens with the copy it has, and shows the new one once it is up to date, as after a publish.
                    let this = this.clone();
                    cx.spawn(async move |cx| match refresh.await {
                        Ok(0) => {}
                        Ok(_) => drop(this.update_in(cx, |this, window, cx| this.mount(None, window, cx))),
                        Err(error) => eprintln!("{}", crate::mirror::describe(&error)),
                    })
                    .detach();
                } else if let Err(error) = refresh.await {
                    let _ = this.update(cx, |this, cx| this.fail(crate::mirror::describe(&error), cx));
                    return;
                }
                let pictures = cx.background_executor().spawn(crate::mirror::mirror(link.clone(), "uploads", uploads.clone()));
                cx.spawn(async move |_| {
                    if let Err(error) = pictures.await {
                        eprintln!("{}", crate::mirror::describe(&error));
                    }
                })
                .detach();
                copy.clone()
            };
            let mut rev = ready["app"].as_u64().unwrap_or(0);
            let _ = this.update_in(cx, |this, window, cx| {
                this.live = Some(live);
                this.mount(None, window, cx);
            });
            if let Some(source) = dev_app() {
                Self::follow_source(source, this.clone(), cx);
            }
            // The Mac draws the agent's looks and a PDF's pages: a phone that answered drew them at its own size and in
            // its own layout, so an export made on the Mac came out as the phone shows the space (2026-11-18).
            if !crate::remote() {
                Self::follow_stage(this.clone(), link.clone(), cx);
            }
            // A line a minute of what the window holds and draws, for finding leaks (`telemetry.rs`).
            if crate::DESKTOP && !crate::remote() {
                crate::telemetry::follow(this.clone(), |this: &Kernel| this.runtime.clone(), cx);
            }
            // Every publish, undo and reset replaces the published copy and moves this topic.
            let mut resync = false;
            loop {
                let next = match link.call("watch", json!({ "topic": "app", "rev": rev })).await {
                    Ok(next) => next,
                    // On the Mac a brain that stopped is started again (`Brain::supervised`); only one that will not
                    // be is the end.
                    Err(error) if !crate::remote() && link.gone() => {
                        eprintln!("the brain stopped for good: {error}");
                        let _ = this.update(cx, |this, cx| {
                            this.stopped = true;
                            cx.notify();
                        });
                        return;
                    }
                    // A phone's connection goes and comes back (it slept, it changed networks): it follows again
                    // from what is there now, and takes what was published meanwhile. Stopping here left it on the
                    // app it had until it was started again.
                    Err(_) => {
                        cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
                        rev = 0;
                        resync = true;
                        continue;
                    }
                };
                rev = next["rev"].as_u64().unwrap_or(rev);
                let commit = next["value"]["commit"].as_str().map(str::to_owned);
                if crate::remote() {
                    match cx.background_executor().spawn(crate::mirror::mirror(link.clone(), "live", copy.clone())).await {
                        Err(error) => {
                            eprintln!("{}", crate::mirror::describe(&error));
                            continue;
                        }
                        // Back after a lost connection with nothing new: the app shown stays, with where the person is.
                        Ok(0) if std::mem::take(&mut resync) => continue,
                        Ok(_) => resync = false,
                    }
                }
                if this.update_in(cx, |this, window, cx| this.mount(commit, window, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();

        Self { runtime, components, incoming_runtime: None, brain, home, live: None, content: None, incoming: None, mounted: 0, problem: None, recovering: false, stopped: false, sizing: None, waiting_since: None, waiting_poll: crate::remote().then(|| Self::watch_phone(cx)), scan_problem: None, #[cfg(target_os = "macos")] tray: None }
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
                if this.update_in(cx, |this, window, cx| this.mount(None, window, cx)).is_err() {
                    return;
                }
            }
        })
        .detach();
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
                let answer = match this.update(cx, |this, cx| this.open_stage(width, page, cx)) {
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
        cx: &mut Context<Self>,
    ) -> anyhow::Result<(AnyWindowHandle, Rc<std::cell::Cell<f32>>, Entity<Stage>, async_channel::Receiver<()>)> {
        let live = self.live.clone().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        // A runtime of its own, freed with the stage: loaded into the window's, each look kept a copy of the app.
        let runtime = self.fresh()?;
        let application = runtime.load_application(&live, STAGE).context("loading look.js")?;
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
            window_background: WindowBackgroundAppearance::Opaque,
            ..Default::default()
        };
        let stage = cx.open_window(options, move |window, cx| {
            theme::apply(cx);
            let content: AnyView = match runtime.mount_application(&application, window, cx) {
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
        let brain = self.brain.clone();
        let home = self.home.clone();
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
            // The size the brain keeps is the Mac window's: it sizes the agent's looks and a PDF's pages.
            if !crate::remote() {
                let report = serde_json::json!({ "width": f32::from(size.width), "height": f32::from(size.height), "fullscreen": fullscreen });
                drop(brain.call("host.window", report));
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

    /// Loads the published copy into `runtime` and mounts it.
    fn load(&self, runtime: &Rc<ShellRuntime>, live: &Path, window: &mut Window, cx: &mut App) -> anyhow::Result<Entity<ScriptView>> {
        let manifest = PluginManifest::read(live).map_err(|error| anyhow!("{error}"))?;
        // The manifest is the app's own, so what it asks for is what the person's app is allowed.
        gpui_shell::set_capabilities(manifest.capabilities(live, &self.home.join("data")));
        Self::load_fonts(live, cx);
        let application = runtime.load_application(live, manifest.entry()).context("loading the app")?;
        runtime.mount_application(&application, window, cx).context("starting the app")
    }

    /// Mounts the published copy. A copy that does not load leaves the previous one running. While a copy is shown,
    /// the new one is drawn hidden behind it and takes its place once it says it is ready (`ready.rs`): what it shows
    /// loads after it is mounted, and shown at once it would be empty for a moment and come in again from nothing.
    fn mount(&mut self, commit: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        let Some(live) = self.live.clone() else { return };
        // The new copy takes the keyboard as it starts: which field had it is noted first, for the hand-over.
        gpui_shell::keep::note_focus(window, cx);
        // The first copy goes into the runtime made at start; every later one into a runtime of its own.
        let runtime = if self.content.is_none() && self.incoming.is_none() && self.mounted == 0 { Ok(self.runtime.clone()) } else { self.fresh() };
        let loaded = runtime.and_then(|runtime| self.load(&runtime, &live, window, cx).map(|view| (view, runtime)));
        let error = match loaded {
            Ok((view, runtime)) if self.content.is_some() && self.problem.is_none() => {
                self.mounted += 1;
                let n = self.mounted;
                self.incoming = Some((view, n));
                self.incoming_runtime = Some(runtime);
                let this = cx.entity().downgrade();
                let shown = this.clone();
                let handle = window.window_handle();
                crate::ready::wait(
                    "window",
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
                self.mounted += 1;
                self.incoming = None;
                self.incoming_runtime = None;
                runtime.make_default(cx);
                self.runtime = runtime;
                self.content = Some(view);
                self.problem = None;
                None
            }
            Err(error) => {
                let error = format!("{error:#}");
                tracing::error!(target: "gpui_kit::shell::script", "the published app did not load: {error}");
                if self.content.is_none() {
                    self.problem = Some(error.clone().into());
                }
                Some(error)
            }
        };
        self.recovering = false;
        if let Some(commit) = commit {
            // Tells the agent's publish what became of it.
            drop(self.brain.call("host.loaded", json!({ "commit": commit, "error": error })));
        }
        cx.notify();
    }

    /// The copy mounted `n`th takes the place of the one shown, if it is still the newest.
    /// What the person had in sight (scroll positions, typed text, the field with the keyboard) goes over to it.
    fn take_over(&mut self, n: u64, window: &mut Window, cx: &mut Context<Self>) {
        if self.incoming.as_ref().is_none_or(|(_, mounted)| *mounted != n) {
            return;
        }
        crate::ready::forget("window", cx);
        if let Some((view, _)) = self.incoming.take() {
            if let Some(shown) = self.content.as_ref() {
                gpui_shell::keep::hand_over(shown, &view, window, cx);
            }
            self.content = Some(view);
        }
        if let Some(runtime) = self.incoming_runtime.take() {
            runtime.make_default(cx);
            self.runtime = runtime;
        }
        cx.notify();
    }

    /// Asks the brain for a way back. Success arrives as a new published copy, through the `app` topic.
    /// Asks the app to show the introduction again (`seed/onboarding.js`), as Settings › App does: a message on the
    /// brain's `ui` topic, which the window follows.
    /// Opens the panel under the menu bar's icon, or closes it when it is open.
    #[cfg(target_os = "macos")]
    fn toggle_tray(&mut self, cx: &mut Context<Self>) {
        if self.tray.is_some() {
            self.close_tray(cx);
        } else if let Err(error) = self.open_tray(cx) {
            eprintln!("spaces: the menu bar's notch did not open: {error:#}");
        }
    }

    /// Opens the panel: a pop-up window under the icon with the published copy's `tray.js` mounted in a runtime of
    /// its own, as a stage is. It closes when it is no longer the key window (a click anywhere else).
    #[cfg(target_os = "macos")]
    fn open_tray(&mut self, cx: &mut Context<Self>) -> anyhow::Result<()> {
        let live = self.live.clone().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        if !live.join("tray.js").is_file() {
            return Err(anyhow!("this copy of the app has no tray.js"));
        }
        let origin = crate::tray::place().ok_or_else(|| anyhow!("the icon is not in the menu bar"))?;
        let runtime = self.fresh()?;
        let application = runtime.load_application(&live, "tray.js").context("loading tray.js")?;
        let failed: Rc<std::cell::RefCell<Option<anyhow::Error>>> = Rc::default();
        let failure = failed.clone();
        let handle = cx.open_window(crate::tray::options(origin), move |window, cx| {
            theme::apply(cx);
            let content: AnyView = match runtime.mount_application(&application, window, cx) {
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
                crate::tray::Panel { content, height: 0. }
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
        let live = self.live.clone().ok_or_else(|| anyhow!("the app has not loaded yet"))?;
        let entry = options["entry"].as_str().unwrap_or_default();
        if !crate::native::entry_is_plain(entry) || !live.join(entry).is_file() {
            return Err(anyhow!("{entry} is not a file of the published app"));
        }
        let runtime = self.fresh()?;
        let application = runtime.load_application(&live, entry).with_context(|| format!("loading {entry}"))?;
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
        let handle = cx.open_window(window_options, move |window, cx| {
            theme::apply(cx);
            let content: AnyView = match runtime.mount_application(&application, window, cx) {
                Ok(view) => view.into(),
                Err(error) => {
                    *failure.borrow_mut() = Some(error);
                    cx.new(|_| Blank).into()
                }
            };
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
            let _ = handle.update(cx, |_, window, _| window.remove_window());
        }
    }

    fn introduce(&mut self, cx: &mut Context<Self>) {
        // To this window's own views, not through the brain: every window of the brain would show it (`local.rs`).
        crate::bus::post("onboarding".into(), serde_json::json!("open"));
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
            let mut forgotten = false;
            loop {
                // A quarter of a second, for the progress of a first copy.
                cx.background_executor().timer(std::time::Duration::from_millis(250)).await;
                let Ok(()) = this.update(cx, |this, cx| {
                    let now = this.brain.forgotten();
                    if now != forgotten || now || (this.content.is_none() && this.problem.is_none()) {
                        cx.notify();
                    }
                    forgotten = now;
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
        let paired = self.home.join("pairing.json").is_file();
        let since = *self.waiting_since.get_or_insert_with(std::time::Instant::now);
        let forgotten = self.brain.forgotten();
        let (fetched, wanted) =
            (crate::mirror::FETCHED.load(std::sync::atomic::Ordering::Relaxed), crate::mirror::WANTED.load(std::sync::atomic::Ordering::Relaxed));
        // The first copy of the app is coming over: the Mac answered, and only the time it takes is left.
        let copying = paired && !forgotten && wanted > 0 && fetched < wanted;
        // A desktop installed as a window of another computer's Spaces says so in its own words.
        let desk = crate::DESKTOP;
        if !paired && !desk {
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
                ("Bringing your spaces over", "From your Mac, this once. Next time Spaces opens with them at once.")
            }
        } else if forgotten || since.elapsed() > std::time::Duration::from_secs(4) {
            if desk {
                ("Reaching your Spaces", "Spaces needs to be open on the other computer, and both on the same network, or both on Tailscale.")
            } else {
                ("Reaching your Mac", "Spaces needs to be open on your Mac, and this iPhone on the same Wi-Fi, or both on Tailscale.")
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
            // The app's icon, which the bundle carries (`ios/Info.plist`): there is no app to draw it with yet.
            .children(
                (!title.is_empty() || busy)
                    .then(|| std::env::current_exe().ok()?.parent().map(|bundle| bundle.join("AppIcon60x60@3x.png")))
                    .flatten()
                    .filter(|icon| icon.is_file())
                    .map(|icon| img(icon).size(px(60.)).rounded(px(14.)).mb(px(20.))),
            )
            .children((!title.is_empty()).then(|| div().text_size(px(22.)).font_weight(FontWeight::MEDIUM).text_color(fg).child(title)))
            .children((!title.is_empty()).then(|| {
                div().pt(px(10.)).max_w(px(340.)).text_size(px(15.)).line_height(relative(1.45)).text_center().text_color(muted).child(words)
            }))
            .children(busy.then(|| div().pt(px(if title.is_empty() { 0. } else { 24. })).child(Spinner::new().color(muted.into()))))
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
            // Paired, the Mac out of reach for a while: the code may be an old one, so the scanner is a way on too.
            .children((!desk && paired && !busy_only(copying, &title)).then(|| {
                div().pt(px(28.)).child(self.scan_button("scan-again", "Scan a new code", false, dark, cx))
            }))
            .children((!desk).then(|| self.scan_problem.clone()).flatten().map(|problem| {
                div().pt(px(12.)).max_w(px(320.)).text_size(px(13.)).text_center().text_color(muted).child(problem)
            }))
            .into_any_element()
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
                            "Your Mac no longer knows this iPhone. Show a new code on the Mac and scan it."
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

    fn start_scan(&mut self, cx: &mut Context<Self>) {
        let answer = match crate::scan::scan() {
            Ok(answer) => answer,
            Err(problem) => {
                self.scan_problem = Some(problem.into());
                cx.notify();
                return;
            }
        };
        self.scan_problem = None;
        cx.notify();
        let pairing = self.home.join("pairing.json");
        cx.spawn(async move |this, cx| {
            let Ok(Some(link)) = answer.recv().await else { return };
            let kept = crate::remote::Pairing::from_link(&link).map(|found| found.write(&pairing));
            let _ = this.update(cx, |this, cx| {
                match kept {
                    Some(Ok(())) => {
                        log::step("paired with a Mac by the scanner");
                        let _ = std::fs::remove_file(this.home.join("pairing.forgotten.json"));
                        crate::remote::drop_link();
                        this.waiting_since = None;
                    }
                    Some(Err(error)) => this.scan_problem = Some(format!("Could not keep the pairing: {error}").into()),
                    None => this.scan_problem = Some("That is not a code of Spaces.".into()),
                }
                cx.notify();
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

impl Render for Kernel {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        // The keyboard coming up or going down changes only the window's insets, which redraws the window.
        self.keep_safe_area(window, cx);
        // A phone the Mac forgot asks to be paired again, over whatever it showed.
        let body = match (&self.content, &self.problem) {
            _ if crate::remote() && self.brain.forgotten() => self.waiting(cx).into_any_element(),
            _ if self.stopped => self.stopped_screen(cx).into_any_element(),
            // A copy loading anew is drawn too, hidden behind, so it has laid itself out when it takes over. Hidden,
            // it takes no pointer.
            (Some(content), _) => div()
                .size_full()
                .relative()
                .child(div().size_full().child(content.clone()))
                .children(
                    self.incoming
                        .as_ref()
                        .map(|(incoming, _)| div().absolute().top_0().left_0().size_full().invisible().child(incoming.clone())),
                )
                .into_any_element(),
            (None, Some(problem)) => self.way_back(&problem.clone(), cx).into_any_element(),
            // Waiting for the brain: the empty glass window, or on a phone what it waits for.
            (None, None) if !crate::remote() => div().into_any_element(),
            (None, None) => self.waiting(cx).into_any_element(),
        };
        // Files dropped anywhere on the window are the app's to take.
        let dropped = cx.listener(|this, dropped: &ExternalPaths, _, cx| {
            let (brain, paths) = (this.brain.clone(), dropped.paths().to_vec());
            cx.spawn(async move |_, _| files::hand_over(&brain, &paths).await).detach();
        });
        // A picture or files pasted into a field go where dropped ones go. Caught before the field, which would
        // insert nothing: it takes only text.
        let paste = cx.listener(|this, _: &gpui_kit::base::input::Paste, _, cx| {
            let Some((paths, folder)) = cx.read_from_clipboard().as_ref().and_then(files::pasted) else { return };
            cx.stop_propagation();
            let brain = this.brain.clone();
            cx.spawn(async move |_, _| {
                files::hand_over(&brain, &paths).await;
                if let Some(folder) = folder {
                    drop(std::fs::remove_dir_all(folder));
                }
            })
            .detach();
        });
        div().size_full().on_drop(dropped).capture_action(paste).child(body)
    }
}

/// A shortcut with the system's own modifier: ⌘ on a Mac, Ctrl on Windows, where ⌘'s place is taken by the Windows
/// key. `key!("alt-z")` is ⌥⌘Z on a Mac and Ctrl+Alt+Z on Windows.
macro_rules! key {
    ($rest:literal) => {
        if cfg!(windows) { concat!("ctrl-", $rest) } else { concat!("cmd-", $rest) }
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
        KeyBinding::new(if cfg!(windows) { "alt-f4" } else { "cmd-q" }, Quit, None),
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
    cx.on_action(|_: &Disconnect, cx| disconnect(cx));
    cx.on_action(|_: &ConnectFromClipboard, cx| connect_from_clipboard(cx));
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
                // A window of another computer's Spaces can go back to this one's; any other takes a link copied there.
                if crate::remote() {
                    MenuItem::action(format!("Disconnect from {}", connected_to().unwrap_or_else(|| "the Other Computer".to_owned())), Disconnect)
                } else {
                    MenuItem::action("Connect to Another Computer…", ConnectFromClipboard)
                },
                MenuItem::separator(),
                MenuItem::os_submenu("Services", SystemMenuType::Services),
                MenuItem::separator(),
                MenuItem::action("Hide Spaces", Hide),
                MenuItem::action("Hide Others", HideOthers),
                MenuItem::action("Show All", ShowAll),
                MenuItem::separator(),
                MenuItem::action("Quit Spaces", Quit),
            ],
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
        std::process::exit(0);
    }
    crate::links::opened(&link, "start", |pairing| drop(OPENED.0.try_send(pairing)));
}

/// Takes the links a later start left for this window (`hand_over_link`), once a second.
fn follow_handed(home: PathBuf, cx: &mut App) {
    cx.spawn(async move |cx| {
        loop {
            cx.background_executor().timer(std::time::Duration::from_secs(1)).await;
            let path = home.join(HANDED);
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            let _ = std::fs::remove_file(&path);
            crate::links::opened(text.trim(), "handed", |pairing| drop(OPENED.0.try_send(pairing)));
        }
    })
    .detach();
}

/// Connects to the computer whose link is on the clipboard, or says how to get one. The menu's way, for a person who
/// copied the link rather than opened it.
pub fn connect_from_clipboard(cx: &mut App) {
    let copied = cx.read_from_clipboard().and_then(|item| item.text()).unwrap_or_default();
    if let Some(pairing) = crate::remote::Pairing::from_link(copied.trim()) {
        return connect(pairing, true, cx);
    }
    let Some(window) = cx.active_window().or_else(|| cx.windows().first().copied()) else { return };
    let _ = window.update(cx, |_, window, cx| {
        drop(window.prompt(
            PromptLevel::Info,
            "Copy the link on the other computer first",
            Some("On the computer with your spaces, open Spaces, then Settings › Devices, and choose Copy link. Open the link here, or choose this again."),
            &[PromptButton::ok("OK")],
            cx,
        ));
    });
}

/// The Mac's own About panel: the app's icon, name and version, from its bundle.
fn about() {
    if !crate::DESKTOP {
        return;
    }
    crate::appearance::about_panel();
}

pub fn run(components: FrozenComponentRegistry) {
    let home = home();
    if crate::DESKTOP {
        take_pairing_link(&home);
        crate::set_remote(paired(&home));
        hand_over_link(&home);
    }
    let assets = Assets { app: AppAssets::new(dev_app().unwrap_or_else(|| home.join("live"))), uploads: home.join("uploads") };
    let handed_home = home.clone();

    crate::log::step("opening the application");
    let application = crate::app().with_assets(assets);
    // A phone is paired by the link its Camera read from the QR code on the Mac, which opens Spaces with it, at
    // launch or while it runs; the connection reads the pairing it is kept in (`brain.rs`).
    // A desktop is connected by the same link, copied on the other computer and opened here (a browser, a message):
    // after it asks, it starts again as a window of that computer's Spaces (`connect`).
    if crate::DESKTOP {
        application.on_open_urls(|links| {
            // A pairing asks before it connects; any other link of Spaces is the app's (`links.rs`).
            for link in links {
                crate::links::opened(&link, "system", |pairing| drop(OPENED.0.try_send(pairing)));
            }
        });
    }
    if !crate::DESKTOP {
        let pairing = home.join("pairing.json");
        application.on_open_urls(move |links| {
            for link in links {
                crate::links::opened(&link, "system", |found| match found.write(&pairing) {
                    Ok(()) => {
                        log::step("paired with a Mac");
                        crate::remote::drop_link();
                    }
                    Err(error) => eprintln!("could not keep the pairing: {error:#}"),
                });
            }
        });
    }
    application.run(move |cx| {
        crate::log::step("the application runs");
        gpui_shell::init_with_components(cx, &components);
        crate::log::step("components ready");
        #[cfg(target_os = "macos")]
        if crate::brain::resources().is_none() {
            crate::dock::show_icon();
        }
        // Windows shows notifications and groups the taskbar under this identity.
        #[cfg(windows)]
        cx.set_app_identity(IDENTITY, "Spaces");

        let brain = match Brain::spawn(&home) {
            Ok(brain) => brain,
            Err(error) => {
                eprintln!("spaces: {error:#}");
                std::process::exit(1);
            }
        };
        crate::log::step("brain reached");
        let _ = BRAIN.set(brain.clone());
        if crate::DESKTOP && crate::remote() {
            std::thread::spawn(hold_own_brain);
        }
        log::install(Some(brain.clone()));
        module::export(Some(brain.clone()));
        theme::export();
        crate::bus::export();
        crate::native::export();
        crate::bus::follow(brain.clone(), cx);
        crate::local::follow(cx);
        gpui_shell::set_storage_path(home.join("data").join("store.json"));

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
            crate::appearance::at_start(&home);
        }
        // The native spinners and shimmer stand still for a person who asked the system for less motion.
        cx.set_reduce_motion(crate::appearance::reduced_motion());
        let (bounds, display) = crate::place::load(&home, cx);
        let options = WindowOptions {
            window_bounds: Some(bounds),
            display_id: display,
            titlebar: Some(TitlebarOptions {
                title: Some("Spaces".into()),
                // On Windows the system's own title bar, with its buttons to move, size and close the window: the app
                // draws none of its own there yet.
                appears_transparent: cfg!(not(windows)),
                traffic_light_position: Some(point(px(18.), px(15.))),
            }),
            window_background: WindowBackgroundAppearance::Blurred,
            window_min_size: Some(size(px(420.), px(360.))),
            ..Default::default()
        };
        let kernel: Rc<std::cell::OnceCell<WeakEntity<Kernel>>> = Rc::default();
        let created = kernel.clone();
        let window = cx
            .open_window(options, move |window, cx| {
                theme::apply(cx);
                let kernel = cx.new(|cx| Kernel::new(runtime, components, brain, home, window, cx));
                let _ = created.set(kernel.downgrade());
                // Script dialogs, sheets and toasts live on the runtime's root; the component library's on its own.
                let shell = cx.new(|cx| ShellRoot::new(kernel.into(), window, cx));
                cx.new(|cx| Root::new(shell, window, cx))
            })
            .expect("the window opens");
        crate::log::step("window open");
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
        // The Spaces icon in the menu bar, which drops the notch (`tray.rs`). A window of another computer has none.
        #[cfg(target_os = "macos")]
        if crate::DESKTOP && !crate::remote() {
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
        if crate::DESKTOP {
            follow_handed(handed_home.clone(), cx);
            cx.spawn(async move |cx| {
                while let Ok(pairing) = OPENED.1.recv().await {
                    cx.update(|cx| connect(pairing, true, cx));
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
        cx.on_action(move |_: &ReloadApp, cx| way_back(|kernel, window, cx| kernel.mount(None, window, cx), cx));
        cx.activate(true);
    });
}

/// Opens this app again once this one has ended, and ends it: the new one takes the home when this one lets it go
/// (`home_lock.rs`). An installed app is opened as the Dock would; one run from `target/` runs its program again,
/// with the same environment.
fn restart(cx: &mut App) {
    let Ok(exe) = std::env::current_exe() else { return };
    #[cfg(windows)]
    let again = {
        // The new one waits for this one to let the home go (`home_lock.rs`), as `sleep 1` does on a Mac.
        let script = "Start-Sleep -Seconds 1; Start-Process -FilePath $args[0]";
        let mut command = std::process::Command::new("powershell.exe");
        command.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", script]).arg(&exe);
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        command.spawn()
    };
    #[cfg(not(windows))]
    let again = {
        let bundle = exe.ancestors().nth(3).filter(|bundle| bundle.extension().is_some_and(|ext| ext == "app")).map(Path::to_path_buf);
        match bundle {
            Some(bundle) => std::process::Command::new("sh").arg("-c").arg("sleep 1; open \"$0\"").arg(bundle).spawn(),
            None => std::process::Command::new("sh").arg("-c").arg("sleep 1; exec \"$0\"").arg(exe).spawn(),
        }
    };
    if again.is_ok() {
        cx.quit();
    }
}
