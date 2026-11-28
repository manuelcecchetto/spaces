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
    crate::app()
        .with_windowing(if cfg!(windows) { WindowingRequest::Windowed(GraphicalEnvironment::detect()) } else { WindowingRequest::Headless })
        .with_assets(AppAssets::new(directory.clone()))
        .run(move |cx| {
            gpui_shell::init_with_components(cx, &components);
            crate::theme::apply(cx);
            // What a view stores while it is checked goes to a scratch file, never the person's.
            gpui_shell::set_storage_path(directory.join(".check-store.json"));
            if let Ok(read) = PluginManifest::read(&directory) {
                gpui_shell::set_capabilities(read.capabilities(&directory, &directory.join(".check-data")));
            }
            let window_opener = components.window_opener();
            let runtime = match ShellRuntime::new_with_components(cx, components) {
                Ok(runtime) => runtime,
                Err(error) => fail(&format!("the script runtime did not start: {error:#}")),
            };
            let options = WindowOptions {
                show: false,
                focus: false,
                window_bounds: Some(WindowBounds::Windowed(Bounds::centered(None, size(px(320.), px(240.)), cx))),
                ..Default::default()
            };
            let mut build = |_: &mut Window, cx: &mut App| -> AnyView { cx.new(|_| Empty).into() };
            let opened = match window_opener {
                Some(open) => open(cx, options, &mut build),
                None => cx.open_window(options, |_, cx| cx.new(|_| Empty)).map(Into::into),
            };
            let window = match opened {
                Ok(window) => window,
                Err(error) => fail(&format!("no window could be opened to check in: {error:#}")),
            };

            for entry in &entries {
                let error = check(&runtime, &directory, &manifest, entry, window, cx).err();
                println!("{}", json!({ "entry": entry, "error": error }));
            }
            let _ = std::fs::write(&manifest_path, &original);
            std::process::exit(0);
        });
    unreachable!("the check exits from inside the application loop")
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
