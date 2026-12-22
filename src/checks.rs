//! Checking a copy of the app before it is shown: `spaces check-views <dir> <entry>...`.
//!
//! Each view module is loaded as the app's entry and drawn once in a hidden window, as the runtime's own `check`
//! does (`ShellRuntime::check`), but all of them in one process, which starts without a Dock icon or a menu bar.
//! The runtime's `check` takes one entry per process and starts as a regular app, so a publish of twenty views
//! launched twenty apps, each with an icon jumping into the Dock and a second of start-up. It stays a process of its
//! own: what the agent wrote may hang or crash, and must not take the person's window with it.
//!
//! It prints one JSON line per entry, `{"entry": "...", "error": null | "..."}`, and exits 0 when every entry
//! was checked. An entry with no line is the one that was being checked when the process stopped.

use std::path::{Path, PathBuf};

use gpui_kit::*;
use gpui_shell::{AppAssets, FrozenComponentRegistry, ShellRuntime, plugin::PluginManifest};
use serde_json::{Value, json};

const MANIFEST: &str = "gpui-shell.json";

pub fn run(directory: PathBuf, entries: Vec<String>, components: FrozenComponentRegistry) -> ! {
    let manifest_path = directory.join(MANIFEST);
    let original = match std::fs::read_to_string(&manifest_path) {
        Ok(text) => text,
        Err(error) => fail(&format!("{MANIFEST} cannot be read: {error}")),
    };
    let manifest: Value = match serde_json::from_str(&original) {
        Ok(value) => value,
        Err(error) => fail(&format!("{MANIFEST} is not valid JSON: {error}")),
    };

    // Headless is a Mac app without a Dock icon; on Windows it is one that opens no window at all, and the check needs
    // one (it is never shown, `show: false` below).
    let picture = entries == ["--picture"];
    let visible = entries == ["--phone-window"];
    let preview = crate::phone_preview::requested(&entries).then(|| {
        crate::phone_preview::modules(&directory, visible).unwrap_or_else(|e| fail(&format!("phone setup: {e:#}")))
    });
    let mounted = picture || preview.is_some();
    // A brain with no window (a service, a remote session, a server) has no desktop to open even a hidden window in.
    // GPUI's test platform lays out and draws the views just the same, with the platform's real text system and no
    // window server. `SPACES_CHECK_WINDOWLESS=1` asks for it; the brain sets it when it runs headless.
    // A phone has no brain, and gpui's in-memory platform is not built for it.
    #[cfg(not(target_os = "ios"))]
    if std::env::var_os("SPACES_CHECK_WINDOWLESS").is_some() && !mounted {
        windowless(directory, manifest_path, manifest, original, entries, components);
    }
    // The preview may use the built-in icons, never a path from the person's uploads.
    let app = if mounted { crate::app().with_assets(gpui_kit::assets::AllAssets) } else { crate::app().with_assets(AppAssets::new(directory.clone())) };
    app.with_windowing(if cfg!(windows) || visible { WindowingRequest::Windowed(GraphicalEnvironment::detect()) } else { WindowingRequest::Headless })
        .run(move |cx| {
            gpui_shell::init_with_components(cx, &components);
            crate::theme::apply(cx);
            // What a view stores while it is checked goes to a scratch file, never the person's.
            gpui_shell::set_storage_path(directory.join(".check-store.json"));
            if preview.is_some() {
                cx.block_clipboard_and_links();
                gpui_shell::set_capabilities(gpui_shell::Capabilities::new().storage(true));
            } else if let Ok(read) = PluginManifest::read(&directory) {
                gpui_shell::set_capabilities(read.capabilities(&directory, &directory.join(".check-data")));
            }
            let window_opener = components.window_opener();
            let runtime = match ShellRuntime::new_with_components(cx, components) {
                Ok(runtime) => runtime,
                Err(error) => fail(&format!("the script runtime did not start: {error:#}")),
            };
            if let Some(state) = preview {
                crate::phone_preview::open(state, runtime, directory, visible, cx)
                    .unwrap_or_else(|e| fail(&format!("opening Phone Preview: {e:#}")));
                return;
            }
            // The same disconnected runtime can picture the empty state of a *local* view. Unlike a look it
            // never has a brain, and storage is the disposable directory's, not the running app's.
            let bounds = if picture { size(px(840.), px(420.)) } else { size(px(320.), px(240.)) };
            let options = WindowOptions {
                show: false,
                focus: false,
                window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, bounds, cx))),
                ..Default::default()
            };
            // Let the component registry wrap the view as usual: an input needs its Root during layout.
            let mut build = |window: &mut Window, cx: &mut App| -> AnyView {
                if picture {
                    runtime.try_load(&directory, window, cx).unwrap_or_else(|e| fail(&format!("could not load the entry: {e:#}"))).into()
                } else {
                    cx.new(|_| Empty).into()
                }
            };
            let opened = match window_opener {
                Some(open) => open(cx, options, &mut build),
                None => cx.open_window(options, |window, cx| {
                    let inner = build(window, cx);
                    cx.new(|_| Preview(inner))
                }).map(Into::into),
            };
            let window = match opened {
                Ok(window) => window,
                Err(error) => fail(&format!("no window could be opened to check in: {error:#}")),
            };

            if picture {
                let result = window.update(cx, |_, window, cx| -> anyhow::Result<()> {
                    window.draw(cx).clear(cx);
                    let frame = window.render_to_image()?;
                    let small = image::imageops::resize(&frame, 560, 280, image::imageops::FilterType::Triangle);
                    small.save(directory.join(".check.png"))?;
                    Ok(())
                });
                if let Err(error) = result.and_then(|outcome| outcome) {
                    fail(&format!("could not picture the entry: {error:#}"));
                }
                std::process::exit(0);
            }
            for entry in &entries {
                let error = check(&runtime, &directory, &manifest, entry, window, cx).err();
                println!("{}", json!({ "entry": entry, "error": error }));
            }
            let _ = std::fs::write(&manifest_path, &original);
            std::process::exit(0);
        });
    unreachable!("the check exits from inside the application loop")
}

