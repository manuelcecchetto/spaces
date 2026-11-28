mod appearance;
#[cfg_attr(not(target_vendor = "apple"), path = "backdrop_none.rs")]
mod backdrop;
mod brain;
mod bus;
mod checks;
mod crash;
mod dev;
#[cfg(target_vendor = "apple")]
mod dock;
mod files;
mod home_lock;
mod kernel;
mod links;
mod local;
mod log;
mod look;
mod mirror;
mod native;
mod module;
#[cfg(target_os = "macos")]
mod moved;
#[cfg_attr(not(target_vendor = "apple"), path = "notify_toast.rs")]
mod notify;
mod pages_proxy;
mod paths;
mod phone;
mod photos;
mod place;
mod pointer;
#[cfg(test)]
mod bindings_test;
mod ready;
mod remote;
mod scan;
mod telemetry;
mod theme;
#[cfg(target_os = "macos")]
mod tray;

use gpui_shell::host::HostBrand;

const USAGE: &str = "usage: Spaces                        open the app\n       \
                     Spaces --version              print the version\n       \
                     Spaces check-views <dir> <entry>...   check views without a window";

fn main() {
    let components = match gpui_shell::components::components() {
        Ok(components) => components,
        Err(error) => {
            eprintln!("spaces: {error:#}");
            std::process::exit(1);
        }
    };

    // The runtime's own commands, under this binary's name: the brain checks a change with `check` before it is
    // shown, and reads the guide for writing scripts with `agents`. There is no brain behind them, so a script's
    // request simply never resolves, as while it waits for a value.
    let command = std::env::args().nth(1);
    // A flag the app does not know must never start it: run as `Spaces --version`, an unknown flag once started a
    // second app and brain on the person's home (`home_lock.rs`). macOS's own `-psn_…`, `-NS…` and `-Apple…` pass.
    match command.as_deref() {
        Some("--version" | "-V" | "version") => {
            println!("Spaces {}", env!("CARGO_PKG_VERSION"));
            return;
        }
        Some("--help" | "-h" | "help") => {
            println!("{USAGE}");
            return;
        }
        Some(flag) if flag.starts_with("--") => {
            eprintln!("spaces: unknown option {flag}\n{USAGE}");
            std::process::exit(2);
        }
        _ => {}
    }
    // The brain's check of a copy of the app before it is shown: every view in one process, with no Dock icon.
    if command.as_deref() == Some("check-views") {
        let mut arguments = std::env::args().skip(2);
        let Some(directory) = arguments.next() else {
            eprintln!("usage: spaces check-views <dir> <entry>...");
            std::process::exit(2);
        };
        module::export(None);
        theme::export();
        bus::export();
        native::export();
        checks::run(directory.into(), arguments.collect(), components);
    }
    if matches!(command.as_deref(), Some("check" | "types" | "agents" | "run" | "dev")) {
        module::export(None);
        theme::export();
        bus::export();
        native::export();
        let brand = HostBrand::new("spaces", env!("CARGO_PKG_VERSION"));
        gpui_shell::host::main_with_brand_and_components(brand, components);
        return;
    }

    // A phone has no terminal: what the app writes to stderr goes to a file in its home, read with
    // `xcrun devicectl device copy from --domain-type appDataContainer`.
    #[cfg(target_os = "ios")]
    {
        use std::os::fd::AsRawFd;
        let home = kernel::home();
        let _ = std::fs::create_dir_all(&home);
        if let Ok(log) = std::fs::OpenOptions::new().create(true).append(true).open(home.join("spaces.log")) {
            // SAFETY: both descriptors are open; stderr then writes to the file for as long as the app runs.
            unsafe { libc::dup2(log.as_raw_fd(), 2) };
            std::mem::forget(log);
        }
        eprintln!("spaces {} starting", env!("CARGO_PKG_VERSION"));
    }

    // Only the window: a check or a host command that panics is reported by the brain that ran it.
    // A phone has no Finder to reopen the app from, and no older copy to bring over.
    // Opened from the Start menu, Windows gives a console program a console window beside it: the brain's commands
    // need this program to be one (`check-views` answers on stdout), so the window lets go of the one it was given.
    #[cfg(windows)]
    hide_console();
    if cfg!(not(target_os = "ios")) {
        crash::install();
        #[cfg(target_os = "macos")]
        moved::bring_over();
    }
    kernel::run(components);
}

/// A desktop (a Mac or Windows), not a phone: the app's own brain, file dialogs and notifications are only there.
pub const DESKTOP: bool = cfg!(not(target_os = "ios"));

static REMOTE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

/// Whether this window shows the brain of another computer instead of starting its own: always on a phone, and on a
/// desktop whose home was paired with one (`kernel::home`, the installer's "Connect to Spaces on another computer").
/// That computer then answers the agent's pictures, file dialogs and notifications, as it does for a phone.
pub fn remote() -> bool {
    !DESKTOP || REMOTE.get().copied().unwrap_or(false)
}

/// Says once, at the start, whether this desktop is a window of another computer's brain.
pub fn set_remote(remote: bool) {
    let _ = REMOTE.set(remote);
}

/// The platform's application: desktop opens its own, a phone passes it in (gpui-kit leaves `application` out there).
#[cfg(not(target_os = "ios"))]
pub fn app() -> gpui_kit::Application { gpui_kit::application() }
#[cfg(target_os = "ios")]
pub fn app() -> gpui_kit::Application { gpui_kit::Application::with_platform(gpui_platform::current_platform(false)) }

/// Lets go of the console Windows opened for this program, when it opened one for it alone (started from the Start
/// menu or Explorer). One shared with a terminal it was started from is kept, so its output still shows there.
#[cfg(windows)]
fn hide_console() {
    unsafe extern "system" {
        fn GetConsoleProcessList(list: *mut u32, count: u32) -> u32;
        fn FreeConsole() -> i32;
    }
    let mut list = [0u32; 2];
    // SAFETY: the list is as long as we say; only this process's own console is let go.
    unsafe {
        if GetConsoleProcessList(list.as_mut_ptr(), 2) == 1 {
            FreeConsole();
        }
    }
}