/// The same check on GPUI's test platform: no window server, no session, no Dock. The runtime still loads and draws each
/// view once in a window that exists only in memory; the platform's own text system measures the text.
#[cfg(not(target_os = "ios"))]
fn windowless(
    directory: PathBuf,
    manifest_path: PathBuf,
    manifest: Value,
    original: String,
    entries: Vec<String>,
    components: FrozenComponentRegistry,
) -> ! {
    let text_system = gpui_kit::platform::current_platform(true).text_system();
    let mut app = HeadlessAppContext::with_platform(text_system, std::sync::Arc::new(AppAssets::new(directory.clone())), || Ok(None));
    app.allow_parking();
    let window = app.update(|cx| {
        gpui_shell::init_with_components(cx, &components);
        crate::theme::apply(cx);
        gpui_shell::set_storage_path(directory.join(".check-store.json"));
        if let Ok(read) = PluginManifest::read(&directory) {
            gpui_shell::set_capabilities(read.capabilities(&directory, &directory.join(".check-data")));
        }
        let runtime = ShellRuntime::new_with_components(cx, components.clone()).unwrap_or_else(|e| fail(&format!("the script runtime did not start: {e:#}")));
        let options = WindowOptions {
            show: false,
            focus: false,
            window_bounds: Some(WindowBounds::Windowed(Bounds { origin: point(px(0.), px(0.)), size: size(px(320.), px(240.)) })),
            ..Default::default()
        };
        let window = cx
            .open_window(options, |_, cx| { let inner: AnyView = cx.new(|_| Empty).into(); cx.new(|_| Preview(inner)) })
            .unwrap_or_else(|e| fail(&format!("no window could be opened to check in: {e:#}")));
        (runtime, AnyWindowHandle::from(window))
    });
    let (runtime, window) = window;
    for entry in &entries {
        let error = app.update(|cx| check(&runtime, &directory, &manifest, entry, window, cx)).err();
        app.run_until_parked();
        println!("{}", json!({ "entry": entry, "error": error }));
    }
    let _ = std::fs::write(&manifest_path, &original);
    std::process::exit(0);
}

struct Preview(AnyView);

impl Render for Preview {
    fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
        self.0.clone()
    }
}

/// Loads `entry` as the app's entry and draws it once.
fn check(
    runtime: &std::rc::Rc<ShellRuntime>,
    directory: &Path,
    manifest: &Value,
    entry: &str,
    window: AnyWindowHandle,
    cx: &mut App,
) -> Result<(), String> {
    let mut manifest = manifest.clone();
    manifest["entry"] = json!(entry);
    std::fs::write(directory.join(MANIFEST), manifest.to_string()).map_err(|error| format!("{MANIFEST} cannot be written: {error}"))?;
    window
        .update(cx, |_, window, cx| runtime.check(directory, window, cx))
        .map_err(|error| format!("{error:#}"))?
        .map(|_| ())
        .map_err(|error| format!("{error:#}"))
}

fn fail(message: &str) -> ! {
    eprintln!("{message}");
    std::process::exit(1);
}
